const STATUS_STYLES = {
  // Positive / Active
  Connected: 'border-emerald-200 bg-emerald-50 text-emerald-700',
  Succeeded: 'border-emerald-200 bg-emerald-50 text-emerald-700',
  Validated: 'border-emerald-200 bg-emerald-50 text-emerald-700',
  Active: 'border-emerald-200 bg-emerald-50 text-emerald-700',
  Deployed: 'border-emerald-200 bg-emerald-50 text-emerald-700',
  Added: 'border-emerald-200 bg-emerald-50 text-emerald-700',
  'OIS (Only in Source)': 'border-emerald-200 bg-emerald-50 text-emerald-700',
  OIS: 'border-emerald-200 bg-emerald-50 text-emerald-700',
  Verified: 'border-emerald-200 bg-emerald-50 text-emerald-700',
  'In Package': 'border-emerald-200 bg-emerald-50 text-emerald-700',
  Completed: 'border-emerald-200 bg-emerald-50 text-emerald-700',
  Low: 'border-emerald-200 bg-emerald-50 text-emerald-700',

  // Negative / Attention
  Failed: 'border-red-200 bg-red-50 text-red-700',
  Critical: 'border-red-300 bg-red-100 text-red-800 font-semibold',
  High: 'border-red-200 bg-red-50 text-red-700',
  Disconnected: 'border-red-200 bg-red-50 text-red-700',
  Deleted: 'border-red-200 bg-red-50 text-red-700',
  'OIT (Only in Target)': 'border-rose-200 bg-rose-50 text-rose-700',
  OIT: 'border-rose-200 bg-rose-50 text-rose-700',
  Missing: 'border-red-200 bg-red-50 text-red-700',

  // In-flight / Warning / Modified
  'In Progress': 'border-blue-200 bg-blue-50 text-blue-700',
  Running: 'border-blue-200 bg-blue-50 text-blue-700',
  Queued: 'border-sky-200 bg-sky-50 text-sky-700',
  Inferred: 'border-blue-200 bg-blue-50 text-blue-700',
  'In Target Org': 'border-sky-200 bg-sky-50 text-sky-700',
  'Validation Only': 'border-sky-200 bg-sky-50 text-sky-700',
  Pending: 'border-amber-200 bg-amber-50 text-amber-700',
  Medium: 'border-amber-200 bg-amber-50 text-amber-700',
  Modified: 'border-amber-200 bg-amber-50 text-amber-700',
  'Both (Modified)': 'border-amber-200 bg-amber-50 text-amber-700',
  Unknown: 'border-amber-200 bg-amber-50 text-amber-700',
  Unverified: 'border-amber-200 bg-amber-50 text-amber-700',

  // Environment / Neutral
  Development: 'border-sky-200 bg-sky-50 text-sky-700',
  Sandbox: 'border-indigo-200 bg-indigo-50 text-indigo-700',
  Production: 'border-slate-300 bg-slate-100 text-slate-800 font-semibold',
  Draft: 'border-slate-200 bg-slate-100 text-slate-600',
  'Not Run': 'border-slate-200 bg-slate-100 text-slate-600',
  Inactive: 'border-slate-200 bg-slate-100 text-slate-500',
  Cancelled: 'border-slate-200 bg-slate-100 text-slate-600',
  Unchanged: 'border-slate-200 bg-slate-100 text-slate-600',
  'Both (Same)': 'border-slate-200 bg-slate-100 text-slate-600',
  Both: 'border-slate-200 bg-slate-100 text-slate-600',
};

const DOT_COLORS = {
  Connected: 'bg-emerald-500',
  Succeeded: 'bg-emerald-500',
  Validated: 'bg-emerald-500',
  Added: 'bg-emerald-500',
  'OIS (Only in Source)': 'bg-emerald-500',
  OIS: 'bg-emerald-500',
  Failed: 'bg-red-500',
  Disconnected: 'bg-red-500',
  Deleted: 'bg-red-500',
  'OIT (Only in Target)': 'bg-rose-500',
  OIT: 'bg-rose-500',
  'In Progress': 'bg-blue-500',
  Running: 'bg-blue-500',
  Queued: 'bg-sky-500',
  Pending: 'bg-amber-500',
  Medium: 'bg-amber-500',
  Critical: 'bg-red-600',
  High: 'bg-red-500',
  Low: 'bg-emerald-500',
  Modified: 'bg-amber-500',
  'Both (Modified)': 'bg-amber-500',
  'Both (Same)': 'bg-slate-400',
  Both: 'bg-slate-400',
};

export default function StatusBadge({ status, showDot = false, title }) {
  const badgeStyle =
    STATUS_STYLES[status] || 'border-slate-200 bg-slate-100 text-slate-700';
  const dotColor = DOT_COLORS[status];

  return (
    <span
      title={title}
      className={`inline-flex items-center gap-1.5 rounded border px-2 py-0.5 text-xs font-medium whitespace-nowrap ${badgeStyle}`}
    >
      {showDot && dotColor && (
        <span className={`h-1.5 w-1.5 rounded-full ${dotColor}`} aria-hidden="true" />
      )}
      {status}
    </span>
  );
}
