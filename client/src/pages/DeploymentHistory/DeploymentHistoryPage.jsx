import { useEffect, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  FileSpreadsheet,
  History,
  TrendingUp,
  XCircle,
} from 'lucide-react';
import deploymentService from '../../services/deploymentService';
import trackerService from '../../services/trackerService';
import PageHeader from '../../components/common/PageHeader';
import StatCard from '../../components/common/StatCard';
import DataTable from '../../components/common/DataTable';
import StatusBadge from '../../components/common/StatusBadge';
import LoadingState from '../../components/common/LoadingState';
import { useAppContext } from '../../context/AppContext';

export default function DeploymentHistoryPage() {
  const { openAiAgent } = useAppContext();
  const [analytics, setAnalytics] = useState(null);
  const [jobs, setJobs] = useState([]);
  const [loading, setLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState('');

  useEffect(() => {
    let cancelled = false;
    Promise.all([
      deploymentService.getAnalytics(),
      deploymentService.listJobs({ limit: 50 }),
    ])
      .then(([analyticsRes, jobsRes]) => {
        if (cancelled) return;
        setAnalytics(analyticsRes.data);
        setJobs(jobsRes.data || []);
      })
      .catch((err) => {
        if (!cancelled) setErrorMessage(err.message || 'Failed to load history analytics.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const handleExportExcel = async () => {
    try {
      const blob = await trackerService.exportWorkbook({ format: 'xlsx' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'deploy-studio-history.xlsx';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    } catch (err) {
      setErrorMessage(err.message || 'Excel export failed.');
    }
  };

  const summary = analytics?.summary || {
    totalJobs: 0,
    validationsTotal: 0,
    validationsPassed: 0,
    deploymentsTotal: 0,
    deploymentsSucceeded: 0,
    failedCount: 0,
    successRate: 0,
  };

  const failingColumns = [
    {
      key: 'fullName',
      header: 'Component',
      render: (row) => (
        <div>
          <div className="font-mono text-xs font-medium text-slate-900">
            {row.fullName}
          </div>
          <div className="text-[11px] text-slate-500">{row.metadataType}</div>
        </div>
      ),
    },
    {
      key: 'failureCount',
      header: 'Failures',
      align: 'right',
      render: (row) => (
        <span className="rounded bg-red-50 px-2 py-0.5 text-xs font-semibold text-red-700">
          {row.failureCount}
        </span>
      ),
    },
    {
      key: 'lastError',
      header: 'Most Recent Error',
      cellClassName: 'text-xs text-slate-600 max-w-md',
    },
  ];

  const historyColumns = [
    {
      key: 'deploymentName',
      header: 'Release / Validation',
      render: (row) => (
        <div>
          <div className="font-medium text-slate-900">{row.deploymentName}</div>
          <div className="font-mono text-[11px] text-slate-500">
            {row.sfAsyncId || row.jobId}
          </div>
        </div>
      ),
    },
    {
      key: 'pipeline',
      header: 'Route',
      render: (row) => (
        <span className="text-xs text-slate-700">
          {row.sourceOrg?.name} → <strong>{row.targetOrg?.name}</strong>
        </span>
      ),
    },
    {
      key: 'checkOnly',
      header: 'Mode',
      render: (row) => (
        <span className="rounded bg-slate-100 px-2 py-0.5 text-xs text-slate-700">
          {row.checkOnly ? 'Validation' : 'Deploy'}
        </span>
      ),
    },
    {
      key: 'status',
      header: 'Outcome',
      render: (row) => <StatusBadge status={row.status} showDot />,
    },
    {
      key: 'startedAt',
      header: 'Timestamp',
      cellClassName: 'text-xs text-slate-500 tabular-nums whitespace-nowrap',
      render: (row) => (row.completedAt || row.startedAt || '').slice(0, 16).replace('T', ' '),
    },
    {
      key: 'actions',
      header: 'Actions',
      align: 'right',
      render: (row) =>
        row.status === 'Failed' ? (
          <button
            type="button"
            onClick={() =>
              openAiAgent({
                jobId: row.jobId,
                question: `Diagnose why "${row.deploymentName}" (${row.jobId}) failed and explain how to fix it.`,
              })
            }
            className="text-xs font-medium text-[#2563EB] hover:underline"
          >
            Diagnose
          </button>
        ) : (
          <span className="text-xs text-slate-400">—</span>
        ),
    },
  ];

  return (
    <div>
      <PageHeader
        title="Deployment History & Analytics"
        description="Analyze historical validation and deployment trends, target org success rates, and recurring component failures."
        actions={
          <button
            type="button"
            onClick={handleExportExcel}
            className="inline-flex h-8.5 items-center gap-1.5 rounded border border-[#E2E8F0] bg-white px-3.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            <FileSpreadsheet className="h-3.5 w-3.5 text-emerald-700" aria-hidden="true" />
            Export Excel Report
          </button>
        }
      />

      {errorMessage && (
        <div
          role="alert"
          className="mb-4 flex items-center gap-2 rounded border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-800"
        >
          <AlertCircle className="h-4 w-4 shrink-0 text-red-600" />
          <span>{errorMessage}</span>
        </div>
      )}

      {loading ? (
        <LoadingState message="Computing deployment history analytics..." />
      ) : (
        <div className="space-y-5">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <StatCard
              label="Total Executions"
              value={summary.totalJobs}
              sublabel={`${summary.validationsTotal} validations · ${summary.deploymentsTotal} deploys`}
              icon={History}
              tone="primary"
            />
            <StatCard
              label="Overall Success Rate"
              value={`${summary.successRate}%`}
              sublabel="Completed runs"
              icon={TrendingUp}
              tone="success"
            />
            <StatCard
              label="Succeeded"
              value={summary.validationsPassed + summary.deploymentsSucceeded}
              sublabel="Validations + deployments"
              icon={CheckCircle2}
              tone="success"
            />
            <StatCard
              label="Failed Runs"
              value={summary.failedCount}
              sublabel="Require troubleshooting"
              icon={XCircle}
              tone="danger"
            />
          </div>

          {/* Trends & Target Org Breakdown */}
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <div className="rounded border border-[#E2E8F0] bg-white p-4">
              <h2 className="mb-3 text-sm font-semibold text-slate-900">
                Daily Execution Trend
              </h2>
              {(analytics?.trends || []).length === 0 ? (
                <p className="text-xs text-slate-500">
                  No historical executions recorded yet.
                </p>
              ) : (
                <div className="space-y-2">
                  {analytics.trends.map((day) => (
                    <div
                      key={day.date}
                      className="flex items-center justify-between rounded border border-[#E2E8F0] px-3 py-2 text-xs"
                    >
                      <span className="font-mono text-slate-700">{day.date}</span>
                      <div className="flex items-center gap-3">
                        <span className="text-emerald-700">
                          Succeeded: <strong>{day.succeeded}</strong>
                        </span>
                        <span className="text-red-700">
                          Failed: <strong>{day.failed}</strong>
                        </span>
                        <span className="text-slate-500">Total: {day.total}</span>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="rounded border border-[#E2E8F0] bg-white p-4">
              <h2 className="mb-3 text-sm font-semibold text-slate-900">
                Target Environment Outcomes
              </h2>
              {(analytics?.targetOrgBreakdown || []).length === 0 ? (
                <p className="text-xs text-slate-500">
                  No target environment deployments recorded yet.
                </p>
              ) : (
                <div className="space-y-2">
                  {analytics.targetOrgBreakdown.map((org) => (
                    <div
                      key={org.targetOrgName}
                      className="flex items-center justify-between rounded border border-[#E2E8F0] px-3 py-2 text-xs"
                    >
                      <span className="font-medium text-slate-800">
                        {org.targetOrgName}
                      </span>
                      <div className="flex items-center gap-3">
                        <span className="text-emerald-700">
                          {org.succeeded} passed
                        </span>
                        <span className="text-red-700">{org.failed} failed</span>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          <div>
            <h2 className="mb-2 text-sm font-semibold text-slate-900">
              Frequently Failing Components
            </h2>
            <DataTable
              columns={failingColumns}
              data={analytics?.frequentlyFailingComponents || []}
              rowKey={(r) => `${r.metadataType}::${r.fullName}`}
              emptyIcon={CheckCircle2}
              emptyTitle="No recurring component failures"
              emptyDescription="Failed validation or deployment components will be aggregated here automatically."
            />
          </div>

          <div>
            <h2 className="mb-2 text-sm font-semibold text-slate-900">
              Execution Audit Log
            </h2>
            <DataTable
              columns={historyColumns}
              data={jobs}
              rowKey="jobId"
              emptyIcon={History}
              emptyTitle="No deployment history recorded"
              emptyDescription="Validation and deployment runs appear here once executed."
            />
          </div>
        </div>
      )}
    </div>
  );
}
