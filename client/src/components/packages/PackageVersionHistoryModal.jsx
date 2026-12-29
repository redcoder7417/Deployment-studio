import { useEffect, useState } from 'react';
import {
  Download,
  Eye,
  History,
  Loader2,
  Minus,
  Plus,
  RotateCcw,
} from 'lucide-react';
import packageService from '../../services/packageService';
import Modal from '../common/Modal';
import StatusBadge from '../common/StatusBadge';

function formatShortDate(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toISOString().slice(0, 16).replace('T', ' ');
}

export default function PackageVersionHistoryModal({
  isOpen,
  onClose,
  packageId,
  packageName,
  currentVersion,
  onRestored,
}) {
  const [versions, setVersions] = useState([]);
  const [isLoading, setIsLoading] = useState(false);
  const [restoringVersion, setRestoringVersion] = useState(null);
  const [inspectVersion, setInspectVersion] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!isOpen || !packageId) return;
    let cancelled = false;
    setIsLoading(true);
    setError('');
    setInspectVersion(null);

    packageService
      .listVersions(packageId)
      .then((res) => {
        if (!cancelled) {
          const list = res.data || [];
          setVersions(list);
          if (list.length > 0) setInspectVersion(list[0]);
        }
      })
      .catch((err) => {
        if (!cancelled) setError(err.message || 'Failed to load package versions.');
      })
      .finally(() => {
        if (!cancelled) setIsLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [isOpen, packageId]);

  const handleRestore = async (versionNumber) => {
    setRestoringVersion(versionNumber);
    setError('');
    try {
      const res = await packageService.restoreVersion(packageId, versionNumber);
      onRestored(res.data, versionNumber);
      onClose();
    } catch (err) {
      setError(err.message || 'Failed to restore package version.');
    } finally {
      setRestoringVersion(null);
    }
  };

  const handleExportXml = async (versionNumber) => {
    setError('');
    try {
      const blob = await packageService.exportPackage(packageId, {
        format: 'xml',
        version: versionNumber,
      });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      const slug = (packageName || 'package').toLowerCase().replace(/[^a-z0-9_-]+/g, '-');
      link.download = `${slug}-v${versionNumber}-package.xml`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);
    } catch (err) {
      setError(err.message || 'Failed to export version XML.');
    }
  };

  if (!isOpen) return null;

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title="Package Version History"
      subtitle={`${packageName || ''} • Current: v${currentVersion || 1}`}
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
          Loading package versions...
        </div>
      ) : error ? (
        <div className="rounded border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800">
          {error}
        </div>
      ) : versions.length === 0 ? (
        <div className="flex flex-col items-center justify-center py-8 text-center text-xs text-slate-500">
          <History className="mb-2 h-6 w-6 text-slate-400" aria-hidden="true" />
          No version snapshots found.
        </div>
      ) : (
        <div className="space-y-4">
          <div className="max-h-64 overflow-auto rounded border border-[#E2E8F0]">
            <table className="min-w-full border-collapse text-left text-xs">
              <thead className="sticky top-0 border-b border-[#E2E8F0] bg-slate-50 text-[11px] font-semibold uppercase text-slate-600">
                <tr>
                  <th className="px-3 py-2">Version</th>
                  <th className="px-3 py-2">API</th>
                  <th className="px-3 py-2 text-right">Items</th>
                  <th className="px-3 py-2">Delta vs Prev</th>
                  <th className="px-3 py-2">Change Note</th>
                  <th className="px-3 py-2">Created</th>
                  <th className="px-3 py-2 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0] bg-white">
                {versions.map((ver) => {
                  const isSelected =
                    inspectVersion?.versionNumber === ver.versionNumber;
                  const diff = ver.diff;
                  return (
                    <tr
                      key={ver.versionNumber}
                      className={isSelected ? 'bg-blue-50/40' : ''}
                    >
                      <td className="px-3 py-2">
                        <StatusBadge
                          status={
                            ver.versionNumber === currentVersion
                              ? `v${ver.versionNumber} (Current)`
                              : `v${ver.versionNumber}`
                          }
                        />
                      </td>
                      <td className="px-3 py-2 tabular-nums text-slate-600">
                        v{ver.apiVersion}
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums font-medium text-slate-800">
                        {ver.components?.length || 0}
                      </td>
                      <td className="px-3 py-2 whitespace-nowrap">
                        {diff ? (
                          diff.isInitial ? (
                            <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[11px] text-slate-600">
                              Initial ({diff.addedCount})
                            </span>
                          ) : (
                            <div className="inline-flex items-center gap-1.5">
                              {diff.addedCount > 0 && (
                                <span className="inline-flex items-center gap-0.5 rounded bg-emerald-50 px-1.5 py-0.5 text-[11px] font-medium text-emerald-700">
                                  <Plus className="h-3 w-3" />
                                  {diff.addedCount}
                                </span>
                              )}
                              {diff.removedCount > 0 && (
                                <span className="inline-flex items-center gap-0.5 rounded bg-red-50 px-1.5 py-0.5 text-[11px] font-medium text-red-700">
                                  <Minus className="h-3 w-3" />
                                  {diff.removedCount}
                                </span>
                              )}
                              {diff.addedCount === 0 && diff.removedCount === 0 && (
                                <span className="text-[11px] text-slate-400">
                                  No item diff
                                </span>
                              )}
                            </div>
                          )
                        ) : (
                          <span className="text-[11px] text-slate-400">—</span>
                        )}
                      </td>
                      <td className="px-3 py-2 text-slate-600">
                        {ver.changeNote || '—'}
                      </td>
                      <td className="px-3 py-2 whitespace-nowrap tabular-nums text-slate-500">
                        {formatShortDate(ver.createdAt)}
                      </td>
                      <td className="px-3 py-2 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => setInspectVersion(ver)}
                            className="inline-flex items-center gap-1 rounded border border-[#E2E8F0] bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                          >
                            <Eye className="h-3 w-3" aria-hidden="true" />
                            Inspect
                          </button>
                          <button
                            type="button"
                            onClick={() => handleExportXml(ver.versionNumber)}
                            title={`Export v${ver.versionNumber} package.xml`}
                            className="inline-flex items-center gap-1 rounded border border-[#E2E8F0] bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                          >
                            <Download className="h-3 w-3" aria-hidden="true" />
                            XML
                          </button>
                          {ver.versionNumber !== currentVersion && (
                            <button
                              type="button"
                              disabled={restoringVersion === ver.versionNumber}
                              onClick={() => handleRestore(ver.versionNumber)}
                              className="inline-flex items-center gap-1 rounded border border-[#E2E8F0] bg-white px-2 py-1 text-[11px] font-medium text-[#2563EB] hover:bg-blue-50 disabled:opacity-50"
                            >
                              <RotateCcw className="h-3 w-3" aria-hidden="true" />
                              {restoringVersion === ver.versionNumber
                                ? 'Restoring...'
                                : 'Restore'}
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {inspectVersion && (
            <div className="grid grid-cols-1 gap-3 rounded border border-[#E2E8F0] bg-slate-50/60 p-3.5 md:grid-cols-2">
              <div className="space-y-2 text-xs">
                <div className="font-semibold text-slate-800">
                  Version v{inspectVersion.versionNumber} Changes
                </div>
                {inspectVersion.diff?.addedComponents?.length > 0 && (
                  <div>
                    <div className="mb-1 text-[11px] font-medium text-emerald-700">
                      Added ({inspectVersion.diff.addedComponents.length})
                    </div>
                    <ul className="max-h-24 space-y-0.5 overflow-y-auto font-mono text-[11px] text-slate-700">
                      {inspectVersion.diff.addedComponents.map((c, i) => (
                        <li key={i}>
                          + {c.metadataType}: {c.fullName}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
                {inspectVersion.diff?.removedComponents?.length > 0 && (
                  <div>
                    <div className="mb-1 text-[11px] font-medium text-red-700">
                      Removed ({inspectVersion.diff.removedComponents.length})
                    </div>
                    <ul className="max-h-24 space-y-0.5 overflow-y-auto font-mono text-[11px] text-slate-700">
                      {inspectVersion.diff.removedComponents.map((c, i) => (
                        <li key={i}>
                          - {c.metadataType}: {c.fullName}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
                {(!inspectVersion.diff?.addedComponents?.length &&
                  !inspectVersion.diff?.removedComponents?.length) && (
                  <div className="text-[11px] text-slate-500">
                    No component additions or removals in this version.
                  </div>
                )}
              </div>

              <div>
                <div className="mb-1 text-xs font-semibold text-slate-800">
                  package.xml Snapshot (v{inspectVersion.versionNumber})
                </div>
                <pre className="max-h-36 overflow-auto rounded border border-[#E2E8F0] bg-white p-2 font-mono text-[11px] text-slate-700">
                  {inspectVersion.packageXml}
                </pre>
              </div>
            </div>
          )}
        </div>
      )}
    </Modal>
  );
}
