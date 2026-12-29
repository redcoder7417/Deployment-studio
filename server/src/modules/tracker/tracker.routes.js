import { Router } from 'express';
import { exportTrackerExcelHandler } from './tracker.controller.js';

const router = Router();

router.get('/export', exportTrackerExcelHandler);

export default router;
