import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  AlertCircle,
  AlertTriangle,
  Building2,
  CheckCircle2,
  ClipboardCheck,
  ExternalLink,
  FlaskConical,
  Rocket,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import { useAppContext } from '../../context/AppContext';
import { isCancelledError } from '../../services/api';
import packageService from '../../services/packageService';
import riskService from '../../services/riskService';
import deploymentService from '../../services/deploymentService';
import settingsService from '../../services/settingsService';
import PageHeader from '../../components/common/PageHeader';
import FilterDropdown from '../../components/common/FilterDropdown';
import StatCard from '../../components/common/StatCard';
import DataTable from '../../components/common/DataTable';
import StatusBadge from '../../components/common/StatusBadge';
import LoadingState from '../../components/common/LoadingState';
import EmptyState from '../../components/common/EmptyState';
import Modal from '../../components/common/Modal';
import DeploymentPasswordModal from '../../components/security/DeploymentPasswordModal';
import ApexTestDetectorBar from '../../components/deployments/ApexTestDetectorBar';

export default function RiskValidationPage() {
  const navigate = useNavigate();
  const {
    organizations,
    orgsLoading,
    backendConnected,
    packageDraft,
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
  const [validationTitle, setValidationTitle] = useState('');
  const [validationTitleEdited, setValidationTitleEdited] = useState(false);
  const [sourceOrgId, setSourceOrgId] = useState('');
  const [targetOrgId, setTargetOrgId] = useState('');
  const [testLevel, setTestLevel] = useState('NoTestRun');
  const [runTestsInput, setRunTestsInput] = useState('');
  const [testDetection, setTestDetection] = useState(null);
  const [detectingTests, setDetectingTests] = useState(false);

  const [riskLoading, setRiskLoading] = useState(false);
  const [assessment, setAssessment] = useState(null);
  const [validating, setValidating] = useState(false);
  const [quickDeploying, setQuickDeploying] = useState(false);
  const [validationJob, setValidationJob] = useState(null);
  const [quickDeployJob, setQuickDeployJob] = useState(null);
  const [quickDeployModalOpen, setQuickDeployModalOpen] = useState(false);
  const [quickDeployTitle, setQuickDeployTitle] = useState('');
  const [quickDeployPasswordModalOpen, setQuickDeployPasswordModalOpen] = useState(false);
  const [pendingQuickDeployPayload, setPendingQuickDeployPayload] = useState(null);
  const [typedQdOrgName, setTypedQdOrgName] = useState('');
  const [qdOverrideReason, setQdOverrideReason] = useState('');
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
          if (list[0].sourceOrgId) setSourceOrgId(list[0].sourceOrgId);
          if (list[0].targetOrgId) setTargetOrgId(list[0].targetOrgId);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [backendConnected, packageDraft.components.length]);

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
      const fallbackTarget =
        packageDraft.targetOrgId &&
        connectedOrgs.some((o) => o.id === packageDraft.targetOrgId)
          ? packageDraft.targetOrgId
          : connectedOrgs.find((o) => o.id !== (sourceOrgId || connectedOrgs[0].id))?.id || '';
      setTargetOrgId(fallbackTarget);
    }
  }, [connectedOrgs, sourceOrgId, targetOrgId, packageDraft.sourceOrgId, packageDraft.targetOrgId]);

  // Poll active validation job if still running or cancelling
  useEffect(() => {
    if (
      !validationJob?.jobId ||
      (validationJob.status !== 'Queued' &&
        validationJob.status !== 'Running' &&
        validationJob.status !== 'Cancelling')
    ) {
      return undefined;
    }
    const timer = setInterval(() => {
      deploymentService
        .getJob(validationJob.jobId)
        .then((res) => setValidationJob(res.data))
        .catch(() => {});
    }, 2500);
    return () => clearInterval(timer);
  }, [validationJob?.jobId, validationJob?.status]);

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

  useEffect(() => {
    if (validationTitleEdited) return;
    if (usingDraft) {
      setValidationTitle(packageDraft.name || '');
    } else {
      const pkg = savedPackages.find((p) => p.packageId === selectedSource);
      setValidationTitle(pkg?.name || '');
    }
  }, [usingDraft, selectedSource, packageDraft.name, savedPackages, validationTitleEdited]);

  const orgOptions = useMemo(
    () => connectedOrgs.map((o) => ({ value: o.id, label: `${o.name} (${o.alias})` })),
    [connectedOrgs]
  );

  const canAnalyze =
    Boolean(sourceOrgId) &&
    ((usingDraft && hasDraft) || (!usingDraft && Boolean(selectedSource)));
  const canValidate =
    canAnalyze &&
    Boolean(targetOrgId) &&
    sourceOrgId !== targetOrgId &&
    validationTitle.trim().length >= 2;

  const buildPayloadBase = () => ({
    sourceOrgId,
    targetOrgId: targetOrgId || null,
    ...(usingDraft
      ? {
          components: packageDraft.components.map((c) => ({
            metadataType: c.metadataType,
            fullName: c.fullName,
          })),
        }
      : { packageId: selectedSource }),
  });

  const hasApexInSelection = useMemo(() => {
    if (usingDraft) {
      return packageDraft.components.some(
        (c) => c.metadataType === 'ApexClass' || c.metadataType === 'ApexTrigger'
      );
    }
    const pkg = savedPackages.find((p) => p.packageId === selectedSource);
    return Boolean(pkg?.componentCount > 0);
  }, [usingDraft, packageDraft.components, savedPackages, selectedSource]);

  useEffect(() => {
    setTestDetection(null);
  }, [selectedSource, sourceOrgId, targetOrgId]);

  const handleAutoDetectTests = async () => {
    if (!canAnalyze || typeof deploymentService.detectTestClasses !== 'function') return;
    setDetectingTests(true);
    setErrorMessage('');
    try {
      const res = await deploymentService.detectTestClasses(buildPayloadBase());
      const data = res?.data || null;
      setTestDetection(data);
      if (data?.allPresentCommaSeparated) {
        setTestLevel('RunSpecifiedTests');
        setRunTestsInput(data.allPresentCommaSeparated);
      }
    } catch (err) {
      setErrorMessage(
        err.response?.data?.message ||
          err.message ||
          'Failed to auto-detect Apex test classes.'
      );
    } finally {
      setDetectingTests(false);
    }
  };

  const handleRunRisk = async () => {
    if (!canAnalyze) return;
    setRiskLoading(true);
    setErrorMessage('');
    try {
      const payload = buildPayloadBase();
      const res = await executeTracked(
        {
          title: 'Running Deployment Risk Analysis',
          stage: 'Evaluating destructive changes, dependencies, and Apex rules...',
        },
        () => riskService.analyzeRisk(payload)
      );
      setAssessment(res.data);
    } catch (err) {
      if (isCancelledError(err)) {
        setErrorMessage('Risk analysis terminated by user.');
      } else {
        setErrorMessage(err.message || 'Risk analysis failed.');
      }
    } finally {
      setRiskLoading(false);
    }
  };

  const handleRunValidation = async () => {
    if (!canValidate) return;
    setValidating(true);
    setErrorMessage('');
    try {
      const runTests = runTestsInput
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      const payload = {
        ...buildPayloadBase(),
        deploymentName: validationTitle.trim(),
        operationType: 'validation',
        checkOnly: true,
        testLevel,
        runTests,
      };
      const res = await executeTracked(
        {
          title: 'Starting Check-Only Validation',
          stage: 'Submitting validation package to Salesforce Metadata API...',
        },
        () => deploymentService.startJob(payload)
      );
      setValidationJob(res.data);
    } catch (err) {
      if (isCancelledError(err)) {
        setErrorMessage('Validation request terminated by user.');
      } else {
        setErrorMessage(err.message || 'Check-only validation could not start.');
      }
    } finally {
      setValidating(false);
    }
  };

  const qdTargetOrg =
    validationJob?.targetOrg || connectedOrgs.find((o) => o.id === targetOrgId);
  const qdIsProd = qdTargetOrg?.environmentType === 'Production';
  const qdIsCritical = qdIsProd && assessment?.riskLevel === 'Critical';

  const executeQuickDeploy = async (extraPayload = {}) => {
    if (!validationJob?.jobId) return;
    setQuickDeploying(true);
    setErrorMessage('');
    try {
      const res = await deploymentService.quickDeploy(validationJob.jobId, {
        confirmDeploy: true,
        deploymentName: quickDeployTitle.trim() || validationJob.deploymentName,
        ...extraPayload,
      });
      setQuickDeployJob(res.data);
      setQuickDeployModalOpen(false);
      setQuickDeployPasswordModalOpen(false);
      setPendingQuickDeployPayload(null);
      setValidationJob((prev) =>
        prev ? { ...prev, quickDeployEligible: false } : prev
      );
    } catch (err) {
      setErrorMessage(
        err.response?.data?.message || err.message || 'Quick deploy failed to start.'
      );
    } finally {
      setQuickDeploying(false);
    }
  };

  const handleQuickDeploy = async () => {
    if (!validationJob?.jobId || !validationJob?.quickDeployEligible) return;
    setQuickDeployTitle(
      validationTitle.trim() || validationJob.deploymentName || ''
    );
    setTypedQdOrgName('');
    setQdOverrideReason('');
    setQuickDeployModalOpen(true);
  };

  const handleProceedQuickDeployToAuth = () => {
    if (quickDeployTitle.trim().length < 2) {
      setErrorMessage('Quick Deploy title must be at least 2 characters.');
      return;
    }
    const extra = {
      deploymentName: quickDeployTitle.trim(),
      ...(qdIsProd
        ? {
            confirmOrgName: typedQdOrgName.trim(),
            ...(qdIsCritical
              ? { criticalRiskOverrideReason: qdOverrideReason.trim() }
              : {}),
          }
        : {}),
    };
    setPendingQuickDeployPayload(extra);
    setQuickDeployModalOpen(false);
    setQuickDeployPasswordModalOpen(true);
  };

  const findingColumns = [
    {
      key: 'severity',
      header: 'Severity',
      render: (row) => <StatusBadge status={row.severity} showDot />,
    },
    {
      key: 'category',
      header: 'Category',
      cellClassName: 'text-xs font-medium text-slate-700 whitespace-nowrap',
    },
    {
      key: 'componentName',
      header: 'Component / Scope',
      render: (row) => (
        <div>
          <div className="font-mono text-xs font-medium text-slate-900">
            {row.componentName}
          </div>
          <div className="text-[11px] text-slate-500">{row.metadataType}</div>
        </div>
      ),
    },
    {
      key: 'reason',
      header: 'Risk Reason',
      cellClassName: 'text-xs text-slate-700 max-w-sm',
    },
    {
      key: 'recommendation',
      header: 'Mitigation',
      cellClassName: 'text-xs text-slate-600 max-w-xs',
    },
  ];

  return (
    <div>
      <PageHeader
        title="Risk & Validation"
        description="Evaluate pre-deployment risk findings and run Salesforce check-only Metadata API validations."
        badge={assessment ? `${assessment.riskLevel} Risk` : undefined}
        actions={
          <div className="flex flex-wrap items-center gap-2">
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

      {!orgsLoading && connectedOrgs.length === 0 ? (
        <EmptyState
          icon={Building2}
          title={
            backendConnected
              ? 'No connected Salesforce organizations'
              : 'Backend API is unavailable'
          }
          description="Connect source and target Salesforce organizations to assess risk and validate packages."
          action={
            <button
              type="button"
              onClick={() => navigate('/organizations')}
              className="stitch-btn-primary"
            >
              Go to Organizations
            </button>
          }
        />
      ) : (
        <>
          <div className="stitch-glass-panel mb-5 p-5">
            <div className="grid grid-cols-1 gap-3 md:grid-cols-12 md:items-end">
              <div className="md:col-span-4">
                <FilterDropdown
                  id="rv-package-select"
                  label="Package / Draft"
                  value={selectedSource}
                  onChange={(val) => {
                    setSelectedSource(val);
                    setValidationTitleEdited(false);
                  }}
                  placeholder={
                    inputOptions.length === 0
                      ? 'No packages or draft items'
                      : undefined
                  }
                  options={inputOptions}
                />
              </div>

              <div className="md:col-span-4">
                <FilterDropdown
                  id="rv-source-org"
                  label="Source Organization"
                  value={sourceOrgId}
                  onChange={setSourceOrgId}
                  options={orgOptions}
                />
              </div>

              <div className="md:col-span-4">
                <FilterDropdown
                  id="rv-target-org"
                  label="Target Organization"
                  value={targetOrgId}
                  onChange={setTargetOrgId}
                  placeholder="Select target org..."
                  options={orgOptions}
                />
              </div>
            </div>

            <div className="mt-4 grid grid-cols-1 gap-3 border-t border-[#C3C6D7]/50 pt-4 md:grid-cols-12 md:items-end">
              <div className="md:col-span-3">
                <label
                  htmlFor="rv-validation-title"
                  className="mb-1 block text-[12px] font-semibold uppercase tracking-wider text-[#434655]"
                >
                  Validation Title <span className="text-red-500">*</span>
                </label>
                <input
                  id="rv-validation-title"
                  type="text"
                  required
                  value={validationTitle}
                  onChange={(e) => {
                    setValidationTitle(e.target.value);
                    setValidationTitleEdited(true);
                  }}
                  placeholder="Enter validation title"
                  className="h-11 w-full rounded-[12px] border border-[#C3C6D7]/70 bg-[#F3F3FE]/85 px-3.5 text-sm text-[#191B23] focus:border-[#004AC6] focus:bg-white focus:ring-2 focus:ring-[#2563EB]/20 focus:outline-none"
                />
              </div>

              <div className="md:col-span-2">
                <FilterDropdown
                  id="rv-test-level"
                  label="Salesforce Test Level"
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
                <div className="mb-1 flex items-center justify-between gap-2">
                  <label
                    htmlFor="rv-run-tests"
                    className="text-[12px] font-semibold uppercase tracking-wider text-[#434655]"
                  >
                    Specified Test Classes
                  </label>
                  <button
                    type="button"
                    onClick={handleAutoDetectTests}
                    disabled={!canAnalyze || detectingTests}
                    className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#004AC6] hover:underline disabled:opacity-45"
                  >
                    <FlaskConical className="h-3 w-3" aria-hidden="true" />
                    {detectingTests ? 'Detecting...' : 'Auto-Detect'}
                  </button>
                </div>
                <input
                  id="rv-run-tests"
                  type="text"
                  value={runTestsInput}
                  onChange={(e) => setRunTestsInput(e.target.value)}
                  disabled={testLevel !== 'RunSpecifiedTests'}
                  placeholder="OrderControllerTest, BillingServiceTest"
                  className="h-11 w-full rounded-[12px] border border-[#C3C6D7]/70 bg-[#F3F3FE]/85 px-3.5 text-xs text-[#191B23] focus:border-[#004AC6] focus:bg-white focus:ring-2 focus:ring-[#2563EB]/20 focus:outline-none disabled:bg-[#EDEDF9] disabled:text-[#737686]"
                />
              </div>

              <div className="flex flex-wrap gap-2.5 md:col-span-4 md:justify-end">
                <button
                  type="button"
                  onClick={handleRunRisk}
                  disabled={!canAnalyze || riskLoading}
                  className="stitch-btn-secondary"
                >
                  <ShieldAlert className="h-4 w-4 text-amber-600" aria-hidden="true" />
                  {riskLoading ? 'Analyzing Risk...' : 'Analyze Risk'}
                </button>

                <button
                  type="button"
                  onClick={handleRunValidation}
                  disabled={!canValidate || validating}
                  className="stitch-btn-primary"
                >
                  <ClipboardCheck className="h-4 w-4" aria-hidden="true" />
                  {validating ? 'Starting Validation...' : 'Run Check-Only Validation'}
                </button>
              </div>
            </div>

            <ApexTestDetectorBar
              detection={testDetection}
              detecting={detectingTests}
              runTestsInput={runTestsInput}
              canDetect={canAnalyze}
              hasApexInDraft={hasApexInSelection}
              onDetect={handleAutoDetectTests}
              onApplyCommaList={(csv) => {
                setRunTestsInput(csv);
                if (csv && testLevel !== 'RunSpecifiedTests') {
                  setTestLevel('RunSpecifiedTests');
                }
              }}
            />

            {sourceOrgId && targetOrgId && sourceOrgId === targetOrgId && (
              <p className="mt-2 text-xs font-medium text-amber-700">
                Source and Target organizations must be different for validation.
              </p>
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

          {/* Check-Only Validation Status Panel */}
          {validationJob && (
            <div className="stitch-glass-card mb-5 p-5">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#C3C6D7]/50 pb-3">
                <div className="flex items-center gap-2">
                  <ShieldCheck className="h-4 w-4 text-[#2563EB]" aria-hidden="true" />
                  <h2 className="text-sm font-semibold text-slate-900">
                    Validation Job: {validationJob.deploymentName}
                  </h2>
                  <StatusBadge status={validationJob.status} showDot />
                </div>

                <div className="flex items-center gap-2 text-xs text-slate-500">
                  {validationJob.sfAsyncId && (
                    <code className="rounded bg-slate-100 px-2 py-0.5 font-mono text-[11px] text-slate-700">
                      SF ID: {validationJob.sfAsyncId}
                    </code>
                  )}
                  <span>Stage: {validationJob.currentStage || validationJob.status}</span>
                </div>
              </div>

              <div className="mt-3 grid grid-cols-2 gap-3 text-xs sm:grid-cols-4">
                <div>
                  <span className="text-slate-500">Components Processed</span>
                  <div className="mt-0.5 font-semibold text-slate-900">
                    {validationJob.componentsDeployed} / {validationJob.componentCount}
                  </div>
                </div>
                <div>
                  <span className="text-slate-500">Component Errors</span>
                  <div className="mt-0.5 font-semibold text-red-700">
                    {validationJob.componentsErrors}
                  </div>
                </div>
                <div>
                  <span className="text-slate-500">Apex Tests</span>
                  <div className="mt-0.5 font-semibold text-slate-900">
                    {validationJob.testsCompleted} / {validationJob.testsTotal}
                  </div>
                </div>
                <div>
                  <span className="text-slate-500">Test Failures</span>
                  <div className="mt-0.5 font-semibold text-red-700">
                    {validationJob.testsFailed}
                  </div>
                </div>
              </div>

              {validationJob.errorMessage && (
                <div className="mt-3 flex items-start justify-between gap-2 rounded border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800">
                  <span>{validationJob.errorMessage}</span>
                  <button
                    type="button"
                    onClick={() =>
                      openAiAgent({
                        jobId: validationJob.jobId,
                        question: `Diagnose validation errors for "${validationJob.deploymentName}" (${validationJob.jobId}) and explain fixes.`,
                      })
                    }
                    className="shrink-0 font-semibold text-red-900 underline"
                  >
                    Diagnose with AI →
                  </button>
                </div>
              )}

              {validationJob.status === 'Succeeded' && (
                <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800">
                  <span className="inline-flex items-center gap-1.5">
                    <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                    Salesforce check-only validation succeeded.
                    {validationJob.quickDeployEligible
                      ? ' Eligible for Quick Deploy.'
                      : validationJob.quickDeployIneligibleReason
                        ? ` (${validationJob.quickDeployIneligibleReason})`
                        : ''}
                  </span>
                  <div className="flex items-center gap-2">
                    {validationJob.quickDeployEligible && (
                      <button
                        type="button"
                        disabled={quickDeploying}
                        onClick={handleQuickDeploy}
                        className="stitch-btn-primary px-3 py-1.5 text-xs"
                      >
                        <Rocket className="h-3.5 w-3.5" aria-hidden="true" />
                        {quickDeploying ? 'Quick Deploying...' : 'Quick Deploy'}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => navigate('/deployments')}
                      className="font-semibold text-emerald-900 underline"
                    >
                      Go to Deployments →
                    </button>
                  </div>
                </div>
              )}

              {quickDeployJob && (
                <div className="mt-3 flex items-center justify-between gap-2 rounded border border-[#2563EB]/30 bg-[#DBE1FF]/40 px-3 py-2 text-xs text-[#182D63]">
                  <span>
                    Quick Deploy job <strong>{quickDeployJob.deploymentName}</strong> ({quickDeployJob.status}) started.
                  </span>
                  <button
                    type="button"
                    onClick={() => navigate('/process-monitor')}
                    className="font-semibold underline"
                  >
                    View in Process Monitor →
                  </button>
                </div>
              )}
            </div>
          )}

          {riskLoading ? (
            <LoadingState message="Analyzing package components, environment risk, and dependency findings..." />
          ) : !assessment ? (
            <EmptyState
              icon={ShieldAlert}
              title="Ready for Risk & Validation"
              description="Click Analyze Risk to review pre-deployment risks or Run Check-Only Validation to validate directly with Salesforce."
            />
          ) : (
            <>
              <div className="mb-5 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
                <StatCard
                  label="Risk Score"
                  value={`${assessment.riskScore}/100`}
                  sublabel={`Level: ${assessment.riskLevel}`}
                  icon={ShieldAlert}
                  tone={
                    assessment.riskLevel === 'Critical' ||
                    assessment.riskLevel === 'High'
                      ? 'danger'
                      : assessment.riskLevel === 'Medium'
                        ? 'warning'
                        : 'success'
                  }
                />
                <StatCard
                  label="Total Findings"
                  value={assessment.findingCount}
                  sublabel={`${assessment.totalComponents} package components`}
                  icon={AlertTriangle}
                  tone="primary"
                />
                <StatCard
                  label="High / Critical"
                  value={assessment.blockingCount}
                  sublabel="Requires review before deploy"
                  icon={ShieldAlert}
                  tone="danger"
                />
                <StatCard
                  label="Apex Tests Required"
                  value={assessment.requiresTests ? 'Yes' : 'Optional'}
                  sublabel={assessment.targetOrg?.environmentType || 'Sandbox / Dev'}
                  icon={ClipboardCheck}
                  tone="default"
                />
              </div>

              {assessment.recommendations?.length > 0 && (
                <div className="mb-4 rounded-[14px] border border-[#2563EB]/20 bg-[#DBE1FF]/35 px-4 py-3 text-xs text-[#191B23]">
                  <div className="mb-1 font-semibold text-slate-900">
                    Recommended Pre-Deployment Actions
                  </div>
                  <ul className="list-disc space-y-0.5 pl-4">
                    {assessment.recommendations.map((rec, idx) => (
                      <li key={idx}>{rec}</li>
                    ))}
                  </ul>
                </div>
              )}

              <DataTable
                columns={findingColumns}
                data={assessment.findings || []}
                rowKey="id"
                emptyIcon={ShieldCheck}
                emptyTitle="No high-risk findings detected"
                emptyDescription="Standard check-only validation is still recommended before deployment."
              />
            </>
          )}
        </>
      )}

      <Modal
        isOpen={quickDeployModalOpen}
        onClose={() => setQuickDeployModalOpen(false)}
        title={qdIsProd ? 'Confirm Production Quick Deploy' : 'Confirm Quick Deploy'}
        size="md"
        footer={
          <>
            <button
              type="button"
              onClick={() => setQuickDeployModalOpen(false)}
              className="stitch-btn-secondary"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={
                quickDeploying ||
                quickDeployTitle.trim().length < 2 ||
                (qdIsProd && typedQdOrgName.trim() !== (qdTargetOrg?.name || '')) ||
                (qdIsCritical && qdOverrideReason.trim().length < 5)
              }
              onClick={handleProceedQuickDeployToAuth}
              className="stitch-btn-primary"
            >
              {quickDeploying ? 'Quick Deploying...' : 'Continue to Deployment Authorization'}
            </button>
          </>
        }
      >
        <div className="space-y-3 text-xs text-slate-700">
          <p>
            Confirm Quick Deploy into{' '}
            {qdIsProd ? 'Production organization ' : 'organization '}
            <strong className="text-slate-900">{qdTargetOrg?.name}</strong>.
          </p>
          <div>
            <label
              htmlFor="rv-qd-title"
              className="mb-1 block font-semibold text-slate-900"
            >
              Deployment Title <span className="text-red-500">*</span>
            </label>
            <input
              id="rv-qd-title"
              type="text"
              required
              value={quickDeployTitle}
              onChange={(e) => setQuickDeployTitle(e.target.value)}
              placeholder="Enter quick deploy title"
              className="h-9 w-full rounded border border-[#E2E8F0] bg-white px-3 text-xs text-slate-900"
            />
          </div>
          {qdIsCritical && (
            <div>
              <label
                htmlFor="rv-qd-override"
                className="mb-1 block font-semibold text-red-800"
              >
                Critical Risk Override Reason (required, min 5 characters)
              </label>
              <textarea
                id="rv-qd-override"
                rows={2}
                value={qdOverrideReason}
                onChange={(e) => setQdOverrideReason(e.target.value)}
                className="w-full rounded border border-red-300 bg-white p-2 text-xs text-slate-900"
              />
            </div>
          )}
          {qdIsProd && (
            <div>
              <label
                htmlFor="rv-qd-confirm-org"
                className="mb-1 block font-semibold text-slate-900"
              >
                Type <code className="rounded bg-slate-100 px-1 font-mono">{qdTargetOrg?.name}</code> to confirm:
              </label>
              <input
                id="rv-qd-confirm-org"
                type="text"
                value={typedQdOrgName}
                onChange={(e) => setTypedQdOrgName(e.target.value)}
                placeholder={qdTargetOrg?.name}
                className="h-9 w-full rounded border border-amber-300 bg-white px-3 text-xs text-slate-900"
              />
            </div>
          )}
        </div>
      </Modal>

      <DeploymentPasswordModal
        isOpen={quickDeployPasswordModalOpen}
        onClose={() => {
          setQuickDeployPasswordModalOpen(false);
          setPendingQuickDeployPayload(null);
        }}
        actionLabel={quickDeployTitle.trim() || 'Quick Deploy'}
        onAuthorized={(pwd) =>
          executeQuickDeploy({
            ...(pendingQuickDeployPayload || {}),
            deploymentPassword: pwd,
          })
        }
      />
    </div>
  );
}
