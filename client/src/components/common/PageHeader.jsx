export default function PageHeader({
  title,
  description,
  badge,
  actions,
}) {
  return (
    <div className="mb-6 flex flex-col gap-3 border-b border-[#C3C6D7]/55 pb-5 lg:flex-row lg:items-start lg:justify-between">
      <div className="min-w-[240px] flex-1">
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="font-headline text-[26px] leading-tight font-bold tracking-tight text-[#191B23]">
            {title}
          </h1>
          {badge && (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-[#0F766E]/25 bg-[#CCFBF1]/80 px-3 py-0.5 text-[11px] font-semibold text-[#115E59] backdrop-blur-sm">
              <span className="h-1.5 w-1.5 rounded-full bg-[#0F766E]" aria-hidden="true" />
              {badge}
            </span>
          )}
        </div>
        {description && (
          <p className="mt-1 text-sm text-[#434655]">{description}</p>
        )}
      </div>
      {actions && (
        <div className="flex flex-wrap items-center gap-2.5 lg:justify-end">
          {actions}
        </div>
      )}
    </div>
  );
}
