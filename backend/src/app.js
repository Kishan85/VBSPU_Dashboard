const express = require('express');
const cors = require('cors');
const config = require('./config');
const routes = require('./routes');
const notFound = require('./middleware/notFound');
const errorHandler = require('./middleware/errorHandler');
const { securityHeaders, apiLimiter } = require('./middleware/security');

const app = express();

app.disable('x-powered-by');

/** Behind nginx / IIS / reverse proxy: set TRUST_PROXY=1 (or hop count). */
if (config.trustProxy) {
  app.set('trust proxy', config.trustProxy);
}

app.use(securityHeaders);

/** Allow configured origins; optional LAN :4200 for campus / lab machines. */
const allowedOrigins = new Set(
  String(config.corsOrigin || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
);
allowedOrigins.add('http://localhost:4200');
allowedOrigins.add('http://127.0.0.1:4200');

const lanDevOrigin =
  /^http:\/\/(192\.168\.|10\.|172\.(1[6-9]|2\d|3[0-1])\.)[\d.]+:4200$/;

app.use(
  cors({
    origin: (origin, cb) => {
      if (!origin) return cb(null, true); // same-origin / curl / server-to-server
      if (allowedOrigins.has(origin)) return cb(null, true);
      if (config.allowLanCors && lanDevOrigin.test(origin)) return cb(null, true);
      return cb(null, false);
    },
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization'],
    maxAge: 600,
  })
);

app.use(express.json({ limit: config.bodyLimit }));
app.use(express.urlencoded({ extended: false, limit: config.bodyLimit }));

app.use('/api', apiLimiter, routes);

app.use(notFound);
app.use(errorHandler);

module.exports = app;
