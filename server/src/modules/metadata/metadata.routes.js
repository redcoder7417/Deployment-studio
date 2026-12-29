import { Router } from 'express';
import {
  getComponentDetailsHandler,
  getMetadataComponentsHandler,
  getMetadataSyncHistoryHandler,
  getMetadataTypesHandler,
  getObjectFieldsHandler,
  getRetrievalStatusHandler,
  retrieveMetadataHandler,
} from './metadata.controller.js';

const router = Router({ mergeParams: true });

router.get('/types', getMetadataTypesHandler);
router.get('/objects/:objectName/fields', getObjectFieldsHandler);
router.get('/components', getMetadataComponentsHandler);
router.get('/components/:type/:fullName', getComponentDetailsHandler);
router.get('/history', getMetadataSyncHistoryHandler);
router.post('/retrieve', retrieveMetadataHandler);
router.get('/retrieve/:jobId', getRetrievalStatusHandler);

export default router;
