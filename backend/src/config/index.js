require('dotenv').config({ quiet: true });

module.exports = {
  env: process.env.NODE_ENV || 'development',
  port: Number(process.env.PORT) || 5000,
  corsOrigin: process.env.CORS_ORIGIN || 'http://localhost:4200',
  /** Allow http://192.168.x.x:4200 etc. Default on in development only. */
  allowLanCors: parseBool(process.env.ALLOW_LAN_CORS, (process.env.NODE_ENV || 'development') !== 'production'),
  /** Express trust proxy hops (0 = off). Use 1 behind a single reverse proxy. */
  trustProxy: parseTrustProxy(process.env.TRUST_PROXY),
  /** Max JSON / form body size for API requests. */
  bodyLimit: process.env.BODY_LIMIT || '64kb',
  db: {
    server: process.env.DB_HOST,
    port: Number(process.env.DB_PORT) || 1433,
    database: process.env.DB_NAME,
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    encrypt: process.env.DB_ENCRYPT === 'true',
  },
  /** Second SQL Server (PU_2027) with course-wise nominal rolls, marks and results. */
  db2: {
    server: process.env.DB2_HOST,
    port: Number(process.env.DB2_PORT) || 1433,
    database: process.env.DB2_NAME,
    user: process.env.DB2_USER,
    password: process.env.DB2_PASSWORD,
    encrypt: process.env.DB2_ENCRYPT === 'true',
  },
  /** Remuneration summary / approval (same host as DB2, database PU_2027). */
  db3: {
    server: process.env.DB3_HOST || process.env.DB2_HOST,
    port: Number(process.env.DB3_PORT || process.env.DB2_PORT) || 1433,
    database: process.env.DB3_NAME || 'PU_2027',
    user: process.env.DB3_USER || process.env.DB2_USER,
    password: process.env.DB3_PASSWORD || process.env.DB2_PASSWORD,
    encrypt: (process.env.DB3_ENCRYPT || process.env.DB2_ENCRYPT) === 'true',
  },
  /** How long dashboard aggregates are reused before querying the database again. */
  dashboardCacheMs: Number(process.env.DASHBOARD_CACHE_SECONDS || 1800) * 1000,
  /**
   * Startup warm-up for heavy dashboard queries.
   * off (production default) | core | all
   * Set WARMUP_ON_START=core|all|off — true/1 → core, false/0 → off.
   */
  warmupOnStart: parseWarmup(process.env.WARMUP_ON_START, process.env.NODE_ENV),
  /** Delay before warm-up so listen / health checks succeed first. */
  warmupDelayMs: Number(process.env.WARMUP_DELAY_MS || 15000),
  /** Public origin for `~/Content/...` evaluator uploads (photo, sign, aadhar, …). */
  evaluatorFileBaseUrl: (process.env.EVALUATOR_FILE_BASE_URL || 'https://vbspuresult.org.in').replace(/\/$/, ''),
  auth: {
    /** "email:scrypt:salt:hash" entries separated by commas (see `npm run add-user`). */
    users: parseUsers(process.env.AUTH_USERS),
    /** Secret that signs login tokens; changing it signs everyone out. */
    secret: process.env.AUTH_SECRET,
    tokenTtlMs: Number(process.env.AUTH_TOKEN_HOURS || 8) * 60 * 60 * 1000,
  },
};

function parseUsers(value) {
  return String(value || '')
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean)
    .map((entry) => {
      const at = entry.indexOf(':');
      return { email: entry.slice(0, at).trim().toLowerCase(), passwordHash: entry.slice(at + 1).trim() };
    })
    .filter((u) => u.email && u.passwordHash);
}

function parseWarmup(value, nodeEnv) {
  const raw = String(value ?? '').trim().toLowerCase();
  if (raw === 'all') return 'all';
  if (raw === 'core' || raw === 'true' || raw === '1' || raw === 'yes') return 'core';
  if (raw === 'off' || raw === 'false' || raw === '0' || raw === 'no') return 'off';
  // Production must not hammer SQL on every PM2 restart.
  return String(nodeEnv || '').toLowerCase() === 'production' ? 'off' : 'core';
}

function parseBool(value, fallback) {
  if (value === undefined || value === null || String(value).trim() === '') return fallback;
  const raw = String(value).trim().toLowerCase();
  if (raw === 'true' || raw === '1' || raw === 'yes' || raw === 'on') return true;
  if (raw === 'false' || raw === '0' || raw === 'no' || raw === 'off') return false;
  return fallback;
}

function parseTrustProxy(value) {
  if (value === undefined || value === null || String(value).trim() === '') return false;
  const raw = String(value).trim().toLowerCase();
  if (raw === 'true' || raw === 'yes' || raw === 'on') return 1;
  if (raw === 'false' || raw === 'no' || raw === 'off' || raw === '0') return false;
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? n : false;
}
