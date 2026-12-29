import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  Building2,
  Check,
  CheckCircle2,
  GitBranch,
  HelpCircle,
  History,
  Info,
  Network,
  PackagePlus,
  Plus,
  RefreshCw,
  Save,
  Search,
  ShieldAlert,
  Table2,
} from 'lucide-react';
import { useAppContext } from '../../context/AppContext';
import dependencyService from '../../services/dependencyService';
import packageService from '../../services/packageService';
import PageHeader from '../../components/common/PageHeader';
import FilterDropdown from '../../components/common/FilterDropdown';
import SearchInput from '../../components/common/SearchInput';
import StatCard from '../../components/common/StatCard';
import DataTable from '../../components/common/DataTable';
import StatusBadge from '../../components/common/StatusBadge';
import LoadingState from '../../components/common/LoadingState';
import EmptyState from '../../components/common/EmptyState';
import DependencyGraphCanvas from '../../components/dependencies/DependencyGraphCanvas';
import DeploymentOrderPanel from '../../components/dependencies/DeploymentOrderPanel';
import DependencyHistoryModal from '../../components/dependencies/DependencyHistoryModal';

export default function DependencyAnalysisPage() {
  const navigate = useNavigate();
  const {
    organizations,
    orgsLoading,
    backendConnected,
    packageDraft,
    addPackageComponents,
  } = useAppContext();

  const connectedOrgs = useMemo(
    () => organizations.filter((o) => o.connectionStatus === 'Connected'),
    [organizations]
  );

  const [savedPackages, setSavedPackages] = useState([]);
  const [savedAnalyses, setSavedAnalyses] = useState([]);
  const [selectedInputSource, setSelectedInputSource] = useState('__DRAFT__');
  const [sourceOrgId, setSourceOrgId] = useState('');
  const [targetOrgId, setTargetOrgId] = useState('');
  const [retrieveMissingXml, setRetrieveMissingXml] = useState(true);

  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [analysis, setAnalysis] = useState(null);
  const [errorMessage, setErrorMessage] = useState('');

  const [viewMode, setViewMode] = useState('table');
  const [graphData, setGraphData] = useState(null);
  const [graphLoading, setGraphLoading] = useState(false);
  const [graphError, setGraphError] = useState('');
  const [selectedNodeId, setSelectedNodeId] = useState(null);

  const [selectedEdgeIds, setSelectedEdgeIds] = useState([]);
  const [packageActionMessage, setPackageActionMessage] = useState('');
  const [savingToPackage, setSavingToPackage] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);

  const [confidenceFilter, setConfidenceFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [searchQuery, setSearchQuery] = useState('');

  useEffect(() => {
    if (!backendConnected) return;
    let cancelled = false;
    packageService
      .listPackages({ limit: 50 })
      .then((res) => {
        if (cancelled) return;
        const list = res.data || [];
        setSavedPackages(list);
        if (packageDraft.components.length === 0 && list.length > 0) {
          setSelectedInputSource(list[0].packageId);
          if (list[0].sourceOrgId) setSourceOrgId(list[0].sourceOrgId);
          if (list[0].targetOrgId) setTargetOrgId(list[0].targetOrgId);
        }
      })
      .catch(() => {});

    dependencyService
      .listAnalyses?.({ limit: 15 })
      ?.then((res) => {
        if (cancelled) return;
        setSavedAnalyses(res?.data || []);
      })
      ?.catch(() => {});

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
    if (
      targetOrgId &&
      !connectedOrgs.some((o) => o.id === targetOrgId)
    ) {
      setTargetOrgId('');
    }
  }, [connectedOrgs, sourceOrgId, targetOrgId, packageDraft.sourceOrgId]);

  const handleSelectPackageSource = (value) => {
    setSelectedInputSource(value);
    if (value !== '__DRAFT__') {
      const pkg = savedPackages.find((p) => p.packageId === value);
      if (pkg?.sourceOrgId && connectedOrgs.some((o) => o.id === pkg.sourceOrgId)) {
        setSourceOrgId(pkg.sourceOrgId);
      }
      if (pkg?.targetOrgId && connectedOrgs.some((o) => o.id === pkg.targetOrgId)) {
        setTargetOrgId(pkg.targetOrgId);
      }
    }
  };

  const hasDraft = packageDraft.components.length > 0;
  const usingDraft = selectedInputSource === '__DRAFT__';
  const canRunAnalysis =
    Boolean(sourceOrgId) &&
    (!targetOrgId || targetOrgId !== sourceOrgId) &&
    ((usingDraft && hasDraft) || (!usingDraft && Boolean(selectedInputSource)));

  const loadGraphForAnalysis = async (analysisId) => {
    if (!analysisId) return;
    setGraphLoading(true);
    setGraphError('');
    try {
      const res = await dependencyService.getDependencyGraph(analysisId);
      setGraphData(res.data);
      const firstNode = res.data?.nodes?.find((n) => n.metadataType !== 'Unknown');
      setSelectedNodeId(firstNode ? firstNode.id : null);
    } catch (err) {
      setGraphError(err.message || 'Failed to build dependency graph.');
    } finally {
      setGraphLoading(false);
    }
  };

  const handleSwitchView = async (mode) => {
    setViewMode(mode);
    if (
      mode === 'graph' &&
      analysis?.analysisId &&
      graphData?.analysisId !== analysis.analysisId
    ) {
      await loadGraphForAnalysis(analysis.analysisId);
    }
  };

  const handleLoadSavedAnalysis = async (analysisId) => {
    if (!analysisId) return;
    setIsAnalyzing(true);
    setErrorMessage('');
    setGraphData(null);
    setGraphError('');
    setSelectedNodeId(null);
    try {
      const res = await dependencyService.getAnalysis(analysisId);
      setAnalysis(res.data);
      if (viewMode === 'graph') {
        await loadGraphForAnalysis(analysisId);
      }
    } catch (err) {
      setErrorMessage(err.message || 'Failed to load saved analysis.');
    } finally {
      setIsAnalyzing(false);
    }
  };

  const handleAnalyze = async () => {
    if (!canRunAnalysis) return;
    setIsAnalyzing(true);
    setErrorMessage('');
    setPackageActionMessage('');
    setSelectedEdgeIds([]);
    setConfidenceFilter('');
    setStatusFilter('');
    setGraphData(null);
    setGraphError('');
    setSelectedNodeId(null);

    try {
      const payload = {
        sourceOrgId,
        targetOrgId: targetOrgId || null,
        retrieveMissingXml,
        useToolingDependencyApi: true,
        ...(usingDraft
          ? {
              components: packageDraft.components.map((c) => ({
                metadataType: c.metadataType,
                fullName: c.fullName,
              })),
            }
          : { packageId: selectedInputSource }),
      };

      const res = await dependencyService.analyzeDependencies(payload);
      setAnalysis(res.data);
      setSavedAnalyses((prev) => [res.data, ...prev.filter((a) => a.analysisId !== res.data.analysisId)].slice(0, 15));
      if (viewMode === 'graph' && res.data?.analysisId) {
        await loadGraphForAnalysis(res.data.analysisId);
      }
    } catch (err) {
      setErrorMessage(err.message || 'Dependency analysis failed.');
    } finally {
      setIsAnalyzing(false);
    }
  };

  const filteredEdges = useMemo(() => {
    const edges = analysis?.edges || [];
    const q = searchQuery.trim().toLowerCase();

    return edges.filter((edge) => {
      const matchesConf =
        !confidenceFilter || edge.confidence === confidenceFilter;
      const matchesStatus =
        !statusFilter || edge.missingStatus === statusFilter;
      const matchesSearch =
        !q ||
        edge.sourceName.toLowerCase().includes(q) ||
        edge.targetName.toLowerCase().includes(q) ||
        edge.targetType.toLowerCase().includes(q) ||
        (edge.evidence && edge.evidence.toLowerCase().includes(q));
      return matchesConf && matchesStatus && matchesSearch;
    });
  }, [analysis, confidenceFilter, statusFilter, searchQuery]);

  const draftComponentKeys = useMemo(
    () =>
      new Set(
        packageDraft.components.map(
          (c) => `${c.metadataType}::${c.fullName.toLowerCase()}`
        )
      ),
    [packageDraft.components]
  );

  const selectableEdges = useMemo(
    () =>
      filteredEdges.filter(
        (e) => e.confidence !== 'Unknown' && !e.inPackage && e.targetType !== 'Unknown'
      ),
    [filteredEdges]
  );

  const allVisibleSelectableChecked =
    selectableEdges.length > 0 &&
    selectableEdges.every((e) => selectedEdgeIds.includes(e.id));

  const toggleSelectEdge = (edgeId) => {
    setSelectedEdgeIds((prev) =>
      prev.includes(edgeId) ? prev.filter((id) => id !== edgeId) : [...prev, edgeId]
    );
  };

  const toggleSelectAllVisibleEdges = () => {
    const visibleIds = selectableEdges.map((e) => e.id);
    if (allVisibleSelectableChecked) {
      setSelectedEdgeIds((prev) => prev.filter((id) => !visibleIds.includes(id)));
    } else {
      setSelectedEdgeIds((prev) => Array.from(new Set([...prev, ...visibleIds])));
    }
  };

  const handleAddSingleDependency = (edge) => {
    if (!edge || edge.targetType === 'Unknown') return;
    addPackageComponents(
      [
        {
          metadataType: edge.targetType,
          fullName: edge.targetName,
          sourceOrigin: 'Dependency Analysis',
        },
      ],
      {
        sourceOrgId,
        targetOrgId: targetOrgId || undefined,
      }
    );
    setPackageActionMessage(
      `Added ${edge.targetType} "${edge.targetName}" to Package Builder Draft.`
    );
  };

  const handleAddSelectedToDraft = () => {
    const chosen = (analysis?.edges || []).filter(
      (e) =>
        selectedEdgeIds.includes(e.id) &&
        !e.inPackage &&
        e.targetType !== 'Unknown'
    );
    if (chosen.length === 0) return;
    addPackageComponents(
      chosen.map((e) => ({
        metadataType: e.targetType,
        fullName: e.targetName,
        sourceOrigin: 'Dependency Analysis',
      })),
      {
        sourceOrgId,
        targetOrgId: targetOrgId || undefined,
      }
    );
    setSelectedEdgeIds([]);
    setPackageActionMessage(
      `Added ${chosen.length} selected ${chosen.length === 1 ? 'dependency' : 'dependencies'} to Package Builder Draft.`
    );
  };

  const handleSaveMissingToSavedPackage = async (edgeSubset = null) => {
    if (!analysis?.packageId) return;
    const toAdd = (edgeSubset || analysis.edges || []).filter(
      (e) => e.confidence !== 'Unknown' && !e.inPackage && e.targetType !== 'Unknown'
    );
    if (toAdd.length === 0) return;

    setSavingToPackage(true);
    setErrorMessage('');
    try {
      const pkgRes = await packageService.getPackage(analysis.packageId);
      const existingPkg = pkgRes.data;
      const mergedMap = new Map();
      for (const c of existingPkg.components || []) {
        mergedMap.set(`${c.metadataType}::${c.fullName.toLowerCase()}`, {
          metadataType: c.metadataType,
          fullName: c.fullName,
        });
      }
      for (const e of toAdd) {
        mergedMap.set(`${e.targetType}::${e.targetName.toLowerCase()}`, {
          metadataType: e.targetType,
          fullName: e.targetName,
        });
      }
      const updatedRes = await packageService.updatePackage(analysis.packageId, {
        components: Array.from(mergedMap.values()),
        changeNote: `Added ${toAdd.length} dependency prerequisite(s) from Dependency Analysis`,
      });
      const updatedPkg = updatedRes.data;
      setSavedPackages((prev) =>
        prev.map((p) => (p.packageId === updatedPkg.packageId ? updatedPkg : p))
      );

      const addedKeys = new Set(
        toAdd.map((e) => `${e.targetType}::${e.targetName.toLowerCase()}`)
      );
      setAnalysis((prev) => {
        if (!prev) return prev;
        const nextEdges = (prev.edges || []).map((e) =>
          addedKeys.has(`${e.targetType}::${e.targetName.toLowerCase()}`)
            ? { ...e, inPackage: true, missingStatus: 'In Package' }
            : e
        );
        const remainingMissing = nextEdges.filter(
          (e) => e.confidence !== 'Unknown' && !e.inPackage
        ).length;
        return {
          ...prev,
          edges: nextEdges,
          summary: {
            ...prev.summary,
            missingFromPackageCount: remainingMissing,
          },
        };
      });
      setSelectedEdgeIds([]);
      setPackageActionMessage(
        `Saved ${toAdd.length} dependency component(s) into "${updatedPkg.name}" (v${updatedPkg.currentVersion}).`
      );
    } catch (err) {
      setErrorMessage(err.message || 'Failed to update saved package.');
    } finally {
      setSavingToPackage(false);
    }
  };

  const handleAddMissingToPackage = () => {
    const missing = (analysis?.edges || []).filter(
      (e) =>
        e.confidence !== 'Unknown' &&
        !e.inPackage &&
        e.targetType !== 'Unknown'
    );
    if (missing.length === 0) return;

    addPackageComponents(
      missing.map((e) => ({
        metadataType: e.targetType,
        fullName: e.targetName,
        sourceOrigin: 'Dependency Analysis',
      })),
      {
        sourceOrgId,
        targetOrgId: targetOrgId || undefined,
      }
    );
    navigate('/package-builder');
  };

  const inputOptions = useMemo(() => {
    const opts = [];
    if (hasDraft) {
      opts.push({
        value: '__DRAFT__',
        label: `Current Package Builder Draft (${packageDraft.components.length} items)`,
      });
    }
    for (const pkg of savedPackages) {
      opts.push({
        value: pkg.packageId,
        label: `${pkg.name} (v${pkg.currentVersion} • ${pkg.componentCount} items)`,
      });
    }
    return opts;
  }, [hasDraft, packageDraft.components.length, savedPackages]);

  const orgOptions = useMemo(
    () =>
      connectedOrgs.map((o) => ({
        value: o.id,
        label: `${o.name} (${o.alias})`,
      })),
    [connectedOrgs]
  );

  const columns = [
    {
      key: 'select',
      width: '36px',
      header: (
        <input
          type="checkbox"
          aria-label="Select all visible missing dependencies"
          checked={allVisibleSelectableChecked}
          onChange={toggleSelectAllVisibleEdges}
          className="h-3.5 w-3.5 rounded border-slate-300 text-[#2563EB]"
        />
      ),
      render: (row) => {
        const selectable =
          row.confidence !== 'Unknown' && !row.inPackage && row.targetType !== 'Unknown';
        if (!selectable) return <span className="text-slate-300">—</span>;
        return (
          <input
            type="checkbox"
            aria-label={`Select dependency ${row.targetName}`}
            checked={selectedEdgeIds.includes(row.id)}
            onChange={() => toggleSelectEdge(row.id)}
            className="h-3.5 w-3.5 rounded border-slate-300 text-[#2563EB]"
          />
        );
      },
    },
    {
      key: 'source',
      header: 'Source Component',
      render: (row) => (
        <div>
          <div className="font-mono text-xs font-medium text-slate-900">
            {row.sourceName}
          </div>
          <div className="text-[11px] text-slate-500">{row.sourceType}</div>
        </div>
      ),
    },
    {
      key: 'arrow',
      width: '32px',
      header: '',
      render: () => (
        <ArrowRight className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
      ),
    },
    {
      key: 'target',
      header: 'Referenced Dependency',
      render: (row) => (
        <div>
          <div className="font-mono text-xs font-medium text-slate-900">
            {row.targetName}
          </div>
          <div className="text-[11px] text-slate-500">{row.targetType}</div>
        </div>
      ),
    },
    {
      key: 'confidence',
      header: 'Confidence',
      render: (row) => <StatusBadge status={row.confidence} showDot />,
    },
    {
      key: 'detectionMethod',
      header: 'Method',
      cellClassName: 'text-xs text-slate-600 whitespace-nowrap',
    },
    {
      key: 'missingStatus',
      header: 'Package / Target Status',
      render: (row) => <StatusBadge status={row.missingStatus} showDot />,
    },
    {
      key: 'evidence',
      header: 'Evidence',
      cellClassName: 'text-xs text-slate-600 max-w-xs',
    },
    {
      key: 'actions',
      header: 'Actions',
      align: 'right',
      cellClassName: 'whitespace-nowrap',
      render: (row) => {
        if (row.targetType === 'Unknown') {
          return <span className="text-xs text-slate-400">—</span>;
        }
        if (row.inPackage) {
          return (
            <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700">
              <Check className="h-3.5 w-3.5" aria-hidden="true" />
              Included
            </span>
          );
        }
        const inDraft = draftComponentKeys.has(
          `${row.targetType}::${row.targetName.toLowerCase()}`
        );
        return (
          <button
            type="button"
            disabled={inDraft}
            onClick={() => handleAddSingleDependency(row)}
            className={`inline-flex h-7 items-center gap-1 rounded border px-2.5 text-xs font-medium ${
              inDraft
                ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                : 'border-[#E2E8F0] bg-white text-[#2563EB] hover:bg-blue-50'
            }`}
          >
            {inDraft ? (
              <>
                <Check className="h-3 w-3" aria-hidden="true" />
                In Draft
              </>
            ) : (
              <>
                <Plus className="h-3 w-3" aria-hidden="true" />
                Add to Package
              </>
            )}
          </button>
        );
      },
    },
  ];

  const summary = analysis?.summary || {
    rootCount: 0,
    totalEdges: 0,
    verifiedCount: 0,
    inferredCount: 0,
    unknownCount: 0,
    missingFromPackageCount: 0,
    missingFromTargetCount: 0,
  };

  return (
    <div>
      <PageHeader
        title="Dependency Analysis"
        description="Detect component references across Apex, Flows, Objects, Fields, and Permission Sets before validation."
        badge={analysis ? analysis.status : undefined}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {analysis && canRunAnalysis && (
              <button
                type="button"
                disabled={isAnalyzing}
                onClick={handleAnalyze}
                className="inline-flex h-8.5 items-center gap-1.5 rounded border border-[#E2E8F0] bg-white px-3 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 text-slate-500 ${isAnalyzing ? 'animate-spin' : ''}`}
                  aria-hidden="true"
                />
                Re-Test
              </button>
            )}
            <button
              type="button"
              onClick={() => setHistoryOpen(true)}
              disabled={!backendConnected}
              className="inline-flex h-8.5 items-center gap-1.5 rounded border border-[#E2E8F0] bg-white px-3 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
            >
              <History className="h-3.5 w-3.5 text-slate-500" aria-hidden="true" />
              Analysis History
            </button>
            {analysis && summary.missingFromPackageCount > 0 && (
              <button
                type="button"
                onClick={handleAddMissingToPackage}
                className="inline-flex h-8.5 items-center gap-1.5 rounded bg-[#2563EB] px-3.5 text-xs font-medium text-white hover:bg-[#1D4ED8]"
              >
                <PackagePlus className="h-3.5 w-3.5" aria-hidden="true" />
                Add Missing to Package ({summary.missingFromPackageCount})
              </button>
            )}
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
          description={
            backendConnected
              ? 'Connect a Salesforce organization to analyze metadata dependencies.'
              : 'Start the Deploy Studio backend server on port 5000 and connect an organization.'
          }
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
          {/* Controls Panel */}
          <div className="mb-4 rounded border border-[#E2E8F0] bg-white p-4">
            <div className="grid grid-cols-1 gap-3 md:grid-cols-12 md:items-end">
              <div className="md:col-span-4">
                <FilterDropdown
                  id="dep-package-select"
                  label="Package / Component Selection"
                  value={selectedInputSource}
                  onChange={handleSelectPackageSource}
                  placeholder={
                    inputOptions.length === 0
                      ? 'No package draft or saved packages'
                      : undefined
                  }
                  options={inputOptions}
                />
              </div>

              <div className="md:col-span-3">
                <FilterDropdown
                  id="dep-source-org"
                  label="Source Organization"
                  value={sourceOrgId}
                  onChange={setSourceOrgId}
                  options={orgOptions}
                />
              </div>

              <div className="md:col-span-3">
                <FilterDropdown
                  id="dep-target-org"
                  label="Target Org (Optional Check)"
                  value={targetOrgId}
                  onChange={setTargetOrgId}
                  placeholder="Skip target org check"
                  options={orgOptions}
                />
              </div>

              <div className="md:col-span-2">
                <button
                  type="button"
                  onClick={handleAnalyze}
                  disabled={!canRunAnalysis || isAnalyzing}
                  className="inline-flex h-8.5 w-full items-center justify-center gap-1.5 rounded bg-[#2563EB] px-3 text-xs font-medium text-white hover:bg-[#1D4ED8] disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <Network className="h-3.5 w-3.5" aria-hidden="true" />
                  {isAnalyzing ? 'Analyzing...' : 'Analyze'}
                </button>
              </div>
            </div>

            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-[#E2E8F0] pt-2.5 text-xs text-slate-600">
              <label className="inline-flex cursor-pointer items-center gap-2">
                <input
                  type="checkbox"
                  checked={retrieveMissingXml}
                  onChange={(e) => setRetrieveMissingXml(e.target.checked)}
                  className="h-3.5 w-3.5 rounded border-slate-300 text-[#2563EB]"
                />
                <span>
                  Retrieve missing component XML from Source Org for deeper static parsing
                </span>
              </label>

              <div className="flex flex-wrap items-center gap-3">
                {savedAnalyses.length > 0 && (
                  <div className="flex items-center gap-1.5">
                    <History className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
                    <select
                      aria-label="Load saved dependency analysis"
                      value={analysis?.analysisId || ''}
                      onChange={(e) => handleLoadSavedAnalysis(e.target.value)}
                      className="h-7 rounded border border-[#E2E8F0] bg-white px-2 text-xs text-slate-700 focus:border-[#2563EB] focus:outline-none"
                    >
                      <option value="">Load saved analysis...</option>
                      {savedAnalyses.map((item) => (
                        <option key={item.analysisId} value={item.analysisId}>
                          {(item.packageName || 'Draft Analysis')} · {item.sourceOrg?.name} ({item.summary?.totalEdges ?? 0} edges)
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                {inputOptions.length === 0 && (
                  <button
                    type="button"
                    onClick={() => navigate('/package-builder')}
                    className="font-medium text-[#2563EB] hover:underline"
                  >
                    Build a Package first →
                  </button>
                )}
              </div>
            </div>

            {sourceOrgId && targetOrgId && sourceOrgId === targetOrgId && (
              <p className="mt-2 text-xs font-medium text-amber-700">
                Source and Target organizations must be different.
              </p>
            )}
          </div>

          {/* Honesty & Confidence Notice */}
          <div className="mb-4 flex items-start gap-2 rounded border border-blue-200 bg-blue-50/70 px-3.5 py-2 text-xs text-slate-700">
            <Info className="mt-0.5 h-4 w-4 shrink-0 text-[#2563EB]" aria-hidden="true" />
            <span>
              Dependency detection distinguishes <strong>Verified</strong> (Salesforce Tooling API / explicit XML tags),{' '}
              <strong>Inferred</strong> (Apex & formula heuristics), and <strong>Unknown</strong> (uninspected components). Detection is not guaranteed to be 100% exhaustive—confirm final deployability with Salesforce check-only validation.
            </span>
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

          {Array.isArray(analysis?.warnings) && analysis.warnings.length > 0 && (
            <div
              role="status"
              className="mb-4 flex items-start gap-2 rounded border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900"
            >
              <AlertTriangle
                className="mt-0.5 h-4 w-4 shrink-0 text-amber-600"
                aria-hidden="true"
              />
              <div>
                <span className="font-semibold">Analysis Notices:</span>{' '}
                {analysis.warnings.join(' ')}
              </div>
            </div>
          )}

          {isAnalyzing ? (
            <LoadingState message="Analyzing Tooling API and static XML/Apex metadata dependencies..." />
          ) : !analysis ? (
            <EmptyState
              icon={Network}
              title="Ready to analyze dependencies"
              description="Select a package draft or saved package and Source Organization above, then click Analyze."
            />
          ) : (
            <>
              {/* Summary StatCards */}
              <div className="mb-5 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-5">
                <StatCard
                  label="Dependencies Found"
                  value={summary.totalEdges}
                  sublabel={`Across ${summary.rootCount} root component(s)`}
                  icon={Network}
                  tone="primary"
                  onClick={() => {
                    setConfidenceFilter('');
                    setStatusFilter('');
                  }}
                />
                <StatCard
                  label="Verified"
                  value={summary.verifiedCount}
                  sublabel="Tooling API / explicit XML"
                  icon={CheckCircle2}
                  tone="success"
                  onClick={() =>
                    setConfidenceFilter((p) => (p === 'Verified' ? '' : 'Verified'))
                  }
                />
                <StatCard
                  label="Inferred"
                  value={summary.inferredCount}
                  sublabel="Static code / heuristic"
                  icon={Search}
                  tone="neutral"
                  onClick={() =>
                    setConfidenceFilter((p) => (p === 'Inferred' ? '' : 'Inferred'))
                  }
                />
                <StatCard
                  label="Missing from Package"
                  value={summary.missingFromPackageCount}
                  sublabel={
                    analysis.targetOrg
                      ? `${summary.missingFromTargetCount} also absent in Target`
                      : 'Target org not checked'
                  }
                  icon={ShieldAlert}
                  tone="danger"
                  onClick={() =>
                    setStatusFilter((p) => (p === 'Missing' ? '' : 'Missing'))
                  }
                />
                <StatCard
                  label="Unknown / Unverified"
                  value={summary.unknownCount}
                  sublabel="XML or API unavailable"
                  icon={HelpCircle}
                  tone="warning"
                  onClick={() =>
                    setConfidenceFilter((p) => (p === 'Unknown' ? '' : 'Unknown'))
                  }
                />
              </div>

              {/* View Mode Switcher (Table vs Dependency Graph & Deployment Layers) */}
              <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded border border-[#E2E8F0] bg-white px-3.5 py-2.5">
                <div className="inline-flex rounded border border-[#E2E8F0] bg-slate-50 p-0.5">
                  <button
                    type="button"
                    onClick={() => handleSwitchView('table')}
                    className={`inline-flex items-center gap-1.5 rounded px-3 py-1.5 text-xs font-medium transition-colors ${
                      viewMode === 'table'
                        ? 'bg-[#2563EB] text-white'
                        : 'text-slate-700 hover:bg-white'
                    }`}
                  >
                    <Table2 className="h-3.5 w-3.5" aria-hidden="true" />
                    Dependency Table
                  </button>
                  <button
                    type="button"
                    onClick={() => handleSwitchView('graph')}
                    className={`inline-flex items-center gap-1.5 rounded px-3 py-1.5 text-xs font-medium transition-colors ${
                      viewMode === 'graph'
                        ? 'bg-[#2563EB] text-white'
                        : 'text-slate-700 hover:bg-white'
                    }`}
                  >
                    <GitBranch className="h-3.5 w-3.5" aria-hidden="true" />
                    Dependency Graph & Order
                  </button>
                </div>

                {graphData && (
                  <div className="flex flex-wrap items-center gap-3 text-xs text-slate-600">
                    <span>
                      Layers: <strong className="text-slate-800">{graphData.summary.layerCount}</strong>
                    </span>
                    <span>
                      Nodes: <strong className="text-slate-800">{graphData.summary.totalNodes}</strong>
                    </span>
                    {graphData.summary.cycleCount > 0 ? (
                      <span className="rounded border border-red-200 bg-red-50 px-2 py-0.5 font-medium text-red-700">
                        {graphData.summary.cycleCount} Circular {graphData.summary.cycleCount === 1 ? 'Cycle' : 'Cycles'}
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 text-emerald-700">
                        <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                        No circular dependencies
                      </span>
                    )}
                  </div>
                )}
              </div>

              {packageActionMessage && (
                <div
                  role="status"
                  className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded border border-emerald-200 bg-emerald-50 px-3.5 py-2 text-xs text-emerald-900"
                >
                  <span className="inline-flex items-center gap-1.5">
                    <CheckCircle2 className="h-4 w-4 text-emerald-600" aria-hidden="true" />
                    {packageActionMessage}
                  </span>
                  <button
                    type="button"
                    onClick={() => navigate('/package-builder')}
                    className="font-semibold text-emerald-800 hover:underline"
                  >
                    Open Package Builder →
                  </button>
                </div>
              )}

              {viewMode === 'table' ? (
                <>
                  {/* Filter Bar */}
                  <div className="mb-4 flex flex-col gap-3 rounded border border-[#E2E8F0] bg-white p-3.5 lg:flex-row lg:items-center lg:justify-between">
                    <div className="flex flex-1 flex-col gap-2.5 sm:flex-row sm:items-center">
                      <SearchInput
                        value={searchQuery}
                        onChange={setSearchQuery}
                        placeholder="Filter source, target, or evidence..."
                        ariaLabel="Filter dependency edges"
                        className="w-full sm:max-w-xs"
                      />
                      <FilterDropdown
                        id="dep-confidence-filter"
                        value={confidenceFilter}
                        onChange={setConfidenceFilter}
                        placeholder="All Confidence Levels"
                        options={['Verified', 'Inferred', 'Unknown']}
                        className="w-full sm:w-52"
                      />
                      <FilterDropdown
                        id="dep-status-filter"
                        value={statusFilter}
                        onChange={setStatusFilter}
                        placeholder="All Package Statuses"
                        options={['Missing', 'In Target Org', 'In Package', 'Unverified']}
                        className="w-full sm:w-52"
                      />
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      {selectedEdgeIds.length > 0 && (
                        <button
                          type="button"
                          onClick={handleAddSelectedToDraft}
                          className="inline-flex h-8 items-center gap-1.5 rounded border border-[#2563EB] bg-blue-50 px-3 text-xs font-medium text-[#2563EB] hover:bg-blue-100"
                        >
                          <PackagePlus className="h-3.5 w-3.5" aria-hidden="true" />
                          Add Selected ({selectedEdgeIds.length})
                        </button>
                      )}
                      {analysis?.packageId && summary.missingFromPackageCount > 0 && (
                        <button
                          type="button"
                          disabled={savingToPackage}
                          onClick={() =>
                            handleSaveMissingToSavedPackage(
                              selectedEdgeIds.length > 0
                                ? (analysis.edges || []).filter((e) =>
                                    selectedEdgeIds.includes(e.id)
                                  )
                                : null
                            )
                          }
                          className="inline-flex h-8 items-center gap-1.5 rounded border border-emerald-600 bg-emerald-600 px-3 text-xs font-medium text-white hover:bg-emerald-700 disabled:opacity-50"
                        >
                          <Save className="h-3.5 w-3.5" aria-hidden="true" />
                          {savingToPackage
                            ? 'Saving...'
                            : selectedEdgeIds.length > 0
                              ? `Save Selected to Package (${selectedEdgeIds.length})`
                              : 'Save Missing to Package'}
                        </button>
                      )}
                      <div className="text-xs text-slate-500">
                        Showing <strong className="text-slate-800">{filteredEdges.length}</strong> of{' '}
                        <strong className="text-slate-800">{analysis.edges.length}</strong> edges
                      </div>
                    </div>
                  </div>

                  <DataTable
                    columns={columns}
                    data={filteredEdges}
                    rowKey="id"
                    emptyIcon={Network}
                    emptyTitle="No dependency edges match"
                    emptyDescription="No detected dependencies match the current filters, or selected components are self-contained."
                  />
                </>
              ) : graphLoading ? (
                <LoadingState message="Computing dependency graph, circular references, and ordered deployment layers..." />
              ) : graphError ? (
                <div
                  role="alert"
                  className="flex items-center gap-2 rounded border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-800"
                >
                  <AlertCircle className="h-4 w-4 shrink-0 text-red-600" aria-hidden="true" />
                  <span>{graphError}</span>
                </div>
              ) : (
                <div className="space-y-4">
                  <DependencyGraphCanvas
                    graph={graphData}
                    selectedNodeId={selectedNodeId}
                    onSelectNode={setSelectedNodeId}
                    onAddDependency={handleAddSingleDependency}
                    draftComponentKeys={draftComponentKeys}
                  />
                  <DeploymentOrderPanel
                    graph={graphData}
                    selectedNodeId={selectedNodeId}
                    onSelectNode={setSelectedNodeId}
                  />
                </div>
              )}
            </>
          )}
        </>
      )}
      <DependencyHistoryModal
        isOpen={historyOpen}
        onClose={() => setHistoryOpen(false)}
        onSelectAnalysis={handleLoadSavedAnalysis}
        onDeletedAnalysis={(deletedId) => {
          setSavedAnalyses((prev) =>
            prev.filter((a) => a.analysisId !== deletedId)
          );
          if (analysis?.analysisId === deletedId) {
            setAnalysis(null);
            setGraphData(null);
          }
        }}
      />
    </div>
  );
}
