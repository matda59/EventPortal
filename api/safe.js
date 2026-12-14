'use strict';

const crypto = require('crypto');

function safeEqual(a, b) {
  const ha = crypto.createHash('sha256').update(String(a ?? ''), 'utf8').digest();
  const hb = crypto.createHash('sha256').update(String(b ?? ''), 'utf8').digest();
  return crypto.timingSafeEqual(ha, hb);
}

function safeColor(value) {
  const s = String(value || '').trim();
  if (/^#(?:[0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/.test(s)) return s;
  if (/^rgba?\(\s*(?:\d{1,3}\s*,\s*){2}\d{1,3}(?:\s*,\s*(?:0|1|0?\.\d+))?\s*\)$/.test(s)) return s;
  return null;
}

function safePublicPath(value) {
  const s = String(value || '').trim();
  if (!s || s.length > 240) return null;
  if (/^[a-z][a-z0-9+.-]*:/i.test(s)) return null;
  if (s.startsWith('//') || s.includes('\\') || s.includes('\0')) return null;
  let decoded = s;
  try { decoded = decodeURIComponent(s); } catch { return null; }
  if (!decoded.startsWith('/images/') && !decoded.startsWith('/music/')) return null;
  if (decoded.includes('\\') || decoded.includes('\0') || /[\r\n<>"']/.test(decoded)) return null;
  const parts = decoded.split('/');
  if (parts[0] !== '' || parts.length < 3) return null;
  if (parts.slice(1).some((part) => part === '' || part === '.' || part === '..')) return null;
  return s;
}

function clientAddress(req) {
  if (process.env.TRUST_PROXY === '1') {
    return req.ip || req.socket?.remoteAddress || 'unknown';
  }
  return req.socket?.remoteAddress || 'unknown';
}

module.exports = {
  safeEqual,
  safeColor,
  safePublicPath,
  clientAddress,
};
