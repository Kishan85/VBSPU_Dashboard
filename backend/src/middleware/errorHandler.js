const config = require('../config');

// eslint-disable-next-line no-unused-vars
const errorHandler = (err, req, res, next) => {
  const statusCode = Number(err.statusCode) || 500;
  if (statusCode >= 500) {
    console.error(err);
  }

  res.set('Cache-Control', 'no-store');
  res.status(statusCode).json({
    status: 'error',
    message:
      statusCode >= 500 && config.env === 'production'
        ? 'Internal server error'
        : String(err.message || 'Request failed'),
  });
};

module.exports = errorHandler;
