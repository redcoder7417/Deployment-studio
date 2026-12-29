import { Loader2 } from 'lucide-react';

export default function LoadingState({
  message = 'Loading demonstration data...',
  compact = false,
}) {
  return (
    <div
      role="status"
      aria-live="polite"
      className={`flex flex-col items-center justify-center rounded-[16px] border border-[#C3C6D7]/55 bg-white/85 text-center shadow-[0_8px_24px_rgba(0,74,198,0.06)] backdrop-blur-xl ${
        compact ? 'px-4 py-6' : 'px-6 py-12'
      }`}
    >
      <Loader2
        className="h-6 w-6 animate-spin text-[#004AC6]"
        aria-hidden="true"
      />
      <p className="mt-3 text-xs font-medium text-[#434655]">{message}</p>
    </div>
  );
}
