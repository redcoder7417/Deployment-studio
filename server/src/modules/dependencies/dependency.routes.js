import { Router } from 'express';
import {
  analyzeDependenciesHandler,
  deleteDependencyAnalysisHandler,
  getDependencyAnalysisHandler,
  getDependencyGraphHandler,
  listDependencyAnalysesHandler,
} from './dependency.controller.js';

const router = Router();

router.post('/analyze', analyzeDependenciesHandler);
router.get('/', listDependencyAnalysesHandler);
router.get('/:analysisId/graph', getDependencyGraphHandler);
router.get('/:analysisId', getDependencyAnalysisHandler);
router.delete('/:analysisId', deleteDependencyAnalysisHandler);

export default router;
