import { AlertTriangle, Layers, RefreshCw } from 'lucide-react';
import StatusBadge from '../common/StatusBadge';

export default function DeploymentOrderPanel({
  graph,
  selectedNodeId,
  onSelectNode,
}) {
  if (!graph) return null;

  const { cycles = [], deploymentLayers = [] } = graph;

  return (
    <div className="space-y-4">
      {/* Circular Dependencies Alert */}
      {cycles.length > 0 && (
        <div className="rounded border border-red-200 bg-red-50/70 p-4">
          <div className="flex items-start gap-2.5">
            <AlertTriangle
              className="mt-0.5 h-4 w-4 shrink-0 text-red-600"
              aria-hidden="true"
            />
            <div className="min-w-0 flex-1">
              <h3 className="text-sm font-semibold text-red-900">
                Circular Dependencies Detected ({cycles.length})
              </h3>
              <p className="mt-0.5 text-xs text-red-800">
                Mutual references cannot be strictly ordered independently; deploy components in each cycle together or refactor shared dependencies.
              </p>

              <div className="mt-3 space-y-2">
                {cycles.map((cycle) => (
                  <div
                    key={cycle.cycleId}
                    className="rounded border border-red-200 bg-white px-3 py-2.5 text-xs"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 font-semibold text-red-800">
                        <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                        {cycle.cycleId.toUpperCase()} ({cycle.components.length} components)
                      </span>
                    </div>
                    <p className="mt-1 font-mono text-[11px] text-slate-800">
                      {cycle.description}
                    </p>
                    <p className="mt-1 text-[11px] text-slate-600">
                      {cycle.recommendation}
                    </p>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Ordered Deployment Layers */}
      <div className="rounded border border-[#E2E8F0] bg-white">
        <div className="flex items-center justify-between border-b border-[#E2E8F0] bg-slate-50/70 px-4 py-3">
          <div className="flex items-center gap-2">
            <Layers className="h-4 w-4 text-[#2563EB]" aria-hidden="true" />
            <div>
              <h3 className="text-sm font-semibold text-slate-900">
                Ordered Deployment Sequence ({deploymentLayers.length}{' '}
                {deploymentLayers.length === 1 ? 'Layer' : 'Layers'})
              </h3>
              <p className="text-xs text-slate-500">
                Layer 1 prerequisites should exist or deploy before dependent components in higher layers.
              </p>
            </div>
          </div>
        </div>

        {deploymentLayers.length === 0 ? (
          <div className="p-6 text-center text-xs text-slate-500">
            No deployment layers computed for this analysis.
          </div>
        ) : (
          <div className="divide-y divide-[#E2E8F0]">
            {deploymentLayers.map((layer) => (
              <div key={layer.layer} className="p-4">
                <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="inline-flex h-6 items-center rounded bg-[#172B4D] px-2 text-xs font-semibold text-white">
                      {layer.label}
                    </span>
                    <span className="text-xs font-medium text-slate-700">
                      {layer.role}
                    </span>
                    {layer.hasCycle && (
                      <span className="rounded border border-red-200 bg-red-50 px-2 py-0.5 text-[11px] font-medium text-red-700">
                        Contains Cycle
                      </span>
                    )}
                  </div>

                  <div className="flex items-center gap-2 text-xs text-slate-500">
                    <span>{layer.components.length} components</span>
                    {layer.missingCount > 0 && (
                      <span className="rounded bg-red-50 px-2 py-0.5 font-medium text-red-700">
                        {layer.missingCount} missing from package
                      </span>
                    )}
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
                  {layer.components.map((comp) => {
                    const isSelected = selectedNodeId === comp.id;
                    return (
                      <button
                        key={comp.id}
                        type="button"
                        onClick={() =>
                          onSelectNode(isSelected ? null : comp.id)
                        }
                        className={`flex items-center justify-between gap-2 rounded border px-3 py-2 text-left text-xs transition-colors ${
                          isSelected
                            ? 'border-[#2563EB] bg-blue-50/40 ring-1 ring-[#2563EB]'
                            : 'border-[#E2E8F0] bg-white hover:bg-slate-50'
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="truncate font-mono font-medium text-slate-900">
                            {comp.fullName}
                          </div>
                          <div className="text-[11px] text-slate-500">
                            {comp.metadataType}
                          </div>
                        </div>
                        <div className="flex shrink-0 items-center gap-1">
                          {comp.inCycle && (
                            <span className="rounded bg-red-100 px-1.5 py-0.5 text-[10px] font-semibold text-red-700">
                              Cycle
                            </span>
                          )}
                          <StatusBadge status={comp.missingStatus} />
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
