import env from '../config/env.js';
import { verifyUserToken } from '../services/adminAuthClient.js';
import { AppError } from '../utils/AppError.js';

const PUBLIC_PATHS = new Set([
  '/health',
  '/auth/login',
  '/auth/logout',
  '/organizations/oauth/callback',
]);

export async function requireAuth(req, _res, next) {
  try {
    if (PUBLIC_PATHS.has(req.path)) {
      return next();
    }

    if (!env.authRequired) {
      req.user = {
        userId: 'local-user',
        username: 'local',
        fullName: 'Local Workspace',
        role: 'user',
        isLocalStandalone: true,
      };
      return next();
    }

    const authHeader = req.headers.authorization || '';
    if (!authHeader.startsWith('Bearer ')) {
      throw new AppError(
        'Authentication required. Please sign in with an authorized account.',
        401,
        'UNAUTHORIZED'
      );
    }

    const token = authHeader.slice(7).trim();
    if (!token) {
      throw new AppError('Missing authorization token.', 401, 'UNAUTHORIZED');
    }

    const user = await verifyUserToken(token);
    if (!user) {
      throw new AppError(
        'Session expired or account is unauthorized.',
        401,
        'UNAUTHORIZED'
      );
    }

    req.user = user;
    return next();
  } catch (err) {
    return next(err);
  }
}
