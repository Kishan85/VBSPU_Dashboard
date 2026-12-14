const helmet = require('helmet');
const { rateLimit, ipKeyGenerator } = require('express-rate-limit');

/** Client key for rate limits (IPv4/IPv6 safe; honours TRUST_PROXY / X-Forwarded-For). */
const clientKey = (req) => {
  const forwarded = req.headers['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.trim()) {
    const first = forwarded.split(',')[0].trim();
    if (first) return ipKeyGenerator(first);
  }
  return ipKeyGenerator(req.ip || req.socket?.remoteAddress || '127.0.0.1');
};

/** Baseline HTTP security headers for the API. */
const securityHeaders = helmet({
  contentSecurityPolicy: false, // JSON API — CSP belongs on the SPA
  crossOriginEmbedderPolicy: false,
  crossOriginResourcePolicy: { policy: 'same-site' },
  referrerPolicy: { policy: 'no-referrer' },
  hsts: process.env.NODE_ENV === 'production' ? { maxAge: 15552000, includeSubDomains: true } : false,
});

/** Soft ceiling on authenticated dashboard traffic per IP. */
const apiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: Number(process.env.RATE_LIMIT_API || 600),
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: clientKey,
  message: { status: 'error', message: 'Too many requests. Please try again later.' },
});

/** Stricter limit on login to slow credential stuffing. */
const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: Number(process.env.RATE_LIMIT_LOGIN || 20),
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: clientKey,
  message: { status: 'error', message: 'Too many login attempts. Please try again in 15 minutes.' },
});

module.exports = { securityHeaders, apiLimiter, loginLimiter, clientKey };
