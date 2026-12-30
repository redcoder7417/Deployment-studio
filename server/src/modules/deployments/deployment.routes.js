import { Router } from 'express';
import {
  cancelDeploymentHandler,
  checkValidationStatusHandler,
  detectTestClassesHandler,
  getAnalyticsHandler,
  getBackupInfoHandler,
  getDeploymentHandler,
  listDeploymentsHandler,
  previewDestructiveHandler,
  quickDeployHandler,
  rollbackDeploymentHandler,
  startDeploymentHandler,
  syncDeploymentStatusHandler,
} from './deployment.controller.js';

const router = Router();

router.get('/analytics', getAnalyticsHandler);
router.post('/detect-tests', detectTestClassesHandler);
router.post('/validation-status', checkValidationStatusHandler);
router.post('/destructive-preview', previewDestructiveHandler);
router.post('/', startDeploymentHandler);
router.get('/', listDeploymentsHandler);
router.get('/:jobId', getDeploymentHandler);
router.get('/:jobId/backup', getBackupInfoHandler);
router.post('/:jobId/quick-deploy', quickDeployHandler);
router.post('/:jobId/rollback', rollbackDeploymentHandler);
router.post('/:jobId/refresh', syncDeploymentStatusHandler);
router.post('/:jobId/cancel', cancelDeploymentHandler);

export default router;
