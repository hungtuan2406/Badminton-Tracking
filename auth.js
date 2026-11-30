const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const https = require('https');

const SESSION_COOKIE_NAME = 'bv_session';
const SESSION_TTL_MS = 14 * 24 * 60 * 60 * 1000;

function ensureDir(dirPath) {
  if (!fs.existsSync(dirPath)) {
    fs.mkdirSync(dirPath, { recursive: true });
  }
}

function ensureSessionSecret(dataDir) {
  if (process.env.SESSION_SECRET && process.env.SESSION_SECRET.length >= 16) {
    return process.env.SESSION_SECRET;
  }
  ensureDir(dataDir);
  const secretFile = path.join(dataDir, 'auth-secret.txt');
  try {
    if (fs.existsSync(secretFile)) {
      const existing = fs.readFileSync(secretFile, 'utf8').trim();
      if (existing.length >= 32) return existing;
    }
  } catch {}
  const fresh = crypto.randomBytes(32).toString('hex');
  try {
    fs.writeFileSync(secretFile, fresh, { encoding: 'utf8', mode: 0o600 });
  } catch {}
  return fresh;
}

function readJsonFile(filePath, fallback) {
  try {
    if (!fs.existsSync(filePath)) return fallback;
    const raw = fs.readFileSync(filePath, 'utf8');
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

function writeJsonFile(filePath, data) {
  ensureDir(path.dirname(filePath));
  fs.writeFileSync(filePath, JSON.stringify(data, null, 2), 'utf8');
}

function sanitizeUser(u) {
  if (!u) return null;
  return {
    id: u.id,
    email: u.email,
    name: u.name,
    avatarUrl: u.avatarUrl || '',
    provider: u.provider || 'local',
    createdAt: u.createdAt
  };
}

function normalizeEmail(raw) {
  if (typeof raw !== 'string') return '';
  return raw.trim().toLowerCase();
}

function isValidEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email) && email.length <= 160;
}

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(String(password), salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

function verifyPassword(password, storedHash) {
  if (!storedHash || typeof storedHash !== 'string' || !storedHash.includes(':')) return false;
  const [salt, expectedHex] = storedHash.split(':');
  if (!salt || !expectedHex) return false;
  try {
    const actual = crypto.scryptSync(String(password), salt, 64);
    const expected = Buffer.from(expectedHex, 'hex');
    if (actual.length !== expected.length) return false;
    return crypto.timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
}

function signSessionToken(user, secret) {
  const payload = {
    uid: user.id,
    exp: Date.now() + SESSION_TTL_MS
  };
  const payloadB64 = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sigB64 = crypto.createHmac('sha256', secret).update(payloadB64).digest('base64url');
  return `${payloadB64}.${sigB64}`;
}

function verifySessionToken(token, secret) {
  if (!token || typeof token !== 'string' || !token.includes('.')) return null;
  const [payloadB64, sigB64] = token.split('.');
  if (!payloadB64 || !sigB64) return null;
  try {
    const expectedB64 = crypto.createHmac('sha256', secret).update(payloadB64).digest('base64url');
    const a = Buffer.from(sigB64);
    const b = Buffer.from(expectedB64);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
    const payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
    if (!payload || !payload.uid || !payload.exp || Date.now() > payload.exp) return null;
    return payload;
  } catch {
    return null;
  }
}

function parseCookies(req) {
  const header = (req && req.headers && req.headers.cookie) || '';
  const out = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    try {
      out[k] = decodeURIComponent(v);
    } catch {
      out[k] = v;
    }
  }
  return out;
}

function buildSessionCookieHeader(req, token, clear = false) {
  const isSecure =
    (req && req.headers && String(req.headers['x-forwarded-proto'] || '').includes('https')) ||
    Boolean(req && req.socket && req.socket.encrypted);
  const parts = [
    `${SESSION_COOKIE_NAME}=${clear ? '' : encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    clear ? 'Max-Age=0' : `Max-Age=${Math.floor(SESSION_TTL_MS / 1000)}`
  ];
  if (isSecure) parts.push('Secure');
  return parts.join('; ');
}

function readUsers(usersFile) {
  const data = readJsonFile(usersFile, []);
  return Array.isArray(data) ? data : [];
}

function writeUsers(usersFile, users) {
  writeJsonFile(usersFile, users);
}

function getAuthenticatedUser(req, usersFile, secret) {
  const cookies = parseCookies(req);
  let token = cookies[SESSION_COOKIE_NAME] || '';
  if (!token && req && req.headers && typeof req.headers.authorization === 'string') {
    const m = /^Bearer\s+(.+)$/i.exec(req.headers.authorization.trim());
    if (m) token = m[1];
  }
  const parsed = verifySessionToken(token, secret);
  if (!parsed) return null;
  const users = readUsers(usersFile);
  const found = users.find((u) => u.id === parsed.uid);
  return found ? sanitizeUser(found) : null;
}

function registerLocalUser(usersFile, { name, email, password }) {
  const cleanEmail = normalizeEmail(email);
  const cleanName = typeof name === 'string' && name.trim() ? name.trim().slice(0, 40) : cleanEmail.split('@')[0];
  if (!isValidEmail(cleanEmail)) {
    return { ok: false, status: 400, error: 'Email không hợp lệ.' };
  }
  if (typeof password !== 'string' || password.length < 6 || password.length > 128) {
    return { ok: false, status: 400, error: 'Mật khẩu phải từ 6 ký tự trở lên.' };
  }

  const users = readUsers(usersFile);
  if (users.some((u) => u.email === cleanEmail)) {
    return { ok: false, status: 409, error: 'Email này đã được đăng ký.' };
  }

  const user = {
    id: `usr_${crypto.randomUUID ? crypto.randomUUID().slice(0, 12) : crypto.randomBytes(6).toString('hex')}`,
    email: cleanEmail,
    name: cleanName,
    avatarUrl: '',
    provider: 'local',
    passwordHash: hashPassword(password),
    createdAt: new Date().toISOString()
  };
  users.push(user);
  writeUsers(usersFile, users);
  return { ok: true, user: sanitizeUser(user) };
}

function authenticateLocalUser(usersFile, { email, password }) {
  const cleanEmail = normalizeEmail(email);
  if (!cleanEmail || typeof password !== 'string' || !password) {
    return { ok: false, status: 400, error: 'Vui lòng nhập đầy đủ Email và Mật khẩu.' };
  }
  const users = readUsers(usersFile);
  const found = users.find((u) => u.email === cleanEmail);
  if (!found) {
    return { ok: false, status: 401, error: 'Email hoặc mật khẩu chưa đúng.' };
  }
  if (!found.passwordHash) {
    return { ok: false, status: 401, error: 'Tài khoản này đăng ký qua Google — hãy bấm nút Đăng nhập bằng Google.' };
  }
  if (!verifyPassword(password, found.passwordHash)) {
    return { ok: false, status: 401, error: 'Email hoặc mật khẩu chưa đúng.' };
  }
  return { ok: true, user: sanitizeUser(found) };
}

function defaultVerifyGoogleToken(idToken) {
  return new Promise((resolve, reject) => {
    const url = `https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(idToken)}`;
    https
      .get(url, (res) => {
        let body = '';
        res.on('data', (c) => {
          body += c;
          if (body.length > 65536) res.destroy();
        });
        res.on('end', () => {
          try {
            const parsed = JSON.parse(body || '{}');
            if (res.statusCode !== 200 || parsed.error_description || parsed.error) {
              return reject(new Error(parsed.error_description || parsed.error || 'Token Google không hợp lệ'));
            }
            resolve(parsed);
          } catch (err) {
            reject(err);
          }
        });
      })
      .on('error', reject);
  });
}

async function authenticateGoogleUser(usersFile, credential, clientId, verifierFn = null) {
  if (!clientId) {
    return { ok: false, status: 503, error: 'Server chưa cấu hình GOOGLE_CLIENT_ID.' };
  }
  if (!credential || typeof credential !== 'string') {
    return { ok: false, status: 400, error: 'Thiếu mã xác thực Google credential.' };
  }
  let info;
  try {
    const fn = typeof verifierFn === 'function' ? verifierFn : defaultVerifyGoogleToken;
    info = await fn(credential, clientId);
  } catch (err) {
    return { ok: false, status: 401, error: `Xác thực Google thất bại: ${err.message}` };
  }

  const email = normalizeEmail(info && info.email);
  const sub = info && info.sub ? String(info.sub) : '';
  const verified = info && (info.email_verified === true || info.email_verified === 'true');
  const audMatches = info && info.aud === clientId;
  const notExpired = !info.exp || Number(info.exp) * 1000 > Date.now();

  if (!email || !sub || !verified || !audMatches || !notExpired) {
    return { ok: false, status: 401, error: 'Token Google không hợp lệ hoặc không khớp ứng dụng.' };
  }

  const users = readUsers(usersFile);
  let user = users.find((u) => u.googleSub === sub || u.email === email);
  const gName = (info.name && String(info.name).trim()) || email.split('@')[0];
  const gAvatar = info.picture ? String(info.picture) : '';

  if (user) {
    user.googleSub = sub;
    if (!user.avatarUrl && gAvatar) user.avatarUrl = gAvatar;
    if (!user.name && gName) user.name = gName;
    if (user.provider === 'local') user.provider = 'google+local';
    writeUsers(usersFile, users);
  } else {
    user = {
      id: `usr_${crypto.randomUUID ? crypto.randomUUID().slice(0, 12) : crypto.randomBytes(6).toString('hex')}`,
      email,
      name: gName.slice(0, 40),
      avatarUrl: gAvatar,
      provider: 'google',
      googleSub: sub,
      createdAt: new Date().toISOString()
    };
    users.push(user);
    writeUsers(usersFile, users);
  }

  return { ok: true, user: sanitizeUser(user) };
}

module.exports = {
  SESSION_COOKIE_NAME,
  ensureSessionSecret,
  sanitizeUser,
  hashPassword,
  verifyPassword,
  signSessionToken,
  verifySessionToken,
  buildSessionCookieHeader,
  getAuthenticatedUser,
  registerLocalUser,
  authenticateLocalUser,
  authenticateGoogleUser,
  readJsonFile,
  writeJsonFile
};
