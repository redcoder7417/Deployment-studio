import { Router } from 'express';
import {
  getAuditLogHandler,
  getSecurityStatusHandler,
  recoverPasswordHandler,
  setupPasswordHandler,
  verifyPasswordHandler,
} from './security.controller.js';

const router = Router();

router.get('/status', getSecurityStatusHandler);
router.post('/password/setup', setupPasswordHandler);
router.post('/password/verify', verifyPasswordHandler);
router.post('/password/recover', recoverPasswordHandler);
router.get('/audit-log', getAuditLogHandler);

export default router;
