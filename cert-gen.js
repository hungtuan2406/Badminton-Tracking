const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

function derLen(len) {
  if (len < 0x80) return Buffer.from([len]);
  const bytes = [];
  let tmp = len;
  while (tmp > 0) {
    bytes.unshift(tmp & 0xff);
    tmp >>= 8;
  }
  return Buffer.from([0x80 | bytes.length, ...bytes]);
}

function derWrap(tag, buf) {
  return Buffer.concat([Buffer.from([tag]), derLen(buf.length), buf]);
}

function derSeq(items) {
  return derWrap(0x30, Buffer.concat(items));
}

function derSet(items) {
  return derWrap(0x31, Buffer.concat(items));
}

function derInt(bufOrNum) {
  let b = Buffer.isBuffer(bufOrNum) ? bufOrNum : Buffer.from([bufOrNum]);
  if (b[0] & 0x80) b = Buffer.concat([Buffer.from([0x00]), b]);
  return derWrap(0x02, b);
}

function derOid(oidStr) {
  const parts = oidStr.split('.').map(Number);
  const out = [40 * parts[0] + parts[1]];
  for (let i = 2; i < parts.length; i++) {
    let val = parts[i];
    const enc = [val & 0x7f];
    val >>= 7;
    while (val > 0) {
      enc.unshift((val & 0x7f) | 0x80);
      val >>= 7;
    }
    out.push(...enc);
  }
  return derWrap(0x06, Buffer.from(out));
}

function derUtf8(str) {
  return derWrap(0x0c, Buffer.from(str, 'utf8'));
}

function derBitString(buf) {
  return derWrap(0x03, Buffer.concat([Buffer.from([0x00]), buf]));
}

function derUtcTime(date) {
  const pad = (n) => String(n).padStart(2, '0');
  const yy = String(date.getUTCFullYear()).slice(-2);
  const s = `${yy}${pad(date.getUTCMonth() + 1)}${pad(date.getUTCDate())}${pad(date.getUTCHours())}${pad(date.getUTCMinutes())}${pad(date.getUTCSeconds())}Z`;
  return derWrap(0x17, Buffer.from(s, 'ascii'));
}

function buildSanExtension(ips = []) {
  const names = [
    derWrap(0x82, Buffer.from('localhost', 'ascii')) // dNSName
  ];
  const ipList = ['127.0.0.1', ...ips];
  for (const ip of ipList) {
    const octets = ip.split('.').map(Number);
    if (octets.length === 4 && octets.every((n) => n >= 0 && n <= 255)) {
      names.push(derWrap(0x87, Buffer.from(octets))); // iPAddress
    }
  }
  const sanSeq = derSeq(names);
  return derSeq([derOid('2.5.29.17'), derWrap(0x04, sanSeq)]);
}

function generateSelfSignedCert(certDir, lanIps = []) {
  const keyPath = path.join(certDir, 'localhost-key.pem');
  const certPath = path.join(certDir, 'localhost-cert.pem');

  const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'der' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' }
  });

  const serial = crypto.randomBytes(8);
  serial[0] &= 0x7f;

  const sha256WithRsa = derSeq([derOid('1.2.840.113549.1.1.11'), derWrap(0x05, Buffer.alloc(0))]);
  const cnName = derSeq([derSet([derSeq([derOid('2.5.4.3'), derUtf8('Badminton Vision Local')])])]);

  const now = new Date();
  const later = new Date(now.getTime() + 365 * 24 * 3600 * 1000);
  const validity = derSeq([derUtcTime(now), derUtcTime(later)]);

  const extensions = derWrap(0xa3, derSeq([buildSanExtension(lanIps)]));

  const tbs = derSeq([
    derWrap(0xa0, derInt(2)), // v3
    derInt(serial),
    sha256WithRsa,
    cnName,
    validity,
    cnName,
    publicKey,
    extensions
  ]);

  const signer = crypto.createSign('SHA256');
  signer.update(tbs);
  const sig = signer.sign(privateKey);

  const certDer = derSeq([tbs, sha256WithRsa, derBitString(sig)]);
  const b64 = certDer.toString('base64').match(/.{1,64}/g).join('\n');
  const certPem = `-----BEGIN CERTIFICATE-----\n${b64}\n-----END CERTIFICATE-----\n`;

  fs.mkdirSync(certDir, { recursive: true });
  fs.writeFileSync(keyPath, privateKey, 'utf8');
  fs.writeFileSync(certPath, certPem, 'utf8');

  return { key: privateKey, cert: certPem };
}

function ensureCert(certDir, lanIps = []) {
  const keyPath = path.join(certDir, 'localhost-key.pem');
  const certPath = path.join(certDir, 'localhost-cert.pem');
  if (fs.existsSync(keyPath) && fs.existsSync(certPath)) {
    return {
      key: fs.readFileSync(keyPath, 'utf8'),
      cert: fs.readFileSync(certPath, 'utf8')
    };
  }
  return generateSelfSignedCert(certDir, lanIps);
}

module.exports = { generateSelfSignedCert, ensureCert };
