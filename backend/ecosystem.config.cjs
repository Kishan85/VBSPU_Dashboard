module.exports = {
  apps: [
    {
      name: 'vbspu-api',
      script: 'src/server.js',
      cwd: '/var/www/html/dashboard.vbspuresult.org.in/backend',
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
    },
  ],
};
