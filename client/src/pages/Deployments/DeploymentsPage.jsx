import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  AlertCircle,
  AlertTriangle,
  Building2,
  CheckCircle2,
  ExternalLink,
  FlaskConical,
  Rocket,
  Trash2,
} from 'lucide-react';
import { useAppContext } from '../../context/AppContext';
import { isCancelledError } from '../../services/api';
import packageService from '../../services/packageService';
import deploymentService from '../../services/deploymentService';
import settingsService from '../../services/settingsService';
import riskService from '../../services/riskService';
import PageHeader from '../../components/common/PageHeader';
import FilterDropdown from '../../components/common/FilterDropdown';
import StatusBadge from '../../components/common/StatusBadge';
import EmptyState from '../../components/common/EmptyState';
import Modal from '../../components/common/Modal';
import DeploymentPasswordModal from '../../components/security/DeploymentPasswordModal';
import ApexTestDetectorBar from '../../components/deployments/ApexTestDetectorBar';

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
  const [deploymentTitleEdited, setDeploymentTitleEdited] = useState(false);
  const [passwordModalOpen, setPasswordModalOpen] = useState(false);
  const [pendingDeployPayload, setPendingDeployPayload] = useState(null);
  const [testLevel, setTestLevel] = useState('NoTestRun');
  const [testLevelTouched, setTestLevelTouched] = useState(false);
  const [runTestsInput, setRunTestsInput] = useState('');
  const [testDetection, setTestDetection] = useState(null);
  const [detectingTests, setDetectingTests] = useState(false);
  const [rollbackOnError, setRollbackOnError] = useState(true);
  const [ignoreWarnings, setIgnoreWarnings] = useState(false);

  const [confirmOpen, setConfirmOpen] = useState(false);
  const [confirmChecked, setConfirmChecked] = useState(false);
  const [typedProdOrgName, setTypedProdOrgName] = useState('');
  const [prodRiskAssessment, setProdRiskAssessment] = useState(null);
  const [prodRiskLoading, setProdRiskLoading] = useState(false);
  const [criticalOverrideReason, setCriticalOverrideReason] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [activeJob, setActiveJob] = useState(null);
  const [errorMessage, setErrorMessage] = useState('');

  // Feature 3: Destructive Changes state
  const [deployMode, setDeployMode] = useState('standard'); // 'standard' | 'destructive'
  const [validationCheck, setValidationCheck] = useState({
    loading: false,
    validated: false,
    validationJob: null,
  });
  const [destructiveInput, setDestructiveInput] = useState('');
  const [destructivePlacement, setDestructivePlacement] = useState('pre');
  const [purgeOnDelete, setPurgeOnDelete] = useState(false);
  const [destructivePreview, setDestructivePreview] = useState(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [typedDestructiveConfirm, setTypedDestructiveConfirm] = useState('');

  useEffect(() => {
    if (!backendConnected) return;
    let cancelled = false;
    settingsService
      .getSettings?.()
      ?.then((res) => {
        if (cancelled || !res?.data) return;
        if (res.data.defaultTestLevel) {
          setTestLevel((prev) =>
            testLevelTouched ? prev : res.data.defaultTestLevel
          );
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
          setDeploymentName((prev) =>
            deploymentTitleEdited ? prev : list[0].name || ''
          );
          if (list[0].sourceOrgId) setSourceOrgId(list[0].sourceOrgId);
          if (list[0].targetOrgId) setTargetOrgId(list[0].targetOrgId);
        } else if (packageDraft.name) {
          setDeploymentName((prev) =>
            deploymentTitleEdited ? prev : packageDraft.name || ''
          );
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [backendConnected, packageDraft.components.length, packageDraft.name, deploymentTitleEdited]);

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

  useEffect(() => {
    if (isProdTarget && !testLevelTouched && testLevel === 'NoTestRun') {
      setTestLevel('RunLocalTests');
    }
  }, [isProdTarget, testLevelTouched, testLevel]);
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

  const parsedDestructiveComponents = useMemo(() => {
    const out = [];
    for (const rawLine of destructiveInput.split(/[\n,]+/)) {
      const line = rawLine.trim();
      if (!line) continue;
      const colonIdx = line.indexOf(':');
      if (colonIdx <= 0) continue;
      const metadataType = line.slice(0, colonIdx).trim();
      const fullName = line.slice(colonIdx + 1).trim();
      if (metadataType && fullName) {
        out.push({ metadataType, fullName });
      }
    }
    return out;
  }, [destructiveInput]);

  useEffect(() => {
    if (
      !backendConnected ||
      deployMode !== 'standard' ||
      !targetOrgId ||
      (!usingDraft && !selectedSource) ||
      (usingDraft && !hasDraft)
    ) {
      setValidationCheck({ loading: false, validated: false, validationJob: null });
      return undefined;
    }

    let cancelled = false;
    setValidationCheck((prev) => ({ ...prev, loading: true }));
    const payload = {
      sourceOrgId,
      targetOrgId,
      ...(usingDraft
        ? {
            apiVersion: packageDraft.apiVersion,
            components: packageDraft.components.map((c) => ({
              metadataType: c.metadataType,
              fullName: c.fullName,
            })),
          }
        : { packageId: selectedSource }),
    };

    const checker =
      typeof deploymentService.checkValidationStatus === 'function'
        ? deploymentService.checkValidationStatus(payload)
        : Promise.resolve({ data: { validated: false, validationJob: null } });

    checker
      .then((res) => {
        if (cancelled) return;
        setValidationCheck({
          loading: false,
          validated: Boolean(res?.data?.validated),
          validationJob: res?.data?.validationJob || null,
        });
      })
      .catch(() => {
        if (cancelled) return;
        setValidationCheck({ loading: false, validated: false, validationJob: null });
      });

    return () => {
      cancelled = true;
    };
  }, [
    backendConnected,
    deployMode,
    sourceOrgId,
    targetOrgId,
    usingDraft,
    selectedSource,
    hasDraft,
    packageDraft.components,
    packageDraft.apiVersion,
  ]);

  const canDeploy =
    deploymentName.trim().length >= 2 &&
    (deployMode === 'destructive'
      ? Boolean(targetOrgId) && parsedDestructiveComponents.length > 0
      : Boolean(sourceOrgId) &&
        Boolean(targetOrgId) &&
        sourceOrgId !== targetOrgId &&
        ((usingDraft && hasDraft) || (!usingDraft && Boolean(selectedSource))) &&
        validationCheck.validated);

  const handlePreviewDestructive = async () => {
    if (!targetOrgId || parsedDestructiveComponents.length === 0) return;
    setPreviewLoading(true);
    setErrorMessage('');
    try {
      const res = await deploymentService.previewDestructive({
        targetOrgId,
        components: parsedDestructiveComponents,
        placement: destructivePlacement,
      });
      setDestructivePreview(res.data);
    } catch (err) {
      setErrorMessage(err.message || 'Failed to generate destructive changes preview.');
    } finally {
      setPreviewLoading(false);
    }
  };

  useEffect(() => {
    setTestDetection(null);
  }, [selectedSource, sourceOrgId, targetOrgId, deployMode]);

  const handleAutoDetectTests = async () => {
    if (typeof deploymentService.detectTestClasses !== 'function') return;
    setDetectingTests(true);
    setErrorMessage('');
    try {
      const payload =
        deployMode === 'destructive'
          ? { targetOrgId, components: parsedDestructiveComponents }
          : {
              sourceOrgId,
              targetOrgId,
              ...(usingDraft
                ? {
                    components: packageDraft.components.map((c) => ({
                      metadataType: c.metadataType,
                      fullName: c.fullName,
                    })),
                  }
                : { packageId: selectedSource }),
            };
      const res = await deploymentService.detectTestClasses(payload);
      const data = res?.data || null;
      setTestDetection(data);
      if (data?.allPresentCommaSeparated) {
        setTestLevelTouched(true);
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

  const expectedDestructiveText = targetOrg ? `DELETE ${targetOrg.name}` : '';
  const destructiveConfirmValid =
    deployMode !== 'destructive' ||
    (expectedDestructiveText &&
      typedDestructiveConfirm.trim() === expectedDestructiveText);
  const prodOrgConfirmValid =
    !isProdTarget || typedProdOrgName.trim() === (targetOrg?.name || '');
  const isCriticalProd =
    isProdTarget && prodRiskAssessment?.riskLevel === 'Critical';
  const criticalOverrideValid =
    !isCriticalProd || criticalOverrideReason.trim().length >= 5;

  const handleOpenConfirmModal = async () => {
    setConfirmChecked(false);
    setTypedDestructiveConfirm('');
    setTypedProdOrgName('');
    setCriticalOverrideReason('');
    setProdRiskAssessment(null);
    setConfirmOpen(true);

    if (isProdTarget && riskService?.analyzeRisk) {
      setProdRiskLoading(true);
      try {
        const riskPayload =
          deployMode === 'destructive'
            ? {
                targetOrgId,
                components: parsedDestructiveComponents,
              }
            : {
                sourceOrgId,
                targetOrgId,
                ...(usingDraft
                  ? {
                      components: packageDraft.components.map((c) => ({
                        metadataType: c.metadataType,
                        fullName: c.fullName,
                      })),
                    }
                  : { packageId: selectedSource }),
              };
        const res = await riskService.analyzeRisk(riskPayload);
        if (res?.data) {
          setProdRiskAssessment(res.data);
        }
      } catch {
        // Non-fatal in modal preview; server still enforces Critical risk guardrail
      } finally {
        setProdRiskLoading(false);
      }
    }
  };

  const executeDeployWithPassword = async (payload, deploymentPassword) => {
    setIsSubmitting(true);
    setErrorMessage('');
    try {
      const res = await executeTracked(
        {
          title:
            payload.operationType === 'destructive'
              ? 'Executing Destructive Changes'
              : 'Executing Salesforce Deployment',
          stage:
            payload.operationType === 'destructive'
              ? 'Submitting destructiveChanges.xml to target organization...'
              : 'Packaging and submitting deployment to target organization...',
        },
        () =>
          deploymentService.startJob({
            ...payload,
            deploymentPassword,
          })
      );
      setActiveJob(res.data);
      setPasswordModalOpen(false);
      setPendingDeployPayload(null);
      setConfirmChecked(false);
      setTypedDestructiveConfirm('');
      refreshDeployments?.();
    } catch (err) {
      if (isCancelledError(err)) {
        setErrorMessage('Deployment submission terminated by user.');
      } else {
        setErrorMessage(
          err.response?.data?.message ||
            err.message ||
            'Deployment failed to start.'
        );
      }
      setPasswordModalOpen(false);
      setPendingDeployPayload(null);
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleConfirmAndDeploy = async () => {
    if (
      !canDeploy ||
      !confirmChecked ||
      !destructiveConfirmValid ||
      !prodOrgConfirmValid ||
      !criticalOverrideValid
    ) {
      return;
    }
    const runTests = runTestsInput
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const prodGuardrailFields = isProdTarget
      ? {
          confirmOrgName: typedProdOrgName.trim(),
          ...(isCriticalProd
            ? { criticalRiskOverrideReason: criticalOverrideReason.trim() }
            : {}),
        }
      : {};
    const payload =
      deployMode === 'destructive'
        ? {
            deploymentName: deploymentName.trim(),
            targetOrgId,
            operationType: 'destructive',
            confirmDeploy: true,
            confirmDestructiveText: typedDestructiveConfirm.trim(),
            ...prodGuardrailFields,
            placement: destructivePlacement,
            purgeOnDelete,
            testLevel,
            runTests,
            ignoreWarnings,
            components: parsedDestructiveComponents,
          }
        : {
            deploymentName: deploymentName.trim(),
            sourceOrgId,
            targetOrgId,
            operationType: 'deployment',
            checkOnly: false,
            confirmDeploy: true,
            ...prodGuardrailFields,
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

    setPendingDeployPayload(payload);
    setConfirmOpen(false);
    setPasswordModalOpen(true);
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
            <div className="mb-4 flex flex-wrap items-center gap-2 border-b border-[#C3C6D7]/50 pb-3" role="tablist" aria-label="Deployment mode">
              <button
                type="button"
                role="tab"
                aria-selected={deployMode === 'standard'}
                onClick={() => setDeployMode('standard')}
                className={`inline-flex items-center gap-1.5 rounded-[10px] px-3.5 py-2 text-xs font-semibold transition-all ${
                  deployMode === 'standard'
                    ? 'bg-[#004AC6] text-white shadow-sm shadow-[#2563EB]/25'
                    : 'border border-[#C3C6D7]/70 bg-white text-[#434655] hover:bg-[#F3F3FE]'
                }`}
              >
                <Rocket className="h-3.5 w-3.5" aria-hidden="true" />
                Standard Deployment
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={deployMode === 'destructive'}
                onClick={() => setDeployMode('destructive')}
                className={`inline-flex items-center gap-1.5 rounded-[10px] px-3.5 py-2 text-xs font-semibold transition-all ${
                  deployMode === 'destructive'
                    ? 'bg-[#BA1A1A] text-white shadow-sm shadow-[#BA1A1A]/25'
                    : 'border border-[#C3C6D7]/70 bg-white text-[#BA1A1A] hover:bg-[#FFDAD6]/30'
                }`}
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                Destructive Changes
              </button>
            </div>

            {deployMode === 'standard' ? (
              <div className="grid grid-cols-1 gap-3 md:grid-cols-12">
                <div className="md:col-span-4">
                  <FilterDropdown
                    id="dep-exec-package"
                    label="Package / Draft"
                    value={selectedSource}
                    onChange={(val) => {
                      setSelectedSource(val);
                      setDeploymentTitleEdited(false);
                      if (val === '__DRAFT__') {
                        setDeploymentName(packageDraft.name || '');
                      } else {
                        const pkg = savedPackages.find((p) => p.packageId === val);
                        setDeploymentName(pkg?.name || '');
                      }
                    }}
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
            ) : (
              <div className="space-y-3">
                <div className="grid grid-cols-1 gap-3 md:grid-cols-12">
                  <div className="md:col-span-4">
                    <FilterDropdown
                      id="dep-exec-target"
                      label="Target Organization to Delete From"
                      value={targetOrgId}
                      onChange={setTargetOrgId}
                      options={orgOptions}
                    />
                  </div>
                  <div className="md:col-span-4">
                    <FilterDropdown
                      id="dep-destructive-placement"
                      label="Manifest Placement"
                      value={destructivePlacement}
                      onChange={setDestructivePlacement}
                      options={[
                        { value: 'pre', label: 'destructiveChanges.xml (Pre-Deploy)' },
                        { value: 'post', label: 'destructiveChangesPost.xml (Post-Deploy)' },
                      ]}
                    />
                  </div>
                  <div className="flex items-end md:col-span-4">
                    <button
                      type="button"
                      disabled={!canDeploy || previewLoading}
                      onClick={handlePreviewDestructive}
                      className="stitch-btn-secondary w-full text-xs"
                    >
                      {previewLoading ? 'Generating Preview...' : 'Preview destructiveChanges.xml'}
                    </button>
                  </div>
                </div>
                <div>
                  <label
                    htmlFor="dep-destructive-components"
                    className="mb-1 block text-xs font-medium text-slate-600"
                  >
                    Components to Delete (<code className="font-mono">MetadataType:FullName</code>, one per line or comma-separated)
                  </label>
                  <textarea
                    id="dep-destructive-components"
                    rows={3}
                    value={destructiveInput}
                    onChange={(e) => {
                      setDestructiveInput(e.target.value);
                      setDestructivePreview(null);
                    }}
                    placeholder={'ApexClass:LegacyHelper\nCustomField:Account.Deprecated_Flag__c'}
                    className="w-full rounded border border-[#E2E8F0] bg-white p-2.5 font-mono text-xs text-slate-800"
                  />
                </div>
                <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-slate-700">
                  <input
                    type="checkbox"
                    checked={purgeOnDelete}
                    onChange={(e) => setPurgeOnDelete(e.target.checked)}
                    className="h-3.5 w-3.5 rounded border-slate-300 text-[#BA1A1A]"
                  />
                  <span>Purge on Delete (skip Recycle Bin where supported)</span>
                </label>

                {destructivePreview && (
                  <div className="rounded border border-red-200 bg-slate-950 p-3 text-xs text-slate-100">
                    <div className="mb-1.5 flex items-center justify-between text-[11px] text-red-300">
                      <span className="font-mono font-semibold">
                        {destructivePreview.destructiveFileName} ({destructivePreview.componentCount} component(s))
                      </span>
                      <span>Confirm phrase: {destructivePreview.requiredConfirmationText}</span>
                    </div>
                    <pre className="max-h-40 overflow-auto font-mono text-[11px] leading-5">
                      {destructivePreview.destructiveChangesXml}
                    </pre>
                  </div>
                )}
              </div>
            )}

            <div className="mt-3 grid grid-cols-1 gap-3 border-t border-[#E2E8F0] pt-3 md:grid-cols-12 md:items-end">
              <div className="md:col-span-4">
                <label
                  htmlFor="dep-exec-name"
                  className="mb-1 block text-xs font-medium text-slate-600"
                >
                  Deployment Title <span className="text-red-500">*</span>
                </label>
                <input
                  id="dep-exec-name"
                  type="text"
                  required
                  value={deploymentName}
                  onChange={(e) => {
                    setDeploymentName(e.target.value);
                    setDeploymentTitleEdited(true);
                  }}
                  placeholder="Enter deployment title (min 2 chars)"
                  className="h-8.5 w-full rounded border border-[#E2E8F0] bg-white px-3 text-xs text-slate-800"
                />
              </div>

              <div className="md:col-span-3">
                <FilterDropdown
                  id="dep-exec-testlevel"
                  label="Test Level"
                  value={testLevel}
                  onChange={(val) => {
                    setTestLevelTouched(true);
                    setTestLevel(val);
                  }}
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
                    htmlFor="dep-exec-tests"
                    className="text-xs font-medium text-slate-600"
                  >
                    Specified Tests
                  </label>
                  <button
                    type="button"
                    onClick={handleAutoDetectTests}
                    disabled={
                      detectingTests ||
                      (!targetOrgId && !sourceOrgId) ||
                      (deployMode === 'standard' && !usingDraft && !selectedSource) ||
                      (deployMode === 'standard' && usingDraft && !hasDraft)
                    }
                    className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#004AC6] hover:underline disabled:opacity-45"
                  >
                    <FlaskConical className="h-3 w-3" aria-hidden="true" />
                    {detectingTests ? 'Detecting...' : 'Auto-Detect'}
                  </button>
                </div>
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
                  onClick={handleOpenConfirmModal}
                  disabled={!canDeploy || isSubmitting}
                  className={
                    deployMode === 'destructive'
                      ? 'stitch-btn-destructive w-full'
                      : 'stitch-btn-primary w-full'
                  }
                >
                  {deployMode === 'destructive' ? (
                    <>
                      <Trash2 className="h-4 w-4" aria-hidden="true" />
                      Delete Metadata
                    </>
                  ) : (
                    <>
                      <Rocket className="h-4 w-4" aria-hidden="true" />
                      Deploy Package
                    </>
                  )}
                </button>
              </div>
            </div>

            <ApexTestDetectorBar
              detection={testDetection}
              detecting={detectingTests}
              runTestsInput={runTestsInput}
              canDetect={Boolean(targetOrgId || sourceOrgId)}
              hasApexInDraft={
                deployMode === 'standard' &&
                ((usingDraft &&
                  packageDraft.components.some(
                    (c) =>
                      c.metadataType === 'ApexClass' ||
                      c.metadataType === 'ApexTrigger'
                  )) ||
                  (!usingDraft && Boolean(selectedSource)))
              }
              onDetect={handleAutoDetectTests}
              onApplyCommaList={(csv) => {
                setRunTestsInput(csv);
                if (csv && testLevel !== 'RunSpecifiedTests') {
                  setTestLevelTouched(true);
                  setTestLevel('RunSpecifiedTests');
                }
              }}
            />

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

            {deployMode === 'standard' &&
              targetOrgId &&
              sourceOrgId !== targetOrgId &&
              ((usingDraft && hasDraft) || (!usingDraft && Boolean(selectedSource))) && (
                <div
                  role="status"
                  className={`mt-3 flex flex-wrap items-center justify-between gap-2 rounded border px-3 py-2 text-xs ${
                    validationCheck.loading
                      ? 'border-slate-200 bg-slate-50 text-slate-700'
                      : validationCheck.validated
                        ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                        : 'border-amber-300 bg-amber-50 text-amber-950'
                  }`}
                >
                  {validationCheck.loading ? (
                    <span>Checking prior Salesforce validation status for target org...</span>
                  ) : validationCheck.validated ? (
                    <span className="inline-flex items-center gap-1.5 font-medium">
                      <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
                      <span>
                        Validated package ready:{' '}
                        <strong>
                          {validationCheck.validationJob?.deploymentName || 'Check-Only Validation'}
                        </strong>
                        {validationCheck.validationJob?.completedAt
                          ? ` (${validationCheck.validationJob.completedAt.slice(0, 16).replace('T', ' ')})`
                          : ''}
                      </span>
                    </span>
                  ) : (
                    <>
                      <span className="inline-flex items-center gap-1.5 font-medium">
                        <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600" />
                        <span>
                          Deployments can only be processed for validated packages. Run a Check-Only Validation against{' '}
                          <strong>{targetOrg?.name || 'target org'}</strong> first.
                        </span>
                      </span>
                      <button
                        type="button"
                        onClick={() => navigate('/risk-validation')}
                        className="shrink-0 font-semibold text-[#004AC6] underline"
                      >
                        Go to Risk &amp; Validation →
                      </button>
                    </>
                  )}
                </div>
              )}

            {isProdTarget && (
              <div className="mt-3 flex items-center gap-2 rounded border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
                <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600" />
                <span>
                  Target organization <strong>{targetOrg.name}</strong> is a Production environment. Guardrails active: defaults to <strong>RunLocalTests</strong>, requires typing org name to confirm, and blocks <strong>Critical</strong> risk unless overridden.
                </span>
              </div>
            )}

            {deployMode === 'standard' &&
              usingDraft &&
              packageDraft.components.some(
                (c) =>
                  c.metadataType === 'Profile' ||
                  c.metadataType === 'PermissionSet' ||
                  c.metadataType === 'PermissionSetGroup'
              ) && (
                <div
                  role="status"
                  className="mt-2.5 flex items-start gap-2 rounded border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900"
                >
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
                  <span>
                    Package includes Profile or Permission Set metadata: retrieved Profile XML only contains permissions for the Objects, Fields, Apex classes, and other components included in the same retrieve manifest.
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
              disabled={
                !confirmChecked ||
                !destructiveConfirmValid ||
                !prodOrgConfirmValid ||
                !criticalOverrideValid ||
                prodRiskLoading ||
                isSubmitting
              }
              className={
                deployMode === 'destructive'
                  ? 'stitch-btn-destructive'
                  : 'stitch-btn-primary'
              }
            >
              {isSubmitting
                ? 'Submitting...'
                : deployMode === 'destructive'
                  ? 'Confirm & Delete'
                  : 'Confirm & Deploy'}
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
              I confirm this {deployMode === 'destructive' ? 'destructive deletion on' : 'deployment to'}{' '}
              {targetOrg?.name} and want Deploy Studio to submit the Metadata API deploy job.
            </span>
          </label>

          {isProdTarget && (
            <div className="space-y-2.5 rounded border border-amber-300 bg-amber-50/70 p-3">
              <div className="flex items-center justify-between gap-2 text-xs font-semibold text-amber-950">
                <span>Production Guardrails ({targetOrg?.name})</span>
                {prodRiskLoading ? (
                  <span className="text-[11px] font-normal text-amber-800">
                    Evaluating risk...
                  </span>
                ) : prodRiskAssessment ? (
                  <span className="rounded bg-white px-2 py-0.5 font-mono text-[11px] text-slate-800">
                    Risk: {prodRiskAssessment.riskScore}/100 ({prodRiskAssessment.riskLevel})
                  </span>
                ) : null}
              </div>

              {isCriticalProd && (
                <div className="space-y-1.5 rounded border border-red-300 bg-red-50 p-2.5 text-red-900">
                  <div className="text-xs font-semibold">
                    Critical Risk Detected — Blocked by Default
                  </div>
                  <p className="text-[11px]">
                    This Production deployment carries a Critical risk level. Record an explicit override reason (at least 5 characters) to proceed.
                  </p>
                  <label
                    htmlFor="dep-prod-override-reason"
                    className="block text-[11px] font-semibold"
                  >
                    Critical Risk Override Reason
                  </label>
                  <textarea
                    id="dep-prod-override-reason"
                    rows={2}
                    value={criticalOverrideReason}
                    onChange={(e) => setCriticalOverrideReason(e.target.value)}
                    placeholder="Approved emergency fix per change ticket CHG-1042"
                    className="w-full rounded border border-red-300 bg-white p-2 text-xs text-slate-900 focus:border-[#BA1A1A] focus:outline-none"
                  />
                </div>
              )}

              <div>
                <label
                  htmlFor="dep-confirm-prod-org"
                  className="mb-1 block text-xs font-semibold text-amber-950"
                >
                  Type <code className="rounded bg-white px-1 font-mono">{targetOrg?.name}</code> to confirm Production deployment:
                </label>
                <input
                  id="dep-confirm-prod-org"
                  type="text"
                  value={typedProdOrgName}
                  onChange={(e) => setTypedProdOrgName(e.target.value)}
                  placeholder={targetOrg?.name}
                  className="h-9 w-full rounded border border-amber-300 bg-white px-3 text-xs text-slate-900 focus:border-[#004AC6] focus:outline-none"
                />
              </div>
            </div>
          )}

          {deployMode === 'destructive' && (
            <div>
              <label
                htmlFor="dep-confirm-destructive-text"
                className="mb-1 block text-xs font-semibold text-red-800"
              >
                Type <code className="rounded bg-red-50 px-1 font-mono">{expectedDestructiveText}</code> to confirm permanent deletion:
              </label>
              <input
                id="dep-confirm-destructive-text"
                type="text"
                value={typedDestructiveConfirm}
                onChange={(e) => setTypedDestructiveConfirm(e.target.value)}
                placeholder={expectedDestructiveText}
                className="h-9 w-full rounded border border-red-300 bg-white px-3 font-mono text-xs text-slate-900 focus:border-[#BA1A1A] focus:outline-none"
              />
            </div>
          )}
        </div>
      </Modal>
      <DeploymentPasswordModal
        isOpen={passwordModalOpen}
        onClose={() => {
          setPasswordModalOpen(false);
          setPendingDeployPayload(null);
        }}
        actionLabel={pendingDeployPayload?.deploymentName || 'Salesforce Deployment'}
        onAuthorized={(pwd) => {
          if (pendingDeployPayload) {
            executeDeployWithPassword(pendingDeployPayload, pwd);
          }
        }}
      />
    </div>
  );
}
