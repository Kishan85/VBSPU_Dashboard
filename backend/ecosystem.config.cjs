const path = require('path');

/** Set by deploy workflow: vbspu-api-demo | vbspu-api-vbspuresult */
const appName = process.env.PM2_APP_NAME || 'vbspu-api';
/** Demo → 5060, university host → 5061 (must match nginx proxy_pass). */
const listenPort = appName === 'vbspu-api-vbspuresult' ? 5061 : 5060;

module.exports = {
  apps: [
    {
      name: appName,
      script: 'src/server.js',
      cwd: __dirname,
      exec_mode: 'fork',
      instances: 1,
      autorestart: true,
      watch: false,
      max_memory_restart: '500M',
      min_uptime: '30s',
      max_restarts: 15,
      exp_backoff_restart_delay: 2000,
      kill_timeout: 10000,
      env: {
        NODE_ENV: 'production',
        // Force listen port per host (dotenv will not override existing PORT).
        PORT: String(listenPort),
        WARMUP_ON_START: 'off',
        WARMUP_DELAY_MS: '15000',
      },
      error_file: path.join(__dirname, 'logs', 'pm2-error.log'),
      out_file: path.join(__dirname, 'logs', 'pm2-out.log'),
      merge_logs: true,
    },
  ],
};
