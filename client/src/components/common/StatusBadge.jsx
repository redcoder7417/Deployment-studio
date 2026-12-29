const STATUS_STYLES = {
  // Positive / Active (Stitch success / info)
  Connected: 'border-[#0F766E]/25 bg-[#CCFBF1] text-[#115E59]',
  Succeeded: 'border-[#0F766E]/25 bg-[#CCFBF1] text-[#115E59]',
  Validated: 'border-[#0F766E]/25 bg-[#CCFBF1] text-[#115E59]',
  Active: 'border-[#0F766E]/25 bg-[#CCFBF1] text-[#115E59]',
  Deployed: 'border-[#0F766E]/25 bg-[#CCFBF1] text-[#115E59]',
  Added: 'border-[#0369A1]/25 bg-[#E0F2FE] text-[#0C4A6E]',
  'OIS (Only in Source)': 'border-[#0369A1]/25 bg-[#E0F2FE] text-[#0C4A6E]',
  OIS: 'border-[#0369A1]/25 bg-[#E0F2FE] text-[#0C4A6E]',
  Verified: 'border-[#0F766E]/25 bg-[#CCFBF1] text-[#115E59]',
  'In Package': 'border-[#0369A1]/25 bg-[#E0F2FE] text-[#0C4A6E]',
  Completed: 'border-[#0F766E]/25 bg-[#CCFBF1] text-[#115E59]',
  Low: 'border-[#0F766E]/25 bg-[#CCFBF1] text-[#115E59]',

  // Negative / Attention (Stitch error / tertiary)
  Failed: 'border-[#BA1A1A]/25 bg-[#FFDAD6] text-[#93000A]',
  Critical: 'border-[#BA1A1A]/40 bg-[#FFDAD6] text-[#93000A] font-semibold',
  High: 'border-[#BA1A1A]/25 bg-[#FFDAD6] text-[#93000A]',
  Disconnected: 'border-[#BA1A1A]/25 bg-[#FFDAD6] text-[#93000A]',
  Deleted: 'border-[#943700]/25 bg-[#FFEDE6] text-[#581E00]',
  'OIT (Only in Target)': 'border-[#943700]/25 bg-[#FFEDE6] text-[#581E00]',
  OIT: 'border-[#943700]/25 bg-[#FFEDE6] text-[#581E00]',
  Missing: 'border-[#BA1A1A]/25 bg-[#FFDAD6] text-[#93000A]',

  // In-flight / Warning / Modified (Stitch info / warning)
  'In Progress': 'border-[#0369A1]/25 bg-[#E0F2FE] text-[#0C4A6E]',
  Running: 'border-[#0369A1]/25 bg-[#E0F2FE] text-[#0C4A6E]',
  Cancelling: 'border-[#B45309]/25 bg-[#FEF3C7] text-[#78350F]',
  Queued: 'border-[#0369A1]/25 bg-[#E0F2FE] text-[#0C4A6E]',
  Inferred: 'border-[#004AC6]/25 bg-[#DBE1FF] text-[#182D63]',
  'In Target Org': 'border-[#0369A1]/25 bg-[#E0F2FE] text-[#0C4A6E]',
  'Validation Only': 'border-[#0369A1]/25 bg-[#E0F2FE] text-[#0C4A6E]',
  Pending: 'border-[#B45309]/25 bg-[#FEF3C7] text-[#78350F]',
  Medium: 'border-[#B45309]/25 bg-[#FEF3C7] text-[#78350F]',
  Modified: 'border-[#B45309]/25 bg-[#FEF3C7] text-[#78350F]',
  'Both (Modified)': 'border-[#B45309]/25 bg-[#FEF3C7] text-[#78350F]',
  Unknown: 'border-[#B45309]/25 bg-[#FEF3C7] text-[#78350F]',
  Unverified: 'border-[#B45309]/25 bg-[#FEF3C7] text-[#78350F]',

  // Environment / Neutral
  Development: 'border-[#0369A1]/25 bg-[#E0F2FE] text-[#0C4A6E]',
  Sandbox: 'border-[#B45309]/25 bg-[#FEF3C7] text-[#78350F]',
  Production: 'border-[#943700]/25 bg-[#FFEDE6] text-[#581E00] font-semibold',
  Draft: 'border-[#C3C6D7]/70 bg-[#EDEDF9] text-[#434655]',
  'Not Run': 'border-[#C3C6D7]/70 bg-[#EDEDF9] text-[#434655]',
  Inactive: 'border-[#C3C6D7]/70 bg-[#EDEDF9] text-[#434655]',
  Cancelled: 'border-[#C3C6D7]/70 bg-[#EDEDF9] text-[#434655]',
  Unchanged: 'border-[#0F766E]/25 bg-[#CCFBF1] text-[#115E59]',
  'Both (Same)': 'border-[#0F766E]/25 bg-[#CCFBF1] text-[#115E59]',
  Both: 'border-[#0F766E]/25 bg-[#CCFBF1] text-[#115E59]',
};

const DOT_COLORS = {
  Connected: 'bg-[#0F766E]',
  Succeeded: 'bg-[#0F766E]',
  Validated: 'bg-[#0F766E]',
  Added: 'bg-[#0369A1]',
  'OIS (Only in Source)': 'bg-[#0369A1]',
  OIS: 'bg-[#0369A1]',
  Failed: 'bg-[#BA1A1A]',
  Disconnected: 'bg-[#BA1A1A]',
  Deleted: 'bg-[#943700]',
  'OIT (Only in Target)': 'bg-[#943700]',
  OIT: 'bg-[#943700]',
  'In Progress': 'bg-[#0369A1]',
  Running: 'bg-[#0369A1]',
  Cancelling: 'bg-[#B45309]',
  Queued: 'bg-[#0369A1]',
  Unknown: 'bg-[#B45309]',
  Pending: 'bg-[#B45309]',
  Medium: 'bg-[#B45309]',
  Critical: 'bg-[#BA1A1A]',
  High: 'bg-[#BA1A1A]',
  Low: 'bg-[#0F766E]',
  Modified: 'bg-[#B45309]',
  'Both (Modified)': 'bg-[#B45309]',
  'Both (Same)': 'bg-[#0F766E]',
  Both: 'bg-[#0F766E]',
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
