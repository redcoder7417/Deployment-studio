export default function EmptyState({
  icon: Icon,
  title = 'No records found',
  description = 'Try adjusting your search or filter criteria.',
  action,
}) {
  return (
    <div className="flex flex-col items-center justify-center rounded-[16px] border border-dashed border-[#C3C6D7]/80 bg-white/80 px-6 py-12 text-center shadow-[0_4px_16px_rgba(0,74,198,0.04)] backdrop-blur-xl">
      {Icon && (
        <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-[12px] bg-[#DBE1FF]/70 text-[#182D63]">
          <Icon className="h-5 w-5" aria-hidden="true" />
        </div>
      )}
      <h3 className="font-headline text-sm font-semibold text-[#191B23]">{title}</h3>
      {description && (
        <p className="mt-1 max-w-md text-xs text-[#434655]">{description}</p>
      )}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}
