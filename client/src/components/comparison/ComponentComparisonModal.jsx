import { useEffect, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Loader2,
  RefreshCw,
} from 'lucide-react';
import comparisonService from '../../services/comparisonService';
import Modal from '../common/Modal';
import StatusBadge from '../common/StatusBadge';
import SideBySideDiffViewer from './SideBySideDiffViewer';

function formatShortDate(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toISOString().slice(0, 16).replace('T', ' ');
}

export default function ComponentComparisonModal({
  isOpen,
  onClose,
  sourceOrg,
  targetOrg,
  item,
}) {
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState('');
  const [detail, setDetail] = useState(null);

  const loadComponentDiff = async (refresh = false) => {
    if (!sourceOrg?.id || !targetOrg?.id || !item) return;

    setIsLoading(true);
    setError('');
    try {
      const res = await comparisonService.compareComponent({
        sourceOrgId: sourceOrg.id,
        targetOrgId: targetOrg.id,
        metadataType: item.metadataType,
        fullName: item.fullName,
        targetFullName: item.target?.fullName || item.fullName,
        refresh,
      });
      setDetail(res.data);
    } catch (err) {
      setError(err.message || 'Failed to compare component XML.');
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    if (isOpen && item) {
      setDetail(null);
      setError('');
      loadComponentDiff(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, item?.metadataType, item?.fullName]);

  if (!isOpen || !item) return null;

  const activeStatus = detail?.changeType || item.changeType;
  const sourceInfo = detail?.source || item.source;
  const targetInfo = detail?.target || item.target;

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={item.fullName}
      subtitle={`${item.metadataType} • ${sourceOrg?.name || ''} vs ${targetOrg?.name || ''}`}
      maxWidth="max-w-6xl"
      footer={
        <>
          <button
            type="button"
            onClick={onClose}
            className="h-8.5 rounded border border-[#E2E8F0] bg-white px-3.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            Close
          </button>
          <button
            type="button"
            onClick={() => loadComponentDiff(true)}
            disabled={isLoading}
            className="inline-flex h-8.5 items-center gap-1.5 rounded bg-[#2563EB] px-3.5 text-xs font-medium text-white hover:bg-[#1D4ED8] disabled:opacity-50"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${isLoading ? 'animate-spin' : ''}`}
              aria-hidden="true"
            />
            Refresh XML Comparison
          </button>
        </>
      }
    >
      <div className="space-y-4">
        {/* Side-by-side Component Metadata Summary */}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="rounded border border-[#E2E8F0] bg-slate-50 p-3 text-xs">
            <div className="flex items-center justify-between">
              <span className="font-semibold text-slate-800">
                Source: {sourceOrg?.name}
              </span>
              <StatusBadge status={item.sourceExists ? 'Connected' : 'Failed'} />
            </div>
            <div className="mt-2 space-y-1 text-slate-600">
              <div>
                API Name:{' '}
                <code className="font-mono text-slate-800">
                  {sourceInfo?.fullName || '—'}
                </code>
              </div>
              <div>
                API Version: {sourceInfo?.apiVersion ?? '—'} • Status:{' '}
                {sourceInfo?.status || '—'} • Namespace:{' '}
                {sourceInfo?.namespacePrefix || '—'}
              </div>
              <div>
                Last Modified: {formatShortDate(sourceInfo?.lastModifiedDate)}
                {sourceInfo?.lastModifiedBy
                  ? ` • ${sourceInfo.lastModifiedBy}`
                  : ''}
              </div>
            </div>
          </div>

          <div className="rounded border border-[#E2E8F0] bg-slate-50 p-3 text-xs">
            <div className="flex items-center justify-between">
              <span className="font-semibold text-slate-800">
                Target: {targetOrg?.name}
              </span>
              <StatusBadge status={item.targetExists ? 'Connected' : 'Failed'} />
            </div>
            <div className="mt-2 space-y-1 text-slate-600">
              <div>
                API Name:{' '}
                <code className="font-mono text-slate-800">
                  {targetInfo?.fullName || '—'}
                </code>
              </div>
              <div>
                API Version: {targetInfo?.apiVersion ?? '—'} • Status:{' '}
                {targetInfo?.status || '—'} • Namespace:{' '}
                {targetInfo?.namespacePrefix || '—'}
              </div>
              <div>
                Last Modified: {formatShortDate(targetInfo?.lastModifiedDate)}
                {targetInfo?.lastModifiedBy
                  ? ` • ${targetInfo.lastModifiedBy}`
                  : ''}
              </div>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 rounded border border-[#E2E8F0] bg-white px-3 py-2 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-slate-500">Status:</span>
            <StatusBadge status={activeStatus} showDot />
            {detail?.comparisonBasis && (
              <span className="text-slate-500">
                • Basis:{' '}
                <strong className="text-slate-700">
                  {detail.comparisonBasis}
                </strong>
              </span>
            )}
            {detail?.xmlComparison && (
              <span className="text-slate-500">
                • XML:{' '}
                <strong className="text-slate-700">
                  {detail.xmlComparison}
                </strong>
              </span>
            )}
          </div>
          {detail?.diff?.stats && (
            <div className="flex items-center gap-3 tabular-nums text-[11px]">
              <span className="font-medium text-emerald-700">
                +{detail.diff.stats.addedLines} added
              </span>
              <span className="font-medium text-red-700">
                -{detail.diff.stats.removedLines} removed
              </span>
              <span className="text-slate-500">
                {detail.diff.stats.unchangedLines} unchanged
              </span>
            </div>
          )}
        </div>

        {error && (
          <div
            role="alert"
            className="flex items-center gap-2 rounded border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800"
          >
            <AlertCircle className="h-4 w-4 shrink-0 text-red-600" aria-hidden="true" />
            <span>{error}</span>
          </div>
        )}

        {Array.isArray(detail?.warnings) && detail.warnings.length > 0 && (
          <div
            role="status"
            className="flex items-start gap-2 rounded border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900"
          >
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" aria-hidden="true" />
            <span>{detail.warnings.join(' ')}</span>
          </div>
        )}

        {isLoading ? (
          <div className="flex items-center justify-center py-10 text-xs text-slate-600">
            <Loader2
              className="mr-2 h-4 w-4 animate-spin text-[#2563EB]"
              aria-hidden="true"
            />
            Retrieving & comparing metadata XML across both organizations...
          </div>
        ) : detail?.diff ? (
          <SideBySideDiffViewer
            diff={detail.diff}
            metaDiff={detail.metaDiff}
            sourceLabel={sourceOrg?.name || 'Source'}
            targetLabel={targetOrg?.name || 'Target'}
            sourceFileName={detail.source?.primaryFileName}
            targetFileName={detail.target?.primaryFileName}
          />
        ) : null}
      </div>
    </Modal>
  );
}
