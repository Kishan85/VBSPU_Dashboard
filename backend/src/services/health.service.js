const config = require('../config');

const getHealth = () => {
  const payload = {
    status: 'ok',
    timestamp: new Date().toISOString(),
  };
  // Avoid leaking runtime details in production health checks.
  if (config.env !== 'production') {
    payload.environment = config.env;
    payload.uptime = process.uptime();
  }
  return payload;
};

module.exports = { getHealth };
