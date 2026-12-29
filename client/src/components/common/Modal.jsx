import { useEffect } from 'react';
import { X } from 'lucide-react';

export default function Modal({
  isOpen,
  onClose,
  title,
  subtitle,
  children,
  footer,
  maxWidth = 'max-w-lg',
}) {
  useEffect(() => {
    if (!isOpen) return;

    const handleKeyDown = (event) => {
      if (event.key === 'Escape') {
        onClose();
      }
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#2E3039]/25 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          onClose();
        }
      }}
    >
      <div
        className={`w-full ${maxWidth} overflow-hidden rounded-[24px] border border-[#C3C6D7]/70 bg-white/94 shadow-2xl shadow-[#004AC6]/20 ring-1 ring-[#004AC6]/15 backdrop-blur-2xl`}
      >
        <div className="flex items-start justify-between border-b border-[#C3C6D7]/50 bg-white/60 px-6 py-4">
          <div>
            <h2
              id="modal-title"
              className="font-headline text-[18px] font-semibold text-[#191B23]"
            >
              {title}
            </h2>
            {subtitle && (
              <p className="mt-0.5 text-xs text-[#434655]">{subtitle}</p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="inline-flex h-9 w-9 items-center justify-center rounded-[10px] text-[#434655] transition-colors hover:bg-[#F3F3FE] hover:text-[#191B23]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="px-6 py-5">{children}</div>

        {footer && (
          <div className="flex items-center justify-end gap-3 border-t border-[#C3C6D7]/50 bg-[#F3F3FE]/70 px-6 py-4">
            {footer}
          </div>
        )}
      </div>
    </div>
  );
}
