import { useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Building2,
  Rocket,
  CheckCircle2,
  XCircle,
  Clock,
  Plus,
  GitCompareArrows,
  PackagePlus,
  History,
  ArrowRight,
} from 'lucide-react';
import { useAppContext } from '../../context/AppContext';
import PageHeader from '../../components/common/PageHeader';
import StatCard from '../../components/common/StatCard';
import DataTable from '../../components/common/DataTable';
import StatusBadge from '../../components/common/StatusBadge';

export default function DashboardPage() {
  const navigate = useNavigate();
  const { organizations, deployments } = useAppContext();

  const stats = useMemo(() => {
    const connectedOrgs = organizations.filter(
      (org) => org.connectionStatus === 'Connected'
    ).length;
    const totalDeployments = deployments.length;
    const succeeded = deployments.filter(
      (d) => d.status === 'Succeeded' || d.deploymentStatus === 'Succeeded'
    ).length;
    const failed = deployments.filter(
      (d) => d.status === 'Failed' || d.deploymentStatus === 'Failed'
    ).length;
    const pendingValidations = deployments.filter(
      (d) =>
        d.validationStatus === 'Pending' ||
        d.validationStatus === 'In Progress'
    ).length;

    return {
      connectedOrgs,
      totalDeployments,
      succeeded,
      failed,
      pendingValidations,
    };
  }, [organizations, deployments]);

  const recentColumns = [
    {
      key: 'deploymentName',
      header: 'Deployment',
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
      key: 'route',
      header: 'Pipeline',
      render: (row) => {
        const src = row.sourceOrg?.name || row.sourceOrg || '—';
        const tgt = row.targetOrg?.name || row.targetOrg || '—';
        return (
          <div className="flex items-center gap-1.5 text-xs text-slate-600">
            <span className="max-w-[130px] truncate">{src.split(' (')[0]}</span>
            <ArrowRight className="h-3 w-3 shrink-0 text-slate-400" aria-hidden="true" />
            <span className="max-w-[130px] truncate font-medium text-slate-800">
              {tgt.split(' (')[0]}
            </span>
          </div>
        );
      },
    },
    {
      key: 'componentCount',
      header: 'Items',
      align: 'right',
      render: (row) => (
        <span className="tabular-nums text-slate-700">{row.componentCount}</span>
      ),
    },
    {
      key: 'deploymentStatus',
      header: 'Status',
      render: (row) => <StatusBadge status={row.status || row.deploymentStatus} showDot />,
    },
    {
      key: 'validationStatus',
      header: 'Validation',
      render: (row) => <StatusBadge status={row.validationStatus} />,
    },
    {
      key: 'deploymentDate',
      header: 'Date',
      cellClassName: 'whitespace-nowrap text-xs text-slate-500 tabular-nums',
      render: (row) =>
        (row.completedAt || row.startedAt || row.deploymentDate || '')
          .slice(0, 16)
          .replace('T', ' ') || '—',
    },
  ];

  const quickActions = [
    {
      label: 'Connect Organization',
      description: 'Register a Salesforce sandbox or production org',
      icon: Plus,
      onClick: () => navigate('/organizations'),
    },
    {
      label: 'Compare Organizations',
      description: 'Inspect metadata differences across environments',
      icon: GitCompareArrows,
      onClick: () => navigate('/org-comparison'),
    },
    {
      label: 'Create Deployment Package',
      description: 'Assemble metadata components for release',
      icon: PackagePlus,
      onClick: () => navigate('/package-builder'),
    },
    {
      label: 'View Deployment History',
      description: 'Review past release jobs and audit logs',
      icon: History,
      onClick: () => navigate('/deployment-history'),
    },
  ];

  return (
    <div>
      <PageHeader
        title="Dashboard"
        description="Overview of connected Salesforce organizations, recent deployments, and validation status."
        actions={
          <button
            type="button"
            onClick={() => navigate('/organizations')}
            className="inline-flex h-8.5 items-center gap-1.5 rounded bg-[#2563EB] px-3.5 text-xs font-medium text-white hover:bg-[#1D4ED8]"
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            Connect Organization
          </button>
        }
      />

      {/* KPI Cards */}
      <div className="mb-6 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-5">
        <StatCard
          label="Connected Orgs"
          value={stats.connectedOrgs}
          sublabel={`${organizations.length} total environments`}
          icon={Building2}
          tone="primary"
          onClick={() => navigate('/organizations')}
        />
        <StatCard
          label="Executions"
          value={stats.totalDeployments}
          sublabel="Validations & deployments"
          icon={Rocket}
          tone="neutral"
          onClick={() => navigate('/deployment-tracker')}
        />
        <StatCard
          label="Successful"
          value={stats.succeeded}
          sublabel="Completed cleanly"
          icon={CheckCircle2}
          tone="success"
        />
        <StatCard
          label="Failed"
          value={stats.failed}
          sublabel="Requires inspection"
          icon={XCircle}
          tone="danger"
        />
        <StatCard
          label="Pending Validations"
          value={stats.pendingValidations}
          sublabel="Awaiting verification"
          icon={Clock}
          tone="warning"
        />
      </div>

      {/* Main Content Split */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
        {/* Recent Activity Table */}
        <section className="lg:col-span-2" aria-labelledby="recent-activity-heading">
          <div className="mb-2.5 flex items-center justify-between">
            <div>
              <h2
                id="recent-activity-heading"
                className="text-sm font-semibold text-slate-900"
              >
                Recent Activity
              </h2>
              <p className="text-xs text-slate-500">
                Latest deployment and validation jobs across environments
              </p>
            </div>
            <button
              type="button"
              onClick={() => navigate('/deployment-tracker')}
              className="text-xs font-medium text-[#2563EB] hover:underline"
            >
              View Deployment Tracker
            </button>
          </div>

          <DataTable
            columns={recentColumns}
            data={deployments.slice(0, 5)}
            rowKey="jobId"
            emptyIcon={Rocket}
            emptyTitle="No validations or deployments yet"
            emptyDescription="Validate or deploy a package to see recent activity here."
          />
        </section>

        {/* Quick Actions & Connected Environments */}
        <aside className="space-y-5">
          <div className="rounded border border-[#E2E8F0] bg-white p-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
            <h2 className="text-sm font-semibold text-slate-900">
              Quick Actions
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Common DevOps navigation workflows
            </p>
            <div className="mt-3 space-y-2">
              {quickActions.map((action) => {
                const Icon = action.icon;
                return (
                  <button
                    key={action.label}
                    type="button"
                    onClick={action.onClick}
                    className="flex w-full items-start gap-3 rounded border border-[#E2E8F0] bg-slate-50/50 p-2.5 text-left transition-colors hover:border-blue-300 hover:bg-blue-50/40"
                  >
                    <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded bg-white text-[#2563EB] ring-1 ring-[#E2E8F0]">
                      <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="text-xs font-semibold text-slate-800">
                        {action.label}
                      </div>
                      <div className="mt-0.5 text-[11px] text-slate-500">
                        {action.description}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="rounded border border-[#E2E8F0] bg-white p-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-slate-900">
                Environment Status
              </h2>
              <button
                type="button"
                onClick={() => navigate('/organizations')}
                className="text-xs font-medium text-[#2563EB] hover:underline"
              >
                Manage
              </button>
            </div>
            {organizations.length === 0 ? (
              <p className="mt-3 text-xs text-slate-500">
                No Salesforce organizations connected yet. Click Manage to connect an environment.
              </p>
            ) : (
              <ul className="mt-3 divide-y divide-[#E2E8F0]">
                {organizations.map((org) => (
                  <li
                    key={org.id}
                    className="flex items-center justify-between gap-2 py-2 first:pt-0 last:pb-0"
                  >
                    <div className="min-w-0">
                      <div className="truncate text-xs font-medium text-slate-800">
                        {org.name}
                      </div>
                      <div className="text-[11px] text-slate-500">
                        {org.alias} • {org.environmentType}
                      </div>
                    </div>
                    <StatusBadge status={org.connectionStatus} showDot />
                  </li>
                ))}
              </ul>
            )}
          </div>
        </aside>
      </div>
    </div>
  );
}
