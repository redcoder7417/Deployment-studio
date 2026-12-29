import { Router } from 'express';
import {
  connectWithAccessToken,
  connectWithSfdxUrl,
  disconnectOrganization,
  getAllOrganizations,
  getOrganizationById,
  handleOAuthCallback,
  initOAuthConnection,
  refreshOrganizationToken,
  removeOrganization,
  testOrganizationConnection,
  updateOrganization,
} from '../controllers/organizationController.js';
import metadataRoutes from '../modules/metadata/metadata.routes.js';

const router = Router();

// OAuth 2.0 Web Server Flow
router.post('/oauth/init', initOAuthConnection);
router.get('/oauth/callback', handleOAuthCallback);

// Direct Token & SFDX Auth URL connections
router.post('/connect-token', connectWithAccessToken);
router.post('/connect-sfdx', connectWithSfdxUrl);

// Organization CRUD & lifecycle operations
router.get('/', getAllOrganizations);
router.get('/:id', getOrganizationById);
router.patch('/:id', updateOrganization);
router.delete('/:id', removeOrganization);
router.post('/:id/test', testOrganizationConnection);
router.post('/:id/refresh', refreshOrganizationToken);
router.post('/:id/disconnect', disconnectOrganization);

// Live Salesforce Metadata Explorer routes
router.use('/:orgId/metadata', metadataRoutes);

export default router;
