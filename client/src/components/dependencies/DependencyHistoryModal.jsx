import { useEffect, useState } from 'react';
import { History, Loader2, Trash2 } from 'lucide-react';
import dependencyService from '../../services/dependencyService';
import Modal from '../common/Modal';
import StatusBadge from '../common/StatusBadge';

function formatShortDate(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toISOString().slice(0, 16).replace('T', ' ');
}

export default function DependencyHistoryModal({
  isOpen,
  onClose,
  onSelectAnalysis,
  onDeletedAnalysis,
}) {
  const [analyses, setAnalyses] = useState([]);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!isOpen) return;
    let cancelled = false;
    setIsLoading(true);
    setError('');
    dependencyService
      .listAnalyses({ limit: 30 })
      .then((res) => {
        if (!cancelled) setAnalyses(res?.data || []);
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err.message || 'Failed to load dependency analysis history.');
        }
      })
      .finally(() => {
        if (!cancelled) setIsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [isOpen]);

  const handleDelete = async (analysisId) => {
    setError('');
    try {
      await dependencyService.deleteAnalysis(analysisId);
      setAnalyses((prev) => prev.filter((a) => a.analysisId !== analysisId));
      onDeletedAnalysis?.(analysisId);
    } catch (err) {
      setError(err.message || 'Failed to delete analysis run.');
    }
  };

  if (!isOpen) return null;

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title="Saved Dependency Analyses"
      subtitle="Load or manage persisted DS-009 dependency test results."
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
          Loading dependency analysis runs...
        </div>
      ) : error ? (
        <div className="rounded border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800">
          {error}
        </div>
      ) : analyses.length === 0 ? (
        <div className="flex flex-col items-center justify-center py-8 text-center text-xs text-slate-500">
          <History className="mb-2 h-6 w-6 text-slate-400" aria-hidden="true" />
          No dependency analyses recorded yet.
        </div>
      ) : (
        <div className="max-h-80 overflow-auto rounded border border-[#E2E8F0]">
          <table className="min-w-full border-collapse text-left text-xs">
            <thead className="sticky top-0 border-b border-[#E2E8F0] bg-slate-50 text-[11px] font-semibold uppercase text-slate-600">
              <tr>
                <th className="px-3 py-2">Package / Draft</th>
                <th className="px-3 py-2">Source → Target</th>
                <th className="px-3 py-2">Status</th>
                <th className="px-3 py-2 text-right">Edges</th>
                <th className="px-3 py-2 text-right">Missing</th>
                <th className="px-3 py-2">Analyzed At</th>
                <th className="px-3 py-2 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E2E8F0] bg-white">
              {analyses.map((item) => (
                <tr key={item.analysisId}>
                  <td className="px-3 py-2 font-medium text-slate-900">
                    {item.packageName || 'Draft Selection'}
                    <div className="text-[11px] text-slate-500">
                      {item.summary?.rootCount || 0} root component(s)
                    </div>
                  </td>
                  <td className="px-3 py-2 text-slate-700">
                    {item.sourceOrg?.name}
                    {item.targetOrg ? ` → ${item.targetOrg.name}` : ' (Source only)'}
                  </td>
                  <td className="px-3 py-2">
                    <StatusBadge status={item.status} showDot />
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums text-slate-700">
                    {item.summary?.totalEdges ?? 0}
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums font-medium text-red-700">
                    {item.summary?.missingFromPackageCount ?? 0}
                  </td>
                  <td className="px-3 py-2 whitespace-nowrap tabular-nums text-slate-500">
                    {formatShortDate(item.createdAt)}
                  </td>
                  <td className="px-3 py-2 text-right whitespace-nowrap">
                    <div className="inline-flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          onSelectAnalysis(item.analysisId);
                          onClose();
                        }}
                        className="rounded border border-[#E2E8F0] bg-white px-2 py-1 text-[11px] font-medium text-[#2563EB] hover:bg-blue-50"
                      >
                        Load
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDelete(item.analysisId)}
                        aria-label={`Delete analysis ${item.analysisId}`}
                        className="rounded border border-[#E2E8F0] bg-white p-1 text-slate-500 hover:border-red-200 hover:bg-red-50 hover:text-red-600"
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Modal>
  );
}
