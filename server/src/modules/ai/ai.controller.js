import { analyzeSalesforceErrors } from './errorAnalyzer.service.js';
import {
  assistWithDeploymentContext,
  chatWithAppAgent,
  getAiUsage,
} from './ai.service.js';

export async function assistHandler(req, res, next) {
  try {
    const result = await assistWithDeploymentContext(req.body || {}, {
      signal: req.operationSignal,
    });
    res.json({ success: true, data: result });
  } catch (error) {
    next(error);
  }
}

export async function agentChatHandler(req, res, next) {
  try {
    const result = await chatWithAppAgent(req.body || {}, {
      signal: req.operationSignal,
    });
    res.json({ success: true, data: result });
  } catch (error) {
    next(error);
  }
}

export async function analyzeErrorsHandler(req, res, next) {
  try {
    const result = analyzeSalesforceErrors({
      rawText: req.body?.rawErrorText || '',
      job: null,
    });
    res.json({ success: true, data: result });
  } catch (error) {
    next(error);
  }
}

export async function getAiUsageHandler(req, res, next) {
  try {
    const logs = await getAiUsage(req.query.limit || 25);
    res.json({ success: true, data: logs });
  } catch (error) {
    next(error);
  }
}
