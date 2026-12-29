import crypto from 'node:crypto';
import axios from 'axios';
import { getDatabase } from '../../config/database.js';
import {
  getDecryptedAiApiKey,
  getWorkspaceSettingsRaw,
} from '../settings/settings.store.js';

const MODEL_PRICE_PER_1K = {
  'gpt-4o-mini': { input: 0.00015, output: 0.0006 },
  'gpt-4o': { input: 0.0025, output: 0.01 },
  'claude-3-5-sonnet-latest': { input: 0.003, output: 0.015 },
  'gemini-2.0-flash': { input: 0.0001, output: 0.0004 },
};

/**
 * Redacts Salesforce session tokens, OAuth bearer strings, SFDX auth URLs,
 * and common credential patterns before sending context to an external LLM.
 */
export function redactSensitiveText(input) {
  let text = String(input || '');
  text = text.replace(/00D[a-zA-Z0-9]{12,15}![A-Za-z0-9._-]+/g, '[REDACTED_SF_SESSION]');
  text = text.replace(/Bearer\s+[A-Za-z0-9\-._~+/]+=*/gi, 'Bearer [REDACTED_TOKEN]');
  text = text.replace(/force:\/\/[^\s"']+/gi, 'force://[REDACTED_SFDX_URL]');
  text = text.replace(
    /(accessToken|refreshToken|clientSecret|apiKey|password)\s*[:=]\s*["']?[^"'\s,}]+["']?/gi,
    '$1=[REDACTED]'
  );
  return text;
}

function estimateCostUsd(model, promptTokens, completionTokens) {
  const rates = MODEL_PRICE_PER_1K[model] || { input: 0.001, output: 0.002 };
  const cost =
    (promptTokens / 1000) * rates.input +
    (completionTokens / 1000) * rates.output;
  return Number(cost.toFixed(6));
}

function logAiUsage({
  provider,
  model,
  feature,
  promptTokens = 0,
  completionTokens = 0,
  success = true,
}) {
  const db = getDatabase();
  const totalTokens = promptTokens + completionTokens;
  const cost = estimateCostUsd(model, promptTokens, completionTokens);

  db.prepare(
    `INSERT INTO ai_usage_logs (
      id, provider, model, feature, prompt_tokens, completion_tokens,
      total_tokens, estimated_cost_usd, success, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    `ai-${crypto.randomUUID()}`,
    provider,
    model,
    feature,
    promptTokens,
    completionTokens,
    totalTokens,
    cost,
    success ? 1 : 0,
    new Date().toISOString()
  );

  return { promptTokens, completionTokens, totalTokens, estimatedCostUsd: cost };
}

export async function listAiUsageLogs(limit = 25) {
  const db = getDatabase();
  const cap = Math.min(Math.max(Number(limit) || 25, 1), 100);
  const rows = db
    .prepare('SELECT * FROM ai_usage_logs ORDER BY created_at DESC LIMIT ?')
    .all(cap);

  return rows.map((r) => ({
    id: r.id,
    provider: r.provider,
    model: r.model,
    feature: r.feature,
    promptTokens: r.prompt_tokens,
    completionTokens: r.completion_tokens,
    totalTokens: r.total_tokens,
    estimatedCostUsd: r.estimated_cost_usd,
    success: Boolean(r.success),
    createdAt: r.created_at,
  }));
}

/**
 * Calls the configured external LLM provider (OpenAI, Anthropic, Gemini, or custom OpenAI-compatible)
 * or returns null cleanly when AI is in offline deterministic mode.
 */
export async function invokeConfiguredLlm({
  systemPrompt,
  userPrompt,
  feature = 'assistant',
  httpClient = axios,
}) {
  const settings = await getWorkspaceSettingsRaw();
  const provider = settings.aiProvider || 'offline';
  const model = settings.aiModel || 'gpt-4o-mini';

  if (provider === 'offline') {
    return { usedExternalLlm: false, provider: 'offline', model: 'deterministic-rules', text: null, usage: null };
  }

  const apiKey = await getDecryptedAiApiKey();
  if (!apiKey) {
    return {
      usedExternalLlm: false,
      provider,
      model,
      text: null,
      warning: `LLM provider "${provider}" is selected in Settings, but no API key is configured. Showing deterministic offline analysis.`,
      usage: null,
    };
  }

  const safeSystem = settings.redactSensitiveMetadata
    ? redactSensitiveText(systemPrompt)
    : systemPrompt;
  const safeUser = settings.redactSensitiveMetadata
    ? redactSensitiveText(userPrompt)
    : userPrompt;

  try {
    if (provider === 'openai' || provider === 'custom') {
      const base = (settings.aiBaseUrl || 'https://api.openai.com/v1').replace(/\/+$/, '');
      const resp = await httpClient.post(
        `${base}/chat/completions`,
        {
          model,
          temperature: 0.2,
          messages: [
            { role: 'system', content: safeSystem },
            { role: 'user', content: safeUser },
          ],
        },
        {
          headers: {
            Authorization: `Bearer ${apiKey}`,
            'Content-Type': 'application/json',
          },
          timeout: 30000,
        }
      );

      const content = resp.data?.choices?.[0]?.message?.content || '';
      const promptTokens = Number(resp.data?.usage?.prompt_tokens || 0);
      const completionTokens = Number(resp.data?.usage?.completion_tokens || 0);
      const usage = logAiUsage({
        provider,
        model,
        feature,
        promptTokens,
        completionTokens,
        success: true,
      });

      return { usedExternalLlm: true, provider, model, text: content, usage };
    }

    if (provider === 'anthropic') {
      const resp = await httpClient.post(
        'https://api.anthropic.com/v1/messages',
        {
          model: model || 'claude-3-5-sonnet-latest',
          max_tokens: 1024,
          system: safeSystem,
          messages: [{ role: 'user', content: safeUser }],
        },
        {
          headers: {
            'x-api-key': apiKey,
            'anthropic-version': '2023-06-01',
            'Content-Type': 'application/json',
          },
          timeout: 30000,
        }
      );

      const content = (resp.data?.content || [])
        .map((c) => c.text || '')
        .join('\n')
        .trim();
      const promptTokens = Number(resp.data?.usage?.input_tokens || 0);
      const completionTokens = Number(resp.data?.usage?.output_tokens || 0);
      const usage = logAiUsage({
        provider,
        model,
        feature,
        promptTokens,
        completionTokens,
        success: true,
      });

      return { usedExternalLlm: true, provider, model, text: content, usage };
    }

    if (provider === 'gemini') {
      const targetModel = model || 'gemini-2.0-flash';
      const resp = await httpClient.post(
        `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
          targetModel
        )}:generateContent`,
        {
          systemInstruction: { parts: [{ text: safeSystem }] },
          contents: [{ role: 'user', parts: [{ text: safeUser }] }],
        },
        {
          headers: {
            'x-goog-api-key': apiKey,
            'Content-Type': 'application/json',
          },
          timeout: 30000,
        }
      );

      const content = (resp.data?.candidates?.[0]?.content?.parts || [])
        .map((p) => p.text || '')
        .join('\n')
        .trim();
      const promptTokens = Number(resp.data?.usageMetadata?.promptTokenCount || 0);
      const completionTokens = Number(
        resp.data?.usageMetadata?.candidatesTokenCount || 0
      );
      const usage = logAiUsage({
        provider,
        model: targetModel,
        feature,
        promptTokens,
        completionTokens,
        success: true,
      });

      return {
        usedExternalLlm: true,
        provider,
        model: targetModel,
        text: content,
        usage,
      };
    }

    return {
      usedExternalLlm: false,
      provider,
      model,
      text: null,
      warning: `Unsupported AI provider "${provider}". Falling back to offline analysis.`,
      usage: null,
    };
  } catch (err) {
    logAiUsage({
      provider,
      model,
      feature,
      promptTokens: 0,
      completionTokens: 0,
      success: false,
    });
    return {
      usedExternalLlm: false,
      provider,
      model,
      text: null,
      warning: `External LLM request failed (${err.message}); showing deterministic offline analysis.`,
      usage: null,
    };
  }
}
