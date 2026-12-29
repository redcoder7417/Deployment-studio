import { useEffect, useState } from 'react';
import { History, Loader2, Trash2 } from 'lucide-react';
import comparisonService from '../../services/comparisonService';
import Modal from '../common/Modal';
import StatusBadge from '../common/StatusBadge';

function formatTimestamp(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toISOString().slice(0, 16).replace('T', ' ');
}

export default function ComparisonHistoryModal({
  isOpen,
  onClose,
  onSelectRun,
}) {
  const [runs, setRuns] = useState([]);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState('');

  const loadRuns = async () => {
    setIsLoading(true);
    setError('');
    try {
      const res = await comparisonService.listComparisons({ limit: 25 });
      setRuns(res.data || []);
    } catch (err) {
      setError(err.message || 'Failed to load comparison history.');
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    if (isOpen) {
      loadRuns();
    }
  }, [isOpen]);

  const handleDelete = async (comparisonId) => {
    try {
      await comparisonService.deleteComparison(comparisonId);
      setRuns((prev) => prev.filter((r) => r.comparisonId !== comparisonId));
    } catch (err) {
      setError(err.message || 'Failed to delete comparison.');
    }
  };

  if (!isOpen) return null;

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title="Saved Organization Comparisons"
      subtitle="Load or manage persisted comparison snapshots."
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
          Loading saved comparisons...
        </div>
      ) : error ? (
        <div className="rounded border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800">
          {error}
        </div>
      ) : runs.length === 0 ? (
        <div className="flex flex-col items-center justify-center py-8 text-center text-xs text-slate-500">
          <History className="mb-2 h-6 w-6 text-slate-400" aria-hidden="true" />
          No saved comparison runs yet. Run a comparison to store results.
        </div>
      ) : (
        <div className="max-h-80 overflow-auto rounded border border-[#E2E8F0]">
          <table className="min-w-full border-collapse text-left text-xs">
            <thead className="sticky top-0 border-b border-[#E2E8F0] bg-slate-50 text-[11px] font-semibold uppercase text-slate-600">
              <tr>
                <th className="px-3 py-2">Date</th>
                <th className="px-3 py-2">Orgs (Source → Target)</th>
                <th className="px-3 py-2">Status</th>
                <th className="px-3 py-2 text-right">Added</th>
                <th className="px-3 py-2 text-right">Modified</th>
                <th className="px-3 py-2 text-right">Deleted</th>
                <th className="px-3 py-2 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E2E8F0] bg-white">
              {runs.map((run) => (
                <tr key={run.comparisonId}>
                  <td className="px-3 py-2 whitespace-nowrap tabular-nums text-slate-600">
                    {formatTimestamp(run.completedAt || run.startedAt)}
                  </td>
                  <td className="px-3 py-2 font-medium text-slate-800">
                    {run.sourceOrg.name} → {run.targetOrg.name}
                  </td>
                  <td className="px-3 py-2">
                    <StatusBadge
                      status={
                        run.status === 'Completed' ? 'Succeeded' : 'Pending'
                      }
                    />
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums text-emerald-700">
                    +{run.summary.added}
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums text-amber-700">
                    {run.summary.modified}
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums text-red-700">
                    -{run.summary.deleted}
                  </td>
                  <td className="px-3 py-2 text-right">
                    <div className="flex items-center justify-end gap-1.5">
                      <button
                        type="button"
                        onClick={() => onSelectRun(run.comparisonId)}
                        className="rounded border border-[#E2E8F0] bg-white px-2 py-1 text-[11px] font-medium text-[#2563EB] hover:bg-blue-50"
                      >
                        Load
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDelete(run.comparisonId)}
                        aria-label="Delete comparison run"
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
      )}
    </Modal>
  );
}
