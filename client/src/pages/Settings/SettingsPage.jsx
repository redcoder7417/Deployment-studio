import { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Archive,
  CheckCircle2,
  KeyRound,
  Loader2,
  Save,
  Shield,
  Sparkles,
} from 'lucide-react';
import settingsService from '../../services/settingsService';
import securityService from '../../services/securityService';
import PageHeader from '../../components/common/PageHeader';
import FilterDropdown from '../../components/common/FilterDropdown';
import LoadingState from '../../components/common/LoadingState';

const DEFAULT_MODEL_BY_PROVIDER = {
  offline: 'deterministic-rules',
  openai: 'gpt-4o-mini',
  anthropic: 'claude-3-5-sonnet-latest',
  gemini: 'gemini-3.5-flash-lite',
  custom: 'gpt-4o-mini',
};

const KNOWN_DEFAULT_MODELS = new Set(Object.values(DEFAULT_MODEL_BY_PROVIDER));

function inferProviderFromKeyPrefix(key) {
  const trimmed = String(key || '').trim();
  if (trimmed.startsWith('AIza')) return 'gemini';
  if (trimmed.startsWith('sk-ant-')) return 'anthropic';
  if (trimmed.startsWith('sk-')) return 'openai';
  return null;
}

function normalizeBaseUrl(url) {
  return String(url || '').trim().replace(/\/+$/, '');
}

export default function SettingsPage() {
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [detecting, setDetecting] = useState(false);
  const [detectedModels, setDetectedModels] = useState([]);
  const [detectionNotice, setDetectionNotice] = useState('');
  const [errorMessage, setErrorMessage] = useState('');
  const [savedNotice, setSavedNotice] = useState('');
  const [securityStatus, setSecurityStatus] = useState(null);
  const lastAutoDetectedKeyRef = useRef('');
  const savedAiOriginRef = useRef({
    aiProvider: 'offline',
    aiBaseUrl: '',
    hasAiApiKey: false,
  });

  const [form, setForm] = useState({
    defaultApiVersion: '65.0',
    defaultTestLevel: 'NoTestRun',
    rollbackOnError: true,
    requireValidationBeforeProd: true,
    archiveDirectory: '',
    effectiveArchiveDirectory: '',
    aiProvider: 'offline',
    aiModel: 'gpt-4o-mini',
    aiBaseUrl: '',
    redactSensitiveMetadata: true,
    hasAiApiKey: false,
    aiApiKey: '',
  });

  useEffect(() => {
    Promise.all([
      settingsService.getSettings(),
      securityService.getStatus().catch(() => null),
    ])
      .then(([res, secRes]) => {
        const data = res.data || {};
        savedAiOriginRef.current = {
          aiProvider: data.aiProvider || 'offline',
          aiBaseUrl: normalizeBaseUrl(data.aiBaseUrl),
          hasAiApiKey: Boolean(data.hasAiApiKey),
        };
        setForm((prev) => ({
          ...prev,
          ...data,
          archiveDirectory: data.archiveDirectory || '',
          effectiveArchiveDirectory: data.effectiveArchiveDirectory || '',
          aiApiKey: '',
        }));
        if (secRes?.data) {
          setSecurityStatus(secRes.data);
        }
      })
      .catch((err) => setErrorMessage(err.message || 'Failed to load settings.'))
      .finally(() => setLoading(false));
  }, []);

  const requiresKeyReentry =
    savedAiOriginRef.current.hasAiApiKey &&
    form.hasAiApiKey &&
    (form.aiProvider !== savedAiOriginRef.current.aiProvider ||
      normalizeBaseUrl(form.aiBaseUrl) !== savedAiOriginRef.current.aiBaseUrl);

  const handleSave = async (e) => {
    e.preventDefault();
    setErrorMessage('');
    setSavedNotice('');

    if (requiresKeyReentry && !form.aiApiKey.trim()) {
      setErrorMessage(
        'Changing the AI provider or base URL requires re-entering the API key (or clearing the stored key).'
      );
      return;
    }

    setSaving(true);
    try {
      const payload = {
        defaultApiVersion: form.defaultApiVersion,
        defaultTestLevel: form.defaultTestLevel,
        rollbackOnError: form.rollbackOnError,
        requireValidationBeforeProd: form.requireValidationBeforeProd,
        archiveDirectory: form.archiveDirectory,
        aiProvider: form.aiProvider,
        aiModel: form.aiModel,
        aiBaseUrl: form.aiBaseUrl,
        redactSensitiveMetadata: form.redactSensitiveMetadata,
        ...(form.aiApiKey.trim() ? { aiApiKey: form.aiApiKey.trim() } : {}),
      };
      const res = await settingsService.updateSettings(payload);
      const nextData = res.data || {};
      savedAiOriginRef.current = {
        aiProvider: nextData.aiProvider ?? form.aiProvider,
        aiBaseUrl: normalizeBaseUrl(nextData.aiBaseUrl ?? form.aiBaseUrl),
        hasAiApiKey: Boolean(nextData.hasAiApiKey),
      };
      setForm((prev) => ({ ...prev, ...nextData, aiApiKey: '' }));
      setSavedNotice('Workspace settings saved securely.');
    } catch (err) {
      setErrorMessage(err.message || 'Failed to save settings.');
    } finally {
      setSaving(false);
    }
  };

  const handleDetectModels = async (overrideKey = null, overrideProvider = null) => {
    const keyToUse =
      typeof overrideKey === 'string' ? overrideKey.trim() : form.aiApiKey.trim();
    const providerToUse = overrideProvider || form.aiProvider;
    if (requiresKeyReentry && !keyToUse) {
      setErrorMessage(
        'Re-enter your API key before detecting models for a changed provider or base URL.'
      );
      return;
    }
    setDetecting(true);
    setErrorMessage('');
    setDetectionNotice('');
    try {
      const res = await settingsService.detectAiModels({
        ...(keyToUse ? { apiKey: keyToUse } : {}),
        aiProvider: providerToUse,
        aiBaseUrl: form.aiBaseUrl,
      });
      const data = res.data || {};
      const models = data.models || [];
      setDetectedModels(models);
      setForm((prev) => ({
        ...prev,
        aiProvider: data.provider || prev.aiProvider,
        aiModel: data.recommendedModel || prev.aiModel,
      }));
      setDetectionNotice(
        `Detected ${models.length} model(s) for ${data.provider}; selected ${data.recommendedModel}${
          data.verified ? ' (verified live)' : ''
        }.`
      );
    } catch (err) {
      setErrorMessage(err.message || 'Failed to detect AI models for API key.');
    } finally {
      setDetecting(false);
    }
  };

  const handleApiKeyChange = (nextKey) => {
    const inferred = inferProviderFromKeyPrefix(nextKey);
    setForm((p) => {
      // Preserve explicit 'custom' endpoint selection when user pastes an sk-* OpenAI-compatible key
      const nextProvider =
        p.aiProvider === 'custom' ? 'custom' : inferred || p.aiProvider;
      const shouldSwitchModel =
        nextProvider !== 'custom' &&
        inferred &&
        inferred !== p.aiProvider &&
        (!p.aiModel || KNOWN_DEFAULT_MODELS.has(p.aiModel));
      return {
        ...p,
        aiApiKey: nextKey,
        aiProvider: nextProvider,
        aiModel: shouldSwitchModel
          ? DEFAULT_MODEL_BY_PROVIDER[inferred] || p.aiModel
          : p.aiModel,
      };
    });

    const trimmed = nextKey.trim();
    if (
      inferred &&
      form.aiProvider !== 'custom' &&
      trimmed.length >= 28 &&
      trimmed !== lastAutoDetectedKeyRef.current
    ) {
      lastAutoDetectedKeyRef.current = trimmed;
      handleDetectModels(trimmed, inferred);
    }
  };

  const handleClearKey = async () => {
    setSaving(true);
    setErrorMessage('');
    setSavedNotice('');
    try {
      const res = await settingsService.updateSettings({ clearAiApiKey: true });
      const nextData = res.data || {};
      savedAiOriginRef.current = {
        ...savedAiOriginRef.current,
        hasAiApiKey: Boolean(nextData.hasAiApiKey),
      };
      setForm((prev) => ({ ...prev, ...nextData, aiApiKey: '' }));
      setSavedNotice('Stored LLM API key removed.');
    } catch (err) {
      setErrorMessage(err.message || 'Failed to remove stored API key.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div>
      <PageHeader
        title="Settings"
        description="Configure Salesforce Metadata API defaults, deployment safety policies, and provider-independent LLM settings."
      />

      {loading ? (
        <LoadingState message="Loading workspace settings..." />
      ) : (
        <form onSubmit={handleSave} className="max-w-3xl space-y-5">
          {errorMessage && (
            <div
              role="alert"
              className="flex items-center gap-2 rounded border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-800"
            >
              <AlertCircle className="h-4 w-4 shrink-0 text-red-600" />
              <span>{errorMessage}</span>
            </div>
          )}

          {savedNotice && (
            <div
              role="status"
              className="flex items-center gap-2 rounded border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs text-emerald-800"
            >
              <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
              <span>{savedNotice}</span>
            </div>
          )}

          {/* Salesforce Defaults */}
          <div className="stitch-glass-card p-5">
            <h2 className="font-headline mb-3 text-[15px] font-semibold text-[#191B23]">
              Salesforce Deployment Defaults
            </h2>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label
                  htmlFor="set-api-version"
                  className="mb-1 block text-xs font-medium text-slate-600"
                >
                  Default API Version
                </label>
                <input
                  id="set-api-version"
                  type="text"
                  value={form.defaultApiVersion}
                  onChange={(e) =>
                    setForm((p) => ({ ...p, defaultApiVersion: e.target.value }))
                  }
                  className="h-10 w-full rounded-[12px] border border-[#C3C6D7]/70 bg-[#F3F3FE]/85 px-3.5 text-xs text-[#191B23] focus:border-[#004AC6] focus:bg-white focus:outline-none"
                />
              </div>

              <FilterDropdown
                id="set-test-level"
                label="Default Test Level"
                value={form.defaultTestLevel}
                onChange={(val) =>
                  setForm((p) => ({ ...p, defaultTestLevel: val }))
                }
                options={[
                  { value: 'NoTestRun', label: 'NoTestRun' },
                  { value: 'RunLocalTests', label: 'RunLocalTests' },
                  { value: 'RunAllTestsInOrg', label: 'RunAllTestsInOrg' },
                ]}
              />
            </div>

            <div className="mt-3 space-y-2 text-xs text-slate-700">
              <label className="flex cursor-pointer items-center gap-2">
                <input
                  type="checkbox"
                  checked={form.rollbackOnError}
                  onChange={(e) =>
                    setForm((p) => ({ ...p, rollbackOnError: e.target.checked }))
                  }
                  className="h-3.5 w-3.5 rounded border-slate-300 text-[#2563EB]"
                />
                <span>Enable Rollback on Error by default</span>
              </label>
              <label className="flex cursor-pointer items-center gap-2">
                <input
                  type="checkbox"
                  checked={form.requireValidationBeforeProd}
                  onChange={(e) =>
                    setForm((p) => ({
                      ...p,
                      requireValidationBeforeProd: e.target.checked,
                    }))
                  }
                  className="h-3.5 w-3.5 rounded border-slate-300 text-[#2563EB]"
                />
                <span>Require Check-Only Validation before Production deployments</span>
              </label>
            </div>
          </div>

          {/* Archive Storage & Deployment Security */}
          <div className="stitch-glass-card p-5">
            <h2 className="font-headline mb-1 flex items-center gap-2 text-[15px] font-semibold text-[#191B23]">
              <Archive className="h-4 w-4 text-[#004AC6]" aria-hidden="true" />
              Archive Storage & Deployment Security
            </h2>
            <p className="mb-3 text-xs text-slate-500">
              Archives are stored outside the application install directory and SHA-256 verified before history reset or restore.
            </p>
            <div className="space-y-3">
              <div>
                <label
                  htmlFor="set-archive-dir"
                  className="mb-1 block text-xs font-medium text-slate-600"
                >
                  Custom Archive Folder Path (optional — leave blank for default outside install folder)
                </label>
                <input
                  id="set-archive-dir"
                  type="text"
                  value={form.archiveDirectory}
                  onChange={(e) =>
                    setForm((p) => ({ ...p, archiveDirectory: e.target.value }))
                  }
                  placeholder={form.effectiveArchiveDirectory || 'Default OS user archive directory'}
                  className="h-10 w-full rounded-[12px] border border-[#C3C6D7]/70 bg-[#F3F3FE]/85 px-3.5 font-mono text-xs text-[#191B23] focus:border-[#004AC6] focus:bg-white focus:outline-none"
                />
                {form.effectiveArchiveDirectory && (
                  <p className="mt-1 text-[11px] text-slate-500">
                    Active Archive Path:{' '}
                    <code className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-slate-700">
                      {form.effectiveArchiveDirectory}
                    </code>
                  </p>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-4 rounded-[10px] border border-[#E2E8F0] bg-slate-50 px-3.5 py-2.5 text-xs text-slate-700">
                <span className="inline-flex items-center gap-1.5 font-medium">
                  <Shield className="h-3.5 w-3.5 text-[#004AC6]" />
                  Deployment Password:{' '}
                  <strong>
                    {securityStatus?.hasPassword ? 'Configured' : 'Not Configured (prompted on first real deploy)'}
                  </strong>
                </span>
                {securityStatus?.hasPassword && (
                  <span>
                    Remaining Recovery Codes:{' '}
                    <strong>{securityStatus.remainingRecoveryCodes} / 8</strong>
                  </span>
                )}
                {securityStatus?.isLocked && (
                  <span className="font-semibold text-red-700">
                    Locked until {securityStatus.lockedUntil}
                  </span>
                )}
              </div>
            </div>
          </div>

          {/* LLM Provider Configuration */}
          <div className="stitch-glass-card border-[#004AC6]/25 p-5">
            <h2 className="font-headline mb-1 text-[15px] font-semibold text-[#191B23]">
              AI & LLM Provider Integration (DS-019)
            </h2>
            <p className="mb-3 text-xs text-slate-500">
              API keys are encrypted at rest with AES-256-GCM on the backend and never returned to the browser.
            </p>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <FilterDropdown
                id="set-ai-provider"
                label="LLM Provider"
                value={form.aiProvider}
                onChange={(val) =>
                  setForm((p) => {
                    const nextDefault = DEFAULT_MODEL_BY_PROVIDER[val] || p.aiModel;
                    const shouldSwitchModel =
                      !p.aiModel || KNOWN_DEFAULT_MODELS.has(p.aiModel);
                    return {
                      ...p,
                      aiProvider: val,
                      aiModel: shouldSwitchModel ? nextDefault : p.aiModel,
                    };
                  })
                }
                options={[
                  { value: 'offline', label: 'Offline Deterministic Rules (No External Calls)' },
                  { value: 'openai', label: 'OpenAI' },
                  { value: 'anthropic', label: 'Anthropic Claude' },
                  { value: 'gemini', label: 'Google Gemini' },
                  { value: 'custom', label: 'Custom OpenAI-Compatible Endpoint' },
                ]}
              />

              <div>
                <label
                  htmlFor="set-ai-model"
                  className="mb-1 block text-xs font-medium text-slate-600"
                >
                  Model Identifier
                </label>
                {detectedModels.length > 0 ? (
                  <div className="space-y-1.5">
                    <select
                      id="set-ai-model"
                      value={form.aiModel}
                      onChange={(e) =>
                        setForm((p) => ({ ...p, aiModel: e.target.value }))
                      }
                      className="h-10 w-full rounded-[12px] border border-[#C3C6D7]/70 bg-[#F3F3FE]/85 px-3 text-xs text-[#191B23]"
                    >
                      {!detectedModels.includes(form.aiModel) && form.aiModel && (
                        <option value={form.aiModel}>{form.aiModel}</option>
                      )}
                      {detectedModels.map((m) => (
                        <option key={m} value={m}>
                          {m}
                        </option>
                      ))}
                    </select>
                  </div>
                ) : (
                  <input
                    id="set-ai-model"
                    type="text"
                    value={form.aiModel}
                    onChange={(e) =>
                      setForm((p) => ({ ...p, aiModel: e.target.value }))
                    }
                    placeholder="gpt-4o-mini / claude-3-5-sonnet-latest / gemini-3.5-flash-lite"
                    className="h-10 w-full rounded-[12px] border border-[#C3C6D7]/70 bg-[#F3F3FE]/85 px-3.5 text-xs text-[#191B23] focus:border-[#004AC6] focus:bg-white focus:outline-none"
                  />
                )}
              </div>

              {form.aiProvider === 'custom' && (
                <div className="sm:col-span-2">
                  <label
                    htmlFor="set-ai-base-url"
                    className="mb-1 block text-xs font-medium text-slate-600"
                  >
                    Custom OpenAI-Compatible Base URL (HTTPS required, except localhost)
                  </label>
                  <input
                    id="set-ai-base-url"
                    type="url"
                    value={form.aiBaseUrl}
                    onChange={(e) =>
                      setForm((p) => ({ ...p, aiBaseUrl: e.target.value }))
                    }
                    placeholder="https://your-llm-gateway.example.com/v1"
                    className="h-10 w-full rounded-[12px] border border-[#C3C6D7]/70 bg-[#F3F3FE]/85 px-3.5 text-xs text-[#191B23] focus:border-[#004AC6] focus:bg-white focus:outline-none"
                  />
                </div>
              )}

              <div className="sm:col-span-2">
                <label
                  htmlFor="set-ai-key"
                  className="mb-1 flex items-center gap-1.5 text-xs font-medium text-slate-600"
                >
                  <KeyRound className="h-3.5 w-3.5 text-slate-500" />
                  <span>
                    API Key{' '}
                    {requiresKeyReentry
                      ? '(Provider or Base URL changed — re-enter key)'
                      : form.hasAiApiKey
                        ? '(Stored encrypted — leave blank to keep)'
                        : '(Not set)'}
                  </span>
                </label>
                <div className="flex flex-wrap gap-2">
                  <input
                    id="set-ai-key"
                    type="password"
                    value={form.aiApiKey}
                    onChange={(e) => handleApiKeyChange(e.target.value)}
                    placeholder={
                      form.hasAiApiKey ? '••••••••••••••••••••' : 'Paste API key (auto-detects provider & model)'
                    }
                    className="h-10 min-w-[220px] flex-1 rounded-[12px] border border-[#C3C6D7]/70 bg-[#F3F3FE]/85 px-3.5 text-xs text-[#191B23]"
                  />
                  <button
                    type="button"
                    onClick={() => handleDetectModels()}
                    disabled={detecting || saving || (!form.aiApiKey.trim() && !form.hasAiApiKey)}
                    className="stitch-btn-secondary min-h-[40px] text-xs"
                  >
                    {detecting ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin text-[#2563EB]" aria-hidden="true" />
                    ) : (
                      <Sparkles className="h-3.5 w-3.5 text-[#2563EB]" aria-hidden="true" />
                    )}
                    {detecting ? 'Detecting...' : 'Detect Models'}
                  </button>
                  {form.hasAiApiKey && (
                    <button
                      type="button"
                      onClick={handleClearKey}
                      disabled={saving}
                      className="rounded border border-red-200 bg-white px-3 text-xs font-medium text-red-700 hover:bg-red-50"
                    >
                      Clear Key
                    </button>
                  )}
                </div>
                {detectionNotice && (
                  <p className="mt-1.5 text-[11px] font-medium text-emerald-700">
                    {detectionNotice}
                  </p>
                )}
                {requiresKeyReentry && !form.aiApiKey.trim() && (
                  <p className="mt-1.5 text-[11px] font-medium text-amber-700">
                    Provider or Base URL changed — re-enter your API key or click Clear Key before saving.
                  </p>
                )}
              </div>
            </div>

            <label className="mt-3 flex cursor-pointer items-center gap-2 text-xs text-slate-700">
              <input
                type="checkbox"
                checked={form.redactSensitiveMetadata}
                onChange={(e) =>
                  setForm((p) => ({
                    ...p,
                    redactSensitiveMetadata: e.target.checked,
                  }))
                }
                className="h-3.5 w-3.5 rounded border-slate-300 text-[#2563EB]"
              />
              <span>Redact Salesforce session IDs, tokens, and auth URLs before sending prompts</span>
            </label>
          </div>

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={saving}
              className="stitch-btn-primary text-xs"
            >
              <Save className="h-4 w-4" aria-hidden="true" />
              {saving ? 'Saving...' : 'Save Settings'}
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
