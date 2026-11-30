const http = require('http');
const https = require('https');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { ensureCert } = require('./cert-gen');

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
const DATA_DIR = process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : path.join(__dirname, 'data');
const VIDEOS_DIR = path.join(DATA_DIR, 'videos');
const CERT_DIR = path.join(DATA_DIR, 'certs');
const MATCHES_FILE = path.join(DATA_DIR, 'matches.json');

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

function ensureDataFile() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  if (!fs.existsSync(VIDEOS_DIR)) {
    fs.mkdirSync(VIDEOS_DIR, { recursive: true });
  }
  if (!fs.existsSync(MATCHES_FILE)) {
    fs.writeFileSync(MATCHES_FILE, '[]', 'utf8');
  }
}

function readMatches() {
  ensureDataFile();
  try {
    const raw = fs.readFileSync(MATCHES_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeMatches(list) {
  ensureDataFile();
  fs.writeFileSync(MATCHES_FILE, JSON.stringify(list, null, 2), 'utf8');
}

function normalizeRoomId(raw) {
  if (typeof raw !== 'string') return '';
  return raw.trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 32);
}

function deleteVideoFile(videoFilename) {
  if (!videoFilename) return;
  try {
    const safeVideo = path.basename(videoFilename);
    const videoFilePath = path.join(VIDEOS_DIR, safeVideo);
    if (videoFilePath.startsWith(VIDEOS_DIR) && fs.existsSync(videoFilePath)) {
      fs.unlinkSync(videoFilePath);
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
    const files = fs.readdirSync(VIDEOS_DIR).map((name) => {
      const full = path.join(VIDEOS_DIR, name);
      const st = fs.statSync(full);
      return { name, full, size: st.size, mtimeMs: st.mtimeMs };
    });
    let totalBytes = files.reduce((acc, f) => acc + f.size, 0);
    if (totalBytes > MAX_VIDEO_STORAGE_BYTES) {
      files.sort((a, b) => a.mtimeMs - b.mtimeMs);
      for (const f of files) {
        if (totalBytes <= MAX_VIDEO_STORAGE_BYTES) break;
        try {
          fs.unlinkSync(f.full);
          totalBytes -= f.size;
        } catch {}
      }
    }
  } catch {}
  return kept;
}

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

function sendJson(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(data));
}

function handleRequest(req, res) {
  const fullUrl = new URL(req.url || '/', 'http://localhost');
  const urlPath = fullUrl.pathname;
  const reqRoom = normalizeRoomId(fullUrl.searchParams.get('room') || '');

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
      localModelAvailable: fs.existsSync(localFp16Path) || fs.existsSync(localOnnxPath),
      lanUrls: ips.map((ip) => `http://${ip}:${PORT}`),
      httpsUrls: DISABLE_LOCAL_HTTPS ? [] : ips.map((ip) => `https://${ip}:${HTTPS_PORT}`)
    });
  }

  if (urlPath === '/api/matches' && req.method === 'GET') {
    let matches = readMatches();
    if (reqRoom) {
      matches =
        reqRoom === 'local'
          ? matches.filter((m) => !m.roomId || m.roomId === 'local')
          : matches.filter((m) => m.roomId === reqRoom);
    }
    return sendJson(res, 200, { matches });
  }

  if (urlPath === '/api/matches' && req.method === 'POST') {
    let body = '';
    req.on('data', (chunk) => {
      body += chunk;
      if (body.length > 1e6) req.destroy();
    });
    req.on('end', () => {
      try {
        const payload = JSON.parse(body || '{}');
        const roomId = normalizeRoomId(payload.roomId || reqRoom || '');
        const matches = readMatches();
        const record = {
          id: `match_${Date.now()}`,
          savedAt: new Date().toISOString(),
          ...payload,
          ...(roomId ? { roomId } : {})
        };
        matches.unshift(record);
        const pruned = pruneOldMatchesAndVideos(matches);
        writeMatches(pruned);
        return sendJson(res, 201, { ok: true, match: record });
      } catch (err) {
        return sendJson(res, 400, { ok: false, error: err.message });
      }
    });
    return;
  }

  if (urlPath.startsWith('/api/matches/') && req.method === 'DELETE') {
    const matchId = decodeURIComponent(urlPath.slice('/api/matches/'.length));
    const matches = readMatches();
    const idx = matches.findIndex((m) => m.id === matchId);
    if (idx < 0) {
      return sendJson(res, 404, { ok: false, error: 'Match not found' });
    }
    const target = matches[idx];
    if (reqRoom && reqRoom !== 'local' && target && target.roomId && target.roomId !== reqRoom) {
      return sendJson(res, 403, { ok: false, error: 'Forbidden room mismatch' });
    }
    const [removed] = matches.splice(idx, 1);
    writeMatches(matches);
    if (removed && removed.videoFilename) {
      deleteVideoFile(removed.videoFilename);
    }
    return sendJson(res, 200, { ok: true, id: matchId });
  }

  // Upload recorded match video binary to disk via streaming (low RAM footprint)
  if (urlPath === '/api/videos' && req.method === 'POST') {
    ensureDataFile();
    const rawExt = (req.headers['x-video-ext'] || 'webm').toLowerCase();
    const ext = rawExt === 'mp4' ? 'mp4' : 'webm';
    const filename = `match_${Date.now()}.${ext}`;
    const dest = path.join(VIDEOS_DIR, filename);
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

  // Serve or download saved match video (supports HTTP 206 byte-range seeking/scrubbing)
  if (urlPath.startsWith('/api/videos/') && req.method === 'GET') {
    ensureDataFile();
    const safeName = path.basename(urlPath.slice('/api/videos/'.length));
    const fullVideoPath = path.join(VIDEOS_DIR, safeName);
    if (!fullVideoPath.startsWith(VIDEOS_DIR) || !fs.existsSync(fullVideoPath)) {
      res.writeHead(404);
      return res.end('Video not found');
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
    const baseName = path.basename(fullPath);
    let cacheControl = 'public, max-age=3600';
    if (ext === '.html' || baseName === 'sw.js') {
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
}

function createServer() {
  return http.createServer(handleRequest);
}

function createHttpsServer() {
  const ips = getLanIps();
  const creds = ensureCert(CERT_DIR, ips);
  return https.createServer(creds, handleRequest);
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
