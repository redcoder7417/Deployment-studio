import { Router } from 'express';
import {
  downloadArchiveHandler,
  inspectArchiveHandler,
  inspectUploadedArchiveHandler,
  listArchivesHandler,
  resetHistoryHandler,
  restoreFromArchiveHandler,
} from './archive.controller.js';

const router = Router();

router.get('/', listArchivesHandler);
router.post('/reset-history', resetHistoryHandler);
router.post('/inspect-upload', inspectUploadedArchiveHandler);
router.post('/restore', restoreFromArchiveHandler);
router.get('/:archiveId/download', downloadArchiveHandler);
router.get('/:archiveId/inspect', inspectArchiveHandler);

export default router;
