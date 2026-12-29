import { Router } from 'express';
import {
  buildFromComparisonHandler,
  buildManifestHandler,
  createPackageHandler,
  deletePackageHandler,
  exportPackageHandler,
  getPackageConfigHandler,
  getPackageHandler,
  importPackageHandler,
  listPackageVersionsHandler,
  listPackagesHandler,
  restorePackageVersionHandler,
  updatePackageHandler,
  validatePackageHandler,
} from './package.controller.js';

const router = Router();

// Static utility endpoints
router.get('/config', getPackageConfigHandler);
router.post('/manifest', buildManifestHandler);
router.post('/from-comparison', buildFromComparisonHandler);
router.post('/import', importPackageHandler);
router.post('/validate', validatePackageHandler);

// Saved package CRUD, versioning & export
router.get('/', listPackagesHandler);
router.post('/', createPackageHandler);
router.get('/:packageId', getPackageHandler);
router.put('/:packageId', updatePackageHandler);
router.delete('/:packageId', deletePackageHandler);
router.get('/:packageId/versions', listPackageVersionsHandler);
router.post('/:packageId/versions/:versionNumber/restore', restorePackageVersionHandler);
router.get('/:packageId/export', exportPackageHandler);

export default router;
