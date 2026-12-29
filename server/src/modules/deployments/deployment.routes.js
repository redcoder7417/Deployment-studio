import { Router } from 'express';
import {
  cancelDeploymentHandler,
  getAnalyticsHandler,
  getDeploymentHandler,
  listDeploymentsHandler,
  quickDeployHandler,
  startDeploymentHandler,
  syncDeploymentStatusHandler,
} from './deployment.controller.js';

const router = Router();

router.get('/analytics', getAnalyticsHandler);
router.post('/', startDeploymentHandler);
router.get('/', listDeploymentsHandler);
router.get('/:jobId', getDeploymentHandler);
router.post('/:jobId/quick-deploy', quickDeployHandler);
router.post('/:jobId/refresh', syncDeploymentStatusHandler);
router.post('/:jobId/cancel', cancelDeploymentHandler);

export default router;
