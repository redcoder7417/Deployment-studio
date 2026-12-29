import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  Building2,
  Check,
  CheckCircle2,
  Download,
  Eye,
  GitCompareArrows,
  History,
  MinusCircle,
  PackagePlus,
  Pencil,
  Plus,
  PlusCircle,
} from 'lucide-react';
import { useAppContext } from '../../context/AppContext';
import { isCancelledError } from '../../services/api';
import comparisonService from '../../services/comparisonService';
import metadataService from '../../services/metadataService';
import {
  FULL_METADATA_CATALOG,
} from '../../utils/metadataCatalog';
import { getPresetDateRange, matchesDateRange } from '../../utils/dateFilter';
import CategorizedMetadataSelect from '../../components/metadata/CategorizedMetadataSelect';
import PageHeader from '../../components/common/PageHeader';
import FilterDropdown from '../../components/common/FilterDropdown';
import SearchInput from '../../components/common/SearchInput';
import StatCard from '../../components/common/StatCard';
import DataTable from '../../components/common/DataTable';
import StatusBadge from '../../components/common/StatusBadge';
import LoadingState from '../../components/common/LoadingState';
import EmptyState from '../../components/common/EmptyState';
import ComponentComparisonModal from '../../components/comparison/ComponentComparisonModal';
import ComparisonHistoryModal from '../../components/comparison/ComparisonHistoryModal';

const CHANGE_STATUS_META = {
  Added: {
    badge: 'OIS (Only in Source)',
    title: 'Only in Source Org — present in source, missing in target',
  },
  Modified: {
    badge: 'Both (Modified)',
    title: 'Present in both orgs — differences detected',
  },
  Deleted: {
    badge: 'OIT (Only in Target)',
    title: 'Only in Target Org — missing in source, present in target',
  },
  Unchanged: {
    badge: 'Both (Same)',
    title: 'Present in both orgs — identical',
  },
};

function formatShortDate(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toISOString().slice(0, 16).replace('T', ' ');
}

export default function OrgComparisonPage() {
  const navigate = useNavigate();
  const {
    organizations,
    orgsLoading,
    backendConnected,
    packageDraft,
    addPackageComponents,
    runTrackedOperation,
  } = useAppContext();

  const executeTracked = runTrackedOperation || (async (_meta, task) => task({}));

  const connectedOrgs = useMemo(
    () =>
      organizations.filter((org) => org.connectionStatus === 'Connected'),
    [organizations]
  );

  const [sourceOrgId, setSourceOrgId] = useState('');
  const [targetOrgId, setTargetOrgId] = useState('');
  const [selectedMetadataType, setSelectedMetadataType] = useState('');
  const [selectedObjectName, setSelectedObjectName] = useState('');
  const [objectOptions, setObjectOptions] = useState([]);
  const [objectsLoading, setObjectsLoading] = useState(false);
  const [objectSearch, setObjectSearch] = useState('');
  const [refreshLive, setRefreshLive] = useState(false);

  const [isComparing, setIsComparing] = useState(false);
  const [comparison, setComparison] = useState(null);
  const [errorMessage, setErrorMessage] = useState('');

  const [statusFilter, setStatusFilter] = useState('');
  const [typeFilter, setTypeFilter] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [dateScope, setDateScope] = useState('either');
  const [datePreset, setDatePreset] = useState('all');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');

  const [inspectItem, setInspectItem] = useState(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const [selectedItemIds, setSelectedItemIds] = useState([]);
  const [packageNotice, setPackageNotice] = useState('');

  useEffect(() => {
    if (connectedOrgs.length === 0) {
      setSourceOrgId('');
      setTargetOrgId('');
      return;
    }
    if (!connectedOrgs.some((o) => o.id === sourceOrgId)) {
      setSourceOrgId(connectedOrgs[0].id);
    }
    if (!connectedOrgs.some((o) => o.id === targetOrgId)) {
      setTargetOrgId((connectedOrgs[1] || connectedOrgs[0]).id);
    }
  }, [connectedOrgs, sourceOrgId, targetOrgId]);

  const orgOptions = useMemo(
    () =>
      connectedOrgs.map((org) => ({
        value: org.id,
        label: `${org.name} (${org.alias})`,
      })),
    [connectedOrgs]
  );

  const sourceOrg = connectedOrgs.find((o) => o.id === sourceOrgId) || comparison?.sourceOrg;
  const targetOrg = connectedOrgs.find((o) => o.id === targetOrgId) || comparison?.targetOrg;
  const isSameOrg = Boolean(sourceOrgId && targetOrgId && sourceOrgId === targetOrgId);

  const handleDatePresetChange = (preset) => {
    setDatePreset(preset);
    if (preset === 'custom') return;
    const range = getPresetDateRange(preset);
    setDateFrom(range.from);
    setDateTo(range.to);
  };

  const filteredItems = useMemo(() => {
    const items = comparison?.items || [];
    const q = searchQuery.trim().toLowerCase();

    return items.filter((item) => {
      const matchesStatus = !statusFilter || item.changeType === statusFilter;
      const matchesType = !typeFilter || item.metadataType === typeFilter;
      const matchesSearch =
        !q ||
        item.fullName.toLowerCase().includes(q) ||
        item.metadataType.toLowerCase().includes(q) ||
        (item.changeSummary && item.changeSummary.toLowerCase().includes(q));

      if (!matchesStatus || !matchesType || !matchesSearch) return false;
      if (!dateFrom && !dateTo) return true;

      if (dateScope === 'source') {
        return matchesDateRange(item.source?.lastModifiedDate, dateFrom, dateTo);
      }
      if (dateScope === 'target') {
        return matchesDateRange(item.target?.lastModifiedDate, dateFrom, dateTo);
      }
      return (
        matchesDateRange(item.source?.lastModifiedDate, dateFrom, dateTo) ||
        matchesDateRange(item.target?.lastModifiedDate, dateFrom, dateTo)
      );
    });
  }, [comparison, statusFilter, typeFilter, searchQuery, dateScope, dateFrom, dateTo]);

  const loadComparisonObjects = async ({ refresh = false } = {}) => {
    if (!sourceOrgId || !targetOrgId || isSameOrg) return;
    setObjectsLoading(true);
    setErrorMessage('');
    try {
      await executeTracked(
        {
          title: 'Step 1: Fetching Objects',
          stage: 'Retrieving Salesforce objects from source and target orgs...',
        },
        async () => {
          const [srcObjRes, tgtObjRes] = await Promise.allSettled([
            metadataService.getMetadataComponents(sourceOrgId, 'CustomObject', {
              refresh,
            }),
            metadataService.getMetadataComponents(targetOrgId, 'CustomObject', {
              refresh,
            }),
          ]);

          if (srcObjRes.status === 'rejected' && isCancelledError(srcObjRes.reason)) {
            throw srcObjRes.reason;
          }
          if (tgtObjRes.status === 'rejected' && isCancelledError(tgtObjRes.reason)) {
            throw tgtObjRes.reason;
          }

          const combined = new Set();
          for (const res of [srcObjRes, tgtObjRes]) {
            if (res.status === 'fulfilled') {
              for (const item of res.value?.data?.components || []) {
                if (item?.fullName) combined.add(item.fullName);
              }
            }
          }
          const sorted = Array.from(combined).sort((a, b) => a.localeCompare(b));
          setObjectOptions(sorted);
          if (sorted.length > 0 && !sorted.includes(selectedObjectName)) {
            setSelectedObjectName('');
          }
        }
      );
    } catch (err) {
      if (!isCancelledError(err)) {
        setErrorMessage(err.message || 'Failed to load Salesforce objects.');
      }
    } finally {
      setObjectsLoading(false);
    }
  };

  useEffect(() => {
    if (selectedMetadataType === 'CustomField' && sourceOrgId && targetOrgId && !isSameOrg) {
      loadComparisonObjects({ refresh: false });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedMetadataType, sourceOrgId, targetOrgId]);

  const filteredObjectOptions = useMemo(() => {
    const q = objectSearch.trim().toLowerCase();
    if (!q) return objectOptions;
    return objectOptions.filter((name) => name.toLowerCase().includes(q));
  }, [objectOptions, objectSearch]);

  const handleCompare = async () => {
    if (!sourceOrgId || !targetOrgId || isSameOrg || !selectedMetadataType) return;
    if (selectedMetadataType === 'CustomField' && !selectedObjectName) {
      setErrorMessage('Select an object first to compare its Custom Fields.');
      return;
    }

    setIsComparing(true);
    setErrorMessage('');
    setPackageNotice('');
    setSelectedItemIds([]);
    setStatusFilter('');
    setTypeFilter('');

    const isAllScope = selectedMetadataType === '__ALL__';
    const isCoreScope = selectedMetadataType === '__CORE__';
    try {
      const res = await executeTracked(
        {
          title: 'Comparing Organizations',
          stage:
            selectedMetadataType === 'CustomField'
              ? `Step 2: Comparing fields on ${selectedObjectName}...`
              : 'Comparing metadata inventories across organizations...',
          detail:
            sourceOrg && targetOrg
              ? `${sourceOrg.name} -> ${targetOrg.name}`
              : '',
        },
        () =>
          comparisonService.runComparison({
            sourceOrgId,
            targetOrgId,
            metadataTypes:
              !isAllScope && !isCoreScope ? [selectedMetadataType] : null,
            ...(selectedMetadataType === 'CustomField' && selectedObjectName
              ? { objectName: selectedObjectName }
              : {}),
            scope: isAllScope ? 'all' : 'core',
            refresh: refreshLive,
          })
      );
      setComparison(res.data);
    } catch (err) {
      if (isCancelledError(err)) {
        setErrorMessage('Comparison terminated by user.');
      } else {
        setErrorMessage(
          err.message || 'Failed to compare Salesforce organizations.'
        );
      }
    } finally {
      setIsComparing(false);
    }
  };

  const handleLoadSavedRun = async (comparisonId) => {
    setHistoryOpen(false);
    setIsComparing(true);
    setErrorMessage('');
    setPackageNotice('');
    setSelectedItemIds([]);
    try {
      const res = await comparisonService.getComparison(comparisonId);
      setComparison(res.data);
      if (res.data?.sourceOrg?.id) setSourceOrgId(res.data.sourceOrg.id);
      if (res.data?.targetOrg?.id) setTargetOrgId(res.data.targetOrg.id);
    } catch (err) {
      setErrorMessage(err.message || 'Failed to load saved comparison.');
    } finally {
      setIsComparing(false);
    }
  };

  const handleExport = async (format) => {
    if (!comparison?.comparisonId) return;
    setIsExporting(true);
    setErrorMessage('');
    try {
      const blob = await comparisonService.exportComparison(
        comparison.comparisonId,
        {
          format,
          changeType: statusFilter,
          metadataType: typeFilter,
          search: searchQuery,
        }
      );
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `deploy-studio-comparison-${comparison.sourceOrg.alias}-vs-${comparison.targetOrg.alias}.${format}`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);
    } catch (err) {
      setErrorMessage(err.message || 'Failed to export comparison results.');
    } finally {
      setIsExporting(false);
    }
  };

  const draftComponentKeys = useMemo(
    () =>
      new Set(
        (packageDraft?.components || []).map(
          (c) => `${c.metadataType}::${c.fullName.toLowerCase()}`
        )
      ),
    [packageDraft?.components]
  );

  const allVisibleSelected =
    filteredItems.length > 0 &&
    filteredItems.every((item) => selectedItemIds.includes(item.id));

  const toggleSelectItem = (itemId) => {
    setSelectedItemIds((prev) =>
      prev.includes(itemId) ? prev.filter((id) => id !== itemId) : [...prev, itemId]
    );
  };

  const toggleSelectAllVisible = () => {
    const visibleIds = filteredItems.map((i) => i.id);
    if (allVisibleSelected) {
      setSelectedItemIds((prev) => prev.filter((id) => !visibleIds.includes(id)));
    } else {
      setSelectedItemIds((prev) => Array.from(new Set([...prev, ...visibleIds])));
    }
  };

  const handleAddSingleToPackage = (row) => {
    addPackageComponents?.(
      [
        {
          metadataType: row.metadataType,
          fullName: row.fullName,
          sourceOrigin: 'Org Comparison',
        },
      ],
      {
        sourceOrgId: comparison?.sourceOrg?.id || sourceOrgId,
        targetOrgId: comparison?.targetOrg?.id || targetOrgId,
      }
    );
    setPackageNotice(
      `Added ${row.metadataType} "${row.fullName}" to Package Builder Draft.`
    );
  };

  const handleAddSelectedToPackage = () => {
    const chosen = (comparison?.items || []).filter((i) =>
      selectedItemIds.includes(i.id)
    );
    if (chosen.length === 0) return;

    addPackageComponents?.(
      chosen.map((i) => ({
        metadataType: i.metadataType,
        fullName: i.fullName,
        sourceOrigin: 'Org Comparison',
      })),
      {
        sourceOrgId: comparison?.sourceOrg?.id || sourceOrgId,
        targetOrgId: comparison?.targetOrg?.id || targetOrgId,
      }
    );
    setSelectedItemIds([]);
    setPackageNotice(
      `Added ${chosen.length} selected ${chosen.length === 1 ? 'component' : 'components'} to Package Builder Draft.`
    );
  };

  const columns = [
    {
      key: 'select',
      width: '36px',
      header: (
        <input
          type="checkbox"
          aria-label="Select all visible comparison components"
          checked={allVisibleSelected}
          onChange={toggleSelectAllVisible}
          className="h-3.5 w-3.5 rounded border-slate-300 text-[#2563EB]"
        />
      ),
      render: (row) => (
        <input
          type="checkbox"
          aria-label={`Select ${row.fullName}`}
          checked={selectedItemIds.includes(row.id)}
          onChange={() => toggleSelectItem(row.id)}
          className="h-3.5 w-3.5 rounded border-slate-300 text-[#2563EB]"
        />
      ),
    },
    {
      key: 'changeType',
      header: 'Change',
      cellClassName: 'whitespace-nowrap',
      render: (row) => {
        const meta = CHANGE_STATUS_META[row.changeType];
        return (
          <StatusBadge
            status={meta ? meta.badge : row.changeType}
            title={meta?.title}
            showDot
          />
        );
      },
    },
    {
      key: 'fullName',
      header: 'Component API Name',
      render: (row) => (
        <span
          title={row.fullName}
          className="block max-w-[230px] truncate font-mono text-xs font-medium text-slate-900"
        >
          {row.fullName}
        </span>
      ),
    },
    {
      key: 'metadataType',
      header: 'Metadata Type',
      cellClassName: 'whitespace-nowrap',
      render: (row) => (
        <span className="rounded bg-slate-100 px-2 py-0.5 text-xs text-slate-700">
          {row.metadataType}
        </span>
      ),
    },
    {
      key: 'sourceModified',
      header: 'Source Modified',
      cellClassName: 'text-xs text-slate-500 tabular-nums whitespace-nowrap',
      render: (row) => formatShortDate(row.source?.lastModifiedDate),
    },
    {
      key: 'targetModified',
      header: 'Target Modified',
      cellClassName: 'text-xs text-slate-500 tabular-nums whitespace-nowrap',
      render: (row) => formatShortDate(row.target?.lastModifiedDate),
    },
    {
      key: 'changeSummary',
      header: 'Difference Summary',
      cellClassName: 'max-w-[220px] text-xs text-slate-600',
    },
    {
      key: 'actions',
      header: 'Actions',
      align: 'right',
      cellClassName: 'whitespace-nowrap',
      render: (row) => {
        const inDraft = draftComponentKeys.has(
          `${row.metadataType}::${row.fullName.toLowerCase()}`
        );
        return (
          <div className="inline-flex items-center gap-1.5">
            <button
              type="button"
              disabled={inDraft}
              onClick={() => handleAddSingleToPackage(row)}
              className={`inline-flex h-7 items-center gap-1 whitespace-nowrap rounded border px-2 text-xs font-medium ${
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
                  Add
                </>
              )}
            </button>
            <button
              type="button"
              onClick={() => setInspectItem(row)}
              className="inline-flex h-7 items-center gap-1 whitespace-nowrap rounded border border-[#E2E8F0] bg-white px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              <Eye className="h-3.5 w-3.5 text-[#2563EB]" aria-hidden="true" />
              Compare XML
            </button>
          </div>
        );
      },
    },
  ];

  const summary = comparison?.summary || {
    totalCompared: 0,
    totalDifferences: 0,
    added: 0,
    modified: 0,
    deleted: 0,
    unchanged: 0,
  };

  return (
    <div>
      <PageHeader
        title="Org Comparison"
        description="Compare metadata state and component differences between two connected Salesforce organizations."
        badge={
          comparison
            ? comparison.comparisonMode === 'xml_assisted'
              ? 'XML + Inventory'
              : 'Inventory Diff'
            : undefined
        }
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {comparison?.items?.some(
              (i) => i.changeType === 'Added' || i.changeType === 'Modified'
            ) && (
              <button
                type="button"
                onClick={() => {
                  const deployable = comparison.items.filter(
                    (i) =>
                      i.changeType === 'Added' || i.changeType === 'Modified'
                  );
                  addPackageComponents(
                    deployable.map((i) => ({
                      metadataType: i.metadataType,
                      fullName: i.fullName,
                      sourceOrigin: 'Org Comparison',
                    })),
                    {
                      sourceOrgId: comparison.sourceOrg?.id,
                      targetOrgId: comparison.targetOrg?.id,
                    }
                  );
                  navigate('/package-builder');
                }}
                  className="stitch-btn-primary text-xs"
                >
                  <PackagePlus className="h-4 w-4" aria-hidden="true" />
                  Add Changes to Package
                </button>
              )}
            {comparison?.comparisonId && (
              <>
                <button
                  type="button"
                  onClick={() => handleExport('csv')}
                  disabled={isExporting}
                  className="stitch-btn-secondary text-xs"
                >
                  <Download className="h-4 w-4 text-[#004AC6]" aria-hidden="true" />
                  Export CSV
                </button>
                <button
                  type="button"
                  onClick={() => handleExport('json')}
                  disabled={isExporting}
                  className="stitch-btn-secondary text-xs"
                >
                  <Download className="h-4 w-4 text-[#004AC6]" aria-hidden="true" />
                  Export JSON
                </button>
              </>
            )}
            <button
              type="button"
              onClick={() => setHistoryOpen(true)}
              disabled={!backendConnected}
              className="stitch-btn-secondary text-xs"
            >
              <History className="h-4 w-4 text-[#434655]" aria-hidden="true" />
              Saved Comparisons
            </button>
          </div>
        }
      />

      {!orgsLoading && connectedOrgs.length < 2 ? (
        <EmptyState
          icon={Building2}
          title={
            backendConnected
              ? 'At least two connected organizations are required'
              : 'Backend API is unavailable'
          }
          description={
            backendConnected
              ? 'Connect at least two Salesforce organizations (for example Development and UAT) to compare metadata across environments.'
              : 'Start the Deploy Studio backend server on port 5000 and connect two organizations.'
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
          {/* Selector Card */}
          <div className="stitch-glass-panel mb-5 p-5">
            <div className="grid grid-cols-1 gap-3 md:grid-cols-12 md:items-end">
              <div className="md:col-span-3">
                <FilterDropdown
                  id="source-org-select"
                  label="Source Organization"
                  value={sourceOrgId}
                  onChange={setSourceOrgId}
                  options={orgOptions}
                />
              </div>

              <div className="hidden items-center justify-center pb-1.5 md:col-span-1 md:flex">
                <span className="flex h-9 w-9 items-center justify-center rounded-full bg-[#DBE1FF] text-[#182D63]">
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </span>
              </div>

              <div className="md:col-span-3">
                <FilterDropdown
                  id="target-org-select"
                  label="Target Organization"
                  value={targetOrgId}
                  onChange={setTargetOrgId}
                  options={orgOptions}
                />
              </div>

              <div className="md:col-span-3">
                <CategorizedMetadataSelect
                  id="comparison-scope-type"
                  label="Metadata Scope"
                  value={selectedMetadataType}
                  onChange={setSelectedMetadataType}
                  placeholder="Select metadata type..."
                  extraTopOptions={[
                    { value: '__CORE__', label: 'Core Enterprise Categories (12 Types)' },
                    { value: '__ALL__', label: 'All Discovered Org Metadata Types' },
                  ]}
                  types={FULL_METADATA_CATALOG}
                />
              </div>

              <div className="md:col-span-2">
                <button
                  type="button"
                  onClick={handleCompare}
                  disabled={
                    !selectedMetadataType ||
                    (selectedMetadataType === 'CustomField' && !selectedObjectName) ||
                    isSameOrg ||
                    isComparing ||
                    !sourceOrgId ||
                    !targetOrgId
                  }
                  className="stitch-btn-primary w-full min-h-[46px] text-sm"
                >
                  <GitCompareArrows className="h-4 w-4" aria-hidden="true" />
                  {isComparing ? 'Comparing...' : 'Compare'}
                </button>
              </div>
            </div>

            {selectedMetadataType === 'CustomField' && (
              <div className="mt-4 rounded-[16px] border border-[#004AC6]/25 bg-[#F3F3FE]/70 p-4 backdrop-blur-sm">
                <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <span className="text-xs font-semibold text-slate-800">
                      Two-Step CustomField Comparison: Select Object
                    </span>
                    <p className="text-[11px] text-slate-600">
                      Step 1 fetches org objects first; Step 2 compares fields only for your chosen object to prevent timeouts.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => loadComparisonObjects({ refresh: true })}
                    disabled={objectsLoading || !sourceOrgId || !targetOrgId || isSameOrg}
                    className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 bg-white/90 px-3 text-xs font-medium text-slate-700 hover:bg-white disabled:opacity-50"
                  >
                    {objectsLoading ? 'Loading Objects...' : 'Refresh Objects'}
                  </button>
                </div>

                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-12">
                  <div className="sm:col-span-5">
                    <input
                      type="text"
                      aria-label="Filter objects for CustomField comparison"
                      value={objectSearch}
                      onChange={(e) => setObjectSearch(e.target.value)}
                      placeholder="Filter objects (e.g. Account, Invoice__c)..."
                      className="h-9 w-full rounded-lg border border-slate-200 bg-white/90 px-3 text-xs text-slate-800 focus:border-[#2563EB] focus:outline-none"
                    />
                  </div>
                  <div className="sm:col-span-7">
                    <select
                      id="comparison-object-select"
                      aria-label="Select Object for CustomField Comparison"
                      value={selectedObjectName}
                      onChange={(e) => setSelectedObjectName(e.target.value)}
                      disabled={objectsLoading}
                      className="h-9 w-full rounded-lg border border-slate-200 bg-white/90 px-3 text-xs text-slate-800 focus:border-[#2563EB] focus:outline-none"
                    >
                      <option value="">
                        {objectsLoading
                          ? 'Loading objects from orgs...'
                          : objectOptions.length > 0
                            ? `Select an object (${filteredObjectOptions.length} available)...`
                            : 'Click Refresh Objects to fetch org objects'}
                      </option>
                      {filteredObjectOptions.map((objName) => (
                        <option key={objName} value={objName}>
                          {objName}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              </div>
            )}

            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-[#E2E8F0] pt-2.5 text-xs text-slate-600">
              <label className="inline-flex cursor-pointer items-center gap-2">
                <input
                  type="checkbox"
                  checked={refreshLive}
                  onChange={(e) => setRefreshLive(e.target.checked)}
                  className="h-3.5 w-3.5 rounded border-slate-300 text-[#2563EB]"
                />
                <span>Refresh live inventories from Salesforce before comparing</span>
              </label>

              {comparison?.completedAt && (
                <span className="text-slate-500">
                  Last run: {formatShortDate(comparison.completedAt)} ({comparison.totalCompared ?? comparison.summary.totalCompared} components evaluated)
                </span>
              )}
            </div>

            {isSameOrg && (
              <p className="mt-2 text-xs font-medium text-amber-700">
                Select two different organizations to run a comparison.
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

          {Array.isArray(comparison?.warnings) &&
            comparison.warnings.length > 0 && (
              <div
                role="status"
                className="mb-4 flex items-start gap-2 rounded border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900"
              >
                <AlertTriangle
                  className="mt-0.5 h-4 w-4 shrink-0 text-amber-600"
                  aria-hidden="true"
                />
                <div>
                  <span className="font-semibold">Comparison Notices:</span>{' '}
                  {comparison.warnings.join(' ')}
                </div>
              </div>
            )}

          {isComparing ? (
            <LoadingState message="Comparing metadata across source and target organizations..." />
          ) : !comparison ? (
            <EmptyState
              icon={GitCompareArrows}
              title="Ready to compare organizations"
              description="Choose a Source Organization, Target Organization, and Metadata Scope above, then click Compare."
            />
          ) : (
            <>
              {/* Summary Stat Cards */}
              <div className="mb-5 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
                <StatCard
                  label="Total Differences"
                  value={summary.totalDifferences}
                  sublabel={`${summary.unchanged} unchanged (${summary.totalCompared} total)`}
                  icon={GitCompareArrows}
                  tone="primary"
                  onClick={() => setStatusFilter('')}
                />
                <StatCard
                  label="OIS (Only in Source)"
                  value={summary.added}
                  sublabel="New in source org"
                  icon={PlusCircle}
                  tone="success"
                  onClick={() =>
                    setStatusFilter((prev) => (prev === 'Added' ? '' : 'Added'))
                  }
                />
                <StatCard
                  label="Both (Modified)"
                  value={summary.modified}
                  sublabel="Exists in both; differs"
                  icon={Pencil}
                  tone="warning"
                  onClick={() =>
                    setStatusFilter((prev) =>
                      prev === 'Modified' ? '' : 'Modified'
                    )
                  }
                />
                <StatCard
                  label="OIT (Only in Target)"
                  value={summary.deleted}
                  sublabel="Missing in source org"
                  icon={MinusCircle}
                  tone="danger"
                  onClick={() =>
                    setStatusFilter((prev) =>
                      prev === 'Deleted' ? '' : 'Deleted'
                    )
                  }
                />
              </div>

              {packageNotice && (
                <div
                  role="status"
                  className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded border border-emerald-200 bg-emerald-50 px-3.5 py-2 text-xs text-emerald-900"
                >
                  <span className="inline-flex items-center gap-1.5">
                    <CheckCircle2 className="h-4 w-4 text-emerald-600" aria-hidden="true" />
                    {packageNotice}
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

              {/* Diff Filters */}
              <div className="mb-4 space-y-3 rounded border border-[#E2E8F0] bg-white p-3.5">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                  <div className="flex flex-1 flex-col gap-2.5 sm:flex-row sm:items-center">
                    <SearchInput
                      value={searchQuery}
                      onChange={setSearchQuery}
                      placeholder="Filter diff components..."
                      ariaLabel="Filter comparison components"
                      className="w-full sm:max-w-xs"
                    />
                    <FilterDropdown
                      id="diff-status-filter"
                      value={statusFilter}
                      onChange={setStatusFilter}
                      placeholder="All Change Types"
                      options={[
                        { value: 'Added', label: 'OIS (Only in Source)' },
                        { value: 'Modified', label: 'Both (Modified)' },
                        { value: 'Deleted', label: 'OIT (Only in Target)' },
                        { value: 'Unchanged', label: 'Both (Same)' },
                      ]}
                      className="w-full sm:w-52"
                    />
                    <CategorizedMetadataSelect
                      id="diff-type-filter"
                      value={typeFilter}
                      onChange={setTypeFilter}
                      placeholder="All Metadata Types"
                      types={FULL_METADATA_CATALOG}
                      className="w-full sm:w-56"
                    />
                  </div>

                  <div className="flex flex-wrap items-center gap-3 text-xs text-slate-600">
                    <span>OIS ({summary.added})</span>
                    <span>Both Modified ({summary.modified})</span>
                    <span>OIT ({summary.deleted})</span>
                    <span>Both Same ({summary.unchanged})</span>
                  </div>
                </div>

                {/* Modified Date Filter Row */}
                <div className="flex flex-wrap items-end gap-2.5 border-t border-[#E2E8F0] pt-2.5">
                  <FilterDropdown
                    id="diff-date-scope"
                    label="Modified Date Scope"
                    value={dateScope}
                    onChange={setDateScope}
                    options={[
                      { value: 'either', label: 'Either Org Modified' },
                      { value: 'source', label: 'Source Modified' },
                      { value: 'target', label: 'Target Modified' },
                    ]}
                    className="w-44"
                  />
                  <FilterDropdown
                    id="diff-date-preset"
                    label="Date Range"
                    value={datePreset}
                    onChange={handleDatePresetChange}
                    options={[
                      { value: 'all', label: 'All Dates' },
                      { value: 'today', label: 'Today' },
                      { value: '7d', label: 'Last 7 Days' },
                      { value: '30d', label: 'Last 30 Days' },
                      { value: 'custom', label: 'Custom Range' },
                    ]}
                    className="w-40"
                  />
                  <div>
                    <label
                      htmlFor="diff-date-from"
                      className="mb-1 block text-xs font-medium text-slate-600"
                    >
                      From
                    </label>
                    <input
                      id="diff-date-from"
                      type="date"
                      aria-label="Filter comparison from date"
                      value={dateFrom}
                      onChange={(e) => {
                        setDatePreset('custom');
                        setDateFrom(e.target.value);
                      }}
                      className="h-8.5 rounded border border-[#E2E8F0] bg-white px-2.5 text-xs text-slate-800 focus:border-[#2563EB] focus:outline-none"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="diff-date-to"
                      className="mb-1 block text-xs font-medium text-slate-600"
                    >
                      To
                    </label>
                    <input
                      id="diff-date-to"
                      type="date"
                      aria-label="Filter comparison to date"
                      value={dateTo}
                      onChange={(e) => {
                        setDatePreset('custom');
                        setDateTo(e.target.value);
                      }}
                      className="h-8.5 rounded border border-[#E2E8F0] bg-white px-2.5 text-xs text-slate-800 focus:border-[#2563EB] focus:outline-none"
                    />
                  </div>
                  {(dateFrom || dateTo) && (
                    <button
                      type="button"
                      onClick={() => {
                        setDatePreset('all');
                        setDateFrom('');
                        setDateTo('');
                      }}
                      className="h-8.5 rounded border border-[#E2E8F0] bg-white px-3 text-xs font-medium text-slate-700 hover:bg-slate-50"
                    >
                      Clear Dates
                    </button>
                  )}

                  {selectedItemIds.length > 0 && (
                    <button
                      type="button"
                      onClick={handleAddSelectedToPackage}
                      className="ml-auto inline-flex h-8.5 items-center gap-1.5 rounded bg-[#2563EB] px-3.5 text-xs font-medium text-white hover:bg-[#1D4ED8]"
                    >
                      <PackagePlus className="h-3.5 w-3.5" aria-hidden="true" />
                      Add Selected to Package ({selectedItemIds.length})
                    </button>
                  )}
                </div>
              </div>

              <DataTable
                columns={columns}
                data={filteredItems}
                rowKey="id"
                emptyIcon={GitCompareArrows}
                emptyTitle="No components match filter"
                emptyDescription="Adjust your change type, metadata type, or search query to inspect compared components."
              />

              <ComponentComparisonModal
                isOpen={Boolean(inspectItem)}
                onClose={() => setInspectItem(null)}
                sourceOrg={sourceOrg}
                targetOrg={targetOrg}
                item={inspectItem}
              />
            </>
          )}
        </>
      )}

      <ComparisonHistoryModal
        isOpen={historyOpen}
        onClose={() => setHistoryOpen(false)}
        onSelectRun={handleLoadSavedRun}
      />
    </div>
  );
}
