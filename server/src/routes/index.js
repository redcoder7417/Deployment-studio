import { Router } from 'express';
import env, { isOAuthConfigured } from '../config/env.js';
import { requireAuth } from '../middleware/requireAuth.js';
import authRoutes from '../modules/auth/auth.routes.js';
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
import aiRoutes from '../modules/ai/ai.routes.js';

const router = Router();

router.get('/health', (req, res) => {
  res.json({
    success: true,
    service: 'deploy-studio-server',
    status: 'ok',
    authRequired: env.authRequired,
    oauthConfigured: isOAuthConfigured(),
    timestamp: new Date().toISOString(),
  });
});

router.use(requireAuth);
router.use('/auth', authRoutes);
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
router.use('/ai', aiRoutes);

export default router;
