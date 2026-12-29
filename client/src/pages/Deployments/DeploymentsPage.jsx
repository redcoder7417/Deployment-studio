import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  AlertCircle,
  AlertTriangle,
  Building2,
  CheckCircle2,
  ExternalLink,
  Rocket,
} from 'lucide-react';
import { useAppContext } from '../../context/AppContext';
import { isCancelledError } from '../../services/api';
import packageService from '../../services/packageService';
import deploymentService from '../../services/deploymentService';
import settingsService from '../../services/settingsService';
import PageHeader from '../../components/common/PageHeader';
import FilterDropdown from '../../components/common/FilterDropdown';
import StatusBadge from '../../components/common/StatusBadge';
import EmptyState from '../../components/common/EmptyState';
import Modal from '../../components/common/Modal';

export default function DeploymentsPage() {
  const navigate = useNavigate();
  const {
    organizations,
    orgsLoading,
    backendConnected,
    packageDraft,
    refreshDeployments,
    openAiAgent,
    runTrackedOperation,
  } = useAppContext();

  const executeTracked = runTrackedOperation || (async (_meta, task) => task({}));

  const connectedOrgs = useMemo(
    () => organizations.filter((o) => o.connectionStatus === 'Connected'),
    [organizations]
  );

  const [savedPackages, setSavedPackages] = useState([]);
  const [selectedSource, setSelectedSource] = useState('__DRAFT__');
  const [sourceOrgId, setSourceOrgId] = useState('');
  const [targetOrgId, setTargetOrgId] = useState('');
  const [deploymentName, setDeploymentName] = useState('');
  const [testLevel, setTestLevel] = useState('NoTestRun');
  const [runTestsInput, setRunTestsInput] = useState('');
  const [rollbackOnError, setRollbackOnError] = useState(true);
  const [ignoreWarnings, setIgnoreWarnings] = useState(false);

  const [confirmOpen, setConfirmOpen] = useState(false);
  const [confirmChecked, setConfirmChecked] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [activeJob, setActiveJob] = useState(null);
  const [errorMessage, setErrorMessage] = useState('');

  useEffect(() => {
    if (!backendConnected) return;
    let cancelled = false;
    settingsService
      .getSettings?.()
      ?.then((res) => {
        if (cancelled || !res?.data) return;
        if (res.data.defaultTestLevel) {
          setTestLevel(res.data.defaultTestLevel);
        }
        if (res.data.rollbackOnError !== undefined) {
          setRollbackOnError(Boolean(res.data.rollbackOnError));
        }
      })
      .catch(() => {});
    packageService
      .listPackages({ limit: 50 })
      .then((res) => {
        if (cancelled) return;
        const list = res.data || [];
        setSavedPackages(list);
        if (packageDraft.components.length === 0 && list.length > 0) {
          setSelectedSource(list[0].packageId);
          setDeploymentName(`${list[0].name} Release`);
          if (list[0].sourceOrgId) setSourceOrgId(list[0].sourceOrgId);
          if (list[0].targetOrgId) setTargetOrgId(list[0].targetOrgId);
        } else if (packageDraft.name) {
          setDeploymentName(`${packageDraft.name} Release`);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [backendConnected, packageDraft.components.length, packageDraft.name]);

  useEffect(() => {
    if (connectedOrgs.length === 0) {
      setSourceOrgId('');
      setTargetOrgId('');
      return;
    }
    if (!connectedOrgs.some((o) => o.id === sourceOrgId)) {
      setSourceOrgId(
        packageDraft.sourceOrgId &&
          connectedOrgs.some((o) => o.id === packageDraft.sourceOrgId)
          ? packageDraft.sourceOrgId
          : connectedOrgs[0].id
      );
    }
    if (!connectedOrgs.some((o) => o.id === targetOrgId)) {
      const next =
        packageDraft.targetOrgId &&
        connectedOrgs.some((o) => o.id === packageDraft.targetOrgId)
          ? packageDraft.targetOrgId
          : connectedOrgs.find((o) => o.id !== (sourceOrgId || connectedOrgs[0].id))?.id || '';
      setTargetOrgId(next);
    }
  }, [connectedOrgs, sourceOrgId, targetOrgId, packageDraft.sourceOrgId, packageDraft.targetOrgId]);

  useEffect(() => {
    if (
      !activeJob?.jobId ||
      (activeJob.status !== 'Queued' &&
        activeJob.status !== 'Running' &&
        activeJob.status !== 'Cancelling')
    ) {
      return undefined;
    }
    const timer = setInterval(() => {
      deploymentService
        .getJob(activeJob.jobId)
        .then((res) => {
          setActiveJob(res.data);
          if (
            res.data.status !== 'Queued' &&
            res.data.status !== 'Running' &&
            res.data.status !== 'Cancelling'
          ) {
            refreshDeployments?.();
          }
        })
        .catch(() => {});
    }, 2500);
    return () => clearInterval(timer);
  }, [activeJob?.jobId, activeJob?.status, refreshDeployments]);

  const targetOrg = connectedOrgs.find((o) => o.id === targetOrgId);
  const isProdTarget = targetOrg?.environmentType === 'Production';
  const hasDraft = packageDraft.components.length > 0;
  const usingDraft = selectedSource === '__DRAFT__';

  const inputOptions = useMemo(() => {
    const opts = [];
    if (hasDraft) {
      opts.push({
        value: '__DRAFT__',
        label: `Current Package Builder Draft (${packageDraft.components.length} items)`,
      });
    }
    for (const p of savedPackages) {
      opts.push({
        value: p.packageId,
        label: `${p.name} (v${p.currentVersion} • ${p.componentCount} items)`,
      });
    }
    return opts;
  }, [hasDraft, packageDraft.components.length, savedPackages]);

  const orgOptions = useMemo(
    () => connectedOrgs.map((o) => ({ value: o.id, label: `${o.name} (${o.alias})` })),
    [connectedOrgs]
  );

  const canDeploy =
    Boolean(sourceOrgId) &&
    Boolean(targetOrgId) &&
    sourceOrgId !== targetOrgId &&
    ((usingDraft && hasDraft) || (!usingDraft && Boolean(selectedSource)));

  const handleConfirmAndDeploy = async () => {
    if (!canDeploy || !confirmChecked) return;
    setIsSubmitting(true);
    setErrorMessage('');
    try {
      const runTests = runTestsInput
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      const payload = {
        deploymentName: deploymentName.trim() || undefined,
        sourceOrgId,
        targetOrgId,
        operationType: 'deployment',
        checkOnly: false,
        confirmDeploy: true,
        testLevel,
        runTests,
        rollbackOnError,
        ignoreWarnings,
        ...(usingDraft
          ? {
              components: packageDraft.components.map((c) => ({
                metadataType: c.metadataType,
                fullName: c.fullName,
              })),
            }
          : { packageId: selectedSource }),
      };

      const res = await executeTracked(
        {
          title: 'Executing Salesforce Deployment',
          stage: 'Packaging and submitting deployment to target organization...',
        },
        () => deploymentService.startJob(payload)
      );
      setActiveJob(res.data);
      setConfirmOpen(false);
      setConfirmChecked(false);
      refreshDeployments?.();
    } catch (err) {
      if (isCancelledError(err)) {
        setErrorMessage('Deployment submission terminated by user.');
      } else {
        setErrorMessage(err.message || 'Deployment failed to start.');
      }
      setConfirmOpen(false);
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div>
      <PageHeader
        title="Deployments"
        description="Execute controlled Salesforce Metadata API deployments with rollback options and explicit confirmation."
        actions={
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={() => navigate('/risk-validation')}
              className="stitch-btn-secondary"
            >
              Risk & Validation
            </button>
            <button
              type="button"
              onClick={() => navigate('/process-monitor')}
              className="stitch-btn-secondary"
            >
              <ExternalLink className="h-4 w-4 text-[#434655]" aria-hidden="true" />
              Process Monitor
            </button>
          </div>
        }
      />

      {!orgsLoading && connectedOrgs.length < 2 ? (
        <EmptyState
          icon={Building2}
          title="At least two connected organizations are required"
          description="Connect source and target Salesforce organizations to deploy metadata packages."
          action={
            <button
              type="button"
              onClick={() => navigate('/organizations')}
              className="inline-flex h-8.5 items-center gap-1.5 rounded bg-[#2563EB] px-4 text-xs font-medium text-white hover:bg-[#1D4ED8]"
            >
              Go to Organizations
            </button>
          }
        />
      ) : (
        <>
          <div className="stitch-glass-panel mb-5 p-5">
            <div className="grid grid-cols-1 gap-3 md:grid-cols-12">
              <div className="md:col-span-4">
                <FilterDropdown
                  id="dep-exec-package"
                  label="Package / Draft"
                  value={selectedSource}
                  onChange={setSelectedSource}
                  placeholder={inputOptions.length === 0 ? 'No packages or draft' : undefined}
                  options={inputOptions}
                />
              </div>

              <div className="md:col-span-4">
                <FilterDropdown
                  id="dep-exec-source"
                  label="Source Organization"
                  value={sourceOrgId}
                  onChange={setSourceOrgId}
                  options={orgOptions}
                />
              </div>

              <div className="md:col-span-4">
                <FilterDropdown
                  id="dep-exec-target"
                  label="Target Organization"
                  value={targetOrgId}
                  onChange={setTargetOrgId}
                  options={orgOptions}
                />
              </div>
            </div>

            <div className="mt-3 grid grid-cols-1 gap-3 border-t border-[#E2E8F0] pt-3 md:grid-cols-12 md:items-end">
              <div className="md:col-span-4">
                <label
                  htmlFor="dep-exec-name"
                  className="mb-1 block text-xs font-medium text-slate-600"
                >
                  Deployment Name
                </label>
                <input
                  id="dep-exec-name"
                  type="text"
                  value={deploymentName}
                  onChange={(e) => setDeploymentName(e.target.value)}
                  placeholder="Release 1.5 Deployment"
                  className="h-8.5 w-full rounded border border-[#E2E8F0] bg-white px-3 text-xs text-slate-800"
                />
              </div>

              <div className="md:col-span-3">
                <FilterDropdown
                  id="dep-exec-testlevel"
                  label="Test Level"
                  value={testLevel}
                  onChange={setTestLevel}
                  options={[
                    { value: 'NoTestRun', label: 'NoTestRun' },
                    { value: 'RunLocalTests', label: 'RunLocalTests' },
                    { value: 'RunAllTestsInOrg', label: 'RunAllTestsInOrg' },
                    { value: 'RunSpecifiedTests', label: 'RunSpecifiedTests' },
                  ]}
                />
              </div>

              <div className="md:col-span-3">
                <label
                  htmlFor="dep-exec-tests"
                  className="mb-1 block text-xs font-medium text-slate-600"
                >
                  Specified Tests
                </label>
                <input
                  id="dep-exec-tests"
                  type="text"
                  value={runTestsInput}
                  onChange={(e) => setRunTestsInput(e.target.value)}
                  disabled={testLevel !== 'RunSpecifiedTests'}
                  placeholder="MyTestClass"
                  className="h-8.5 w-full rounded border border-[#E2E8F0] bg-white px-3 text-xs text-slate-800 disabled:bg-slate-100"
                />
              </div>

              <div className="md:col-span-2">
                <button
                  type="button"
                  onClick={() => {
                    setConfirmChecked(false);
                    setConfirmOpen(true);
                  }}
                  disabled={!canDeploy || isSubmitting}
                  className="stitch-btn-primary w-full"
                >
                  <Rocket className="h-4 w-4" aria-hidden="true" />
                  Deploy Package
                </button>
              </div>
            </div>

            <div className="mt-3 flex flex-wrap items-center gap-5 border-t border-[#E2E8F0] pt-2.5 text-xs text-slate-600">
              <label className="inline-flex cursor-pointer items-center gap-2">
                <input
                  type="checkbox"
                  checked={rollbackOnError}
                  onChange={(e) => setRollbackOnError(e.target.checked)}
                  className="h-3.5 w-3.5 rounded border-slate-300 text-[#2563EB]"
                />
                <span>Rollback on Error</span>
              </label>
              <label className="inline-flex cursor-pointer items-center gap-2">
                <input
                  type="checkbox"
                  checked={ignoreWarnings}
                  onChange={(e) => setIgnoreWarnings(e.target.checked)}
                  className="h-3.5 w-3.5 rounded border-slate-300 text-[#2563EB]"
                />
                <span>Ignore Warnings</span>
              </label>
            </div>

            {isProdTarget && (
              <div className="mt-3 flex items-center gap-2 rounded border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
                <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600" />
                <span>
                  Target organization <strong>{targetOrg.name}</strong> is a Production environment. Ensure check-only validation passed before deploying.
                </span>
              </div>
            )}
          </div>

          {errorMessage && (
            <div
              role="alert"
              className="mb-4 flex items-center gap-2 rounded border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-800"
            >
              <AlertCircle className="h-4 w-4 shrink-0 text-red-600" aria-hidden="true" />
              <span>{errorMessage}</span>
            </div>
          )}

          {activeJob ? (
            <div className="stitch-glass-card p-5">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#C3C6D7]/50 pb-3">
                <div className="flex items-center gap-2">
                  <Rocket className="h-4 w-4 text-[#2563EB]" aria-hidden="true" />
                  <h2 className="text-sm font-semibold text-slate-900">
                    {activeJob.deploymentName}
                  </h2>
                  <StatusBadge status={activeJob.status} showDot />
                </div>
                <div className="flex items-center gap-2 text-xs text-slate-500">
                  {activeJob.sfAsyncId && (
                    <code className="rounded bg-slate-100 px-2 py-0.5 font-mono text-[11px] text-slate-700">
                      SF Async ID: {activeJob.sfAsyncId}
                    </code>
                  )}
                  <span>Stage: {activeJob.currentStage}</span>
                </div>
              </div>

              <div className="mt-3 grid grid-cols-2 gap-3 text-xs sm:grid-cols-4">
                <div>
                  <span className="text-slate-500">Deployed</span>
                  <div className="mt-0.5 font-semibold text-slate-900">
                    {activeJob.componentsDeployed} / {activeJob.componentCount}
                  </div>
                </div>
                <div>
                  <span className="text-slate-500">Component Errors</span>
                  <div className="mt-0.5 font-semibold text-red-700">
                    {activeJob.componentsErrors}
                  </div>
                </div>
                <div>
                  <span className="text-slate-500">Tests Completed</span>
                  <div className="mt-0.5 font-semibold text-slate-900">
                    {activeJob.testsCompleted} / {activeJob.testsTotal}
                  </div>
                </div>
                <div>
                  <span className="text-slate-500">Test Failures</span>
                  <div className="mt-0.5 font-semibold text-red-700">
                    {activeJob.testsFailed}
                  </div>
                </div>
              </div>

              {activeJob.errorMessage && (
                <div className="mt-3 flex items-center justify-between gap-2 rounded border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800">
                  <span>{activeJob.errorMessage}</span>
                  <button
                    type="button"
                    onClick={() =>
                      openAiAgent({
                        jobId: activeJob.jobId,
                        question: `Diagnose why deployment "${activeJob.deploymentName}" (${activeJob.jobId}) failed and how to resolve it.`,
                      })
                    }
                    className="shrink-0 font-semibold text-red-900 underline"
                  >
                    Diagnose with AI →
                  </button>
                </div>
              )}

              {activeJob.status === 'Succeeded' && (
                <div className="mt-3 flex items-center gap-2 rounded border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800">
                  <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                  <span>
                    Deployment completed and verified by Salesforce Metadata API.
                  </span>
                </div>
              )}
            </div>
          ) : (
            <EmptyState
              icon={Rocket}
              title="Ready to deploy"
              description="Select a verified package or draft and target organization above, then click Deploy Package."
            />
          )}
        </>
      )}

      <Modal
        isOpen={confirmOpen}
        onClose={() => setConfirmOpen(false)}
        title="Confirm Salesforce Metadata Deployment"
        size="md"
        footer={
          <>
            <button
              type="button"
              onClick={() => setConfirmOpen(false)}
              className="stitch-btn-secondary"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleConfirmAndDeploy}
              disabled={!confirmChecked || isSubmitting}
              className="stitch-btn-primary"
            >
              {isSubmitting ? 'Deploying...' : 'Confirm & Deploy'}
            </button>
          </>
        }
      >
        <div className="space-y-3 text-xs text-slate-700">
          <p>
            You are about to deploy metadata into{' '}
            <strong className="text-slate-900">{targetOrg?.name}</strong> (
            {targetOrg?.environmentType}). This writes metadata changes to the target organization.
          </p>
          <div className="rounded border border-[#E2E8F0] bg-slate-50 p-3">
            <div>
              <strong>Test Level:</strong> {testLevel}
            </div>
            <div>
              <strong>Rollback on Error:</strong> {rollbackOnError ? 'Enabled' : 'Disabled'}
            </div>
          </div>
          <label className="flex cursor-pointer items-start gap-2 rounded border border-amber-200 bg-amber-50 p-2.5 text-amber-900">
            <input
              type="checkbox"
              checked={confirmChecked}
              onChange={(e) => setConfirmChecked(e.target.checked)}
              className="mt-0.5 h-3.5 w-3.5 rounded border-slate-300 text-[#2563EB]"
            />
            <span>
              I confirm this deployment to {targetOrg?.name} and want Deploy Studio to submit the Metadata API deploy job.
            </span>
          </label>
        </div>
      </Modal>
    </div>
  );
}
