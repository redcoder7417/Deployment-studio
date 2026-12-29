import crypto from 'node:crypto';
import axios from 'axios';
import { getDatabase } from '../../config/database.js';
import {
  getDecryptedAiApiKey,
  getWorkspaceSettingsRaw,
  normalizeAiBaseUrl,
  validateAiBaseUrl,
} from '../settings/settings.store.js';
import { AppError } from '../../utils/AppError.js';
import {
  createCancelledError,
  isOperationCancelledError,
  throwIfAborted,
} from '../../utils/operationRegistry.js';

const MODEL_PRICE_PER_1K = {
  'gpt-4o-mini': { input: 0.00015, output: 0.0006 },
  'gpt-4o': { input: 0.0025, output: 0.01 },
  'claude-3-5-sonnet-latest': { input: 0.003, output: 0.015 },
  'gemini-3.5-flash-lite': { input: 0.000075, output: 0.0003 },
  'gemini-3.5-flash': { input: 0.00015, output: 0.0006 },
  'gemini-flash-latest': { input: 0.0001, output: 0.0004 },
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

export function inferProviderFromApiKey(apiKey) {
  const key = String(apiKey || '').trim();
  if (!key) return null;
  if (key.startsWith('AIza')) return 'gemini';
  if (key.startsWith('sk-ant-')) return 'anthropic';
  if (key.startsWith('sk-')) return 'openai';
  return null;
}

const GEMINI_MODEL_PRIORITY = [
  'gemini-3.5-flash-lite',
  'gemini-3.5-flash',
  'gemini-flash-latest',
  'gemini-flash-lite-latest',
  'gemini-2.5-flash-lite',
  'gemini-2.5-flash',
  'gemini-2.5-pro',
  'gemini-pro-latest',
  'gemini-2.0-flash',
];

const OPENAI_MODEL_PRIORITY = [
  'gpt-4o-mini',
  'gpt-4.1-mini',
  'gpt-4o',
  'gpt-4.1',
  'o4-mini',
  'o3-mini',
];

function rankModels(models, preferredOrder) {
  const orderMap = new Map(preferredOrder.map((name, idx) => [name, idx]));
  return [...models].sort((a, b) => {
    const ai = orderMap.has(a) ? orderMap.get(a) : Number.MAX_SAFE_INTEGER;
    const bi = orderMap.has(b) ? orderMap.get(b) : Number.MAX_SAFE_INTEGER;
    if (ai !== bi) return ai - bi;
    return a.localeCompare(b);
  });
}

/**
 * Queries the provider's model listing API using the provided or stored API key,
 * infers provider from key format when needed, and verifies a working recommended model.
 */
export async function detectAiModels({
  apiKey = '',
  aiProvider = '',
  aiBaseUrl = '',
  httpClient = axios,
  signal = undefined,
} = {}) {
  throwIfAborted(signal);
  const validatedBaseUrl = validateAiBaseUrl(aiBaseUrl);
  const providedKey = String(apiKey || '').trim();
  let rawKey = providedKey;

  if (!rawKey) {
    const existing = await getWorkspaceSettingsRaw();
    const savedBaseUrl = normalizeAiBaseUrl(existing.aiBaseUrl);
    const requestedProvider = String(aiProvider || '').trim();
    const providerDiffers =
      requestedProvider &&
      requestedProvider !== 'offline' &&
      requestedProvider !== existing.aiProvider;
    const baseUrlDiffers = validatedBaseUrl !== savedBaseUrl;

    if (existing.encryptedAiApiKey && (providerDiffers || baseUrlDiffers)) {
      throw new AppError(
        'Re-enter the API key before detecting models for a changed provider or base URL.',
        400,
        'AI_KEY_REENTRY_REQUIRED'
      );
    }
    rawKey = await getDecryptedAiApiKey();
  }

  if (!rawKey) {
    const err = new Error('Enter an API key (or save one in Settings) to detect models.');
    err.statusCode = 400;
    throw err;
  }

  const inferredProvider = inferProviderFromApiKey(rawKey);
  let provider = String(aiProvider || '').trim();
  if (!provider || provider === 'offline') {
    provider = inferredProvider || '';
  }

  if (!provider) {
    const err = new Error(
      'Unable to infer LLM provider from key prefix. Select a provider and try again.'
    );
    err.statusCode = 400;
    throw err;
  }

  if (provider === 'gemini') {
    const listResp = await httpClient.get(
      'https://generativelanguage.googleapis.com/v1beta/models',
      {
        headers: { 'x-goog-api-key': rawKey },
        timeout: 45000,
        ...(signal ? { signal } : {}),
      }
    );

    const rawModels = Array.isArray(listResp.data?.models) ? listResp.data.models : [];
    const textModels = rawModels
      .filter((m) => {
        const methods = m.supportedGenerationMethods || [];
        if (!methods.includes('generateContent')) return false;
        const shortName = String(m.name || '').replace(/^models\//, '');
        if (
          /-(tts|image|transcribe|customtools)$/i.test(shortName) ||
          /^(lyria|nano-banana|gemini-robotics|antigravity|gemma)/i.test(shortName)
        ) {
          return false;
        }
        return true;
      })
      .map((m) => String(m.name || '').replace(/^models\//, ''));

    const ranked = rankModels(textModels, GEMINI_MODEL_PRIORITY);
    let recommendedModel = ranked[0] || 'gemini-3.5-flash-lite';
    let verified = false;

    // Verify top ranked candidates so deprecated-for-new-users models are skipped automatically
    const candidatesToProbe = ranked.slice(0, 5);
    for (const candidate of candidatesToProbe) {
      try {
        await httpClient.post(
          `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
            candidate
          )}:generateContent`,
          {
            contents: [{ role: 'user', parts: [{ text: 'ok' }] }],
            generationConfig: { maxOutputTokens: 1 },
          },
          {
            headers: {
              'x-goog-api-key': rawKey,
              'Content-Type': 'application/json',
            },
            timeout: 30000,
            ...(signal ? { signal } : {}),
          }
        );
        recommendedModel = candidate;
        verified = true;
        break;
      } catch (probeErr) {
        const status = probeErr?.response?.status;
        if (status === 401 || status === 403) {
          throw probeErr;
        }
      }
    }

    return {
      provider,
      inferredProvider: Boolean(inferredProvider),
      recommendedModel,
      verified,
      models: ranked.slice(0, 25),
    };
  }

  if (provider === 'openai' || provider === 'custom') {
    const base = validatedBaseUrl || 'https://api.openai.com/v1';
    const listResp = await httpClient.get(`${base}/models`, {
      headers: { Authorization: `Bearer ${rawKey}` },
      timeout: 45000,
      ...(signal ? { signal } : {}),
    });
    const allIds = (listResp.data?.data || [])
      .map((m) => String(m.id || '').trim())
      .filter(Boolean);
    const chatIds =
      provider === 'openai'
        ? allIds.filter((id) => /^(gpt-|o[134]-|chatgpt-)/i.test(id))
        : allIds;
    const ranked = rankModels(chatIds.length > 0 ? chatIds : allIds, OPENAI_MODEL_PRIORITY);
    return {
      provider,
      inferredProvider: Boolean(inferredProvider),
      recommendedModel: ranked[0] || 'gpt-4o-mini',
      verified: ranked.length > 0,
      models: ranked.slice(0, 25),
    };
  }

  if (provider === 'anthropic') {
    const listResp = await httpClient.get('https://api.anthropic.com/v1/models', {
      headers: {
        'x-api-key': rawKey,
        'anthropic-version': '2023-06-01',
      },
      timeout: 45000,
      ...(signal ? { signal } : {}),
    });
    const models = (listResp.data?.data || [])
      .map((m) => String(m.id || '').trim())
      .filter(Boolean);
    const preferred =
      models.find((m) => m.includes('sonnet')) ||
      models.find((m) => m.includes('haiku')) ||
      models[0] ||
      'claude-3-5-sonnet-latest';
    return {
      provider,
      inferredProvider: Boolean(inferredProvider),
      recommendedModel: preferred,
      verified: models.length > 0,
      models: models.slice(0, 25),
    };
  }

  const err = new Error(`Unsupported LLM provider "${provider}".`);
  err.statusCode = 400;
  throw err;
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
  signal = undefined,
}) {
  throwIfAborted(signal);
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
      const base =
        validateAiBaseUrl(settings.aiBaseUrl) || 'https://api.openai.com/v1';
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
          timeout: 120000,
          ...(signal ? { signal } : {}),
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
          timeout: 120000,
          ...(signal ? { signal } : {}),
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
      const targetModel = model || 'gemini-3.5-flash-lite';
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
          timeout: 120000,
          ...(signal ? { signal } : {}),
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
    if (isOperationCancelledError(err)) {
      throw createCancelledError('AI request terminated by user.');
    }
    logAiUsage({
      provider,
      model,
      feature,
      promptTokens: 0,
      completionTokens: 0,
      success: false,
    });
    const detail =
      err?.response?.data?.error?.message ||
      err?.response?.data?.message ||
      err.message;
    return {
      usedExternalLlm: false,
      provider,
      model,
      text: null,
      warning: `External LLM request failed (${detail}); showing deterministic offline analysis.`,
      usage: null,
    };
  }
}
