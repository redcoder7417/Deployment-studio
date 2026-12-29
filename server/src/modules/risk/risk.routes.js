import { Router } from 'express';
import {
  analyzeRiskHandler,
  getRiskHandler,
  listRiskHandler,
} from './risk.controller.js';

const router = Router();

router.post('/analyze', analyzeRiskHandler);
router.get('/', listRiskHandler);
router.get('/:assessmentId', getRiskHandler);

export default router;
