const path = require('path');

module.exports = {
  apps: [
    {
      name: 'vbspu-api',
      script: 'src/server.js',
      // Always the folder that contains this file (works for any DEPLOY_PATH).
      cwd: __dirname,
      exec_mode: 'fork',
      instances: 1,
      autorestart: true,
      watch: false,
      max_memory_restart: '500M',
      // Stop crash→restart→warm-up loops from pegging a vCPU at 100%.
      min_uptime: '30s',
      max_restarts: 15,
      exp_backoff_restart_delay: 2000,
      kill_timeout: 10000,
      env: {
        NODE_ENV: 'production',
        PORT: 5060,
        // Heavy dashboard SELECTs load on first request / from .cache — not on every start.
        WARMUP_ON_START: 'off',
        WARMUP_DELAY_MS: '15000',
      },
      error_file: path.join(__dirname, 'logs', 'pm2-error.log'),
      out_file: path.join(__dirname, 'logs', 'pm2-out.log'),
      merge_logs: true,
    },
  ],
};
