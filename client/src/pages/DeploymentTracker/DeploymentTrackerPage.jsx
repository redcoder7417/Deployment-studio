import { useMemo, useState } from 'react';
import {
  AlertCircle,
  ClipboardCheck,
  Download,
  FileSpreadsheet,
  RefreshCw,
} from 'lucide-react';
import { useAppContext } from '../../context/AppContext';
import trackerService from '../../services/trackerService';
import PageHeader from '../../components/common/PageHeader';
import SearchInput from '../../components/common/SearchInput';
import FilterDropdown from '../../components/common/FilterDropdown';
import DataTable from '../../components/common/DataTable';
import StatusBadge from '../../components/common/StatusBadge';

export default function DeploymentTrackerPage() {
  const { deployments, deploymentsLoading, refreshDeployments } = useAppContext();

  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [validationFilter, setValidationFilter] = useState('');
  const [isExporting, setIsExporting] = useState(false);
  const [exportError, setExportError] = useState('');

  const filteredDeployments = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return deployments.filter((dep) => {
      const srcName = dep.sourceOrg?.name || dep.sourceOrg || '';
      const tgtName = dep.targetOrg?.name || dep.targetOrg || '';
      const sfId = dep.sfAsyncId || dep.jobId || '';
      const matchesSearch =
        !q ||
        (dep.deploymentName || '').toLowerCase().includes(q) ||
        sfId.toLowerCase().includes(q) ||
        String(dep.jobId || '').toLowerCase().includes(q) ||
        srcName.toLowerCase().includes(q) ||
        tgtName.toLowerCase().includes(q);
      const matchesStatus =
        !statusFilter || dep.deploymentStatus === statusFilter;
      const matchesValidation =
        !validationFilter || dep.validationStatus === validationFilter;
      return matchesSearch && matchesStatus && matchesValidation;
    });
  }, [deployments, searchQuery, statusFilter, validationFilter]);

  const handleExport = async (format) => {
    setIsExporting(true);
    setExportError('');
    try {
      const blob = await trackerService.exportWorkbook({
        format,
        search: searchQuery,
      });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `deploy-studio-tracker.${format}`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);
    } catch (err) {
      setExportError(err.message || `Failed to export ${format.toUpperCase()} workbook.`);
    } finally {
      setIsExporting(false);
    }
  };

  const columns = [
    {
      key: 'deploymentName',
      header: 'Deployment Name',
      render: (row) => (
        <div>
          <div className="font-medium text-slate-900">{row.deploymentName}</div>
          <div className="text-[11px] text-slate-500">
            By {row.initiatedBy || 'Deploy Studio User'}
          </div>
        </div>
      ),
    },
    {
      key: 'sourceOrg',
      header: 'Source Org',
      cellClassName: 'text-xs text-slate-700',
      render: (row) => row.sourceOrg?.name || row.sourceOrg || '—',
    },
    {
      key: 'targetOrg',
      header: 'Target Org',
      cellClassName: 'text-xs font-medium text-slate-800',
      render: (row) => row.targetOrg?.name || row.targetOrg || '—',
    },
    {
      key: 'componentCount',
      header: 'Components',
      align: 'right',
      render: (row) => (
        <span className="tabular-nums font-medium text-slate-800">
          {row.componentCount}
        </span>
      ),
    },
    {
      key: 'deploymentStatus',
      header: 'Deployment Status',
      render: (row) => <StatusBadge status={row.deploymentStatus} showDot />,
    },
    {
      key: 'validationStatus',
      header: 'Validation Status',
      render: (row) => <StatusBadge status={row.validationStatus} showDot />,
    },
    {
      key: 'deploymentDate',
      header: 'Date',
      cellClassName: 'text-xs text-slate-500 tabular-nums whitespace-nowrap',
      render: (row) =>
        (row.completedAt || row.startedAt || row.deploymentDate || '')
          .slice(0, 16)
          .replace('T', ' ') || '—',
    },
    {
      key: 'jobId',
      header: 'Job ID',
      render: (row) => (
        <code className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[11px] text-slate-700">
          {row.sfAsyncId || row.jobId}
        </code>
      ),
    },
  ];

  return (
    <div>
      <PageHeader
        title="Deployment Tracker"
        description="Track persisted validation & deployment executions, Salesforce Async Job IDs, and export Excel workbooks."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => refreshDeployments?.()}
              className="inline-flex h-8.5 items-center gap-1.5 rounded border border-[#E2E8F0] bg-white px-3 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              <RefreshCw className="h-3.5 w-3.5 text-slate-500" aria-hidden="true" />
              Refresh
            </button>
            <button
              type="button"
              onClick={() => handleExport('csv')}
              disabled={isExporting}
              className="inline-flex h-8.5 items-center gap-1.5 rounded border border-[#E2E8F0] bg-white px-3 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
            >
              <Download className="h-3.5 w-3.5 text-slate-500" aria-hidden="true" />
              Export CSV
            </button>
            <button
              type="button"
              onClick={() => handleExport('xlsx')}
              disabled={isExporting}
              className="inline-flex h-8.5 items-center gap-1.5 rounded bg-[#2563EB] px-3.5 text-xs font-medium text-white hover:bg-[#1D4ED8] disabled:opacity-50"
            >
              <FileSpreadsheet className="h-3.5 w-3.5" aria-hidden="true" />
              {isExporting ? 'Generating...' : 'Export Excel (.xlsx)'}
            </button>
          </div>
        }
      />

      {exportError && (
        <div
          role="alert"
          className="mb-4 flex items-center gap-2 rounded border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-800"
        >
          <AlertCircle className="h-4 w-4 shrink-0 text-red-600" />
          <span>{exportError}</span>
        </div>
      )}

      {/* Filter Bar */}
      <div className="mb-4 flex flex-col gap-3 rounded border border-[#E2E8F0] bg-white p-3.5 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-1 flex-col gap-2.5 sm:flex-row sm:items-center">
          <SearchInput
            value={searchQuery}
            onChange={setSearchQuery}
            placeholder="Search deployment name, Job ID, or org..."
            ariaLabel="Search deployment tracker"
            className="w-full sm:max-w-xs"
          />
          <FilterDropdown
            id="tracker-deploy-status"
            value={statusFilter}
            onChange={setStatusFilter}
            placeholder="All Deployment Statuses"
            options={[
              'Succeeded',
              'Failed',
              'In Progress',
              'Pending',
              'Validation Only',
              'Cancelled',
            ]}
            className="w-full sm:w-52"
          />
          <FilterDropdown
            id="tracker-validation-status"
            value={validationFilter}
            onChange={setValidationFilter}
            placeholder="All Validation Statuses"
            options={['Validated', 'Failed', 'Pending', 'In Progress', 'Not Run']}
            className="w-full sm:w-52"
          />
        </div>

        <div className="text-xs text-slate-500">
          <strong className="text-slate-700">{filteredDeployments.length}</strong> of{' '}
          {deployments.length} records
        </div>
      </div>

      <DataTable
        columns={columns}
        data={filteredDeployments}
        rowKey="jobId"
        isLoading={deploymentsLoading}
        loadingMessage="Loading deployment tracker records..."
        emptyIcon={ClipboardCheck}
        emptyTitle="No deployment records yet"
        emptyDescription="Run a check-only validation in Risk & Validation or execute a deployment to track results and export Excel workbooks."
      />
    </div>
  );
}
