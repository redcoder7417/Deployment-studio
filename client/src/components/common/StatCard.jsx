export default function StatCard({
  label,
  value,
  sublabel,
  icon: Icon,
  tone = 'neutral',
  onClick,
}) {
  const toneClasses = {
    neutral: 'bg-[#EDEDF9] text-[#434655]',
    primary: 'bg-[#DBE1FF] text-[#182D63]',
    success: 'bg-[#CCFBF1] text-[#115E59]',
    danger: 'bg-[#FFDAD6] text-[#93000A]',
    warning: 'bg-[#FEF3C7] text-[#78350F]',
  };

  const Component = onClick ? 'button' : 'div';

  return (
    <Component
      type={onClick ? 'button' : undefined}
      onClick={onClick}
      className={`flex h-full w-full flex-col justify-between gap-2 rounded-[16px] border border-[#C3C6D7]/55 bg-white/85 p-5 text-left shadow-[0_8px_24px_rgba(0,74,198,0.06)] backdrop-blur-xl transition-all duration-150 ${
        onClick
          ? 'cursor-pointer hover:border-[#2563EB]/50 hover:bg-white hover:shadow-[0_12px_28px_rgba(37,99,235,0.14)] active:scale-[0.98]'
          : ''
      }`}
    >
      <div className="flex items-center justify-between gap-2">
        <p className="text-[12px] font-semibold uppercase tracking-wider text-[#434655]">
          {label}
        </p>
        {Icon && (
          <div
            className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] ${
              toneClasses[tone] || toneClasses.neutral
            }`}
          >
            <Icon className="h-4.5 w-4.5" aria-hidden="true" />
          </div>
        )}
      </div>
      <div>
        <p className="font-headline text-[32px] leading-tight font-bold tabular-nums text-[#191B23]">
          {value}
        </p>
        {sublabel && (
          <p className="mt-1 text-xs text-[#434655]">{sublabel}</p>
        )}
      </div>
    </Component>
  );
}
