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
            className="stitch-btn-primary text-xs"
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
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

      {/* Oversized Tactile Glowing Quick Action Cards (Stitch Dashboard) */}
      <section aria-label="Quick Actions" className="mb-6 flex flex-col gap-3">
        <div className="flex items-center justify-between">
          <h2 className="font-headline text-[16px] font-semibold text-[#191B23]">
            Quick Actions
          </h2>
          <span className="text-xs text-[#434655]">
            Launch high-frequency DevOps workflows
          </span>
        </div>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {quickActions.map((action, idx) => {
            const Icon = action.icon;
            const isHero = idx === 0;
            return (
              <button
                key={action.label}
                type="button"
                onClick={action.onClick}
                className={`group flex h-full flex-col justify-between gap-4 rounded-[16px] p-5 text-left transition-all duration-150 active:scale-[0.98] ${
                  isHero
                    ? 'bg-[#004AC6] text-white shadow-xl shadow-[#2563EB]/30 ring-1 ring-[#2563EB]/50 hover:bg-[#2563EB]'
                    : 'border border-[#004AC6]/25 bg-white/90 text-[#191B23] shadow-lg shadow-[#2563EB]/10 backdrop-blur-xl hover:border-[#2563EB] hover:shadow-xl hover:shadow-[#2563EB]/20'
                }`}
              >
                <div className="flex w-full items-center justify-between">
                  <span
                    className={`flex h-11 w-11 items-center justify-center rounded-[12px] ${
                      isHero
                        ? 'bg-white/20 text-white'
                        : 'bg-[#DBE1FF] text-[#182D63]'
                    }`}
                  >
                    <Icon className="h-5 w-5" aria-hidden="true" />
                  </span>
                  <ArrowRight
                    className={`h-4 w-4 transition-transform group-hover:translate-x-0.5 ${
                      isHero ? 'text-white' : 'text-[#004AC6]'
                    }`}
                    aria-hidden="true"
                  />
                </div>
                <div>
                  <div
                    className={`font-headline text-[15px] font-semibold ${
                      isHero ? 'text-white' : 'text-[#191B23]'
                    }`}
                  >
                    {action.label}
                  </div>
                  <div
                    className={`mt-1 text-xs ${
                      isHero ? 'text-[#EEEFFF]/90' : 'text-[#434655]'
                    }`}
                  >
                    {action.description}
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      </section>

      {/* Main Content Split */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
        {/* Recent Activity Table */}
        <section className="lg:col-span-2" aria-labelledby="recent-activity-heading">
          <div className="mb-3 flex items-center justify-between">
            <div>
              <h2
                id="recent-activity-heading"
                className="font-headline text-[16px] font-semibold text-[#191B23]"
              >
                Recent Activity
              </h2>
              <p className="text-xs text-[#434655]">
                Latest deployment and validation jobs across environments
              </p>
            </div>
            <button
              type="button"
              onClick={() => navigate('/deployment-tracker')}
              className="text-xs font-semibold text-[#004AC6] hover:underline"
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

        {/* Connected Environments */}
        <aside className="space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="font-headline text-[16px] font-semibold text-[#191B23]">
              Environment Status
            </h2>
            <button
              type="button"
              onClick={() => navigate('/organizations')}
              className="text-xs font-semibold text-[#004AC6] hover:underline"
            >
              Manage
            </button>
          </div>

          <div className="stitch-glass-card p-5">
            {organizations.length === 0 ? (
              <p className="text-xs text-[#434655]">
                No Salesforce organizations connected yet. Click Manage to connect an environment.
              </p>
            ) : (
              <ul className="divide-y divide-[#C3C6D7]/45">
                {organizations.map((org) => (
                  <li
                    key={org.id}
                    className="flex items-center justify-between gap-2 py-3 first:pt-0 last:pb-0"
                  >
                    <div className="min-w-0">
                      <div className="font-headline truncate text-[13px] font-semibold text-[#191B23]">
                        {org.name}
                      </div>
                      <div className="font-mono text-[11px] text-[#434655]">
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
