import { Loader2 } from 'lucide-react';

export default function LoadingState({
  message = 'Loading demonstration data...',
  compact = false,
}) {
  return (
    <div
      role="status"
      aria-live="polite"
      className={`flex flex-col items-center justify-center rounded border border-[#E2E8F0] bg-white text-center ${
        compact ? 'px-4 py-6' : 'px-6 py-12'
      }`}
    >
      <Loader2
        className="h-5 w-5 animate-spin text-[#2563EB]"
        aria-hidden="true"
      />
      <p className="mt-2.5 text-xs font-medium text-slate-600">{message}</p>
    </div>
  );
}
