export default function StatCard({
  label,
  value,
  sublabel,
  icon: Icon,
  tone = 'neutral',
  onClick,
}) {
  const toneClasses = {
    neutral: 'bg-slate-100 text-slate-600',
    primary: 'bg-blue-50 text-[#2563EB]',
    success: 'bg-emerald-50 text-emerald-700',
    danger: 'bg-red-50 text-red-700',
    warning: 'bg-amber-50 text-amber-700',
  };

  const Component = onClick ? 'button' : 'div';

  return (
    <Component
      type={onClick ? 'button' : undefined}
      onClick={onClick}
      className={`flex w-full items-start justify-between rounded border border-[#E2E8F0] bg-white p-4 text-left shadow-[0_1px_2px_rgba(15,23,42,0.04)] ${
        onClick
          ? 'cursor-pointer transition-colors hover:border-slate-300 hover:bg-slate-50/60'
          : ''
      }`}
    >
      <div className="min-w-0">
        <p className="text-xs font-medium uppercase tracking-wide text-slate-500">
          {label}
        </p>
        <p className="mt-1.5 text-2xl font-semibold tabular-nums text-slate-900">
          {value}
        </p>
        {sublabel && (
          <p className="mt-1 text-xs text-slate-500">{sublabel}</p>
        )}
      </div>
      {Icon && (
        <div
          className={`flex h-9 w-9 shrink-0 items-center justify-center rounded ${
            toneClasses[tone] || toneClasses.neutral
          }`}
        >
          <Icon className="h-4.5 w-4.5" aria-hidden="true" />
        </div>
      )}
    </Component>
  );
}
