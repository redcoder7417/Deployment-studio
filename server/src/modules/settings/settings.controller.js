import { AppError } from '../../utils/AppError.js';
import { detectAiModels } from '../ai/llmClient.service.js';
import {
  getWorkspaceSettings,
  updateWorkspaceSettings,
} from './settings.store.js';

export async function getSettingsHandler(_req, res, next) {
  try {
    const settings = await getWorkspaceSettings();
    res.json({ success: true, data: settings });
  } catch (error) {
    next(error);
  }
}

export async function updateSettingsHandler(req, res, next) {
  try {
    const updated = await updateWorkspaceSettings(req.body || {});
    res.json({ success: true, data: updated });
  } catch (error) {
    next(error);
  }
}

export async function detectAiModelsHandler(req, res, next) {
  try {
    const result = await detectAiModels(req.body || {});
    res.json({ success: true, data: result });
  } catch (error) {
    const status = error.response?.status || error.statusCode || 400;
    const message =
      error.response?.data?.error?.message ||
      error.response?.data?.message ||
      error.message ||
      'Failed to detect AI models for the provided API key.';
    next(new AppError(message, status, 'AI_MODEL_DETECTION_FAILED'));
  }
}
