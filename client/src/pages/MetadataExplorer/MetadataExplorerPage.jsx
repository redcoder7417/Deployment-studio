import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  AlertCircle,
  AlertTriangle,
  Building2,
  FileCode2,
  GitCompareArrows,
  History,
  PackagePlus,
  RefreshCw,
} from 'lucide-react';
import { useAppContext } from '../../context/AppContext';
import metadataService from '../../services/metadataService';
import { getPresetDateRange, matchesDateRange } from '../../utils/dateFilter';
import PageHeader from '../../components/common/PageHeader';
import FilterDropdown from '../../components/common/FilterDropdown';
import SearchInput from '../../components/common/SearchInput';
import EmptyState from '../../components/common/EmptyState';
import MetadataTypeSelector from '../../components/metadata/MetadataTypeSelector';
import MetadataTable from '../../components/metadata/MetadataTable';
import MetadataDetailsPanel from '../../components/metadata/MetadataDetailsPanel';
import MetadataRetrievalStatus from '../../components/metadata/MetadataRetrievalStatus';
import ComponentAvailabilityModal from '../../components/metadata/ComponentAvailabilityModal';
import MetadataSyncHistoryModal from '../../components/metadata/MetadataSyncHistoryModal';

const POLL_INTERVAL_MS = 1200;

export default function MetadataExplorerPage() {
  const navigate = useNavigate();
  const {
    organizations,
    orgsLoading,
    backendConnected,
    addPackageComponents,
  } = useAppContext();

  const connectedOrgs = useMemo(
    () =>
      organizations.filter((org) => org.connectionStatus === 'Connected'),
    [organizations]
  );

  const [selectedOrgId, setSelectedOrgId] = useState('');
  const [selectedType, setSelectedType] = useState('ApexClass');
  const [searchQuery, setSearchQuery] = useState('');
  const [dateField, setDateField] = useState('lastModifiedDate');
  const [datePreset, setDatePreset] = useState('all');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [includeDeleted, setIncludeDeleted] = useState(false);

  const [metadataTypes, setMetadataTypes] = useState([]);
  const [inventory, setInventory] = useState(null);
  const [countsByType, setCountsByType] = useState({});

  const [isLoading, setIsLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');

  const [selectedFullNames, setSelectedFullNames] = useState([]);

  // Component details & XML viewer state
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [detailsLoading, setDetailsLoading] = useState(false);
  const [activeComponent, setActiveComponent] = useState(null);

  // XML retrieval job state
  const [retrievalJob, setRetrievalJob] = useState(null);
  const [retrievingFullName, setRetrievingFullName] = useState(null);

  // DS-004: Cross-Org Availability & Sync History modals
  const [availabilityModalOpen, setAvailabilityModalOpen] = useState(false);
  const [availabilityComponents, setAvailabilityComponents] = useState([]);
  const [historyModalOpen, setHistoryModalOpen] = useState(false);

  const isMountedRef = useRef(true);
  const pollTimerRef = useRef(null);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      if (pollTimerRef.current) {
        clearTimeout(pollTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (connectedOrgs.length === 0) {
      setSelectedOrgId('');
      setInventory(null);
      setMetadataTypes([]);
      return;
    }
    const stillValid = connectedOrgs.some((o) => o.id === selectedOrgId);
    if (!stillValid) {
      setSelectedOrgId(connectedOrgs[0].id);
    }
  }, [connectedOrgs, selectedOrgId]);

  const loadExplorerData = useCallback(
    async (
      orgId,
      typeName,
      { refresh = false, refreshMode = 'full', withDeleted = false } = {}
    ) => {
      if (!orgId || !typeName) return;

      setIsLoading(true);
      setErrorMessage('');
      setSelectedFullNames([]);

      try {
        const [typesRes, componentsRes] = await Promise.all([
          metadataService.getMetadataTypes(orgId, { refresh }),
          metadataService.getMetadataComponents(orgId, typeName, {
            refresh,
            refreshMode,
            includeDeleted: withDeleted,
          }),
        ]);

        if (!isMountedRef.current) return;

        setMetadataTypes(typesRes.data || []);
        setInventory(componentsRes.data || null);
        setCountsByType((prev) => ({
          ...prev,
          [typeName]: componentsRes.data?.count ?? 0,
        }));
      } catch (error) {
        if (!isMountedRef.current) return;
        setInventory(null);
        setErrorMessage(
          error.message || 'Failed to retrieve metadata from Salesforce.'
        );
      } finally {
        if (isMountedRef.current) {
          setIsLoading(false);
        }
      }
    },
    []
  );

  useEffect(() => {
    if (selectedOrgId && selectedType) {
      loadExplorerData(selectedOrgId, selectedType, {
        refresh: false,
        withDeleted: includeDeleted,
      });
    }
  }, [selectedOrgId, selectedType, includeDeleted, loadExplorerData]);

  const orgOptions = useMemo(
    () =>
      connectedOrgs.map((org) => ({
        value: org.id,
        label: `${org.name} (${org.alias})`,
      })),
    [connectedOrgs]
  );

  const selectedOrg = useMemo(
    () => connectedOrgs.find((o) => o.id === selectedOrgId) || null,
    [connectedOrgs, selectedOrgId]
  );

  const handleDatePresetChange = (preset) => {
    setDatePreset(preset);
    if (preset === 'custom') return;
    const range = getPresetDateRange(preset);
    setDateFrom(range.from);
    setDateTo(range.to);
  };

  const clearDateFilter = () => {
    setDatePreset('all');
    setDateFrom('');
    setDateTo('');
  };

  const filteredComponents = useMemo(() => {
    const items = inventory?.components || [];
    const q = searchQuery.trim().toLowerCase();

    return items.filter((item) => {
      const matchesText =
        !q ||
        item.fullName.toLowerCase().includes(q) ||
        item.name.toLowerCase().includes(q) ||
        (item.namespacePrefix &&
          item.namespacePrefix.toLowerCase().includes(q)) ||
        (item.lastModifiedBy &&
          item.lastModifiedBy.toLowerCase().includes(q)) ||
        (item.createdBy && item.createdBy.toLowerCase().includes(q));

      if (!matchesText) return false;
      return matchesDateRange(item[dateField], dateFrom, dateTo);
    });
  }, [inventory, searchQuery, dateField, dateFrom, dateTo]);

  const handleToggleSelect = (fullName) => {
    setSelectedFullNames((prev) =>
      prev.includes(fullName)
        ? prev.filter((name) => name !== fullName)
        : [...prev, fullName]
    );
  };

  const handleToggleSelectAllVisible = (visibleRows) => {
    const visibleNames = visibleRows.map((r) => r.fullName);
    const allSelected =
      visibleNames.length > 0 &&
      visibleNames.every((name) => selectedFullNames.includes(name));

    if (allSelected) {
      setSelectedFullNames((prev) =>
        prev.filter((name) => !visibleNames.includes(name))
      );
    } else {
      setSelectedFullNames((prev) =>
        Array.from(new Set([...prev, ...visibleNames]))
      );
    }
  };

  const handleOpenAvailability = (components) => {
    setAvailabilityComponents(components);
    setAvailabilityModalOpen(true);
  };

  const handleViewDetails = async (component) => {
    setDetailsOpen(true);
    setDetailsLoading(true);
    setActiveComponent(component);

    try {
      const res = await metadataService.getComponentDetails(
        selectedOrgId,
        component.metadataType,
        component.fullName
      );
      if (isMountedRef.current) {
        setActiveComponent(res.data);
      }
    } catch (error) {
      if (isMountedRef.current) {
        setErrorMessage(error.message || 'Failed to load component details.');
      }
    } finally {
      if (isMountedRef.current) {
        setDetailsLoading(false);
      }
    }
  };

  const pollJobUntilDone = useCallback(
    async (orgId, jobId, focusFullName = null) => {
      try {
        const statusRes = await metadataService.getRetrievalStatus(
          orgId,
          jobId
        );
        if (!isMountedRef.current) return;

        const job = statusRes.data;
        setRetrievalJob(job);

        const isTerminal =
          job.status === 'Completed' ||
          job.status === 'Completed with Warnings' ||
          job.status === 'Failed' ||
          job.status === 'Cancelled';

        if (!isTerminal) {
          pollTimerRef.current = setTimeout(() => {
            pollJobUntilDone(orgId, jobId, focusFullName);
          }, POLL_INTERVAL_MS);
          return;
        }

        setRetrievingFullName(null);

        if (Array.isArray(job.components) && job.components.length > 0) {
          const retrievedMap = new Map(
            job.components.map((c) => [c.fullName, c])
          );

          setInventory((prev) => {
            if (!prev) return prev;
            return {
              ...prev,
              components: prev.components.map((item) =>
                retrievedMap.get(item.fullName)?.hasXml
                  ? { ...item, hasXml: true }
                  : item
              ),
            };
          });

          const targetName = focusFullName || job.components[0]?.fullName;
          const matched = retrievedMap.get(targetName);
          if (matched && matched.hasXml) {
            setActiveComponent((prev) => ({
              ...(prev || {}),
              ...matched,
              organizationId: orgId,
              organizationName: selectedOrg?.name,
              source: prev?.source || inventory?.source || 'Metadata API',
            }));
            setDetailsOpen(true);
          }
        }
      } catch (error) {
        if (!isMountedRef.current) return;
        setRetrievingFullName(null);
        setRetrievalJob((prev) =>
          prev
            ? {
                ...prev,
                status: 'Failed',
                currentStep: 'Failed',
                error: error.message,
              }
            : null
        );
      }
    },
    [inventory?.source, selectedOrg?.name]
  );

  const handleRetrieveXml = async (fullNames, focusFullName = null) => {
    if (!selectedOrgId || !fullNames || fullNames.length === 0) return;

    if (pollTimerRef.current) {
      clearTimeout(pollTimerRef.current);
    }

    setErrorMessage('');
    setRetrievingFullName(focusFullName || fullNames[0]);

    try {
      const startRes = await metadataService.retrieveMetadata(selectedOrgId, {
        metadataType: selectedType,
        fullNames,
        async: true,
      });

      if (!isMountedRef.current) return;

      const job = startRes.data;
      setRetrievalJob(job);

      if (
        job.status === 'Completed' ||
        job.status === 'Completed with Warnings'
      ) {
        setRetrievingFullName(null);
        return;
      }

      pollTimerRef.current = setTimeout(() => {
        pollJobUntilDone(selectedOrgId, job.jobId, focusFullName);
      }, 600);
    } catch (error) {
      if (!isMountedRef.current) return;
      setRetrievingFullName(null);
      setRetrievalJob({
        jobId: 'error',
        status: 'Failed',
        currentStep: 'Failed',
        error: error.message || 'Failed to initiate metadata XML retrieval.',
        warnings: [],
      });
    }
  };

  const lastRetrievedDisplay = inventory?.retrievedAt
    ? new Date(inventory.retrievedAt).toLocaleString([], {
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      })
    : '—';

  const selectedComponentObjects = useMemo(() => {
    const selectedSet = new Set(selectedFullNames);
    return (inventory?.components || []).filter((c) =>
      selectedSet.has(c.fullName)
    );
  }, [inventory?.components, selectedFullNames]);

  return (
    <div>
      <PageHeader
        title="Metadata Explorer"
        description="Browse and inspect metadata components from your connected Salesforce organizations."
        badge={
          inventory
            ? inventory.cached
              ? 'Cached Snapshot'
              : 'Live Salesforce'
            : undefined
        }
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {selectedFullNames.length > 0 && (
              <>
                <button
                  type="button"
                  onClick={() => {
                    addPackageComponents(
                      selectedComponentObjects.map((c) => ({
                        metadataType: c.metadataType,
                        fullName: c.fullName,
                        sourceOrigin: 'Metadata Explorer',
                      })),
                      { sourceOrgId: selectedOrgId }
                    );
                    navigate('/package-builder');
                  }}
                  className="inline-flex h-8.5 items-center gap-1.5 rounded border border-[#E2E8F0] bg-white px-3 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  <PackagePlus
                    className="h-3.5 w-3.5 text-[#2563EB]"
                    aria-hidden="true"
                  />
                  Add to Package ({selectedFullNames.length})
                </button>
                {connectedOrgs.length > 1 && (
                  <button
                    type="button"
                    onClick={() =>
                      handleOpenAvailability(selectedComponentObjects)
                    }
                    className="inline-flex h-8.5 items-center gap-1.5 rounded border border-[#E2E8F0] bg-white px-3 text-xs font-medium text-slate-700 hover:bg-slate-50"
                  >
                    <GitCompareArrows
                      className="h-3.5 w-3.5 text-[#2563EB]"
                      aria-hidden="true"
                    />
                    Check Availability ({selectedFullNames.length})
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => handleRetrieveXml(selectedFullNames)}
                  disabled={Boolean(retrievingFullName)}
                  className="inline-flex h-8.5 items-center gap-1.5 rounded bg-[#2563EB] px-3 text-xs font-medium text-white hover:bg-[#1D4ED8] disabled:opacity-50"
                >
                  <FileCode2 className="h-3.5 w-3.5" aria-hidden="true" />
                  Retrieve Selected ({selectedFullNames.length})
                </button>
              </>
            )}
            <button
              type="button"
              onClick={() => setHistoryModalOpen(true)}
              disabled={!selectedOrgId}
              className="inline-flex h-8.5 items-center gap-1.5 rounded border border-[#E2E8F0] bg-white px-3 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60"
            >
              <History className="h-3.5 w-3.5 text-slate-500" aria-hidden="true" />
              Sync History
            </button>
            <button
              type="button"
              onClick={() =>
                loadExplorerData(selectedOrgId, selectedType, {
                  refresh: true,
                  refreshMode: 'incremental',
                  withDeleted: includeDeleted,
                })
              }
              disabled={isLoading || !selectedOrgId}
              title="Incremental refresh (checks modified records since last sync)"
              className="inline-flex h-8.5 items-center gap-1.5 rounded border border-[#E2E8F0] bg-white px-3 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${isLoading ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
              Refresh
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
          description={
            backendConnected
              ? 'Connect a Development, Sandbox, or Production Salesforce organization before browsing live metadata.'
              : 'Start the Deploy Studio backend server on port 5000 and connect an organization to explore metadata.'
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
          {/* Controls Bar */}
          <div className="mb-4 space-y-3 rounded border border-[#E2E8F0] bg-white p-3.5">
            <div className="grid grid-cols-1 gap-3 md:grid-cols-12 md:items-end">
              <div className="md:col-span-5">
                <FilterDropdown
                  id="explorer-org-select"
                  label="Connected Organization"
                  value={selectedOrgId}
                  onChange={(val) => {
                    setSelectedOrgId(val);
                    setCountsByType({});
                    setRetrievalJob(null);
                  }}
                  options={orgOptions}
                />
              </div>

              <div className="md:col-span-5">
                <label
                  htmlFor="metadata-search"
                  className="mb-1 block text-xs font-medium text-slate-600"
                >
                  Search Components
                </label>
                <SearchInput
                  id="metadata-search"
                  value={searchQuery}
                  onChange={setSearchQuery}
                  placeholder="Search API name, namespace, or modifier..."
                  ariaLabel="Search metadata components"
                />
              </div>

              <div className="flex items-center pb-1.5 md:col-span-2 md:justify-end">
                <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-slate-700">
                  <input
                    type="checkbox"
                    checked={includeDeleted}
                    onChange={(e) => setIncludeDeleted(e.target.checked)}
                    className="h-3.5 w-3.5 rounded border-slate-300 text-[#2563EB]"
                  />
                  <span>Show deleted</span>
                </label>
              </div>
            </div>

            {/* Created Date / Modified Date Filter */}
            <div className="grid grid-cols-1 gap-3 border-t border-[#E2E8F0] pt-3 sm:grid-cols-12 sm:items-end">
              <div className="sm:col-span-3">
                <FilterDropdown
                  id="explorer-date-field"
                  label="Date Filter Field"
                  value={dateField}
                  onChange={setDateField}
                  options={[
                    { value: 'lastModifiedDate', label: 'Modified Date' },
                    { value: 'createdDate', label: 'Created Date' },
                  ]}
                />
              </div>

              <div className="sm:col-span-3">
                <FilterDropdown
                  id="explorer-date-preset"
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
                />
              </div>

              <div className="sm:col-span-2">
                <label
                  htmlFor="explorer-date-from"
                  className="mb-1 block text-xs font-medium text-slate-600"
                >
                  From Date
                </label>
                <input
                  id="explorer-date-from"
                  type="date"
                  aria-label="Filter from date"
                  value={dateFrom}
                  onChange={(e) => {
                    setDatePreset('custom');
                    setDateFrom(e.target.value);
                  }}
                  className="h-8.5 w-full rounded border border-[#E2E8F0] bg-white px-2.5 text-xs text-slate-800 focus:border-[#2563EB] focus:outline-none"
                />
              </div>

              <div className="sm:col-span-2">
                <label
                  htmlFor="explorer-date-to"
                  className="mb-1 block text-xs font-medium text-slate-600"
                >
                  To Date
                </label>
                <input
                  id="explorer-date-to"
                  type="date"
                  aria-label="Filter to date"
                  value={dateTo}
                  onChange={(e) => {
                    setDatePreset('custom');
                    setDateTo(e.target.value);
                  }}
                  className="h-8.5 w-full rounded border border-[#E2E8F0] bg-white px-2.5 text-xs text-slate-800 focus:border-[#2563EB] focus:outline-none"
                />
              </div>

              <div className="flex items-center sm:col-span-2 sm:justify-end">
                {(dateFrom || dateTo) && (
                  <button
                    type="button"
                    onClick={clearDateFilter}
                    className="h-8.5 rounded border border-[#E2E8F0] bg-white px-3 text-xs font-medium text-slate-700 hover:bg-slate-50"
                  >
                    Clear Dates
                  </button>
                )}
              </div>
            </div>

            <div className="border-t border-[#E2E8F0] pt-3">
              <div className="mb-1.5 text-xs font-medium text-slate-600">
                Metadata Category
              </div>
              <MetadataTypeSelector
                types={metadataTypes}
                selectedType={selectedType}
                onSelectType={(typeName) => {
                  setSelectedType(typeName);
                  setSearchQuery('');
                }}
                countsByType={countsByType}
                disabled={isLoading}
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#E2E8F0] pt-2.5 text-xs text-slate-500">
              <div>
                Organization:{' '}
                <span className="font-medium text-slate-800">
                  {selectedOrg
                    ? `${selectedOrg.name} (${selectedOrg.alias})`
                    : 'Loading...'}
                </span>
                {inventory?.source && (
                  <span className="ml-2 text-slate-400">
                    • Source: {inventory.source}
                  </span>
                )}
                {inventory?.syncStats && (
                  <span className="ml-2 text-slate-500">
                    • Sync: +{inventory.syncStats.addedCount} added,{' '}
                    {inventory.syncStats.updatedCount} updated,{' '}
                    -{inventory.syncStats.deletedCount} deleted
                  </span>
                )}
              </div>
              <div className="flex items-center gap-3">
                <span>
                  Status:{' '}
                  <strong className="text-slate-700">
                    {isLoading
                      ? 'Retrieving...'
                      : errorMessage
                        ? 'Failed'
                        : inventory
                          ? inventory.cached
                            ? 'Cached'
                            : 'Retrieved'
                          : 'Idle'}
                  </strong>
                </span>
                <span>•</span>
                <span>Last retrieved: {lastRetrievedDisplay}</span>
                <span>•</span>
                <span>
                  <strong className="text-slate-800">
                    {filteredComponents.length}
                  </strong>{' '}
                  components
                </span>
              </div>
            </div>
          </div>

          <MetadataRetrievalStatus job={retrievalJob} />

          {Array.isArray(inventory?.warnings) &&
            inventory.warnings.length > 0 && (
              <div
                role="status"
                className="mb-4 flex items-start gap-2 rounded border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900"
              >
                <AlertTriangle
                  className="mt-0.5 h-4 w-4 shrink-0 text-amber-600"
                  aria-hidden="true"
                />
                <div>
                  <span className="font-semibold">
                    Supplementary Metadata Notice:
                  </span>{' '}
                  {inventory.warnings.join(' ')}
                </div>
              </div>
            )}

          {errorMessage && (
            <div
              role="alert"
              className="mb-4 flex items-center justify-between gap-3 rounded border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-800"
            >
              <div className="flex items-center gap-2">
                <AlertCircle
                  className="h-4 w-4 shrink-0 text-red-600"
                  aria-hidden="true"
                />
                <span>{errorMessage}</span>
              </div>
              <button
                type="button"
                onClick={() =>
                  loadExplorerData(selectedOrgId, selectedType, {
                    refresh: true,
                    withDeleted: includeDeleted,
                  })
                }
                className="shrink-0 font-semibold text-red-700 hover:underline"
              >
                Retry
              </button>
            </div>
          )}

          {!errorMessage && (
            <MetadataTable
              components={filteredComponents}
              isLoading={isLoading}
              selectedFullNames={selectedFullNames}
              onToggleSelect={handleToggleSelect}
              onToggleSelectAllVisible={handleToggleSelectAllVisible}
              onViewDetails={handleViewDetails}
              onRetrieveXml={(comp) =>
                handleRetrieveXml([comp.fullName], comp.fullName)
              }
              retrievingFullName={retrievingFullName}
            />
          )}

          <MetadataDetailsPanel
            isOpen={detailsOpen}
            onClose={() => setDetailsOpen(false)}
            component={activeComponent}
            isLoading={detailsLoading}
            isRetrievingXml={
              Boolean(activeComponent) &&
              retrievingFullName === activeComponent.fullName
            }
            onRetrieveXml={(comp) =>
              handleRetrieveXml([comp.fullName], comp.fullName)
            }
            canCheckAvailability={connectedOrgs.length > 1}
            onCheckAvailability={(comp) => {
              setDetailsOpen(false);
              handleOpenAvailability([comp]);
            }}
            organizationName={selectedOrg?.name}
          />

          <ComponentAvailabilityModal
            isOpen={availabilityModalOpen}
            onClose={() => setAvailabilityModalOpen(false)}
            sourceOrg={selectedOrg}
            connectedOrgs={connectedOrgs}
            componentsToCheck={availabilityComponents}
          />

          <MetadataSyncHistoryModal
            isOpen={historyModalOpen}
            onClose={() => setHistoryModalOpen(false)}
            organization={selectedOrg}
            metadataType={selectedType}
          />
        </>
      )}
    </div>
  );
}
