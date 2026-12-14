const ApiError = require('../utils/ApiError');
const { userForToken } = require('../services/auth.service');

const MAX_TOKEN_LEN = 4096;

/** Lets a request through only with a valid "Authorization: Bearer <token>" header. */
const requireAuth = (req, res, next) => {
  const header = String(req.headers.authorization || '');
  const [scheme, token] = header.split(' ');
  if (scheme !== 'Bearer' || !token || token.length > MAX_TOKEN_LEN) {
    return next(new ApiError(401, 'Please log in'));
  }
  const user = userForToken(token);
  if (!user) {
    return next(new ApiError(401, 'Please log in'));
  }
  res.set('Cache-Control', 'no-store');
  req.user = user;
  next();
};

module.exports = requireAuth;
