import { useEffect, useState } from 'react';
import { AlertCircle, CheckCircle2, KeyRound, Save } from 'lucide-react';
import settingsService from '../../services/settingsService';
import PageHeader from '../../components/common/PageHeader';
import FilterDropdown from '../../components/common/FilterDropdown';
import LoadingState from '../../components/common/LoadingState';

export default function SettingsPage() {
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');
  const [savedNotice, setSavedNotice] = useState('');

  const [form, setForm] = useState({
    defaultApiVersion: '62.0',
    defaultTestLevel: 'NoTestRun',
    rollbackOnError: true,
    requireValidationBeforeProd: true,
    aiProvider: 'offline',
    aiModel: 'gpt-4o-mini',
    aiBaseUrl: '',
    redactSensitiveMetadata: true,
    hasAiApiKey: false,
    aiApiKey: '',
  });

  useEffect(() => {
    settingsService
      .getSettings()
      .then((res) => {
        const data = res.data || {};
        setForm((prev) => ({
          ...prev,
          ...data,
          aiApiKey: '',
        }));
      })
      .catch((err) => setErrorMessage(err.message || 'Failed to load settings.'))
      .finally(() => setLoading(false));
  }, []);

  const handleSave = async (e) => {
    e.preventDefault();
    setSaving(true);
    setErrorMessage('');
    setSavedNotice('');
    try {
      const payload = {
        defaultApiVersion: form.defaultApiVersion,
        defaultTestLevel: form.defaultTestLevel,
        rollbackOnError: form.rollbackOnError,
        requireValidationBeforeProd: form.requireValidationBeforeProd,
        aiProvider: form.aiProvider,
        aiModel: form.aiModel,
        aiBaseUrl: form.aiBaseUrl,
        redactSensitiveMetadata: form.redactSensitiveMetadata,
        ...(form.aiApiKey.trim() ? { aiApiKey: form.aiApiKey.trim() } : {}),
      };
      const res = await settingsService.updateSettings(payload);
      setForm((prev) => ({ ...prev, ...res.data, aiApiKey: '' }));
      setSavedNotice('Workspace settings saved securely.');
    } catch (err) {
      setErrorMessage(err.message || 'Failed to save settings.');
    } finally {
      setSaving(false);
    }
  };

  const handleClearKey = async () => {
    setSaving(true);
    setErrorMessage('');
    setSavedNotice('');
    try {
      const res = await settingsService.updateSettings({ clearAiApiKey: true });
      setForm((prev) => ({ ...prev, ...res.data, aiApiKey: '' }));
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
          <div className="rounded border border-[#E2E8F0] bg-white p-4">
            <h2 className="mb-3 text-sm font-semibold text-slate-900">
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
                  className="h-8.5 w-full rounded border border-[#E2E8F0] px-3 text-xs text-slate-800"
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
                <span>Recommend Check-Only Validation before Production deployments</span>
              </label>
            </div>
          </div>

          {/* LLM Provider Configuration */}
          <div className="rounded border border-[#E2E8F0] bg-white p-4">
            <h2 className="mb-1 text-sm font-semibold text-slate-900">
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
                onChange={(val) => setForm((p) => ({ ...p, aiProvider: val }))}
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
                <input
                  id="set-ai-model"
                  type="text"
                  value={form.aiModel}
                  onChange={(e) =>
                    setForm((p) => ({ ...p, aiModel: e.target.value }))
                  }
                  placeholder="gpt-4o-mini / claude-3-5-sonnet-latest / gemini-2.0-flash"
                  className="h-8.5 w-full rounded border border-[#E2E8F0] px-3 text-xs text-slate-800"
                />
              </div>

              {form.aiProvider === 'custom' && (
                <div className="sm:col-span-2">
                  <label
                    htmlFor="set-ai-base-url"
                    className="mb-1 block text-xs font-medium text-slate-600"
                  >
                    Custom OpenAI-Compatible Base URL
                  </label>
                  <input
                    id="set-ai-base-url"
                    type="url"
                    value={form.aiBaseUrl}
                    onChange={(e) =>
                      setForm((p) => ({ ...p, aiBaseUrl: e.target.value }))
                    }
                    placeholder="https://your-llm-gateway.example.com/v1"
                    className="h-8.5 w-full rounded border border-[#E2E8F0] px-3 text-xs text-slate-800"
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
                    API Key {form.hasAiApiKey ? '(Stored encrypted — leave blank to keep)' : '(Not set)'}
                  </span>
                </label>
                <div className="flex gap-2">
                  <input
                    id="set-ai-key"
                    type="password"
                    value={form.aiApiKey}
                    onChange={(e) =>
                      setForm((p) => ({ ...p, aiApiKey: e.target.value }))
                    }
                    placeholder={
                      form.hasAiApiKey ? '••••••••••••••••••••' : 'Enter provider API key'
                    }
                    className="h-8.5 flex-1 rounded border border-[#E2E8F0] px-3 text-xs text-slate-800"
                  />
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
              className="inline-flex h-9 items-center gap-1.5 rounded bg-[#2563EB] px-4 text-xs font-medium text-white hover:bg-[#1D4ED8] disabled:opacity-50"
            >
              <Save className="h-3.5 w-3.5" aria-hidden="true" />
              {saving ? 'Saving...' : 'Save Settings'}
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
