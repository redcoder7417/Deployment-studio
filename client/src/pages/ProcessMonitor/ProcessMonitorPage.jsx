import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertCircle,
  Ban,
  CheckCircle2,
  Clock,
  RefreshCw,
  Rocket,
  RotateCcw,
} from 'lucide-react';
import deploymentService from '../../services/deploymentService';
import PageHeader from '../../components/common/PageHeader';
import FilterDropdown from '../../components/common/FilterDropdown';
import DataTable from '../../components/common/DataTable';
import StatusBadge from '../../components/common/StatusBadge';
import LoadingState from '../../components/common/LoadingState';
import Modal from '../../components/common/Modal';
import DeploymentPasswordModal from '../../components/security/DeploymentPasswordModal';
import { useAppContext } from '../../context/AppContext';

export default function ProcessMonitorPage() {
  const { openAiAgent } = useAppContext();
  const [jobs, setJobs] = useState([]);
  const [loading, setLoading] = useState(true);
  const [statusFilter, setStatusFilter] = useState('');
  const [selectedJob, setSelectedJob] = useState(null);
  const [errorMessage, setErrorMessage] = useState('');
  const [rollbackTarget, setRollbackTarget] = useState(null);
  const [backupInfo, setBackupInfo] = useState(null);
  const [rollbackResult, setRollbackResult] = useState(null);
  const [rollbackLoading, setRollbackLoading] = useState(false);
  const [qdTargetJob, setQdTargetJob] = useState(null);
  const [qdTitle, setQdTitle] = useState('');
  const [qdOrgConfirm, setQdOrgConfirm] = useState('');
  const [qdOverrideReason, setQdOverrideReason] = useState('');
  const [pmPasswordModalOpen, setPmPasswordModalOpen] = useState(false);
  const [pendingQdPayload, setPendingQdPayload] = useState(null);

  const fetchJobs = useCallback(async () => {
    try {
      const res = await deploymentService.listJobs({
        status: statusFilter || null,
        limit: 50,
      });
      const list = res.data || [];
      setJobs(list);
      setErrorMessage('');
      if (selectedJob) {
        const refreshed = await deploymentService.getJob(selectedJob.jobId).catch(() => null);
        if (refreshed?.data) setSelectedJob(refreshed.data);
      } else if (list.length > 0) {
        const full = await deploymentService.getJob(list[0].jobId).catch(() => null);
        if (full?.data) setSelectedJob(full.data);
      }
    } catch (err) {
      setErrorMessage(err.message || 'Failed to load process monitor jobs.');
    } finally {
      setLoading(false);
    }
  }, [statusFilter, selectedJob?.jobId]);

  useEffect(() => {
    fetchJobs();
  }, [statusFilter]);

  const hasActive = useMemo(
    () =>
      jobs.some(
        (j) =>
          j.status === 'Queued' ||
          j.status === 'Running' ||
          j.status === 'Cancelling'
      ),
    [jobs]
  );

  useEffect(() => {
    if (!hasActive) return undefined;
    const timer = setInterval(fetchJobs, 3000);
    return () => clearInterval(timer);
  }, [hasActive, fetchJobs]);

  const handleSelectJob = async (row) => {
    try {
      const res = await deploymentService.getJob(row.jobId);
      setSelectedJob(res.data);
    } catch (err) {
      setErrorMessage(err.message || 'Failed to inspect job.');
    }
  };

  const handleRefreshJob = async (jobId) => {
    try {
      const res = await deploymentService.refreshJob(jobId);
      setSelectedJob(res.data);
      fetchJobs();
    } catch (err) {
      setErrorMessage(err.message || 'Failed to refresh Salesforce job status.');
    }
  };

  const handleCancelJob = async (jobId) => {
    try {
      const res = await deploymentService.cancelJob(jobId);
      setSelectedJob(res.data);
      fetchJobs();
    } catch (err) {
      setErrorMessage(err.message || 'Failed to cancel job.');
    }
  };

  const submitQuickDeployJob = async (jobId, extraPayload = {}) => {
    try {
      const res = await deploymentService.quickDeploy(jobId, {
        confirmDeploy: true,
        ...extraPayload,
      });
      setSelectedJob(res.data);
      setQdTargetJob(null);
      setPmPasswordModalOpen(false);
      setPendingQdPayload(null);
      fetchJobs();
    } catch (err) {
      setErrorMessage(
        err.response?.data?.message || err.message || 'Quick deploy failed to start.'
      );
      setPmPasswordModalOpen(false);
      setPendingQdPayload(null);
    }
  };

  const handleQuickDeployJob = async (row) => {
    setQdTitle(row?.deploymentName ? `${row.deploymentName} Quick Deploy` : '');
    setQdOrgConfirm('');
    setQdOverrideReason('');
    setQdTargetJob(row);
  };

  const handleProceedPmQuickDeploy = () => {
    if (!qdTargetJob || qdTitle.trim().length < 2) return;
    const isProd = qdTargetJob?.targetOrg?.environmentType === 'Production';
    setPendingQdPayload({
      jobId: qdTargetJob.jobId,
      deploymentName: qdTitle.trim(),
      ...(isProd
        ? {
            confirmOrgName: qdOrgConfirm.trim(),
            ...(qdOverrideReason.trim()
              ? { criticalRiskOverrideReason: qdOverrideReason.trim() }
              : {}),
          }
        : {}),
    });
    setQdTargetJob(null);
    setPmPasswordModalOpen(true);
  };

  const handleOpenRollback = async (row) => {
    setErrorMessage('');
    setRollbackResult(null);
    setBackupInfo(null);
    setRollbackTarget(row);
    try {
      const res = await deploymentService.getBackupInfo(row.jobId);
      setBackupInfo(res.data);
    } catch (err) {
      setErrorMessage(err.message || 'Failed to load target backup details.');
      setRollbackTarget(null);
    }
  };

  const handleConfirmRollback = async () => {
    if (!rollbackTarget) return;
    setRollbackLoading(true);
    setErrorMessage('');
    try {
      const res = await deploymentService.rollbackJob(rollbackTarget.jobId, {
        confirmDeploy: true,
      });
      setRollbackResult(res.data);
      if (res.data?.rollbackJob) {
        setSelectedJob(res.data.rollbackJob);
      }
      fetchJobs();
    } catch (err) {
      setErrorMessage(err.message || 'Rollback failed.');
    } finally {
      setRollbackLoading(false);
    }
  };

  const columns = [
    {
      key: 'deploymentName',
      header: 'Process / Job',
      render: (row) => (
        <div>
          <button
            type="button"
            onClick={() => handleSelectJob(row)}
            className="text-left font-medium text-[#2563EB] hover:underline"
          >
            {row.deploymentName}
          </button>
          <div className="font-mono text-[11px] text-slate-500">
            {row.sfAsyncId || row.jobId}
          </div>
        </div>
      ),
    },
    {
      key: 'operationType',
      header: 'Type',
      render: (row) => (
        <span className="rounded bg-slate-100 px-2 py-0.5 text-xs text-slate-700">
          {row.checkOnly ? 'Validation' : 'Deployment'}
        </span>
      ),
    },
    {
      key: 'targetOrg',
      header: 'Target Org',
      render: (row) => (
        <span className="text-xs font-medium text-slate-800">
          {row.targetOrg?.name}
        </span>
      ),
    },
    {
      key: 'currentStage',
      header: 'Current Stage',
      cellClassName: 'text-xs text-slate-600',
    },
    {
      key: 'status',
      header: 'Status',
      render: (row) => <StatusBadge status={row.status} showDot />,
    },
    {
      key: 'actions',
      header: 'Actions',
      align: 'right',
      render: (row) => (
        <div className="inline-flex items-center gap-1.5">
          {row.sfAsyncId && (
            <button
              type="button"
              onClick={() => handleRefreshJob(row.jobId)}
              className="rounded border border-[#E2E8F0] bg-white px-2 py-1 text-xs text-slate-700 hover:bg-slate-50"
            >
              Sync
            </button>
          )}
          {row.quickDeployEligible && (
            <button
              type="button"
              onClick={() => handleQuickDeployJob(row)}
              className="inline-flex items-center gap-1 rounded border border-[#2563EB]/30 bg-[#DBE1FF]/50 px-2 py-1 text-xs font-semibold text-[#004AC6] hover:bg-[#DBE1FF]"
            >
              <Rocket className="h-3 w-3" />
              Quick Deploy
            </button>
          )}
          {row.hasBackup && !row.checkOnly && (
            <button
              type="button"
              onClick={() => handleOpenRollback(row)}
              className="inline-flex items-center gap-1 rounded border border-amber-300 bg-amber-50 px-2 py-1 text-xs font-medium text-amber-800 hover:bg-amber-100"
            >
              <RotateCcw className="h-3 w-3" />
              Rollback
            </button>
          )}
          {(row.status === 'Queued' || row.status === 'Running') && (
            <button
              type="button"
              onClick={() => handleCancelJob(row.jobId)}
              className="inline-flex items-center gap-1 rounded border border-red-200 bg-white px-2 py-1 text-xs text-red-700 hover:bg-red-50"
            >
              <Ban className="h-3 w-3" />
              Cancel
            </button>
          )}
        </div>
      ),
    },
  ];

  return (
    <div>
      <PageHeader
        title="Process Monitor"
        description="Monitor queued, running, and completed Salesforce validation and deployment jobs with event timelines."
        badge={hasActive ? 'Live Polling' : undefined}
        actions={
          <button
            type="button"
            onClick={fetchJobs}
            className="stitch-btn-secondary text-xs"
          >
            <RefreshCw className="h-4 w-4 text-[#004AC6]" aria-hidden="true" />
            Refresh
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

      <div className="stitch-glass-panel mb-5 flex items-center justify-between p-4">
        <FilterDropdown
          id="pm-status-filter"
          value={statusFilter}
          onChange={setStatusFilter}
          placeholder="All Process Statuses"
          options={[
            'Queued',
            'Running',
            'Cancelling',
            'Unknown',
            'Succeeded',
            'Failed',
            'Cancelled',
          ]}
          className="w-52"
        />
        <span className="text-xs text-slate-500">
          {jobs.length} recorded process(es)
        </span>
      </div>

      {loading ? (
        <LoadingState message="Loading deployment and validation processes..." />
      ) : (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
          <div className="lg:col-span-7">
            <DataTable
              columns={columns}
              data={jobs}
              rowKey="jobId"
              emptyIcon={Activity}
              emptyTitle="No processes recorded yet"
              emptyDescription="Start a check-only validation or deployment to monitor real Salesforce execution stages here."
            />
          </div>

          <div className="stitch-glass-card p-5 lg:col-span-5">
            {!selectedJob ? (
              <div className="py-10 text-center text-xs text-slate-500">
                Select any job on the left to inspect its event log and component details.
              </div>
            ) : (
              <div className="space-y-4">
                <div className="border-b border-[#E2E8F0] pb-3">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-sm font-semibold text-slate-900">
                      {selectedJob.deploymentName}
                    </h3>
                    <StatusBadge status={selectedJob.status} showDot />
                  </div>
                  <div className="mt-1 text-xs text-slate-500">
                    {selectedJob.sourceOrg?.name} → {selectedJob.targetOrg?.name} ·{' '}
                    {selectedJob.testLevel}
                  </div>
                  {selectedJob.sfAsyncId && (
                    <div className="mt-1 font-mono text-[11px] text-slate-600">
                      Salesforce Async ID: {selectedJob.sfAsyncId}
                    </div>
                  )}
                </div>

                <div>
                  <h4 className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-600">
                    Stage Timeline ({selectedJob.events?.length || 0})
                  </h4>
                  <ul className="max-h-56 space-y-2 overflow-y-auto pr-1">
                    {(selectedJob.events || []).map((ev) => (
                      <li
                        key={ev.id}
                        className="flex items-start gap-2 rounded border border-[#E2E8F0] bg-slate-50/70 px-2.5 py-2 text-xs"
                      >
                        {ev.level === 'error' ? (
                          <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-red-600" />
                        ) : ev.stage === 'Completed' ? (
                          <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600" />
                        ) : (
                          <Clock className="mt-0.5 h-3.5 w-3.5 shrink-0 text-blue-600" />
                        )}
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-semibold text-slate-800">{ev.stage}</span>
                            <span className="text-[10px] text-slate-400">
                              {ev.createdAt?.slice(11, 19)}
                            </span>
                          </div>
                          <p className="mt-0.5 text-slate-600">{ev.message}</p>
                        </div>
                      </li>
                    ))}
                  </ul>
                </div>

                {selectedJob.details?.componentFailures?.length > 0 && (
                  <div>
                    <div className="mb-2 flex items-center justify-between">
                      <h4 className="text-xs font-semibold uppercase tracking-wide text-red-700">
                        Component Failures ({selectedJob.details.componentFailures.length})
                      </h4>
                      <button
                        type="button"
                        onClick={() =>
                          openAiAgent({
                            jobId: selectedJob.jobId,
                            question: `Analyze component failures for "${selectedJob.deploymentName}" (${selectedJob.jobId}) and explain fixes.`,
                          })
                        }
                        className="text-xs font-medium text-[#2563EB] hover:underline"
                      >
                        Analyze Errors →
                      </button>
                    </div>
                    <ul className="max-h-40 space-y-1.5 overflow-y-auto text-xs">
                      {selectedJob.details.componentFailures.map((f, idx) => (
                        <li
                          key={idx}
                          className="rounded border border-red-200 bg-red-50 px-2.5 py-1.5 text-red-800"
                        >
                          <strong>
                            {f.componentType} {f.fullName}:
                          </strong>{' '}
                          {f.problem}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      <Modal
        isOpen={Boolean(rollbackTarget)}
        onClose={() => {
          setRollbackTarget(null);
          setRollbackResult(null);
        }}
        title={`Rollback Deployment — ${rollbackTarget?.deploymentName || ''}`}
        size="md"
        footer={
          <>
            <button
              type="button"
              onClick={() => {
                setRollbackTarget(null);
                setRollbackResult(null);
              }}
              className="stitch-btn-secondary text-xs"
            >
              Close
            </button>
            {!rollbackResult && (
              <button
                type="button"
                disabled={rollbackLoading || !backupInfo}
                onClick={handleConfirmRollback}
                className="stitch-btn-primary text-xs"
              >
                {rollbackLoading ? 'Rolling Back...' : 'Confirm Rollback'}
              </button>
            )}
          </>
        }
      >
        {!backupInfo ? (
          <LoadingState message="Loading pre-deploy target org backup snapshot..." />
        ) : (
          <div className="space-y-3 text-xs text-slate-700">
            <div>
              <strong>Restorable Pre-Existing Components ({backupInfo.restorableComponents?.length || 0}):</strong>
              {backupInfo.restorableComponents?.length > 0 ? (
                <ul className="mt-1 max-h-28 list-disc overflow-y-auto pl-4 font-mono text-[11px]">
                  {backupInfo.restorableComponents.map((c) => (
                    <li key={`${c.metadataType}::${c.fullName}`}>
                      {c.metadataType}: {c.fullName}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="mt-1 text-slate-500">None — no pre-existing target files need restoration.</p>
              )}
            </div>

            {backupInfo.createdComponentsNeedingDestructiveChange?.length > 0 && (
              <div className="rounded border border-amber-200 bg-amber-50 p-3 text-amber-900">
                <strong>Newly Created Components Requiring Destructive Change ({backupInfo.createdComponentsNeedingDestructiveChange.length}):</strong>
                <p className="mt-0.5 text-[11px]">
                  These components did not exist on the target before deployment and require destructiveChanges.xml to delete:
                </p>
                <ul className="mt-1 max-h-24 list-disc overflow-y-auto pl-4 font-mono text-[11px]">
                  {backupInfo.createdComponentsNeedingDestructiveChange.map((c) => (
                    <li key={`${c.metadataType}::${c.fullName}`}>
                      {c.metadataType}: {c.fullName}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {rollbackResult && (
              <div className="rounded border border-emerald-200 bg-emerald-50 p-3 text-emerald-900">
                {rollbackResult.rollbackJob
                  ? `Rollback job "${rollbackResult.rollbackJob.deploymentName}" (${rollbackResult.rollbackJob.status}) started.`
                  : rollbackResult.message}
              </div>
            )}
          </div>
        )}
      </Modal>

      <Modal
        isOpen={Boolean(qdTargetJob)}
        onClose={() => setQdTargetJob(null)}
        title={`Confirm Quick Deploy — ${qdTargetJob?.deploymentName || ''}`}
        size="md"
        footer={
          <>
            <button
              type="button"
              onClick={() => setQdTargetJob(null)}
              className="stitch-btn-secondary text-xs"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={
                qdTitle.trim().length < 2 ||
                (qdTargetJob?.targetOrg?.environmentType === 'Production' &&
                  qdOrgConfirm.trim() !== (qdTargetJob?.targetOrg?.name || ''))
              }
              onClick={handleProceedPmQuickDeploy}
              className="stitch-btn-primary text-xs"
            >
              Continue to Authorization
            </button>
          </>
        }
      >
        <div className="space-y-3 text-xs text-slate-700">
          <p>
            Confirm Quick Deploy into{' '}
            {qdTargetJob?.targetOrg?.environmentType === 'Production'
              ? 'Production org '
              : 'org '}
            <strong className="text-slate-900">{qdTargetJob?.targetOrg?.name}</strong>.
          </p>
          <div>
            <label htmlFor="pm-qd-title" className="mb-1 block font-semibold text-slate-900">
              Deployment Title <span className="text-red-500">*</span>
            </label>
            <input
              id="pm-qd-title"
              type="text"
              required
              value={qdTitle}
              onChange={(e) => setQdTitle(e.target.value)}
              placeholder="Enter quick deploy title"
              className="h-9 w-full rounded border border-[#E2E8F0] bg-white px-3 text-xs text-slate-900"
            />
          </div>
          {qdTargetJob?.targetOrg?.environmentType === 'Production' && (
            <>
              <div>
                <label htmlFor="pm-qd-org" className="mb-1 block font-semibold text-slate-900">
                  Type <code className="rounded bg-slate-100 px-1 font-mono">{qdTargetJob?.targetOrg?.name}</code> to confirm:
                </label>
                <input
                  id="pm-qd-org"
                  type="text"
                  value={qdOrgConfirm}
                  onChange={(e) => setQdOrgConfirm(e.target.value)}
                  placeholder={qdTargetJob?.targetOrg?.name}
                  className="h-9 w-full rounded border border-amber-300 bg-white px-3 text-xs text-slate-900"
                />
              </div>
              <div>
                <label htmlFor="pm-qd-override" className="mb-1 block font-medium text-slate-700">
                  Critical Risk Override Reason (if applicable)
                </label>
                <input
                  id="pm-qd-override"
                  type="text"
                  value={qdOverrideReason}
                  onChange={(e) => setQdOverrideReason(e.target.value)}
                  placeholder="Optional unless risk score is Critical"
                  className="h-9 w-full rounded border border-[#E2E8F0] bg-white px-3 text-xs text-slate-900"
                />
              </div>
            </>
          )}
        </div>
      </Modal>

      <DeploymentPasswordModal
        isOpen={pmPasswordModalOpen}
        onClose={() => {
          setPmPasswordModalOpen(false);
          setPendingQdPayload(null);
        }}
        actionLabel={pendingQdPayload?.deploymentName || 'Quick Deploy'}
        onAuthorized={(pwd) => {
          if (!pendingQdPayload) return;
          const { jobId, ...rest } = pendingQdPayload;
          submitQuickDeployJob(jobId, {
            ...rest,
            deploymentPassword: pwd,
          });
        }}
      />
    </div>
  );
}
