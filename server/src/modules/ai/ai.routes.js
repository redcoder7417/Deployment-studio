import { Router } from 'express';
import {
  agentChatHandler,
  analyzeErrorsHandler,
  assistHandler,
  getAiUsageHandler,
} from './ai.controller.js';

const router = Router();

router.post('/agent', agentChatHandler);
router.post('/assist', assistHandler);
router.post('/analyze-errors', analyzeErrorsHandler);
router.get('/usage', getAiUsageHandler);

export default router;
