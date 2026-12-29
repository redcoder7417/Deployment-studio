import { useEffect, useState } from 'react';
import { History, Loader2 } from 'lucide-react';
import metadataService from '../../services/metadataService';
import Modal from '../common/Modal';
import StatusBadge from '../common/StatusBadge';

function formatTimestamp(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toISOString().slice(0, 19).replace('T', ' ');
}

export default function MetadataSyncHistoryModal({
  isOpen,
  onClose,
  organization,
  metadataType = null,
}) {
  const [history, setHistory] = useState([]);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!isOpen || !organization?.id) return;

    let cancelled = false;
    setIsLoading(true);
    setError('');

    metadataService
      .getSyncHistory(organization.id, { type: metadataType, limit: 25 })
      .then((res) => {
        if (!cancelled) setHistory(res.data || []);
      })
      .catch((err) => {
        if (!cancelled) setError(err.message || 'Failed to load sync history.');
      })
      .finally(() => {
        if (!cancelled) setIsLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [isOpen, organization?.id, metadataType]);

  if (!isOpen) return null;

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title="Metadata Inventory Sync History"
      subtitle={`${organization?.name || ''} ${
        metadataType ? `• ${metadataType}` : '• All Categories'
      }`}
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
          Loading inventory sync history...
        </div>
      ) : error ? (
        <div className="rounded border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800">
          {error}
        </div>
      ) : history.length === 0 ? (
        <div className="flex flex-col items-center justify-center py-8 text-center text-xs text-slate-500">
          <History className="mb-2 h-6 w-6 text-slate-400" aria-hidden="true" />
          No metadata inventory syncs recorded for this organization yet.
        </div>
      ) : (
        <div className="max-h-80 overflow-auto rounded border border-[#E2E8F0]">
          <table className="min-w-full border-collapse text-left text-xs">
            <thead className="sticky top-0 border-b border-[#E2E8F0] bg-slate-50 text-[11px] font-semibold uppercase text-slate-600">
              <tr>
                <th className="px-3 py-2">Timestamp</th>
                <th className="px-3 py-2">Type</th>
                <th className="px-3 py-2">Mode</th>
                <th className="px-3 py-2">Status</th>
                <th className="px-3 py-2 text-right">Active</th>
                <th className="px-3 py-2 text-right">Added</th>
                <th className="px-3 py-2 text-right">Updated</th>
                <th className="px-3 py-2 text-right">Deleted</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E2E8F0] bg-white">
              {history.map((item) => (
                <tr key={item.syncId}>
                  <td className="px-3 py-2 whitespace-nowrap tabular-nums text-slate-600">
                    {formatTimestamp(item.completedAt || item.startedAt)}
                  </td>
                  <td className="px-3 py-2 font-medium text-slate-800">
                    {item.metadataType}
                  </td>
                  <td className="px-3 py-2 capitalize text-slate-600">
                    {item.syncMode}
                  </td>
                  <td className="px-3 py-2">
                    <StatusBadge
                      status={
                        item.status === 'Succeeded'
                          ? 'Succeeded'
                          : item.status === 'Failed'
                            ? 'Failed'
                            : 'Pending'
                      }
                    />
                    {item.errorMessage && (
                      <div className="mt-0.5 max-w-[200px] truncate text-[11px] text-red-600">
                        {item.errorMessage}
                      </div>
                    )}
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums text-slate-800">
                    {item.totalActive}
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums text-emerald-700">
                    +{item.addedCount}
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums text-amber-700">
                    {item.updatedCount}
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums text-red-700">
                    -{item.deletedCount}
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
