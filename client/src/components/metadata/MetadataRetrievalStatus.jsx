import { AlertTriangle, CheckCircle2, Loader2, XCircle } from 'lucide-react';
import StatusBadge from '../common/StatusBadge';

export default function MetadataRetrievalStatus({ job }) {
  if (!job) return null;

  const isRunning = job.status === 'Queued' || job.status === 'Running';
  const isFailed = job.status === 'Failed' || job.status === 'Cancelled';
  const hasWarnings =
    job.status === 'Completed with Warnings' ||
    (Array.isArray(job.warnings) && job.warnings.length > 0);

  return (
    <div
      role="status"
      aria-live="polite"
      className={`mb-4 rounded border p-3.5 text-xs ${
        isFailed
          ? 'border-red-200 bg-red-50 text-red-900'
          : hasWarnings
            ? 'border-amber-200 bg-amber-50 text-amber-900'
            : isRunning
              ? 'border-blue-200 bg-blue-50/70 text-slate-800'
              : 'border-emerald-200 bg-emerald-50/70 text-emerald-900'
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          {isRunning && (
            <Loader2
              className="h-4 w-4 animate-spin text-[#2563EB]"
              aria-hidden="true"
            />
          )}
          {!isRunning && !isFailed && !hasWarnings && (
            <CheckCircle2
              className="h-4 w-4 text-emerald-600"
              aria-hidden="true"
            />
          )}
          {!isRunning && hasWarnings && !isFailed && (
            <AlertTriangle
              className="h-4 w-4 text-amber-600"
              aria-hidden="true"
            />
          )}
          {isFailed && (
            <XCircle className="h-4 w-4 text-red-600" aria-hidden="true" />
          )}

          <span className="font-semibold">
            Metadata XML Retrieval: {job.currentStep}
          </span>
          <StatusBadge
            status={
              job.status === 'Completed'
                ? 'Succeeded'
                : job.status === 'Running' || job.status === 'Queued'
                  ? 'In Progress'
                  : job.status === 'Failed'
                    ? 'Failed'
                    : 'Pending'
            }
          />
        </div>

        <div className="flex items-center gap-3 text-[11px] opacity-85">
          {job.retrievedComponents !== null &&
            job.totalComponents !== null && (
              <span>
                Processed: <strong>{job.retrievedComponents}</strong> /{' '}
                {job.totalComponents}
              </span>
            )}
          {job.completedAt && (
            <span>
              Completed:{' '}
              {new Date(job.completedAt).toLocaleTimeString([], {
                hour: '2-digit',
                minute: '2-digit',
                second: '2-digit',
              })}
            </span>
          )}
        </div>
      </div>

      {isRunning && (
        <div className="mt-2.5 h-1.5 w-full overflow-hidden rounded bg-blue-100">
          <div className="h-full w-1/2 animate-pulse rounded bg-[#2563EB]" />
        </div>
      )}

      {job.error && (
        <p className="mt-2 font-medium text-red-700">{job.error}</p>
      )}

      {Array.isArray(job.warnings) && job.warnings.length > 0 && (
        <ul className="mt-2 list-disc space-y-0.5 pl-4 text-[11px]">
          {job.warnings.map((w) => (
            <li key={w}>{w}</li>
          ))}
        </ul>
      )}
    </div>
  );
}
