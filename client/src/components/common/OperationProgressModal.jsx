import { useEffect, useState } from 'react';
import { Loader2, Square, Clock } from 'lucide-react';
import { useAppContext } from '../../context/AppContext';

function formatElapsed(startedAtMs, nowMs) {
  const diffSec = Math.max(0, Math.floor((nowMs - startedAtMs) / 1000));
  const mins = String(Math.floor(diffSec / 60)).padStart(2, '0');
  const secs = String(diffSec % 60).padStart(2, '0');
  return `${mins}:${secs}`;
}

export default function OperationProgressModal() {
  const { activeOperations = [], terminateOperation } = useAppContext();
  const [nowMs, setNowMs] = useState(() => Date.now());

  const currentOp = activeOperations[0] || null;

  useEffect(() => {
    if (!currentOp) return undefined;
    setNowMs(Date.now());
    const timer = setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => clearInterval(timer);
  }, [currentOp?.operationId]);

  if (!currentOp) return null;

  const elapsed = formatElapsed(currentOp.startedAtMs || nowMs, nowMs);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="operation-progress-title"
      className="fixed inset-0 z-[70] flex items-center justify-center bg-[#2E3039]/25 p-6 backdrop-blur-sm"
    >
      <div className="flex w-full max-w-lg flex-col gap-5 rounded-[24px] border border-[#C3C6D7]/70 bg-white/92 p-6 shadow-2xl shadow-[#004AC6]/20 ring-1 ring-[#004AC6]/20 backdrop-blur-2xl">
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-center gap-4 min-w-0">
            <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-[12px] bg-[#004AC6] text-white shadow-lg shadow-[#2563EB]/30 ring-1 ring-[#2563EB]/40">
              <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" />
            </div>

            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h2
                  id="operation-progress-title"
                  className="font-headline truncate text-[18px] font-semibold text-[#191B23]"
                >
                  {currentOp.title || 'Processing Operation'}
                </h2>
                {activeOperations.length > 1 && (
                  <span className="shrink-0 rounded-full bg-[#DBE1FF] px-2.5 py-0.5 text-[11px] font-semibold text-[#182D63]">
                    1 of {activeOperations.length}
                  </span>
                )}
              </div>

              {currentOp.detail && (
                <p className="font-mono mt-0.5 truncate text-xs text-[#434655]">
                  {currentOp.detail}
                </p>
              )}
            </div>
          </div>

          <div className="shrink-0 text-right">
            <span className="block text-[11px] font-semibold uppercase tracking-wider text-[#434655]">
              Elapsed
            </span>
            <span className="inline-flex items-center gap-1 font-mono text-[20px] font-semibold tabular-nums text-[#004AC6]">
              <Clock className="h-4 w-4 text-[#2563EB]" aria-hidden="true" />
              <span>Elapsed: {elapsed}</span>
            </span>
          </div>
        </div>

        {/* Active Stage Card */}
        <div className="flex flex-col gap-3 rounded-[16px] border border-[#C3C6D7]/55 bg-[#F3F3FE]/90 p-4">
          <div className="flex items-center justify-between gap-2">
            <span className="font-headline text-[13px] font-semibold text-[#191B23]">
              Active Stage
            </span>
            <span className="inline-flex items-center rounded-full bg-[#E0F2FE] px-2.5 py-0.5 text-[11px] font-semibold text-[#0C4A6E]">
              {currentOp.terminating ? 'Cancelling' : 'Running'}
            </span>
          </div>

          <p className="text-xs text-[#434655]">
            {currentOp.terminating
              ? 'Terminating process and cancelling server request...'
              : currentOp.stage || 'Communicating with Salesforce...'}
          </p>

          {/* Indeterminate glowing progress bar */}
          <div className="relative h-2.5 w-full overflow-hidden rounded-full bg-[#E7E7F3]">
            <div className="stitch-indeterminate-bar h-full w-2/5 rounded-full bg-[#2563EB] shadow-md shadow-[#2563EB]/50" />
          </div>
        </div>

        <div className="flex items-center justify-end gap-3 pt-1">
          {currentOp.cancellable !== false && (
            <button
              type="button"
              disabled={Boolean(currentOp.terminating)}
              onClick={() => terminateOperation?.(currentOp.operationId)}
              className="stitch-btn-destructive min-h-[48px] px-6 text-sm"
            >
              <Square className="h-4 w-4 fill-current" aria-hidden="true" />
              {currentOp.terminating ? 'Terminating...' : 'Terminate Process'}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
