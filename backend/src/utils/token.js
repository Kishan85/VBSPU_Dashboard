const crypto = require('crypto');

/*
 * Minimal signed session token: base64url(JSON payload) + "." + base64url(HMAC-SHA256).
 * The payload carries the user's email and an expiry time (ms since epoch).
 */
const encode = (value) => Buffer.from(value).toString('base64url');
const sign = (data, secret) => crypto.createHmac('sha256', secret).update(data).digest('base64url');

const createToken = (payload, secret) => {
  const body = encode(JSON.stringify(payload));
  return `${body}.${sign(body, secret)}`;
};

/** The payload of a valid, unexpired token; otherwise null. */
const readToken = (token, secret) => {
  const raw = String(token || '');
  if (!raw || raw.length > 4096) {
    return null;
  }
  const parts = raw.split('.');
  if (parts.length !== 2) {
    return null;
  }
  const [body, signature] = parts;
  if (!body || !signature) {
    return null;
  }
  const expected = Buffer.from(sign(body, secret));
  const actual = Buffer.from(signature);
  if (expected.length !== actual.length || !crypto.timingSafeEqual(expected, actual)) {
    return null;
  }
  try {
    const payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    if (!payload || typeof payload.email !== 'string' || typeof payload.exp !== 'number') {
      return null;
    }
    if (payload.email.length > 254 || payload.exp <= Date.now()) {
      return null;
    }
    return payload;
  } catch {
    return null;
  }
};

module.exports = { createToken, readToken };
