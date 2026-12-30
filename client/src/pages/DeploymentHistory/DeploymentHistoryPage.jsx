import { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  Archive,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  FolderOpen,
  History,
  Lock,
  RotateCcw,
  Shield,
  Trash2,
  TrendingUp,
  Upload,
  XCircle,
} from 'lucide-react';
import deploymentService from '../../services/deploymentService';
import trackerService from '../../services/trackerService';
import archiveService from '../../services/archiveService';
import securityService from '../../services/securityService';
import PageHeader from '../../components/common/PageHeader';
import StatCard from '../../components/common/StatCard';
import DataTable from '../../components/common/DataTable';
import StatusBadge from '../../components/common/StatusBadge';
import LoadingState from '../../components/common/LoadingState';
import Modal from '../../components/common/Modal';
import DeploymentPasswordModal from '../../components/security/DeploymentPasswordModal';
import { useAppContext } from '../../context/AppContext';

function formatBytes(bytes) {
  const n = Number(bytes || 0);
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

export default function DeploymentHistoryPage() {
  const { openAiAgent, refreshDeployments } = useAppContext();
  const [analytics, setAnalytics] = useState(null);
  const [jobs, setJobs] = useState([]);
  const [archives, setArchives] = useState([]);
  const [archiveDirectory, setArchiveDirectory] = useState('');
  const [securityStatus, setSecurityStatus] = useState(null);
  const [auditLogs, setAuditLogs] = useState([]);
  const [loading, setLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState('');
  const [successNotice, setSuccessNotice] = useState(null);

  // Reset History modals
  const [resetModalOpen, setResetModalOpen] = useState(false);
  const [resetPassword, setResetPassword] = useState('');
  const [resetConfirmText, setResetConfirmText] = useState('');
  const [resetArchiveDir, setResetArchiveDir] = useState('');
  const [confirmStoreBackup, setConfirmStoreBackup] = useState(false);
  const [downloadCopyAfterReset, setDownloadCopyAfterReset] = useState(true);
  const [backingUpBeforeReset, setBackingUpBeforeReset] = useState(false);
  const [preResetBackupNotice, setPreResetBackupNotice] = useState(null);
  const [resetting, setResetting] = useState(false);
  const [resetError, setResetError] = useState('');
  const [passwordModalOpen, setPasswordModalOpen] = useState(false);
  const [passwordModalMode, setPasswordModalMode] = useState('setup');

  // Restore from Archive modal
  const [restoreModalOpen, setRestoreModalOpen] = useState(false);
  const [inspectedArchive, setInspectedArchive] = useState(null);
  const [inspectLoading, setInspectLoading] = useState(false);
  const [restoreError, setRestoreError] = useState('');
  const [selectedBackupJobId, setSelectedBackupJobId] = useState('');
  const [restoreConfirmChecked, setRestoreConfirmChecked] = useState(false);
  const [restoreOrgConfirm, setRestoreOrgConfirm] = useState('');
  const [restoreTitle, setRestoreTitle] = useState('');
  const [restoring, setRestoring] = useState(false);
  const [uploadedArchiveBase64, setUploadedArchiveBase64] = useState('');
  const [restoreResult, setRestoreResult] = useState(null);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [analyticsRes, jobsRes, archivesRes, secRes, auditRes] = await Promise.all([
        deploymentService.getAnalytics(),
        deploymentService.listJobs({ limit: 50 }),
        archiveService.listArchives().catch(() => null),
        securityService.getStatus().catch(() => null),
        securityService.listAuditLogs(50).catch(() => null),
      ]);
      setAnalytics(analyticsRes.data);
      setJobs(jobsRes.data || []);
      if (archivesRes?.data) {
        setArchives(archivesRes.data.archives || []);
        setArchiveDirectory(archivesRes.data.archiveDirectory || '');
      }
      if (secRes?.data) setSecurityStatus(secRes.data);
      if (auditRes?.data) setAuditLogs(auditRes.data || []);
    } catch (err) {
      setErrorMessage(err.message || 'Failed to load history analytics.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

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

  const handleDownloadArchive = async (archive) => {
    try {
      const response = await archiveService.downloadArchiveBlob(archive.archiveId);
      const blob =
        response.data instanceof Blob
          ? response.data
          : new Blob([response.data], { type: 'application/zip' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = archive.fileName || `${archive.archiveId}.zip`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    } catch (err) {
      setErrorMessage(
        err.response?.data?.message || err.message || 'Archive download failed.'
      );
    }
  };

  const handleOpenResetHistory = async () => {
    setResetError('');
    setResetPassword('');
    setResetConfirmText('');
    setResetArchiveDir(archiveDirectory || '');
    setConfirmStoreBackup(false);
    setDownloadCopyAfterReset(true);
    setPreResetBackupNotice(null);
    let currentStatus = securityStatus;
    try {
      const res = await securityService.getStatus();
      currentStatus = res?.data || currentStatus;
      setSecurityStatus(currentStatus);
    } catch {
      // fallback to cached status
    }

    if (!currentStatus?.hasPassword) {
      setPasswordModalMode('setup');
      setPasswordModalOpen(true);
      return;
    }
    setResetModalOpen(true);
  };

  const handleChooseResetArchiveFolder = async () => {
    if (typeof window.deployStudioDesktop?.selectArchiveFolder !== 'function') return;
    try {
      const res = await window.deployStudioDesktop.selectArchiveFolder(
        resetArchiveDir || archiveDirectory || ''
      );
      if (!res?.canceled && res?.folderPath) {
        setResetArchiveDir(res.folderPath);
        setResetError('');
      }
    } catch {
      // Ignore canceled dialog
    }
  };

  const handleDownloadBackupZipBeforeReset = async () => {
    setBackingUpBeforeReset(true);
    setResetError('');
    try {
      const res = await archiveService.prepareBackupArchive({
        archiveDir: resetArchiveDir.trim() || null,
      });
      const createdArchive = res?.data?.archive;
      if (createdArchive) {
        await handleDownloadArchive(createdArchive);
        setPreResetBackupNotice(
          `Verified backup ZIP stored & downloaded: ${createdArchive.fileName}`
        );
        setConfirmStoreBackup(true);
        await loadAll();
      }
    } catch (err) {
      setResetError(
        err.response?.data?.message ||
          err.message ||
          'Failed to create backup ZIP before reset.'
      );
    } finally {
      setBackingUpBeforeReset(false);
    }
  };

  const handleSubmitResetHistory = async (e) => {
    e.preventDefault();
    setResetError('');
    if (!confirmStoreBackup) {
      setResetError('Confirm storing a verified backup archive ZIP before resetting history.');
      return;
    }
    if (!resetPassword) {
      setResetError('Enter your deployment password.');
      return;
    }
    if (resetConfirmText.trim() !== 'RESET HISTORY') {
      setResetError('Type RESET HISTORY exactly to confirm.');
      return;
    }

    setResetting(true);
    try {
      const res = await archiveService.resetHistory({
        password: resetPassword,
        confirmText: resetConfirmText.trim(),
        archiveDir: resetArchiveDir.trim() || null,
      });
      const createdArchive = res?.data?.archive || null;
      if (downloadCopyAfterReset && createdArchive?.archiveId) {
        await handleDownloadArchive(createdArchive).catch(() => {});
      }
      setResetModalOpen(false);
      setResetPassword('');
      setResetConfirmText('');
      setSuccessNotice({
        message: `History archived to ${createdArchive?.fileName || 'verified archive'} (${res?.data?.deletedJobs || 0} job(s) cleared, deployment password cleared).`,
        archive: createdArchive,
      });
      await loadAll();
      refreshDeployments?.();
    } catch (err) {
      setResetError(
        err.response?.data?.message ||
          err.message ||
          'History reset failed.'
      );
      securityService
        .getStatus()
        .then((res) => setSecurityStatus(res?.data || null))
        .catch(() => {});
    } finally {
      setResetting(false);
    }
  };

  const handleOpenRestoreModal = async (archive = null) => {
    setRestoreError('');
    setRestoreResult(null);
    setInspectedArchive(null);
    setSelectedBackupJobId('');
    setRestoreConfirmChecked(false);
    setRestoreOrgConfirm('');
    setRestoreTitle('');
    setUploadedArchiveBase64('');
    setRestoreModalOpen(true);

    if (archive?.archiveId) {
      setInspectLoading(true);
      try {
        const res = await archiveService.inspectArchive(archive.archiveId);
        const data = res.data;
        setInspectedArchive(data);
        const firstBackup = (data.backups || []).find((b) => b.hasRestorableBackup) || data.backups?.[0];
        if (firstBackup) {
          setSelectedBackupJobId(firstBackup.jobId);
          setRestoreTitle(`Restore: ${firstBackup.title}`);
        }
      } catch (err) {
        setRestoreError(
          err.response?.data?.message || err.message || 'Archive verification failed.'
        );
      } finally {
        setInspectLoading(false);
      }
    }
  };

  const handleUploadArchiveFile = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setRestoreError('');
    setRestoreResult(null);
    setInspectLoading(true);
    try {
      const buffer = await file.arrayBuffer();
      const bytes = new Uint8Array(buffer);
      let binary = '';
      for (let i = 0; i < bytes.length; i += 1) {
        binary += String.fromCharCode(bytes[i]);
      }
      const b64 = btoa(binary);
      setUploadedArchiveBase64(b64);
      const res = await archiveService.inspectUploadedArchive(b64);
      const data = res.data;
      setInspectedArchive(data);
      const firstBackup = (data.backups || []).find((b) => b.hasRestorableBackup) || data.backups?.[0];
      if (firstBackup) {
        setSelectedBackupJobId(firstBackup.jobId);
        setRestoreTitle(`Restore: ${firstBackup.title}`);
      }
    } catch (err) {
      setRestoreError(
        err.response?.data?.message || err.message || 'Uploaded archive failed checksum verification.'
      );
      setInspectedArchive(null);
    } finally {
      setInspectLoading(false);
    }
  };

  const selectedBackup = (inspectedArchive?.backups || []).find(
    (b) => b.jobId === selectedBackupJobId
  );
  const selectedBackupIsProd =
    selectedBackup?.matchedConnectedOrg?.environmentType === 'Production' ||
    selectedBackup?.targetOrg?.environmentType === 'Production';
  const expectedRestoreProdName =
    selectedBackup?.matchedConnectedOrg?.name || selectedBackup?.targetOrg?.name || '';

  const handleExecuteRestore = async () => {
    if (!inspectedArchive || !selectedBackup || !restoreConfirmChecked) return;
    setRestoring(true);
    setRestoreError('');
    try {
      const payload = {
        ...(inspectedArchive.archive?.archiveId
          ? { archiveId: inspectedArchive.archive.archiveId }
          : { archiveBase64: uploadedArchiveBase64 }),
        jobId: selectedBackup.jobId,
        targetOrgId: selectedBackup.matchedConnectedOrg?.id,
        confirmDeploy: true,
        deploymentName: restoreTitle.trim() || `Restore: ${selectedBackup.title}`,
        ...(selectedBackupIsProd
          ? { confirmOrgName: restoreOrgConfirm.trim() }
          : {}),
      };
      const res = await archiveService.restoreFromArchive(payload);
      setRestoreResult(res.data);
      await loadAll();
      refreshDeployments?.();
    } catch (err) {
      setRestoreError(
        err.response?.data?.message || err.message || 'Archive restore failed.'
      );
    } finally {
      setRestoring(false);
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

  const archiveColumns = [
    {
      key: 'fileName',
      header: 'Archive ZIP',
      render: (row) => (
        <div>
          <div className="font-mono text-xs font-medium text-slate-900">
            {row.fileName}
          </div>
          <div className="font-mono text-[10px] text-slate-500">
            SHA-256: {String(row.manifestSha256 || '').slice(0, 16)}...
          </div>
        </div>
      ),
    },
    {
      key: 'jobCount',
      header: 'Jobs / Backups',
      render: (row) => (
        <span className="text-xs text-slate-700">
          {row.jobCount} jobs · {row.backupCount} backups
        </span>
      ),
    },
    {
      key: 'sizeBytes',
      header: 'Size',
      render: (row) => (
        <span className="text-xs tabular-nums text-slate-600">
          {formatBytes(row.sizeBytes)}
        </span>
      ),
    },
    {
      key: 'createdAt',
      header: 'Archived At',
      cellClassName: 'text-xs text-slate-500 tabular-nums whitespace-nowrap',
      render: (row) => String(row.createdAt || '').slice(0, 16).replace('T', ' '),
    },
    {
      key: 'actions',
      header: 'Actions',
      align: 'right',
      render: (row) => (
        <div className="inline-flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => handleDownloadArchive(row)}
            disabled={!row.existsOnDisk}
            className="inline-flex items-center gap-1 rounded border border-[#E2E8F0] bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40"
          >
            <Download className="h-3 w-3" />
            Download
          </button>
          <button
            type="button"
            onClick={() => handleOpenRestoreModal(row)}
            disabled={!row.existsOnDisk}
            className="inline-flex items-center gap-1 rounded border border-[#2563EB]/30 bg-[#DBE1FF]/40 px-2.5 py-1 text-xs font-medium text-[#004AC6] hover:bg-[#DBE1FF] disabled:opacity-40"
          >
            <RotateCcw className="h-3 w-3" />
            Restore
          </button>
        </div>
      ),
    },
  ];

  const auditColumns = [
    {
      key: 'createdAt',
      header: 'Timestamp',
      cellClassName: 'text-xs text-slate-500 tabular-nums whitespace-nowrap',
      render: (row) => String(row.createdAt || '').slice(0, 19).replace('T', ' '),
    },
    {
      key: 'eventType',
      header: 'Security Event',
      render: (row) => (
        <span className="font-mono text-xs font-medium text-slate-800">
          {row.eventType}
        </span>
      ),
    },
    {
      key: 'outcome',
      header: 'Outcome',
      render: (row) => <StatusBadge status={row.outcome} showDot />,
    },
    {
      key: 'details',
      header: 'Details',
      render: (row) => (
        <span className="text-xs text-slate-600">
          {row.details?.archiveFileName
            ? `Archive: ${row.details.archiveFileName}`
            : row.details?.jobId
              ? `Job: ${row.details.jobId}`
              : row.details?.reason || row.actor || '—'}
        </span>
      ),
    },
  ];

  return (
    <div>
      <PageHeader
        title="Deployment History & Analytics"
        description="Analyze historical validation and deployment trends, archive history safely, and restore verified backups."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => handleOpenRestoreModal(null)}
              className="stitch-btn-secondary text-xs"
            >
              <RotateCcw className="h-4 w-4 text-[#004AC6]" aria-hidden="true" />
              Restore from Archive
            </button>
            <button
              type="button"
              onClick={handleOpenResetHistory}
              className="stitch-btn-destructive text-xs"
            >
              <Trash2 className="h-4 w-4" aria-hidden="true" />
              Reset History
            </button>
            <button
              type="button"
              onClick={handleExportExcel}
              className="stitch-btn-secondary text-xs"
            >
              <FileSpreadsheet className="h-4 w-4 text-[#0F766E]" aria-hidden="true" />
              Export Excel Report
            </button>
          </div>
        }
      />

      {archiveDirectory && (
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-[12px] border border-[#C3C6D7]/70 bg-white/80 px-4 py-2.5 text-xs text-slate-700">
          <div className="flex items-center gap-2">
            <FolderOpen className="h-4 w-4 text-[#004AC6]" aria-hidden="true" />
            <span className="font-semibold text-slate-900">Archive Folder:</span>
            <code className="rounded bg-slate-100 px-2 py-0.5 font-mono text-[11px] text-slate-800">
              {archiveDirectory}
            </code>
          </div>
          <div className="flex items-center gap-2 text-[11px] text-slate-500">
            <Shield className="h-3.5 w-3.5 text-slate-500" />
            <span>
              Deployment Password:{' '}
              {securityStatus?.hasPassword ? 'Configured' : 'Not Configured'}
            </span>
          </div>
        </div>
      )}

      {successNotice && (
        <div
          role="status"
          className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs text-emerald-900"
        >
          <span className="inline-flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
            <span>{successNotice.message}</span>
          </span>
          {successNotice.archive && (
            <button
              type="button"
              onClick={() => handleDownloadArchive(successNotice.archive)}
              className="inline-flex items-center gap-1 rounded border border-emerald-300 bg-white px-2.5 py-1 text-xs font-medium text-emerald-800 hover:bg-emerald-100"
            >
              <Download className="h-3 w-3" />
              Download Archive ZIP
            </button>
          )}
        </div>
      )}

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
            <div className="stitch-glass-card p-5">
              <h2 className="font-headline mb-3 text-[15px] font-semibold text-[#191B23]">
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

            <div className="stitch-glass-card p-5">
              <h2 className="font-headline mb-3 text-[15px] font-semibold text-[#191B23]">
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

          <div>
            <h2 className="mb-2 flex items-center gap-2 text-sm font-semibold text-slate-900">
              <Archive className="h-4 w-4 text-[#004AC6]" aria-hidden="true" />
              Verified Deployment Archives ({archives.length})
            </h2>
            <DataTable
              columns={archiveColumns}
              data={archives}
              rowKey="archiveId"
              emptyIcon={Archive}
              emptyTitle="No deployment archives created yet"
              emptyDescription="Reset History automatically exports and verifies a complete archive ZIP before clearing history."
            />
          </div>

          <div>
            <h2 className="mb-2 flex items-center gap-2 text-sm font-semibold text-slate-900">
              <Shield className="h-4 w-4 text-[#004AC6]" aria-hidden="true" />
              Security & Archive Audit Log
            </h2>
            <DataTable
              columns={auditColumns}
              data={auditLogs}
              rowKey="id"
              emptyIcon={Lock}
              emptyTitle="No security audit events recorded"
              emptyDescription="Password setups, recovery attempts, lockouts, history resets, and archive restores are logged here."
            />
          </div>
        </div>
      )}

      {/* Reset History Modal */}
      <Modal
        isOpen={resetModalOpen}
        onClose={() => setResetModalOpen(false)}
        title="Archive & Reset Deployment History"
        subtitle="Store a verified backup ZIP archive first, then wipe history, events, backups, password, and recovery codes."
        maxWidth="max-w-lg"
      >
        <form onSubmit={handleSubmitResetHistory} className="space-y-4 text-xs">
          <div className="space-y-2.5 rounded border border-blue-200 bg-blue-50/70 p-3 text-slate-800">
            <div className="font-semibold text-slate-900">
              Before Resetting History — Store Backup Archive ZIP?
            </div>
            <p className="text-[11px] text-slate-600">
              Choose where to store the SHA-256 verified backup archive (outside the install folder). You can also download a backup ZIP copy before wiping history.
            </p>
            <div>
              <label htmlFor="reset-archive-dir" className="mb-1 block font-medium text-slate-700">
                Backup ZIP Storage Folder
              </label>
              <div className="flex items-center gap-2">
                <input
                  id="reset-archive-dir"
                  type="text"
                  value={resetArchiveDir}
                  onChange={(e) => setResetArchiveDir(e.target.value)}
                  placeholder={archiveDirectory || 'Default archive directory'}
                  className="h-8.5 flex-1 rounded border border-[#E2E8F0] bg-white px-2.5 font-mono text-[11px] text-slate-800"
                />
                {typeof window !== 'undefined' &&
                  typeof window.deployStudioDesktop?.selectArchiveFolder === 'function' && (
                    <button
                      type="button"
                      onClick={handleChooseResetArchiveFolder}
                      className="inline-flex h-8.5 items-center gap-1 rounded border border-[#E2E8F0] bg-white px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                    >
                      <FolderOpen className="h-3.5 w-3.5" />
                      Browse...
                    </button>
                  )}
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
              <button
                type="button"
                disabled={backingUpBeforeReset}
                onClick={handleDownloadBackupZipBeforeReset}
                className="inline-flex items-center gap-1.5 rounded border border-[#2563EB]/40 bg-white px-3 py-1.5 text-xs font-medium text-[#004AC6] hover:bg-blue-50 disabled:opacity-50"
              >
                <Download className="h-3.5 w-3.5" />
                {backingUpBeforeReset
                  ? 'Saving Backup ZIP...'
                  : 'Save & Download Backup ZIP First'}
              </button>
              <label className="inline-flex cursor-pointer items-center gap-1.5 text-[11px] text-slate-700">
                <input
                  type="checkbox"
                  checked={downloadCopyAfterReset}
                  onChange={(e) => setDownloadCopyAfterReset(e.target.checked)}
                  className="h-3.5 w-3.5 rounded border-slate-300 text-[#2563EB]"
                />
                <span>Download copy after reset</span>
              </label>
            </div>

            {preResetBackupNotice && (
              <div className="rounded border border-emerald-200 bg-emerald-50 px-2.5 py-1.5 text-[11px] font-medium text-emerald-800">
                {preResetBackupNotice}
              </div>
            )}

            <label className="flex cursor-pointer items-start gap-2 rounded border border-amber-200 bg-amber-50 p-2 text-[11px] text-amber-950">
              <input
                type="checkbox"
                checked={confirmStoreBackup}
                onChange={(e) => setConfirmStoreBackup(e.target.checked)}
                className="mt-0.5 h-3.5 w-3.5 rounded border-slate-300 text-[#2563EB]"
              />
              <span>
                Yes, store and SHA-256 verify <code className="font-mono">DeployStudio_Archive_*.zip</code> before clearing history (orgs, packages, settings, archives, and security audit log remain intact).
              </span>
            </label>
          </div>

          {resetError && (
            <div role="alert" className="rounded border border-red-200 bg-red-50 px-3 py-2 text-red-700">
              {resetError}
            </div>
          )}

          <div>
            <div className="mb-1 flex items-center justify-between">
              <label htmlFor="reset-history-password" className="font-medium text-slate-700">
                Deployment Password <span className="text-red-500">*</span>
              </label>
              <button
                type="button"
                onClick={() => {
                  setResetModalOpen(false);
                  setPasswordModalMode('recover');
                  setPasswordModalOpen(true);
                }}
                className="font-medium text-blue-600 hover:underline"
              >
                Forgot password? Recover
              </button>
            </div>
            <input
              id="reset-history-password"
              type="password"
              required
              value={resetPassword}
              onChange={(e) => setResetPassword(e.target.value)}
              placeholder="Enter deployment password"
              className="h-9 w-full rounded border border-[#E2E8F0] bg-white px-3 text-xs text-slate-900"
            />
          </div>

          <div>
            <label htmlFor="reset-history-confirm" className="mb-1 block font-medium text-slate-700">
              Type <code className="rounded bg-slate-100 px-1 font-mono">RESET HISTORY</code> to confirm <span className="text-red-500">*</span>
            </label>
            <input
              id="reset-history-confirm"
              type="text"
              required
              value={resetConfirmText}
              onChange={(e) => setResetConfirmText(e.target.value)}
              placeholder="RESET HISTORY"
              className="h-9 w-full rounded border border-red-300 bg-white px-3 font-mono text-xs text-slate-900"
            />
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setResetModalOpen(false)}
              className="stitch-btn-secondary text-xs"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={
                resetting ||
                !confirmStoreBackup ||
                resetConfirmText.trim() !== 'RESET HISTORY' ||
                !resetPassword
              }
              className="stitch-btn-destructive text-xs"
            >
              {resetting ? 'Archiving & Resetting...' : 'Archive & Reset History'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Restore from Archive Modal */}
      <Modal
        isOpen={restoreModalOpen}
        onClose={() => setRestoreModalOpen(false)}
        title="Restore from Verified Archive"
        subtitle="Verifies manifest SHA-256 checksums, lists packaged backups, checks target org match, and runs standard rollback."
        maxWidth="max-w-2xl"
      >
        <div className="space-y-4 text-xs text-slate-700">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded border border-dashed border-[#E2E8F0] bg-slate-50 px-3 py-2.5">
            <span>Select a saved archive below or upload an exported archive ZIP:</span>
            <label className="inline-flex cursor-pointer items-center gap-1.5 rounded border border-[#E2E8F0] bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50">
              <Upload className="h-3.5 w-3.5" />
              Upload Archive .zip
              <input
                type="file"
                accept=".zip,application/zip"
                onChange={handleUploadArchiveFile}
                className="hidden"
              />
            </label>
          </div>

          {restoreError && (
            <div role="alert" className="rounded border border-red-200 bg-red-50 px-3 py-2 text-red-700">
              {restoreError}
            </div>
          )}

          {inspectLoading ? (
            <LoadingState message="Verifying archive integrity and SHA-256 checksums..." />
          ) : inspectedArchive ? (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 rounded border border-emerald-200 bg-emerald-50 px-3 py-2 text-emerald-900">
                <span className="inline-flex items-center gap-1.5 font-medium">
                  <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                  Checksum Verified ({inspectedArchive.fileName})
                </span>
                <code className="font-mono text-[10px]">
                  {String(inspectedArchive.manifestSha256 || '').slice(0, 20)}...
                </code>
              </div>

              <div>
                <label htmlFor="restore-backup-select" className="mb-1 block font-semibold text-slate-800">
                  Available Backups ({inspectedArchive.backups?.length || 0})
                </label>
                {inspectedArchive.backups?.length > 0 ? (
                  <select
                    id="restore-backup-select"
                    value={selectedBackupJobId}
                    onChange={(e) => {
                      setSelectedBackupJobId(e.target.value);
                      const next = inspectedArchive.backups.find((b) => b.jobId === e.target.value);
                      setRestoreTitle(next ? `Restore: ${next.title}` : '');
                      setRestoreConfirmChecked(false);
                      setRestoreOrgConfirm('');
                    }}
                    className="h-9 w-full rounded border border-[#E2E8F0] bg-white px-3 text-xs text-slate-800"
                  >
                    {inspectedArchive.backups.map((b) => (
                      <option key={b.jobId} value={b.jobId}>
                        {b.date} — {b.title} ({b.targetOrg?.name}) [{b.restorableComponents?.length || 0} restorable]
                      </option>
                    ))}
                  </select>
                ) : (
                  <p className="text-slate-500">No backup folders found inside this archive.</p>
                )}
              </div>

              {selectedBackup && (
                <div className="space-y-3 rounded border border-[#E2E8F0] bg-slate-50 p-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <span className="font-semibold text-slate-900">Target Org Check:</span>{' '}
                      {selectedBackup.targetOrg?.name}
                    </div>
                    {selectedBackup.targetOrgMatched ? (
                      <span className="rounded bg-emerald-100 px-2 py-0.5 font-medium text-emerald-800">
                        Matched Connected Org: {selectedBackup.matchedConnectedOrg?.name}
                      </span>
                    ) : (
                      <span className="rounded bg-red-100 px-2 py-0.5 font-medium text-red-800">
                        {selectedBackup.targetOrgMismatchReason || 'Target org mismatch'}
                      </span>
                    )}
                  </div>

                  <div>
                    <label htmlFor="restore-title-input" className="mb-1 block font-medium text-slate-700">
                      Restore Deployment Title
                    </label>
                    <input
                      id="restore-title-input"
                      type="text"
                      value={restoreTitle}
                      onChange={(e) => setRestoreTitle(e.target.value)}
                      className="h-8.5 w-full rounded border border-[#E2E8F0] bg-white px-3 text-xs text-slate-900"
                    />
                  </div>

                  <div className="text-[11px] text-slate-600">
                    Restorable Components: <strong>{selectedBackup.restorableComponents?.length || 0}</strong> · Newly Created (Destructive Change Needed): <strong>{selectedBackup.createdComponentsNeedingDestructiveChange?.length || 0}</strong>
                  </div>

                  {selectedBackup.targetOrgMatched && selectedBackup.hasRestorableBackup && (
                    <>
                      <label className="flex cursor-pointer items-start gap-2 rounded border border-amber-200 bg-amber-50 p-2.5 text-amber-900">
                        <input
                          type="checkbox"
                          checked={restoreConfirmChecked}
                          onChange={(e) => setRestoreConfirmChecked(e.target.checked)}
                          className="mt-0.5 h-3.5 w-3.5 rounded border-slate-300"
                        />
                        <span>
                          I confirm restoring this verified backup into {expectedRestoreProdName}.
                        </span>
                      </label>

                      {selectedBackupIsProd && (
                        <div>
                          <label htmlFor="restore-prod-confirm" className="mb-1 block font-semibold text-amber-950">
                            Type <code className="rounded bg-white px-1 font-mono">{expectedRestoreProdName}</code> to confirm Production restore:
                          </label>
                          <input
                            id="restore-prod-confirm"
                            type="text"
                            value={restoreOrgConfirm}
                            onChange={(e) => setRestoreOrgConfirm(e.target.value)}
                            placeholder={expectedRestoreProdName}
                            className="h-8.5 w-full rounded border border-amber-300 bg-white px-3 text-xs text-slate-900"
                          />
                        </div>
                      )}
                    </>
                  )}
                </div>
              )}

              {restoreResult && (
                <div className="rounded border border-emerald-200 bg-emerald-50 p-3 text-emerald-900">
                  {restoreResult.rollbackJob
                    ? `Restore deployment "${restoreResult.rollbackJob.deploymentName}" (${restoreResult.rollbackJob.status}) started.`
                    : restoreResult.message}
                </div>
              )}

              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setRestoreModalOpen(false)}
                  className="stitch-btn-secondary text-xs"
                >
                  Close
                </button>
                <button
                  type="button"
                  disabled={
                    restoring ||
                    !selectedBackup?.targetOrgMatched ||
                    !selectedBackup?.hasRestorableBackup ||
                    !restoreConfirmChecked ||
                    (selectedBackupIsProd && restoreOrgConfirm.trim() !== expectedRestoreProdName)
                  }
                  onClick={handleExecuteRestore}
                  className="stitch-btn-primary text-xs"
                >
                  {restoring ? 'Restoring...' : 'Confirm Rollback Restore'}
                </button>
              </div>
            </div>
          ) : (
            <p className="text-slate-500">
              Choose Restore on an archive row below or upload an archive ZIP file above to inspect and restore backups.
            </p>
          )}
        </div>
      </Modal>

      <DeploymentPasswordModal
        isOpen={passwordModalOpen}
        onClose={() => setPasswordModalOpen(false)}
        initialMode={passwordModalMode}
        actionLabel="Reset Deployment History"
        onAuthorized={(pwd) => {
          setPasswordModalOpen(false);
          setResetPassword(pwd || '');
          setResetModalOpen(true);
          securityService
            .getStatus()
            .then((res) => setSecurityStatus(res?.data || null))
            .catch(() => {});
        }}
      />
    </div>
  );
}
