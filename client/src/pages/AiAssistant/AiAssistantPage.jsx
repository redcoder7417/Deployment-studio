import { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  AlertCircle,
  Bot,
  CheckCircle2,
  Send,
  Settings,
  Sparkles,
} from 'lucide-react';
import aiService from '../../services/aiService';
import deploymentService from '../../services/deploymentService';
import dependencyService from '../../services/dependencyService';
import comparisonService from '../../services/comparisonService';
import PageHeader from '../../components/common/PageHeader';
import FilterDropdown from '../../components/common/FilterDropdown';
import StatusBadge from '../../components/common/StatusBadge';
import FormattedAiMessage from '../../components/common/FormattedAiMessage';

export default function AiAssistantPage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();

  const [jobs, setJobs] = useState([]);
  const [analyses, setAnalyses] = useState([]);
  const [comparisons, setComparisons] = useState([]);

  const [selectedJobId, setSelectedJobId] = useState(searchParams.get('jobId') || '');
  const queryJobId = searchParams.get('jobId');

  useEffect(() => {
    if (queryJobId) {
      setSelectedJobId(queryJobId);
    }
  }, [queryJobId]);
  const [selectedAnalysisId, setSelectedAnalysisId] = useState('');
  const [selectedComparisonId, setSelectedComparisonId] = useState('');
  const [rawErrorText, setRawErrorText] = useState('');
  const [question, setQuestion] = useState('');

  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState(null);
  const [usageLogs, setUsageLogs] = useState([]);
  const [errorMessage, setErrorMessage] = useState('');

  useEffect(() => {
    Promise.all([
      deploymentService.listJobs({ limit: 20 }).catch(() => ({ data: [] })),
      dependencyService.listAnalyses({ limit: 20 }).catch(() => ({ data: [] })),
      comparisonService.listComparisons({ limit: 20 }).catch(() => ({ data: [] })),
      aiService.getUsage(10).catch(() => ({ data: [] })),
    ]).then(([jobsRes, depRes, cmpRes, usageRes]) => {
      setJobs(jobsRes.data || []);
      setAnalyses(depRes.data || []);
      setComparisons(cmpRes.data || []);
      setUsageLogs(usageRes.data || []);
    });
  }, []);

  const handleDiagnose = async (e) => {
    e?.preventDefault();
    setLoading(true);
    setErrorMessage('');
    try {
      const res = await aiService.assist({
        jobId: selectedJobId || null,
        analysisId: selectedAnalysisId || null,
        comparisonId: selectedComparisonId || null,
        rawErrorText,
        question,
      });
      setResult(res.data);
      aiService
        .getUsage(10)
        .then((u) => setUsageLogs(u.data || []))
        .catch(() => {});
    } catch (err) {
      setErrorMessage(err.message || 'AI Assistant could not complete analysis.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div>
      <PageHeader
        title="AI Deployment Assistant"
        description="Classify Salesforce deployment errors, summarize dependency & diff risks, and get grounded remediation steps."
        badge={
          result?.llm?.usedExternalLlm
            ? `${result.llm.provider}: ${result.llm.model}`
            : 'Deterministic Rule Engine'
        }
        actions={
          <button
            type="button"
            onClick={() => navigate('/settings')}
            className="inline-flex h-8.5 items-center gap-1.5 rounded border border-[#E2E8F0] bg-white px-3 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            <Settings className="h-3.5 w-3.5 text-slate-500" aria-hidden="true" />
            Configure LLM Provider
          </button>
        }
      />

      <div className="mb-4 rounded border border-blue-200 bg-blue-50/70 px-3.5 py-2 text-xs text-slate-700">
        Deploy Studio AI separates verified Salesforce results from inferred root causes and never executes deployments or overrides Salesforce validation.
      </div>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        {/* Left Context & Prompt Panel */}
        <form
          onSubmit={handleDiagnose}
          className="space-y-3 rounded border border-[#E2E8F0] bg-white p-4 lg:col-span-5"
        >
          <h2 className="text-sm font-semibold text-slate-900">
            Diagnostic Context
          </h2>

          <FilterDropdown
            id="ai-job-select"
            label="Validation / Deployment Job (Optional)"
            value={selectedJobId}
            onChange={setSelectedJobId}
            placeholder="None selected"
            options={jobs.map((j) => ({
              value: j.jobId,
              label: `${j.deploymentName} (${j.status})`,
            }))}
          />

          <FilterDropdown
            id="ai-dep-select"
            label="Dependency Analysis (Optional)"
            value={selectedAnalysisId}
            onChange={setSelectedAnalysisId}
            placeholder="None selected"
            options={analyses.map((a) => ({
              value: a.analysisId,
              label: `${a.packageName || 'Draft'} · ${a.summary?.totalEdges || 0} edges`,
            }))}
          />

          <FilterDropdown
            id="ai-cmp-select"
            label="Org Comparison (Optional)"
            value={selectedComparisonId}
            onChange={setSelectedComparisonId}
            placeholder="None selected"
            options={comparisons.map((c) => ({
              value: c.comparisonId,
              label: `${c.sourceOrg?.name} → ${c.targetOrg?.name}`,
            }))}
          />

          <div>
            <label
              htmlFor="ai-raw-error"
              className="mb-1 block text-xs font-medium text-slate-600"
            >
              Paste Salesforce Error / Validation Output (Optional)
            </label>
            <textarea
              id="ai-raw-error"
              rows={4}
              value={rawErrorText}
              onChange={(e) => setRawErrorText(e.target.value)}
              placeholder="e.g., Dependent class is invalid and needs recompilation / Average test coverage is 68%..."
              className="w-full rounded border border-[#E2E8F0] bg-white p-2.5 font-mono text-xs text-slate-800 focus:border-[#2563EB] focus:outline-none"
            />
          </div>

          <div>
            <label
              htmlFor="ai-question"
              className="mb-1 block text-xs font-medium text-slate-600"
            >
              Question / Request
            </label>
            <input
              id="ai-question"
              type="text"
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              placeholder="Explain why validation failed and what to fix first"
              className="h-8.5 w-full rounded border border-[#E2E8F0] bg-white px-3 text-xs text-slate-800 focus:border-[#2563EB] focus:outline-none"
            />
          </div>

          {errorMessage && (
            <div
              role="alert"
              className="flex items-center gap-2 rounded border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800"
            >
              <AlertCircle className="h-4 w-4 shrink-0 text-red-600" />
              <span>{errorMessage}</span>
            </div>
          )}

          <button
            type="submit"
            disabled={loading}
            className="inline-flex h-9 w-full items-center justify-center gap-1.5 rounded bg-[#2563EB] px-4 text-xs font-medium text-white hover:bg-[#1D4ED8] disabled:opacity-50"
          >
            <Send className="h-3.5 w-3.5" aria-hidden="true" />
            {loading ? 'Analyzing...' : 'Analyze & Explain'}
          </button>
        </form>

        {/* Right Structured Diagnostic Output */}
        <div className="space-y-4 lg:col-span-7">
          {!result ? (
            <div className="flex flex-col items-center justify-center rounded border border-dashed border-[#E2E8F0] bg-white px-6 py-14 text-center">
              <Bot className="mb-2 h-7 w-7 text-slate-400" aria-hidden="true" />
              <h3 className="text-sm font-semibold text-slate-800">
                Ready for Diagnostic Analysis
              </h3>
              <p className="mt-1 max-w-md text-xs text-slate-500">
                Select a persisted deployment job, dependency analysis, or paste a Salesforce error message on the left to generate a grounded troubleshooting report.
              </p>
            </div>
          ) : (
            <div className="space-y-4 rounded border border-[#E2E8F0] bg-white p-4">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E2E8F0] pb-3">
                <div className="flex items-center gap-2">
                  <Sparkles className="h-4 w-4 text-[#2563EB]" />
                  <h3 className="text-sm font-semibold text-slate-900">
                    {result.errorAnalysis?.category || 'Diagnostic Summary'}
                  </h3>
                </div>
                {result.errorAnalysis?.severity && (
                  <StatusBadge status={result.errorAnalysis.severity} showDot />
                )}
              </div>

              {result.llm?.warning && (
                <div className="rounded border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
                  {result.llm.warning}
                </div>
              )}

              <div className="rounded border border-[#E2E8F0] bg-slate-50/70 p-3">
                <FormattedAiMessage content={result.answer} />
              </div>

              {result.verifiedFacts?.length > 0 && (
                <div>
                  <h4 className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-emerald-700">
                    Verified Facts
                  </h4>
                  <ul className="space-y-1 text-xs text-slate-700">
                    {result.verifiedFacts.map((fact, idx) => (
                      <li key={idx} className="flex items-start gap-1.5">
                        <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600" />
                        <span>{fact}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {result.assumptions?.length > 0 && (
                <div>
                  <h4 className="mb-1 text-xs font-semibold uppercase tracking-wide text-amber-700">
                    Assumptions & Unverified Areas
                  </h4>
                  <ul className="list-disc space-y-0.5 pl-4 text-xs text-slate-600">
                    {result.assumptions.map((a, idx) => (
                      <li key={idx}>{a}</li>
                    ))}
                  </ul>
                </div>
              )}

              {result.llm?.usage && (
                <div className="border-t border-[#E2E8F0] pt-2 text-[11px] text-slate-500">
                  Provider: <strong>{result.llm.provider}</strong> · Model:{' '}
                  <strong>{result.llm.model}</strong> · Tokens:{' '}
                  {result.llm.usage.totalTokens} · Est. Cost: $
                  {result.llm.usage.estimatedCostUsd}
                </div>
              )}
            </div>
          )}

          {usageLogs.length > 0 && (
            <div className="rounded border border-[#E2E8F0] bg-white p-4">
              <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-600">
                Recent LLM Token Usage ({usageLogs.length})
              </h3>
              <div className="space-y-1.5 text-xs">
                {usageLogs.slice(0, 5).map((log) => (
                  <div
                    key={log.id}
                    className="flex items-center justify-between rounded border border-[#E2E8F0] px-2.5 py-1.5"
                  >
                    <span>
                      <strong>{log.provider}</strong> ({log.model}) · {log.feature}
                    </span>
                    <span className="tabular-nums text-slate-600">
                      {log.totalTokens} tokens (${log.estimatedCostUsd})
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
