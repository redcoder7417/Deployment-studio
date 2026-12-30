import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  AlertCircle,
  AlertTriangle,
  Check,
  Copy,
  Download,
  FileCode2,
  FileInput,
  FolderOpen,
  GitCompareArrows,
  History,
  Layers,
  Loader2,
  Network,
  PackagePlus,
  Plus,
  Save,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import { useAppContext } from '../../context/AppContext';
import packageService from '../../services/packageService';
import metadataService from '../../services/metadataService';
import comparisonService from '../../services/comparisonService';
import { FULL_METADATA_CATALOG } from '../../utils/metadataCatalog';
import CategorizedMetadataSelect from '../../components/metadata/CategorizedMetadataSelect';
import { tokenizeXmlLine } from '../../utils/diffUtils';
import PageHeader from '../../components/common/PageHeader';
import FilterDropdown from '../../components/common/FilterDropdown';
import SearchInput from '../../components/common/SearchInput';
import EmptyState from '../../components/common/EmptyState';
import SavedPackagesModal from '../../components/packages/SavedPackagesModal';
import SavePackageModal from '../../components/packages/SavePackageModal';
import PackageVersionHistoryModal from '../../components/packages/PackageVersionHistoryModal';
import ImportPackageXmlModal from '../../components/packages/ImportPackageXmlModal';

const BASE_API_VERSION_OPTIONS = [
  '66.0',
  '65.0',
  '64.0',
  '63.0',
  '62.0',
  '61.0',
  '60.0',
  '59.0',
  '58.0',
];

const TOKEN_CLASSES = {
  tag: 'text-sky-300',
  attr: 'text-amber-300',
  string: 'text-emerald-300',
  comment: 'text-slate-500 italic',
  text: 'text-slate-200',
};

function XmlPreviewCode({ xml }) {
  const lines = useMemo(() => String(xml || '').split('\n'), [xml]);
  return (
    <pre className="max-h-[440px] overflow-auto bg-slate-950 p-3.5 font-mono text-xs leading-5 text-slate-200">
      <code>
        {lines.map((line, idx) => (
          <div key={idx} className="flex">
            <span className="w-8 shrink-0 select-none pr-3 text-right text-slate-600">
              {idx + 1}
            </span>
            <span>
              {tokenizeXmlLine(line).map((tok, tIdx) => (
                <span
                  key={tIdx}
                  className={TOKEN_CLASSES[tok.type] || TOKEN_CLASSES.text}
                >
                  {tok.value}
                </span>
              ))}
            </span>
          </div>
        ))}
      </code>
    </pre>
  );
}

export default function PackageBuilderPage() {
  const navigate = useNavigate();
  const {
    organizations,
    packageDraft,
    addPackageComponents,
    removePackageComponent,
    clearPackageDraft,
    resetPackageDraft,
    loadSavedPackage,
    setPackageAssociations,
    setPackageApiVersion,
  } = useAppContext();

  const connectedOrgs = useMemo(
    () => organizations.filter((o) => o.connectionStatus === 'Connected'),
    [organizations]
  );

  const apiVersionOptions = useMemo(() => {
    const versions = new Set(BASE_API_VERSION_OPTIONS);
    if (packageDraft.apiVersion) versions.add(packageDraft.apiVersion);
    for (const org of organizations) {
      if (org.effectiveApiVersion) versions.add(org.effectiveApiVersion);
      if (Array.isArray(org.supportedApiVersions)) {
        for (const v of org.supportedApiVersions) {
          if (v) versions.add(v);
        }
      }
    }
    return Array.from(versions).sort((a, b) => Number(b) - Number(a));
  }, [organizations, packageDraft.apiVersion]);

  const [sourceTab, setSourceTab] = useState('org'); // 'org' | 'comparison' | 'manual'
  const [notice, setNotice] = useState(null); // { type: 'info' | 'error' | 'success', text: string }

  // Tab 1: Org + Metadata Type picker
  const [pickerOrgId, setPickerOrgId] = useState('');
  const [pickerType, setPickerType] = useState('ApexClass');
  const [pickerSearch, setPickerSearch] = useState('');
  const [orgComponents, setOrgComponents] = useState([]);
  const [orgMetadataTypes, setOrgMetadataTypes] = useState([]);
  const [orgLoading, setOrgLoading] = useState(false);
  const [orgSelectedNames, setOrgSelectedNames] = useState([]);
  const [pickerPage, setPickerPage] = useState(1);

  // Tab 2: Comparison picker
  const [savedComparisons, setSavedComparisons] = useState([]);
  const [selectedComparisonId, setSelectedComparisonId] = useState('');
  const [importAdded, setImportAdded] = useState(true);
  const [importModified, setImportModified] = useState(true);
  const [comparisonLoading, setComparisonLoading] = useState(false);

  // Tab 3: Manual Entry
  const [manualType, setManualType] = useState('ApexClass');
  const [manualInput, setManualInput] = useState('');

  // Package contents filter + generated manifest preview
  const [packageSearch, setPackageSearch] = useState('');
  const [manifestData, setManifestData] = useState(null);
  const [manifestLoading, setManifestLoading] = useState(false);
  const [copied, setCopied] = useState(false);

  // DS-008: Package Management modals & validation
  const [savedModalOpen, setSavedModalOpen] = useState(false);
  const [saveModalOpen, setSaveModalOpen] = useState(false);
  const [versionsModalOpen, setVersionsModalOpen] = useState(false);
  const [historyTarget, setHistoryTarget] = useState(null);
  const [importModalOpen, setImportModalOpen] = useState(false);
  const [isValidating, setIsValidating] = useState(false);

  useEffect(() => {
    if (connectedOrgs.length > 0 && !connectedOrgs.some((o) => o.id === pickerOrgId)) {
      setPickerOrgId(connectedOrgs[0].id);
    }
  }, [connectedOrgs, pickerOrgId]);

  useEffect(() => {
    if (!pickerOrgId || typeof metadataService.getMetadataTypes !== 'function') {
      setOrgMetadataTypes([]);
      return undefined;
    }
    let cancelled = false;
    Promise.resolve(metadataService.getMetadataTypes(pickerOrgId))
      .then((res) => {
        if (cancelled) return;
        const typesList = Array.isArray(res?.data) ? res.data : [];
        setOrgMetadataTypes(typesList);
      })
      .catch(() => {
        if (!cancelled) setOrgMetadataTypes([]);
      });
    return () => {
      cancelled = true;
    };
  }, [pickerOrgId]);

  const effectiveCatalogTypes = useMemo(() => {
    if (!orgMetadataTypes.length) return FULL_METADATA_CATALOG;
    const byName = new Map(FULL_METADATA_CATALOG.map((item) => [item.name, item]));
    const merged = [...FULL_METADATA_CATALOG];
    for (const t of orgMetadataTypes) {
      if (t?.name && !byName.has(t.name)) {
        merged.push(t);
        byName.set(t.name, t);
      }
    }
    return merged;
  }, [orgMetadataTypes]);

  useEffect(() => {
    if (sourceTab !== 'comparison') return;
    let cancelled = false;
    comparisonService
      .listComparisons({ limit: 25 })
      .then((res) => {
        if (cancelled) return;
        const list = res.data || [];
        setSavedComparisons(list);
        if (list.length > 0 && !selectedComparisonId) {
          setSelectedComparisonId(list[0].comparisonId);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [sourceTab, selectedComparisonId]);

  useEffect(() => {
    if (packageDraft.components.length === 0) {
      setManifestData(null);
      return;
    }

    let cancelled = false;
    setManifestLoading(true);
    packageService
      .generateManifest({
        apiVersion: packageDraft.apiVersion,
        components: packageDraft.components.map((c) => ({
          metadataType: c.metadataType,
          fullName: c.fullName,
        })),
      })
      .then((res) => {
        if (!cancelled) {
          setManifestData(res.data);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setNotice({
            type: 'error',
            text: err.message || 'Failed to generate package.xml manifest.',
          });
        }
      })
      .finally(() => {
        if (!cancelled) setManifestLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [packageDraft.components, packageDraft.apiVersion]);

  const handleLoadOrgComponents = async () => {
    if (!pickerOrgId || !pickerType) return;
    setOrgLoading(true);
    setNotice(null);
    setOrgSelectedNames([]);
    setPickerPage(1);
    try {
      const res = await metadataService.getMetadataComponents(
        pickerOrgId,
        pickerType,
        { refresh: false }
      );
      setOrgComponents(res.data?.components || []);
    } catch (err) {
      setOrgComponents([]);
      setNotice({
        type: 'error',
        text: err.message || 'Failed to load organization metadata.',
      });
    } finally {
      setOrgLoading(false);
    }
  };

  const packageComponentKeySet = useMemo(
    () =>
      new Set(
        packageDraft.components.map(
          (c) => `${c.metadataType}::${String(c.fullName || '').toLowerCase()}`
        )
      ),
    [packageDraft.components]
  );

  // Exclude components already in Package Contents from the add picker
  const availableOrgComponents = useMemo(
    () =>
      orgComponents.filter(
        (c) =>
          !packageComponentKeySet.has(
            `${pickerType}::${String(c.fullName || '').toLowerCase()}`
          )
      ),
    [orgComponents, packageComponentKeySet, pickerType]
  );

  const alreadyInPackageCount = orgComponents.length - availableOrgComponents.length;

  useEffect(() => {
    setOrgSelectedNames((prev) =>
      prev.filter(
        (name) =>
          !packageComponentKeySet.has(
            `${pickerType}::${String(name || '').toLowerCase()}`
          )
      )
    );
  }, [packageComponentKeySet, pickerType]);

  const filteredOrgComponents = useMemo(() => {
    const q = pickerSearch.trim().toLowerCase();
    if (!q) return availableOrgComponents;
    return availableOrgComponents.filter((c) =>
      c.fullName.toLowerCase().includes(q)
    );
  }, [availableOrgComponents, pickerSearch]);

  const PICKER_PAGE_SIZE = 100;
  const pickerTotalPages = Math.max(
    1,
    Math.ceil(filteredOrgComponents.length / PICKER_PAGE_SIZE)
  );
  const safePickerPage = Math.min(pickerPage, pickerTotalPages);
  const visiblePickerComponents = useMemo(() => {
    const start = (safePickerPage - 1) * PICKER_PAGE_SIZE;
    return filteredOrgComponents.slice(start, start + PICKER_PAGE_SIZE);
  }, [filteredOrgComponents, safePickerPage]);

  const orgSelectedSet = useMemo(
    () => new Set(orgSelectedNames),
    [orgSelectedNames]
  );

  const handleAddSelectedFromOrg = (addAllVisible = false) => {
    const targetNames = addAllVisible
      ? filteredOrgComponents.map((c) => c.fullName)
      : orgSelectedNames;

    if (targetNames.length === 0) return;

    const { addedCount, skippedDuplicates } = addPackageComponents(
      targetNames.map((fullName) => ({
        metadataType: pickerType,
        fullName,
        sourceOrigin: 'Organization Inventory',
      })),
      { sourceOrgId: pickerOrgId }
    );

    setOrgSelectedNames([]);
    setNotice({
      type: 'info',
      text: `Added ${addedCount} ${pickerType} component${
        addedCount === 1 ? '' : 's'
      }${
        skippedDuplicates > 0
          ? ` (${skippedDuplicates} duplicate${
              skippedDuplicates === 1 ? '' : 's'
            } prevented)`
          : ''
      }.`,
    });
  };

  const handleImportFromComparison = async () => {
    if (!selectedComparisonId) return;
    const changeTypes = [];
    if (importAdded) changeTypes.push('Added');
    if (importModified) changeTypes.push('Modified');
    if (changeTypes.length === 0) {
      setNotice({
        type: 'error',
        text: 'Select Added and/or Modified to import components from comparison.',
      });
      return;
    }

    setComparisonLoading(true);
    setNotice(null);
    try {
      const res = await packageService.buildFromComparison({
        comparisonId: selectedComparisonId,
        changeTypes,
        apiVersion: packageDraft.apiVersion,
      });

      const imported = res.data?.components || [];
      const { addedCount, skippedDuplicates } = addPackageComponents(
        imported.map((c) => ({
          metadataType: c.metadataType,
          fullName: c.fullName,
          sourceOrigin: 'Org Comparison',
        })),
        {
          sourceOrgId: res.data?.sourceOrg?.id,
          targetOrgId: res.data?.targetOrg?.id,
        }
      );

      setNotice({
        type: 'info',
        text: `Imported ${addedCount} component${
          addedCount === 1 ? '' : 's'
        } from comparison${
          skippedDuplicates > 0
            ? ` (${skippedDuplicates} duplicate${
                skippedDuplicates === 1 ? '' : 's'
              } prevented)`
            : ''
        }.`,
      });
    } catch (err) {
      setNotice({
        type: 'error',
        text: err.message || 'Failed to import components from comparison.',
      });
    } finally {
      setComparisonLoading(false);
    }
  };

  const handleManualAdd = (e) => {
    e.preventDefault();
    const names = manualInput
      .split(/[\n,]+/)
      .map((s) => s.trim())
      .filter(Boolean);

    if (names.length === 0) {
      setNotice({
        type: 'error',
        text: 'Enter at least one component API name.',
      });
      return;
    }

    const { addedCount, skippedDuplicates } = addPackageComponents(
      names.map((fullName) => ({
        metadataType: manualType,
        fullName,
        sourceOrigin: 'Manual Entry',
      }))
    );

    setManualInput('');
    setNotice({
      type: 'info',
      text: `Added ${addedCount} ${manualType} component${
        addedCount === 1 ? '' : 's'
      }${
        skippedDuplicates > 0
          ? ` (${skippedDuplicates} duplicate${
              skippedDuplicates === 1 ? '' : 's'
            } prevented)`
          : ''
      }.`,
    });
  };

  const handleValidateStructure = async () => {
    if (packageDraft.components.length === 0) return;
    setIsValidating(true);
    setNotice(null);
    try {
      const res = await packageService.validatePackage({
        apiVersion: packageDraft.apiVersion,
        sourceOrgId: packageDraft.sourceOrgId || null,
        targetOrgId: packageDraft.targetOrgId || null,
        components: packageDraft.components.map((c) => ({
          metadataType: c.metadataType,
          fullName: c.fullName,
        })),
      });
      const v = res.data;
      setNotice({
        type: v.valid ? 'success' : 'error',
        text: v.valid
          ? `Package structure valid: ${v.totalComponents} component(s) across ${v.typesSummary.length} metadata type(s) (API v${v.apiVersion}).`
          : v.issues.join(' '),
      });
    } catch (err) {
      setNotice({
        type: 'error',
        text: err.message || 'Package structure validation failed.',
      });
    } finally {
      setIsValidating(false);
    }
  };

  const handleImportedXml = (imported) => {
    setPackageApiVersion(imported.apiVersion);
    const { addedCount, skippedDuplicates } = addPackageComponents(
      (imported.components || []).map((c) => ({
        metadataType: c.metadataType,
        fullName: c.fullName,
        sourceOrigin: 'Imported package.xml',
      })),
      {
        name: imported.name || undefined,
      }
    );
    setNotice({
      type: 'success',
      text: `Imported ${addedCount} component(s) from package.xml (API v${imported.apiVersion})${
        skippedDuplicates > 0
          ? `, ${skippedDuplicates} duplicate(s) skipped`
          : ''
      }.`,
    });
  };

  const filteredPackageComponents = useMemo(() => {
    const q = packageSearch.trim().toLowerCase();
    if (!q) return packageDraft.components;
    return packageDraft.components.filter(
      (c) =>
        c.fullName.toLowerCase().includes(q) ||
        c.metadataType.toLowerCase().includes(q)
    );
  }, [packageDraft.components, packageSearch]);

  const countsByType = useMemo(() => {
    const map = new Map();
    for (const c of packageDraft.components) {
      map.set(c.metadataType, (map.get(c.metadataType) || 0) + 1);
    }
    return Array.from(map.entries()).sort((a, b) => a[0].localeCompare(b[0]));
  }, [packageDraft.components]);

  const handleCopyXml = async () => {
    if (!manifestData?.packageXml) return;
    try {
      await navigator.clipboard.writeText(manifestData.packageXml);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard restricted
    }
  };

  const handleDownloadXml = () => {
    if (!manifestData?.packageXml) return;
    const blob = new Blob([manifestData.packageXml], {
      type: 'application/xml;charset=utf-8',
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'package.xml';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const orgOptions = useMemo(
    () =>
      organizations.map((o) => ({
        value: o.id,
        label: `${o.name} (${o.alias})`,
      })),
    [organizations]
  );

  return (
    <div>
      <PageHeader
        title="Package Builder"
        description="Assemble, version, validate, import, and export Salesforce deployment packages."
        badge={
          packageDraft.packageId
            ? `${packageDraft.name} • v${packageDraft.currentVersion}`
            : packageDraft.name
              ? `${packageDraft.name} • ${packageDraft.components.length} ${packageDraft.components.length === 1 ? 'Component' : 'Components'}`
              : `${packageDraft.components.length} ${packageDraft.components.length === 1 ? 'Component' : 'Components'}`
        }
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setSavedModalOpen(true)}
              className="stitch-btn-secondary"
            >
              <FolderOpen className="h-4 w-4 text-[#434655]" aria-hidden="true" />
              Saved Packages
            </button>
            <button
              type="button"
              onClick={() => setImportModalOpen(true)}
              className="stitch-btn-secondary"
            >
              <FileInput className="h-4 w-4 text-[#434655]" aria-hidden="true" />
              Import XML
            </button>
            {packageDraft.packageId && (
              <button
                type="button"
                onClick={() => setVersionsModalOpen(true)}
                className="stitch-btn-secondary"
              >
                <History className="h-4 w-4 text-[#434655]" aria-hidden="true" />
                Versions (v{packageDraft.currentVersion})
              </button>
            )}
            {packageDraft.components.length > 0 && (
              <>
                <button
                  type="button"
                  onClick={() => navigate('/dependency-analysis')}
                  className="stitch-btn-secondary"
                >
                  <Network className="h-4 w-4 text-[#004AC6]" aria-hidden="true" />
                  Analyze Dependencies
                </button>
                <button
                  type="button"
                  onClick={handleValidateStructure}
                  disabled={isValidating}
                  className="stitch-btn-secondary"
                >
                  <ShieldCheck className="h-4 w-4 text-[#0F766E]" aria-hidden="true" />
                  {isValidating ? 'Validating...' : 'Validate'}
                </button>
                <button
                  type="button"
                  onClick={() => setSaveModalOpen(true)}
                  className="stitch-btn-secondary border-[#2563EB]/35 bg-[#DBE1FF]/35 text-[#004AC6]"
                >
                  <Save className="h-4 w-4" aria-hidden="true" />
                  {packageDraft.packageId
                    ? `Save v${(packageDraft.currentVersion || 1) + 1}`
                    : 'Save Package'}
                </button>
              </>
            )}
            <button
              type="button"
              onClick={handleDownloadXml}
              disabled={!manifestData?.packageXml}
              className="stitch-btn-primary"
            >
              <Download className="h-4 w-4" aria-hidden="true" />
              Download package.xml
            </button>
          </div>
        }
      />

      {notice && (
        <div
          role={notice.type === 'error' ? 'alert' : 'status'}
          className={`mb-4 flex items-center justify-between gap-3 rounded border px-3.5 py-2 text-xs ${
            notice.type === 'error'
              ? 'border-red-200 bg-red-50 text-red-800'
              : notice.type === 'success'
                ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                : 'border-blue-200 bg-blue-50 text-slate-800'
          }`}
        >
          <div className="flex items-center gap-2">
            {notice.type === 'error' && (
              <AlertCircle className="h-4 w-4 shrink-0 text-red-600" aria-hidden="true" />
            )}
            {notice.type === 'success' && (
              <Check className="h-4 w-4 shrink-0 text-emerald-600" aria-hidden="true" />
            )}
            <span>{notice.text}</span>
          </div>
          <button
            type="button"
            onClick={() => setNotice(null)}
            className="font-medium hover:underline"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Org Associations & Active Draft Bar */}
      <div className="stitch-glass-panel mb-5 grid grid-cols-1 gap-3 p-5 md:grid-cols-12 md:items-end">
        <div className="md:col-span-4">
          <FilterDropdown
            id="pkg-assoc-source"
            label="Source Organization Association"
            value={packageDraft.sourceOrgId}
            onChange={(val) => setPackageAssociations({ sourceOrgId: val })}
            placeholder="Unassigned"
            options={orgOptions}
          />
        </div>
        <div className="md:col-span-4">
          <FilterDropdown
            id="pkg-assoc-target"
            label="Target Organization Association"
            value={packageDraft.targetOrgId}
            onChange={(val) => setPackageAssociations({ targetOrgId: val })}
            placeholder="Unassigned"
            options={orgOptions}
          />
        </div>
        <div className="md:col-span-2">
          <FilterDropdown
            id="package-api-version"
            label="API Version"
            value={packageDraft.apiVersion}
            onChange={setPackageApiVersion}
            options={apiVersionOptions.map((v) => ({
              value: v,
              label: `v${v}`,
            }))}
          />
        </div>
        <div className="flex items-center justify-end gap-2 md:col-span-2">
          {packageDraft.packageId && (
            <button
              type="button"
              onClick={resetPackageDraft}
              className="stitch-btn-secondary"
            >
              New Draft
            </button>
          )}
          {packageDraft.components.length > 0 && (
            <button
              type="button"
              onClick={clearPackageDraft}
              className="stitch-btn-secondary"
            >
              <Trash2 className="h-3.5 w-3.5 text-[#434655]" aria-hidden="true" />
              Clear
            </button>
          )}
        </div>
      </div>

      {/* Component Sourcing Panel */}
      <div className="stitch-glass-card mb-5 overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#C3C6D7]/50 bg-[#F3F3FE]/80 px-4 py-3">
          <div className="flex items-center gap-2" role="tablist" aria-label="Component source">
            <button
              type="button"
              role="tab"
              aria-selected={sourceTab === 'org'}
              onClick={() => setSourceTab('org')}
              className={`inline-flex items-center gap-1.5 rounded-[10px] px-3.5 py-2 text-xs font-semibold transition-all ${
                sourceTab === 'org'
                  ? 'bg-[#004AC6] text-white shadow-md shadow-[#2563EB]/25'
                  : 'border border-[#C3C6D7]/70 bg-white/85 text-[#434655] hover:bg-white'
              }`}
            >
              <Layers className="h-3.5 w-3.5" aria-hidden="true" />
              By Metadata Type
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={sourceTab === 'comparison'}
              onClick={() => setSourceTab('comparison')}
              className={`inline-flex items-center gap-1.5 rounded-[10px] px-3.5 py-2 text-xs font-semibold transition-all ${
                sourceTab === 'comparison'
                  ? 'bg-[#004AC6] text-white shadow-md shadow-[#2563EB]/25'
                  : 'border border-[#C3C6D7]/70 bg-white/85 text-[#434655] hover:bg-white'
              }`}
            >
              <GitCompareArrows className="h-3.5 w-3.5" aria-hidden="true" />
              From Comparison
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={sourceTab === 'manual'}
              onClick={() => setSourceTab('manual')}
              className={`inline-flex items-center gap-1.5 rounded-[10px] px-3.5 py-2 text-xs font-semibold transition-all ${
                sourceTab === 'manual'
                  ? 'bg-[#004AC6] text-white shadow-md shadow-[#2563EB]/25'
                  : 'border border-[#C3C6D7]/70 bg-white/85 text-[#434655] hover:bg-white'
              }`}
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              Manual Entry
            </button>
          </div>
        </div>

        <div className="p-4">
          {sourceTab === 'org' && (
            <div className="space-y-3">
              <div className="grid grid-cols-1 gap-3 md:grid-cols-12 md:items-end">
                <div className="md:col-span-4">
                  <FilterDropdown
                    id="pkg-org-select"
                    label="Connected Organization"
                    value={pickerOrgId}
                    onChange={setPickerOrgId}
                    placeholder={
                      connectedOrgs.length === 0
                        ? 'No connected organizations'
                        : undefined
                    }
                    options={connectedOrgs.map((o) => ({
                      value: o.id,
                      label: `${o.name} (${o.alias})`,
                    }))}
                  />
                </div>
                <div className="md:col-span-3">
                  <CategorizedMetadataSelect
                    id="pkg-type-select"
                    label="Metadata Type"
                    value={pickerType}
                    onChange={setPickerType}
                    types={effectiveCatalogTypes}
                  />
                </div>
                <div className="md:col-span-3">
                  <label
                    htmlFor="pkg-org-search"
                    className="mb-1 block text-xs font-medium text-slate-600"
                  >
                    Filter Loaded Components
                  </label>
                  <SearchInput
                    id="pkg-org-search"
                    value={pickerSearch}
                    onChange={(val) => {
                      setPickerSearch(val);
                      setPickerPage(1);
                    }}
                    placeholder="Filter by API name..."
                    ariaLabel="Filter loaded components"
                  />
                </div>
                <div className="md:col-span-2">
                  <button
                    type="button"
                    onClick={handleLoadOrgComponents}
                    disabled={!pickerOrgId || orgLoading}
                    className="stitch-btn-primary w-full"
                  >
                    {orgLoading ? 'Loading...' : 'Load Components'}
                  </button>
                </div>
              </div>

              {orgComponents.length > 0 && availableOrgComponents.length === 0 && (
                <div className="rounded border border-[#E2E8F0] bg-slate-50 px-3 py-3 text-xs text-slate-600">
                  All {orgComponents.length} loaded {pickerType} component(s) are already in Package Contents.
                </div>
              )}

              {filteredOrgComponents.length > 0 && (
                <div className="rounded border border-[#E2E8F0]">
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E2E8F0] bg-slate-50 px-3 py-2 text-xs">
                    <span className="text-slate-600">
                      <strong className="text-slate-900">
                        {filteredOrgComponents.length}
                      </strong>{' '}
                      {pickerType} component(s) available
                      {alreadyInPackageCount > 0
                        ? ` (${alreadyInPackageCount} already in package hidden)`
                        : ''}
                    </span>
                    <div className="flex items-center gap-2">
                      {orgSelectedNames.length > 0 && (
                        <button
                          type="button"
                          onClick={() => handleAddSelectedFromOrg(false)}
                          className="rounded bg-[#2563EB] px-2.5 py-1 text-xs font-medium text-white hover:bg-[#1D4ED8]"
                        >
                          Add Selected ({orgSelectedNames.length})
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => handleAddSelectedFromOrg(true)}
                        className="rounded border border-[#E2E8F0] bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                      >
                        Add All ({filteredOrgComponents.length})
                      </button>
                    </div>
                  </div>
                  <div className="max-h-56 divide-y divide-[#E2E8F0] overflow-y-auto">
                    {visiblePickerComponents.map((comp) => {
                      const checked = orgSelectedSet.has(comp.fullName);
                      return (
                        <label
                          key={comp.id}
                          className="flex cursor-pointer items-center justify-between px-3 py-1.5 text-xs hover:bg-slate-50"
                        >
                          <span className="flex items-center gap-2 font-mono text-slate-800">
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() =>
                                setOrgSelectedNames((prev) =>
                                  checked
                                    ? prev.filter((n) => n !== comp.fullName)
                                    : [...prev, comp.fullName]
                                )
                              }
                              className="h-3.5 w-3.5 rounded border-slate-300 text-[#2563EB]"
                            />
                            {comp.fullName}
                          </span>
                          <span className="text-[11px] text-slate-500">
                            {comp.apiVersion ? `v${comp.apiVersion}` : comp.status}
                          </span>
                        </label>
                      );
                    })}
                  </div>
                  {filteredOrgComponents.length > PICKER_PAGE_SIZE && (
                    <div className="flex items-center justify-between border-t border-[#E2E8F0] bg-slate-50 px-3 py-1.5 text-[11px] text-slate-600">
                      <span>
                        Showing {(safePickerPage - 1) * PICKER_PAGE_SIZE + 1}–
                        {Math.min(
                          safePickerPage * PICKER_PAGE_SIZE,
                          filteredOrgComponents.length
                        )}{' '}
                        of {filteredOrgComponents.length}
                      </span>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          disabled={safePickerPage <= 1}
                          onClick={() => setPickerPage((p) => Math.max(1, p - 1))}
                          className="rounded border border-[#E2E8F0] bg-white px-2 py-0.5 hover:bg-slate-50 disabled:opacity-45"
                        >
                          Prev
                        </button>
                        <span>
                          {safePickerPage}/{pickerTotalPages}
                        </span>
                        <button
                          type="button"
                          disabled={safePickerPage >= pickerTotalPages}
                          onClick={() =>
                            setPickerPage((p) => Math.min(pickerTotalPages, p + 1))
                          }
                          className="rounded border border-[#E2E8F0] bg-white px-2 py-0.5 hover:bg-slate-50 disabled:opacity-45"
                        >
                          Next
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {sourceTab === 'comparison' && (
            <div className="grid grid-cols-1 gap-3 md:grid-cols-12 md:items-end">
              <div className="md:col-span-5">
                <FilterDropdown
                  id="pkg-comparison-select"
                  label="Saved Comparison Run"
                  value={selectedComparisonId}
                  onChange={setSelectedComparisonId}
                  placeholder={
                    savedComparisons.length === 0
                      ? 'No saved comparison runs'
                      : undefined
                  }
                  options={savedComparisons.map((run) => ({
                    value: run.comparisonId,
                    label: `${run.sourceOrg.name} → ${run.targetOrg.name} (+${run.summary.added} / ~${run.summary.modified})`,
                  }))}
                />
              </div>

              <div className="flex items-center gap-4 pb-1.5 md:col-span-4">
                <label className="inline-flex cursor-pointer items-center gap-1.5 text-xs text-slate-700">
                  <input
                    type="checkbox"
                    checked={importAdded}
                    onChange={(e) => setImportAdded(e.target.checked)}
                    className="h-3.5 w-3.5 rounded border-slate-300 text-[#2563EB]"
                  />
                  <span>Added</span>
                </label>
                <label className="inline-flex cursor-pointer items-center gap-1.5 text-xs text-slate-700">
                  <input
                    type="checkbox"
                    checked={importModified}
                    onChange={(e) => setImportModified(e.target.checked)}
                    className="h-3.5 w-3.5 rounded border-slate-300 text-[#2563EB]"
                  />
                  <span>Modified</span>
                </label>
              </div>

              <div className="md:col-span-3">
                <button
                  type="button"
                  onClick={handleImportFromComparison}
                  disabled={!selectedComparisonId || comparisonLoading}
                  className="stitch-btn-primary w-full"
                >
                  {comparisonLoading ? 'Importing...' : 'Import from Comparison'}
                </button>
              </div>
            </div>
          )}

          {sourceTab === 'manual' && (
            <form onSubmit={handleManualAdd} className="grid grid-cols-1 gap-3 md:grid-cols-12 md:items-end">
              <div className="md:col-span-3">
                <CategorizedMetadataSelect
                  id="pkg-manual-type"
                  label="Metadata Type"
                  value={manualType}
                  onChange={setManualType}
                  types={effectiveCatalogTypes}
                />
              </div>
              <div className="md:col-span-7">
                <label
                  htmlFor="pkg-manual-names"
                  className="mb-1 block text-xs font-medium text-slate-600"
                >
                  Component API Names (comma or newline separated)
                </label>
                <input
                  id="pkg-manual-names"
                  type="text"
                  value={manualInput}
                  onChange={(e) => setManualInput(e.target.value)}
                  placeholder="e.g. AccountController, BillingService"
                  className="h-8.5 w-full rounded border border-[#E2E8F0] px-3 font-mono text-xs text-slate-800 placeholder:text-slate-400 focus:border-[#2563EB] focus:ring-1 focus:ring-[#2563EB] focus:outline-none"
                />
              </div>
              <div className="md:col-span-2">
                <button
                  type="submit"
                  className="stitch-btn-primary w-full"
                >
                  <Plus className="h-4 w-4" aria-hidden="true" />
                  Add Components
                </button>
              </div>
            </form>
          )}
        </div>
      </div>

      {/* Main Two-Column Package Workspace */}
      {packageDraft.components.length === 0 ? (
        <EmptyState
          icon={PackagePlus}
          title="Deployment package is empty"
          description="Add components by metadata type, import differences from a saved org comparison, import an existing package.xml, or load a saved package."
        />
      ) : (
        <>
          {Array.isArray(manifestData?.warnings) && manifestData.warnings.length > 0 && (
            <div
              role="status"
              className="mb-4 flex items-start gap-2 rounded border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900"
            >
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" aria-hidden="true" />
              <div className="space-y-1">
                {manifestData.warnings.map((w, idx) => (
                  <p key={idx}>{w}</p>
                ))}
              </div>
            </div>
          )}
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
          {/* Package Contents */}
          <section className="stitch-glass-card flex flex-col overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#C3C6D7]/50 bg-[#F3F3FE]/80 px-4 py-3">
              <div>
                <h2 className="text-sm font-semibold text-slate-900">
                  Package Contents ({packageDraft.components.length})
                </h2>
                <div className="mt-1 flex flex-wrap gap-1.5">
                  {countsByType.map(([type, count]) => (
                    <span
                      key={type}
                      className="rounded border border-[#E2E8F0] bg-white px-2 py-0.5 text-[11px] text-slate-700"
                    >
                      {type}: <strong>{count}</strong>
                    </span>
                  ))}
                </div>
              </div>
              <SearchInput
                value={packageSearch}
                onChange={setPackageSearch}
                placeholder="Filter package..."
                ariaLabel="Filter package components"
                className="w-44"
              />
            </div>

            <div className="max-h-[440px] divide-y divide-[#E2E8F0] overflow-y-auto">
              {filteredPackageComponents.map((comp) => (
                <div
                  key={`${comp.metadataType}::${comp.fullName}`}
                  className="flex items-center justify-between gap-2 px-4 py-2 text-xs hover:bg-slate-50"
                >
                  <div className="min-w-0">
                    <div className="truncate font-mono font-medium text-slate-900">
                      {comp.fullName}
                    </div>
                    <div className="text-[11px] text-slate-500">
                      {comp.metadataType}
                      {comp.sourceOrigin ? ` • ${comp.sourceOrigin}` : ''}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      removePackageComponent(comp.metadataType, comp.fullName)
                    }
                    aria-label={`Remove ${comp.fullName}`}
                    className="rounded border border-[#E2E8F0] bg-white p-1 text-slate-500 hover:border-red-200 hover:bg-red-50 hover:text-red-600"
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                </div>
              ))}
            </div>
          </section>

          {/* package.xml Manifest Preview */}
          <section className="stitch-glass-card flex flex-col overflow-hidden">
            <div className="flex items-center justify-between gap-2 border-b border-[#C3C6D7]/50 bg-[#F3F3FE]/80 px-4 py-3">
              <div className="flex items-center gap-2">
                <FileCode2 className="h-4 w-4 text-slate-500" aria-hidden="true" />
                <span className="font-mono text-xs font-semibold text-slate-800">
                  package.xml
                </span>
                <span className="text-[11px] text-slate-500">
                  API v{packageDraft.apiVersion}
                </span>
              </div>

              <button
                type="button"
                onClick={handleCopyXml}
                disabled={!manifestData?.packageXml}
                className="inline-flex h-7 items-center gap-1 rounded border border-[#E2E8F0] bg-white px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
              >
                {copied ? (
                  <>
                    <Check className="h-3.5 w-3.5 text-emerald-600" aria-hidden="true" />
                    Copied
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5 text-slate-500" aria-hidden="true" />
                    Copy XML
                  </>
                )}
              </button>
            </div>

            {manifestLoading ? (
              <div className="flex items-center justify-center py-16 text-xs text-slate-600">
                <Loader2
                  className="mr-2 h-4 w-4 animate-spin text-[#2563EB]"
                  aria-hidden="true"
                />
                Generating package.xml manifest...
              </div>
            ) : manifestData?.packageXml ? (
              <XmlPreviewCode xml={manifestData.packageXml} />
            ) : null}
          </section>
          </div>
        </>
      )}

      {/* DS-008 Modals */}
      <SavedPackagesModal
        isOpen={savedModalOpen}
        onClose={() => setSavedModalOpen(false)}
        onLoadPackage={(pkg) => {
          loadSavedPackage(pkg);
          setNotice({
            type: 'info',
            text: `Loaded saved package "${pkg.name}" (v${pkg.currentVersion}).`,
          });
        }}
        onOpenHistory={(pkg) => {
          setSavedModalOpen(false);
          setHistoryTarget({
            packageId: pkg.packageId,
            name: pkg.name,
            currentVersion: pkg.currentVersion,
          });
          setVersionsModalOpen(true);
        }}
      />

      <SavePackageModal
        isOpen={saveModalOpen}
        onClose={() => setSaveModalOpen(false)}
        packageDraft={packageDraft}
        organizations={organizations}
        onSaved={(savedPkg, wasUpdate) => {
          loadSavedPackage(savedPkg);
          setNotice({
            type: savedPkg.unchanged ? 'info' : 'success',
            text: savedPkg.unchanged
              ? `No changes detected — "${savedPkg.name}" remains at v${savedPkg.currentVersion}.`
              : wasUpdate
                ? `Saved "${savedPkg.name}" as v${savedPkg.currentVersion}.`
                : `Created package "${savedPkg.name}" (v1).`,
          });
        }}
      />

      <PackageVersionHistoryModal
        isOpen={versionsModalOpen}
        onClose={() => {
          setVersionsModalOpen(false);
          setHistoryTarget(null);
        }}
        packageId={historyTarget?.packageId || packageDraft.packageId}
        packageName={historyTarget?.name || packageDraft.name}
        currentVersion={historyTarget?.currentVersion || packageDraft.currentVersion}
        onRestored={(restoredPkg, fromVersion) => {
          loadSavedPackage(restoredPkg);
          setNotice({
            type: 'success',
            text: `Restored v${fromVersion} as new version v${restoredPkg.currentVersion}.`,
          });
        }}
      />

      <ImportPackageXmlModal
        isOpen={importModalOpen}
        onClose={() => setImportModalOpen(false)}
        onImported={handleImportedXml}
      />
    </div>
  );
}
