import { useNavigate } from 'react-router-dom';
import { Layers, ArrowLeft } from 'lucide-react';
import PageHeader from '../../components/common/PageHeader';
import EmptyState from '../../components/common/EmptyState';

export default function PlannedModulePage({
  title,
  description,
  icon: Icon = Layers,
  plannedCapabilities = [],
}) {
  const navigate = useNavigate();

  return (
    <div>
      <PageHeader
        title={title}
        description={description}
        badge="Planned Module"
        actions={
          <button
            type="button"
            onClick={() => navigate('/dashboard')}
            className="inline-flex h-8.5 items-center gap-1.5 rounded border border-[#E2E8F0] bg-white px-3 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            Back to Dashboard
          </button>
        }
      />

      <EmptyState
        icon={Icon}
        title={`${title} — Scheduled for Next Phase`}
        description="This module shell is wired into Deploy Studio navigation and will be implemented incrementally after the core UI foundation."
        action={
          plannedCapabilities.length > 0 && (
            <div className="mt-2 rounded border border-[#E2E8F0] bg-slate-50 px-4 py-3 text-left">
              <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                Planned Capabilities
              </div>
              <ul className="mt-1.5 list-disc space-y-1 pl-4 text-xs text-slate-600">
                {plannedCapabilities.map((cap) => (
                  <li key={cap}>{cap}</li>
                ))}
              </ul>
            </div>
          )
        }
      />
    </div>
  );
}
