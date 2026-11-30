const http = require('http');
const https = require('https');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { ensureCert } = require('./cert-gen');
const auth = require('./auth');

const PORT = Number(process.env.PORT) || 3099;
const HOST = process.env.HOST || '0.0.0.0';
const HTTPS_PORT = Number(process.env.HTTPS_PORT) || 3443;
const IS_CLOUD = Boolean(
  process.env.RENDER ||
  process.env.KOYEB_SERVICE_ID ||
  process.env.RAILWAY_ENVIRONMENT ||
  process.env.FLY_APP_NAME ||
  process.env.CLOUD_MODE === '1'
);
const DISABLE_LOCAL_HTTPS = process.env.DISABLE_LOCAL_HTTPS === '1' || process.env.NODE_ENV === 'production' || IS_CLOUD;
const MAX_STORED_MATCHES = Number(process.env.MAX_STORED_MATCHES) || (IS_CLOUD ? 15 : 50);
const MAX_VIDEO_STORAGE_BYTES = (Number(process.env.MAX_VIDEO_STORAGE_MB) || (IS_CLOUD ? 320 : 2048)) * 1024 * 1024;
const PUBLIC_DIR = path.join(__dirname, 'public');
const DEFAULT_DATA_DIR = process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : path.join(__dirname, 'data');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.webm': 'video/webm',
  '.mp4': 'video/mp4',
  '.onnx': 'application/octet-stream',
  '.wasm': 'application/wasm'
};

function getLanIps() {
  const nets = os.networkInterfaces();
  const ips = [];
  for (const name of Object.keys(nets)) {
    for (const net of nets[name] || []) {
      if (net.family === 'IPv4' && !net.internal) {
        ips.push(net.address);
      }
    }
  }
  return ips;
}

function sendJson(res, status, data, extraHeaders = {}) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...extraHeaders
  });
  res.end(JSON.stringify(data));
}

function normalizeRoomId(raw) {
  if (typeof raw !== 'string') return '';
  return raw.trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 32);
}

function readJsonBody(req, maxBytes = 1e6) {
  return new Promise((resolve, reject) => {
    let body = '';
    req.on('data', (chunk) => {
      body += chunk;
      if (body.length > maxBytes) {
        req.destroy();
        reject(new Error('Body too large'));
      }
    });
    req.on('end', () => {
      try {
        resolve(JSON.parse(body || '{}'));
      } catch (err) {
        reject(err);
      }
    });
    req.on('error', reject);
  });
}

function createRequestHandler(options = {}) {
  const dataDir = options.dataDir ? path.resolve(options.dataDir) : DEFAULT_DATA_DIR;
  const videosDir = path.join(dataDir, 'videos');
  const matchesFile = path.join(dataDir, 'matches.json');
  const usersFile = path.join(dataDir, 'users.json');
  const videoOwnersFile = path.join(dataDir, 'video-owners.json');
  const sessionSecret = options.sessionSecret || auth.ensureSessionSecret(dataDir);
  const googleClientId =
    options.googleClientId !== undefined
      ? String(options.googleClientId || '').trim()
      : String(process.env.GOOGLE_CLIENT_ID || '').trim();
  const verifyGoogleToken = options.verifyGoogleToken || null;

  function ensureDataFile() {
    if (!fs.existsSync(dataDir)) fs.mkdirSync(dataDir, { recursive: true });
    if (!fs.existsSync(videosDir)) fs.mkdirSync(videosDir, { recursive: true });
    if (!fs.existsSync(matchesFile)) fs.writeFileSync(matchesFile, '[]', 'utf8');
  }

  function readMatches() {
    ensureDataFile();
    const list = auth.readJsonFile(matchesFile, []);
    return Array.isArray(list) ? list : [];
  }

  function writeMatches(list) {
    ensureDataFile();
    auth.writeJsonFile(matchesFile, list);
  }

  function readVideoOwners() {
    const map = auth.readJsonFile(videoOwnersFile, {});
    return map && typeof map === 'object' && !Array.isArray(map) ? map : {};
  }

  function writeVideoOwners(map) {
    ensureDataFile();
    auth.writeJsonFile(videoOwnersFile, map);
  }

  function deleteVideoFile(videoFilename) {
    if (!videoFilename) return;
    try {
      const safeVideo = path.basename(videoFilename);
      const videoFilePath = path.join(videosDir, safeVideo);
      if (videoFilePath.startsWith(videosDir) && fs.existsSync(videoFilePath)) {
        fs.unlinkSync(videoFilePath);
      }
      const owners = readVideoOwners();
      if (Object.prototype.hasOwnProperty.call(owners, safeVideo)) {
        delete owners[safeVideo];
        writeVideoOwners(owners);
      }
    } catch {}
  }

  function pruneOldMatchesAndVideos(matches) {
    ensureDataFile();
    const kept = matches.slice(0, MAX_STORED_MATCHES);
    const dropped = matches.slice(MAX_STORED_MATCHES);
    for (const old of dropped) {
      if (old && old.videoFilename) deleteVideoFile(old.videoFilename);
    }

    // Enforce total disk storage cap for videos so Cloud Free containers never hit ENOSPC
    try {
      const files = fs.readdirSync(videosDir).map((name) => {
        const full = path.join(videosDir, name);
        const st = fs.statSync(full);
        return { name, full, size: st.size, mtimeMs: st.mtimeMs };
      });
      let totalBytes = files.reduce((acc, f) => acc + f.size, 0);
      if (totalBytes > MAX_VIDEO_STORAGE_BYTES) {
        files.sort((a, b) => a.mtimeMs - b.mtimeMs);
        for (const f of files) {
          if (totalBytes <= MAX_VIDEO_STORAGE_BYTES) break;
          deleteVideoFile(f.name);
          totalBytes -= f.size;
        }
      }
    } catch {}
    return kept;
  }

  return async function handleRequest(req, res) {
    const fullUrl = new URL(req.url || '/', 'http://localhost');
    const urlPath = fullUrl.pathname;
    const reqRoom = normalizeRoomId(fullUrl.searchParams.get('room') || '');
    const currentUser = auth.getAuthenticatedUser(req, usersFile, sessionSecret);

    if (urlPath === '/api/health' && req.method === 'GET') {
      return sendJson(res, 200, { ok: true, time: new Date().toISOString() });
    }

    if (urlPath === '/api/server-info' && req.method === 'GET') {
      const ips = getLanIps();
      const localFp16Path = path.join(PUBLIC_DIR, 'models', 'tracknet3_fp16.onnx');
      const localOnnxPath = path.join(PUBLIC_DIR, 'models', 'tracknet3_fp32.onnx');
      return sendJson(res, 200, {
        port: PORT,
        httpsPort: HTTPS_PORT,
        isCloud: IS_CLOUD,
        googleClientId,
        googleAuthEnabled: Boolean(googleClientId),
        localModelAvailable: fs.existsSync(localFp16Path) || fs.existsSync(localOnnxPath),
        lanUrls: ips.map((ip) => `http://${ip}:${PORT}`),
        httpsUrls: DISABLE_LOCAL_HTTPS ? [] : ips.map((ip) => `https://${ip}:${HTTPS_PORT}`)
      });
    }

    // --- Authentication Routes ---
    if (urlPath === '/api/auth/me' && req.method === 'GET') {
      return sendJson(res, 200, { ok: true, user: currentUser });
    }

    if (urlPath === '/api/auth/register' && req.method === 'POST') {
      try {
        const payload = await readJsonBody(req);
        const result = auth.registerLocalUser(usersFile, payload || {});
        if (!result.ok) {
          return sendJson(res, result.status, { ok: false, error: result.error });
        }
        const token = auth.signSessionToken(result.user, sessionSecret);
        return sendJson(res, 201, { ok: true, user: result.user }, {
          'Set-Cookie': auth.buildSessionCookieHeader(req, token)
        });
      } catch (err) {
        return sendJson(res, 400, { ok: false, error: err.message });
      }
    }

    if (urlPath === '/api/auth/login' && req.method === 'POST') {
      try {
        const payload = await readJsonBody(req);
        const result = auth.authenticateLocalUser(usersFile, payload || {});
        if (!result.ok) {
          return sendJson(res, result.status, { ok: false, error: result.error });
        }
        const token = auth.signSessionToken(result.user, sessionSecret);
        return sendJson(res, 200, { ok: true, user: result.user }, {
          'Set-Cookie': auth.buildSessionCookieHeader(req, token)
        });
      } catch (err) {
        return sendJson(res, 400, { ok: false, error: err.message });
      }
    }

    if (urlPath === '/api/auth/google' && req.method === 'POST') {
      try {
        const payload = await readJsonBody(req);
        const result = await auth.authenticateGoogleUser(
          usersFile,
          payload && payload.credential,
          googleClientId,
          verifyGoogleToken
        );
        if (!result.ok) {
          return sendJson(res, result.status, { ok: false, error: result.error });
        }
        const token = auth.signSessionToken(result.user, sessionSecret);
        return sendJson(res, 200, { ok: true, user: result.user }, {
          'Set-Cookie': auth.buildSessionCookieHeader(req, token)
        });
      } catch (err) {
        return sendJson(res, 400, { ok: false, error: err.message });
      }
    }

    if (urlPath === '/api/auth/logout' && req.method === 'POST') {
      return sendJson(res, 200, { ok: true }, {
        'Set-Cookie': auth.buildSessionCookieHeader(req, '', true)
      });
    }

    // --- Protected Matches API (Strict Per-Account Ownership) ---
    if (urlPath === '/api/matches' && req.method === 'GET') {
      if (!currentUser) {
        return sendJson(res, 401, { ok: false, requiresAuth: true, error: 'Cần đăng nhập để xem video đã lưu.', matches: [] });
      }
      let matches = readMatches().filter((m) => m.ownerId === currentUser.id);
      if (reqRoom && reqRoom !== 'local') {
        matches = matches.filter((m) => !m.roomId || m.roomId === reqRoom);
      }
      return sendJson(res, 200, { ok: true, matches });
    }

    if (urlPath === '/api/matches' && req.method === 'POST') {
      if (!currentUser) {
        return sendJson(res, 401, { ok: false, requiresAuth: true, error: 'Vui lòng đăng nhập để lưu trận đấu.' });
      }
      try {
        const payload = await readJsonBody(req);
        const roomId = normalizeRoomId((payload && payload.roomId) || reqRoom || '');
        const matches = readMatches();
        const record = {
          id: `match_${Date.now()}`,
          savedAt: new Date().toISOString(),
          ...payload,
          ...(roomId ? { roomId } : {}),
          ownerId: currentUser.id,
          ownerName: currentUser.name,
          ownerEmail: currentUser.email
        };
        if (record.videoFilename) {
          const safeVideo = path.basename(record.videoFilename);
          const owners = readVideoOwners();
          owners[safeVideo] = currentUser.id;
          writeVideoOwners(owners);
        }
        matches.unshift(record);
        const pruned = pruneOldMatchesAndVideos(matches);
        writeMatches(pruned);
        return sendJson(res, 201, { ok: true, match: record });
      } catch (err) {
        return sendJson(res, 400, { ok: false, error: err.message });
      }
    }

    if (urlPath.startsWith('/api/matches/') && req.method === 'DELETE') {
      if (!currentUser) {
        return sendJson(res, 401, { ok: false, requiresAuth: true, error: 'Vui lòng đăng nhập.' });
      }
      const matchId = decodeURIComponent(urlPath.slice('/api/matches/'.length));
      const matches = readMatches();
      const idx = matches.findIndex((m) => m.id === matchId);
      if (idx < 0) {
        return sendJson(res, 404, { ok: false, error: 'Match not found' });
      }
      const target = matches[idx];
      if (!target || target.ownerId !== currentUser.id) {
        return sendJson(res, 403, { ok: false, error: 'Bạn không có quyền xóa trận đấu của tài khoản khác.' });
      }
      if (reqRoom && reqRoom !== 'local' && target.roomId && target.roomId !== reqRoom) {
        return sendJson(res, 403, { ok: false, error: 'Forbidden room mismatch' });
      }
      const [removed] = matches.splice(idx, 1);
      writeMatches(matches);
      if (removed && removed.videoFilename) {
        deleteVideoFile(removed.videoFilename);
      }
      return sendJson(res, 200, { ok: true, id: matchId });
    }

    // --- Protected Video Binary Upload & Range Streaming API ---
    if (urlPath === '/api/videos' && req.method === 'POST') {
      if (!currentUser) {
        req.resume();
        return sendJson(res, 401, { ok: false, requiresAuth: true, error: 'Vui lòng đăng nhập để upload video.' });
      }
      ensureDataFile();
      const rawExt = (req.headers['x-video-ext'] || 'webm').toLowerCase();
      const ext = rawExt === 'mp4' ? 'mp4' : 'webm';
      const filename = `match_${Date.now()}.${ext}`;
      const dest = path.join(videosDir, filename);
      const maxBytes = 150 * 1024 * 1024;
      const writeStream = fs.createWriteStream(dest);
      let totalBytes = 0;
      let aborted = false;

      const cleanupFile = () => {
        try {
          if (fs.existsSync(dest)) fs.unlinkSync(dest);
        } catch {}
      };

      req.on('data', (chunk) => {
        if (aborted) return;
        totalBytes += chunk.length;
        if (totalBytes > maxBytes) {
          aborted = true;
          writeStream.destroy();
          cleanupFile();
          if (!res.headersSent) {
            sendJson(res, 413, { ok: false, error: 'Video exceeds 150MB limit' });
          }
          req.destroy();
          return;
        }
        if (!writeStream.write(chunk)) {
          req.pause();
          writeStream.once('drain', () => {
            if (!aborted) req.resume();
          });
        }
      });

      req.on('aborted', () => {
        aborted = true;
        writeStream.destroy();
        cleanupFile();
      });

      req.on('end', () => {
        if (aborted) return;
        writeStream.end(() => {
          const owners = readVideoOwners();
          owners[filename] = currentUser.id;
          writeVideoOwners(owners);
          if (!res.headersSent) {
            sendJson(res, 201, {
              ok: true,
              filename,
              url: `/api/videos/${filename}`,
              bytes: totalBytes
            });
          }
        });
      });

      writeStream.on('error', (err) => {
        aborted = true;
        cleanupFile();
        if (!res.headersSent) {
          sendJson(res, 500, { ok: false, error: err.message });
        }
      });
      return;
    }

    if (urlPath.startsWith('/api/videos/') && req.method === 'GET') {
      if (!currentUser) {
        return sendJson(res, 401, { ok: false, requiresAuth: true, error: 'Vui lòng đăng nhập để xem video.' });
      }
      ensureDataFile();
      const safeName = path.basename(urlPath.slice('/api/videos/'.length));
      const fullVideoPath = path.join(videosDir, safeName);
      if (!fullVideoPath.startsWith(videosDir) || !fs.existsSync(fullVideoPath)) {
        res.writeHead(404);
        return res.end('Video not found');
      }

      const owners = readVideoOwners();
      let ownerId = owners[safeName];
      if (!ownerId) {
        const matched = readMatches().find((m) => m.videoFilename === safeName);
        if (matched && matched.ownerId) ownerId = matched.ownerId;
      }
      if (!ownerId || ownerId !== currentUser.id) {
        return sendJson(res, 403, { ok: false, error: 'Bạn không có quyền xem video của tài khoản khác.' });
      }

      const stat = fs.statSync(fullVideoPath);
      const total = stat.size;
      const ext = path.extname(safeName).toLowerCase();
      const query = req.url.split('?')[1] || '';
      const isDownload = query.includes('download=1');
      const contentType = MIME_TYPES[ext] || 'video/webm';

      const pipeSafely = (stream) => {
        const closeStream = () => {
          if (!stream.destroyed) stream.destroy();
        };
        res.on('close', closeStream);
        stream.on('error', () => {
          closeStream();
          if (!res.headersSent) {
            res.writeHead(500);
            res.end('Stream read error');
          } else {
            res.destroy();
          }
        });
        stream.pipe(res);
      };

      if (!isDownload && req.headers.range) {
        const m = /bytes=(\d+)-(\d*)/.exec(req.headers.range);
        if (m) {
          const start = Math.min(total - 1, Math.max(0, Number(m[1])));
          const end = m[2] ? Math.min(total - 1, Number(m[2])) : total - 1;
          res.writeHead(206, {
            'Content-Type': contentType,
            'Accept-Ranges': 'bytes',
            'Content-Range': `bytes ${start}-${end}/${total}`,
            'Content-Length': end - start + 1
          });
          pipeSafely(fs.createReadStream(fullVideoPath, { start, end }));
          return;
        }
      }

      const headers = {
        'Content-Type': contentType,
        'Accept-Ranges': 'bytes',
        'Content-Length': total
      };
      if (isDownload) {
        headers['Content-Disposition'] = `attachment; filename="${safeName}"`;
      }
      res.writeHead(200, headers);
      pipeSafely(fs.createReadStream(fullVideoPath));
      return;
    }

    // --- Static Files ---
    const relPath = urlPath === '/' ? 'index.html' : urlPath.replace(/^\/+/, '');
    const safePath = path.normalize(relPath).replace(/^(\.\.(\/|\\|$))+/, '');
    const fullPath = path.join(PUBLIC_DIR, safePath);

    if (!fullPath.startsWith(PUBLIC_DIR)) {
      res.writeHead(403);
      return res.end('Forbidden');
    }

    fs.stat(fullPath, (err, stat) => {
      if (err || !stat.isFile()) {
        res.writeHead(err && err.code === 'ENOENT' ? 404 : 500);
        return res.end(err && err.code === 'ENOENT' ? 'Not Found' : 'Server Error');
      }
      const ext = path.extname(fullPath).toLowerCase();
      let cacheControl = 'public, max-age=3600';
      if (ext === '.html' || ext === '.css' || ext === '.js' || ext === '.json' || ext === '.webmanifest') {
        cacheControl = 'no-cache';
      } else if (ext === '.onnx' || ext === '.wasm' || ext === '.svg') {
        cacheControl = 'public, max-age=604800';
      }

      res.writeHead(200, {
        'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
        'Content-Length': stat.size,
        'Cache-Control': cacheControl
      });
      const stream = fs.createReadStream(fullPath);
      res.on('close', () => {
        if (!stream.destroyed) stream.destroy();
      });
      stream.on('error', () => {
        if (!res.headersSent) {
          res.writeHead(500);
          res.end('Server Error');
        } else {
          res.destroy();
        }
      });
      stream.pipe(res);
    });
  };
}

function createServer(options = {}) {
  return http.createServer(createRequestHandler(options));
}

function createHttpsServer(options = {}) {
  const dataDir = options.dataDir ? path.resolve(options.dataDir) : DEFAULT_DATA_DIR;
  const certDir = path.join(dataDir, 'certs');
  const ips = getLanIps();
  const creds = ensureCert(certDir, ips);
  return https.createServer(creds, createRequestHandler(options));
}

if (require.main === module) {
  const server = createServer();
  let httpsServer = null;

  server.listen(PORT, HOST, () => {
    console.log(`HTTP Server:  http://${HOST === '0.0.0.0' ? 'localhost' : HOST}:${PORT}`);
    if (HOST === '0.0.0.0') {
      const ips = getLanIps();
      if (ips.length > 0) {
        console.log(`LAN HTTP:     ${ips.map((ip) => `http://${ip}:${PORT}`).join(' | ')}`);
      }
    }
  });

  if (!DISABLE_LOCAL_HTTPS) {
    try {
      httpsServer = createHttpsServer();
      httpsServer.listen(HTTPS_PORT, HOST, () => {
        console.log(`HTTPS Server: https://localhost:${HTTPS_PORT}`);
        const ips = getLanIps();
        if (ips.length > 0) {
          console.log(`Mo Camera tren Dien thoai (HTTPS): ${ips.map((ip) => `https://${ip}:${HTTPS_PORT}`).join(' | ')}`);
        }
      });
    } catch (err) {
      console.warn('Khong khoi dong duoc HTTPS:', err.message);
    }
  }

  const shutdown = () => {
    server.close(() => {
      if (httpsServer) {
        httpsServer.close(() => process.exit(0));
      } else {
        process.exit(0);
      }
    });
    setTimeout(() => process.exit(0), 4000).unref();
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

module.exports = { createServer, createHttpsServer };
