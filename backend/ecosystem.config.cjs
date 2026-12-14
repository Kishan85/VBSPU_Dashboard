const path = require('path');

/** Set by deploy workflow: vbspu-api-demo | vbspu-api-vbspuresult */
const appName = process.env.PM2_APP_NAME || 'vbspu-api';

module.exports = {
  apps: [
    {
      name: appName,
      script: 'src/server.js',
      // Folder that contains this file (works for any DEPLOY_PATH).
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
        // PORT comes from each host's backend/.env (5060 demo, 5061 vbspuresult).
        WARMUP_ON_START: 'off',
        WARMUP_DELAY_MS: '15000',
      },
      error_file: path.join(__dirname, 'logs', 'pm2-error.log'),
      out_file: path.join(__dirname, 'logs', 'pm2-out.log'),
      merge_logs: true,
    },
  ],
};
