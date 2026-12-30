import { Router } from 'express';
import { isOAuthConfigured } from '../config/env.js';
import organizationRoutes from './organizationRoutes.js';
import {
  checkMetadataAvailabilityHandler,
  getMetadataCatalogHandler,
} from '../modules/metadata/metadata.controller.js';
import comparisonRoutes from '../modules/comparison/comparison.routes.js';
import packageRoutes from '../modules/packages/package.routes.js';
import dependencyRoutes from '../modules/dependencies/dependency.routes.js';
import riskRoutes from '../modules/risk/risk.routes.js';
import deploymentRoutes from '../modules/deployments/deployment.routes.js';
import trackerRoutes from '../modules/tracker/tracker.routes.js';
import settingsRoutes from '../modules/settings/settings.routes.js';
import securityRoutes from '../modules/security/security.routes.js';
import archiveRoutes from '../modules/archive/archive.routes.js';
import aiRoutes from '../modules/ai/ai.routes.js';
import { cancelOperation, listActiveOperations } from '../utils/operationRegistry.js';

const router = Router();

router.get('/health', (req, res) => {
  res.json({
    success: true,
    service: 'deploy-studio-server',
    status: 'ok',
    oauthConfigured: isOAuthConfigured(),
    timestamp: new Date().toISOString(),
  });
});

router.get('/operations', (_req, res) => {
  res.json({
    success: true,
    data: listActiveOperations(),
  });
});

router.post('/operations/:operationId/cancel', (req, res) => {
  const cancelled = cancelOperation(
    req.params.operationId,
    req.body?.reason || 'Process terminated by user.'
  );
  res.json({
    success: true,
    data: {
      operationId: req.params.operationId,
      cancelled,
    },
  });
});

router.use('/organizations', organizationRoutes);
router.get('/metadata/catalog', getMetadataCatalogHandler);
router.post('/metadata/availability', checkMetadataAvailabilityHandler);
router.use('/comparisons', comparisonRoutes);
router.use('/packages', packageRoutes);
router.use('/dependencies', dependencyRoutes);
router.use('/risk', riskRoutes);
router.use('/deployments', deploymentRoutes);
router.use('/tracker', trackerRoutes);
router.use('/settings', settingsRoutes);
router.use('/security', securityRoutes);
router.use('/archives', archiveRoutes);
router.use('/ai', aiRoutes);

export default router;
