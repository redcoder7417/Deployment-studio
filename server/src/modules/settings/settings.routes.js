import { Router } from 'express';
import {
  detectAiModelsHandler,
  getSettingsHandler,
  updateSettingsHandler,
} from './settings.controller.js';

const router = Router();

router.get('/', getSettingsHandler);
router.put('/', updateSettingsHandler);
router.post('/detect-ai-models', detectAiModelsHandler);

export default router;
