import { useEffect, useMemo, useState } from 'react';
import { Download, FolderOpen, History, Loader2, Trash2 } from 'lucide-react';
import packageService from '../../services/packageService';
import Modal from '../common/Modal';
import StatusBadge from '../common/StatusBadge';
import SearchInput from '../common/SearchInput';

function formatShortDate(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toISOString().slice(0, 16).replace('T', ' ');
}

export default function SavedPackagesModal({
  isOpen,
  onClose,
  onLoadPackage,
  onOpenHistory,
}) {
  const [packages, setPackages] = useState([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState('');

  const fetchList = async () => {
    setIsLoading(true);
    setError('');
    try {
      const res = await packageService.listPackages({ limit: 50 });
      setPackages(res.data || []);
    } catch (err) {
      setError(err.message || 'Failed to load saved packages.');
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    if (isOpen) {
      fetchList();
    }
  }, [isOpen]);

  const handleLoad = async (packageId) => {
    setError('');
    try {
      const res = await packageService.getPackage(packageId);
      onLoadPackage(res.data);
      onClose();
    } catch (err) {
      setError(err.message || 'Failed to load package details.');
    }
  };

  const handleExport = async (pkg, format) => {
    try {
      const blob = await packageService.exportPackage(pkg.packageId, { format });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      const slug = pkg.name.toLowerCase().replace(/[^a-z0-9_-]+/g, '-');
      link.download = `${slug}-v${pkg.currentVersion}.${format}`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);
    } catch (err) {
      setError(err.message || 'Failed to export package.');
    }
  };

  const handleDelete = async (packageId) => {
    try {
      await packageService.deletePackage(packageId);
      setPackages((prev) => prev.filter((p) => p.packageId !== packageId));
    } catch (err) {
      setError(err.message || 'Failed to delete package.');
    }
  };

  const filteredPackages = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return packages;
    return packages.filter(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        (p.description && p.description.toLowerCase().includes(q)) ||
        (p.sourceOrg?.name && p.sourceOrg.name.toLowerCase().includes(q)) ||
        (p.targetOrg?.name && p.targetOrg.name.toLowerCase().includes(q))
    );
  }, [packages, searchQuery]);

  if (!isOpen) return null;

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title="Saved Deployment Packages"
      subtitle="Load, export, or manage versioned metadata packages."
      maxWidth="max-w-4xl"
      footer={
        <button
          type="button"
          onClick={onClose}
          className="h-8.5 rounded border border-[#E2E8F0] bg-white px-3.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
        >
          Close
        </button>
      }
    >
      {isLoading ? (
        <div className="flex items-center justify-center py-8 text-xs text-slate-600">
          <Loader2
            className="mr-2 h-4 w-4 animate-spin text-[#2563EB]"
            aria-hidden="true"
          />
          Loading saved packages...
        </div>
      ) : error ? (
        <div className="rounded border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800">
          {error}
        </div>
      ) : packages.length === 0 ? (
        <div className="flex flex-col items-center justify-center py-8 text-center text-xs text-slate-500">
          <FolderOpen className="mb-2 h-6 w-6 text-slate-400" aria-hidden="true" />
          No saved packages yet. Build a package and click Save Package to store it.
        </div>
      ) : (
        <div className="space-y-3">
          <SearchInput
            value={searchQuery}
            onChange={setSearchQuery}
            placeholder="Filter saved packages by name, description, or org..."
            ariaLabel="Filter saved packages"
          />
          <div className="max-h-80 overflow-auto rounded border border-[#E2E8F0]">
            <table className="min-w-full border-collapse text-left text-xs">
              <thead className="sticky top-0 border-b border-[#E2E8F0] bg-slate-50 text-[11px] font-semibold uppercase text-slate-600">
                <tr>
                  <th className="px-3 py-2">Package Name</th>
                  <th className="px-3 py-2">Version</th>
                  <th className="px-3 py-2">Org Pipeline</th>
                  <th className="px-3 py-2 text-right">Items</th>
                  <th className="px-3 py-2">Updated</th>
                  <th className="px-3 py-2 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0] bg-white">
                {filteredPackages.map((pkg) => (
                <tr key={pkg.packageId}>
                  <td className="px-3 py-2">
                    <div className="font-medium text-slate-900">{pkg.name}</div>
                    {pkg.description && (
                      <div className="max-w-[220px] truncate text-[11px] text-slate-500">
                        {pkg.description}
                      </div>
                    )}
                  </td>
                  <td className="px-3 py-2">
                    <StatusBadge status={`v${pkg.currentVersion}`} />
                    <span className="ml-1.5 text-[11px] text-slate-500">
                      API {pkg.apiVersion}
                    </span>
                  </td>
                  <td className="px-3 py-2 text-slate-600">
                    {pkg.sourceOrg || pkg.targetOrg
                      ? `${pkg.sourceOrg?.alias || '—'} → ${pkg.targetOrg?.alias || '—'}`
                      : 'Unassigned'}
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums font-medium text-slate-800">
                    {pkg.componentCount}
                  </td>
                  <td className="px-3 py-2 whitespace-nowrap tabular-nums text-slate-500">
                    {formatShortDate(pkg.updatedAt)}
                  </td>
                  <td className="px-3 py-2 text-right">
                    <div className="flex items-center justify-end gap-1.5">
                      <button
                        type="button"
                        onClick={() => handleLoad(pkg.packageId)}
                        className="rounded border border-[#E2E8F0] bg-white px-2 py-1 text-[11px] font-medium text-[#2563EB] hover:bg-blue-50"
                      >
                        Load / Edit
                      </button>
                      {onOpenHistory && (
                        <button
                          type="button"
                          onClick={() => onOpenHistory(pkg)}
                          title="Inspect version history"
                          className="inline-flex items-center gap-1 rounded border border-[#E2E8F0] bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                        >
                          <History className="h-3 w-3" aria-hidden="true" />
                          History
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => handleExport(pkg, 'xml')}
                        title="Export package.xml"
                        className="inline-flex items-center gap-1 rounded border border-[#E2E8F0] bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                      >
                        <Download className="h-3 w-3" aria-hidden="true" />
                        XML
                      </button>
                      <button
                        type="button"
                        onClick={() => handleExport(pkg, 'json')}
                        title="Export JSON bundle"
                        className="rounded border border-[#E2E8F0] bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                      >
                        JSON
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDelete(pkg.packageId)}
                        aria-label={`Delete ${pkg.name}`}
                        className="rounded border border-[#E2E8F0] bg-white p-1 text-slate-500 hover:border-red-200 hover:bg-red-50 hover:text-red-600"
                      >
                        <Trash2 className="h-3 w-3" aria-hidden="true" />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          </div>
        </div>
      )}
    </Modal>
  );
}
