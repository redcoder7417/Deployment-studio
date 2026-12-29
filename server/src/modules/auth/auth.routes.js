import { Router } from 'express';
import { loginAppUser } from '../../services/adminAuthClient.js';
import { AppError } from '../../utils/AppError.js';

const router = Router();

router.post('/login', async (req, res, next) => {
  try {
    const { username, password } = req.body || {};
    if (!username || !password) {
      throw new AppError(
        'Username and password are required.',
        400,
        'VALIDATION_ERROR'
      );
    }
    const result = await loginAppUser(username, password);
    res.json({
      success: true,
      data: {
        user: result.user,
        token: result.token,
      },
    });
  } catch (error) {
    next(error);
  }
});

router.get('/me', (req, res) => {
  res.json({
    success: true,
    data: {
      user: req.user,
    },
  });
});

router.post('/logout', (_req, res) => {
  res.json({
    success: true,
    data: { loggedOut: true },
  });
});

export default router;
