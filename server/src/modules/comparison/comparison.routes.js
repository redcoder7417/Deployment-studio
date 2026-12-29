import { Router } from 'express';
import {
  compareComponentHandler,
  deleteComparisonHandler,
  exportComparisonHandler,
  getComparisonHandler,
  listComparisonsHandler,
  runComparisonHandler,
} from './comparison.controller.js';

const router = Router();

router.post('/', runComparisonHandler);
router.get('/', listComparisonsHandler);
router.post('/component', compareComponentHandler);
router.get('/:comparisonId/export', exportComparisonHandler);
router.get('/:comparisonId', getComparisonHandler);
router.delete('/:comparisonId', deleteComparisonHandler);

export default router;
