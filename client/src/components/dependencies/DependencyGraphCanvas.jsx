import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Check,
  GitBranch,
  HelpCircle,
  PackagePlus,
  ZoomIn,
  ZoomOut,
  RotateCcw,
} from 'lucide-react';
import StatusBadge from '../common/StatusBadge';

const NODE_W = 220;
const NODE_H = 76;
const COL_GAP = 92;
const ROW_GAP = 14;
const PAD_X = 24;
const PAD_TOP = 54;
const PAD_BOTTOM = 24;

function edgeStrokeProps(edge) {
  if (edge.inCycle) {
    return { stroke: '#DC2626', dash: undefined, marker: 'url(#arrow-cycle)' };
  }
  if (edge.confidence === 'Verified') {
    return { stroke: '#059669', dash: undefined, marker: 'url(#arrow-verified)' };
  }
  if (edge.confidence === 'Inferred') {
    return { stroke: '#2563EB', dash: '5 3', marker: 'url(#arrow-inferred)' };
  }
  return { stroke: '#D97706', dash: '2 3', marker: 'url(#arrow-unknown)' };
}

function nodeBorderClass(node, isSelected, isNeighbor) {
  if (isSelected) {
    return 'border-[#2563EB] ring-2 ring-[#2563EB]/25 bg-blue-50/40';
  }
  if (node.inCycle) {
    return 'border-red-300 bg-red-50/40 hover:border-red-400';
  }
  if (node.metadataType === 'Unknown') {
    return 'border-dashed border-amber-300 bg-amber-50/50 hover:border-amber-400';
  }
  if (isNeighbor) {
    return 'border-blue-300 bg-blue-50/20';
  }
  if (!node.inPackage && node.missingStatus === 'Missing') {
    return 'border-red-200 bg-white hover:border-red-300';
  }
  return 'border-[#E2E8F0] bg-white hover:border-slate-300';
}

export default function DependencyGraphCanvas({
  graph,
  selectedNodeId,
  onSelectNode,
  onAddDependency,
  draftComponentKeys = new Set(),
}) {
  const [confidenceFilter, setConfidenceFilter] = useState('ALL');
  const [missingOnly, setMissingOnly] = useState(false);
  const [zoom, setZoom] = useState(1);

  const visibleEdges = useMemo(() => {
    const edges = graph?.edges || [];
    return edges.filter((e) => {
      if (confidenceFilter !== 'ALL' && e.confidence !== confidenceFilter) {
        return false;
      }
      if (missingOnly && e.inPackage) {
        return false;
      }
      return true;
    });
  }, [graph, confidenceFilter, missingOnly]);

  // Build column columns from deploymentLayers + optional Unknown column
  const columns = useMemo(() => {
    const cols = (graph?.deploymentLayers || []).map((layer) => ({
      key: `layer-${layer.layer}`,
      title: `Layer ${layer.layer}`,
      subtitle: layer.role,
      hasCycle: layer.hasCycle,
      nodes: layer.components,
    }));

    const unknownNodes = (graph?.nodes || []).filter(
      (n) => n.metadataType === 'Unknown'
    );
    if (unknownNodes.length > 0 && confidenceFilter !== 'Verified' && confidenceFilter !== 'Inferred') {
      cols.push({
        key: 'layer-unknown',
        title: 'Unverified',
        subtitle: 'XML / Tooling Unavailable',
        hasCycle: false,
        nodes: unknownNodes,
      });
    }
    return cols;
  }, [graph, confidenceFilter]);

  // Compute deterministic coordinates for every node
  const layout = useMemo(() => {
    const positions = new Map();
    let maxRows = 1;

    columns.forEach((col, colIdx) => {
      if (col.nodes.length > maxRows) maxRows = col.nodes.length;
      const x = PAD_X + colIdx * (NODE_W + COL_GAP);
      col.nodes.forEach((node, rowIdx) => {
        const y = PAD_TOP + rowIdx * (NODE_H + ROW_GAP);
        positions.set(node.id, { x, y, colIdx, rowIdx, node });
      });
    });

    const width = Math.max(
      640,
      PAD_X * 2 + Math.max(columns.length, 1) * NODE_W + Math.max(columns.length - 1, 0) * COL_GAP
    );
    const height = Math.max(
      260,
      PAD_TOP + maxRows * NODE_H + Math.max(maxRows - 1, 0) * ROW_GAP + PAD_BOTTOM
    );

    return { positions, width, height };
  }, [columns]);

  // Connected neighbor highlight set when a node is selected
  const { connectedNodeIds, connectedEdgeIds } = useMemo(() => {
    const nSet = new Set();
    const eSet = new Set();
    if (!selectedNodeId) return { connectedNodeIds: nSet, connectedEdgeIds: eSet };

    nSet.add(selectedNodeId);
    for (const e of visibleEdges) {
      if (e.sourceId === selectedNodeId || e.targetId === selectedNodeId) {
        nSet.add(e.sourceId);
        nSet.add(e.targetId);
        eSet.add(e.id);
      }
    }
    return { connectedNodeIds: nSet, connectedEdgeIds: eSet };
  }, [selectedNodeId, visibleEdges]);

  const selectedNode = useMemo(
    () => (graph?.nodes || []).find((n) => n.id === selectedNodeId) || null,
    [graph, selectedNodeId]
  );

  const selectedDependsOn = useMemo(
    () =>
      selectedNodeId
        ? (graph?.edges || []).filter((e) => e.sourceId === selectedNodeId)
        : [],
    [graph, selectedNodeId]
  );

  const selectedUsedBy = useMemo(
    () =>
      selectedNodeId
        ? (graph?.edges || []).filter((e) => e.targetId === selectedNodeId)
        : [],
    [graph, selectedNodeId]
  );

  if (!graph || (graph.nodes || []).length === 0) {
    return (
      <div className="rounded border border-dashed border-[#E2E8F0] bg-white p-8 text-center text-xs text-slate-500">
        No dependency nodes available to visualize.
      </div>
    );
  }

  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
      {/* Main Layered Graph Canvas */}
      <div className="rounded border border-[#E2E8F0] bg-white lg:col-span-8">
        {/* Toolbar & Legend */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E2E8F0] bg-slate-50/70 px-3.5 py-2.5">
          <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-600">
            <span className="inline-flex items-center gap-1.5 font-medium text-slate-700">
              <span className="inline-block h-0.5 w-4 bg-[#059669]" />
              Verified
            </span>
            <span className="inline-flex items-center gap-1.5 font-medium text-slate-700">
              <span className="inline-block h-0.5 w-4 border-t-2 border-dashed border-[#2563EB]" />
              Inferred
            </span>
            <span className="inline-flex items-center gap-1.5 font-medium text-slate-700">
              <span className="inline-block h-0.5 w-4 border-t-2 border-dotted border-[#D97706]" />
              Unknown
            </span>
            <span className="inline-flex items-center gap-1.5 font-medium text-slate-700">
              <span className="inline-block h-0.5 w-4 bg-[#DC2626]" />
              Cycle
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Filter graph edges by confidence"
              value={confidenceFilter}
              onChange={(e) => setConfidenceFilter(e.target.value)}
              className="h-7 rounded border border-[#E2E8F0] bg-white px-2 text-xs text-slate-700 focus:border-[#2563EB] focus:outline-none"
            >
              <option value="ALL">All Confidence</option>
              <option value="Verified">Verified Only</option>
              <option value="Inferred">Inferred Only</option>
              <option value="Unknown">Unknown Only</option>
            </select>

            <label className="inline-flex cursor-pointer items-center gap-1.5 rounded border border-[#E2E8F0] bg-white px-2 py-1 text-xs text-slate-700">
              <input
                type="checkbox"
                checked={missingOnly}
                onChange={(e) => setMissingOnly(e.target.checked)}
                className="h-3 w-3 rounded border-slate-300 text-[#2563EB]"
              />
              <span>Missing Only</span>
            </label>

            <div className="inline-flex items-center rounded border border-[#E2E8F0] bg-white">
              <button
                type="button"
                aria-label="Zoom out graph"
                onClick={() => setZoom((z) => Math.max(0.65, Number((z - 0.1).toFixed(2))))}
                className="p-1.5 text-slate-600 hover:bg-slate-50"
              >
                <ZoomOut className="h-3.5 w-3.5" />
              </button>
              <span className="border-x border-[#E2E8F0] px-2 text-[11px] font-medium tabular-nums text-slate-600">
                {Math.round(zoom * 100)}%
              </span>
              <button
                type="button"
                aria-label="Zoom in graph"
                onClick={() => setZoom((z) => Math.min(1.4, Number((z + 0.1).toFixed(2))))}
                className="p-1.5 text-slate-600 hover:bg-slate-50"
              >
                <ZoomIn className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                aria-label="Reset graph zoom"
                onClick={() => setZoom(1)}
                className="border-l border-[#E2E8F0] p-1.5 text-slate-600 hover:bg-slate-50"
              >
                <RotateCcw className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        </div>

        {/* Scrollable Layered Graph Viewport */}
        <div className="overflow-auto bg-[#F8FAFC] p-2" style={{ maxHeight: 540 }}>
          <div
            className="relative origin-top-left transition-transform duration-150"
            style={{
              width: layout.width,
              height: layout.height,
              transform: `scale(${zoom})`,
            }}
          >
            {/* Column Headers */}
            {columns.map((col, colIdx) => (
              <div
                key={col.key}
                style={{
                  left: PAD_X + colIdx * (NODE_W + COL_GAP),
                  top: 10,
                  width: NODE_W,
                }}
                className="absolute flex items-center justify-between border-b border-slate-200 pb-1.5"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-800">
                    <span>{col.title}</span>
                    {col.hasCycle && (
                      <span className="rounded bg-red-100 px-1.5 py-0.2 text-[10px] font-semibold text-red-700">
                        Cycle
                      </span>
                    )}
                  </div>
                  <div className="truncate text-[10px] text-slate-500">
                    {col.subtitle}
                  </div>
                </div>
                <span className="rounded bg-slate-200/70 px-1.5 py-0.5 text-[10px] font-medium text-slate-700">
                  {col.nodes.length}
                </span>
              </div>
            ))}

            {/* SVG Directional Edges */}
            <svg
              width={layout.width}
              height={layout.height}
              className="pointer-events-none absolute inset-0"
              aria-hidden="true"
            >
              <defs>
                <marker
                  id="arrow-verified"
                  viewBox="0 0 10 10"
                  refX="8"
                  refY="5"
                  markerWidth="6"
                  markerHeight="6"
                  orient="auto-start-reverse"
                >
                  <path d="M 0 1 L 10 5 L 0 9 z" fill="#059669" />
                </marker>
                <marker
                  id="arrow-inferred"
                  viewBox="0 0 10 10"
                  refX="8"
                  refY="5"
                  markerWidth="6"
                  markerHeight="6"
                  orient="auto-start-reverse"
                >
                  <path d="M 0 1 L 10 5 L 0 9 z" fill="#2563EB" />
                </marker>
                <marker
                  id="arrow-unknown"
                  viewBox="0 0 10 10"
                  refX="8"
                  refY="5"
                  markerWidth="6"
                  markerHeight="6"
                  orient="auto-start-reverse"
                >
                  <path d="M 0 1 L 10 5 L 0 9 z" fill="#D97706" />
                </marker>
                <marker
                  id="arrow-cycle"
                  viewBox="0 0 10 10"
                  refX="8"
                  refY="5"
                  markerWidth="6"
                  markerHeight="6"
                  orient="auto-start-reverse"
                >
                  <path d="M 0 1 L 10 5 L 0 9 z" fill="#DC2626" />
                </marker>
              </defs>

              {visibleEdges.map((edge) => {
                const srcPos = layout.positions.get(edge.sourceId);
                const tgtPos = layout.positions.get(edge.targetId);
                if (!srcPos || !tgtPos) return null;

                // Edge flows from dependent (source) -> prerequisite (target), or left/right dynamically
                let x1;
                let y1;
                let x2;
                let y2;
                let d;

                if (srcPos.colIdx > tgtPos.colIdx) {
                  // Dependent is to the right of prerequisite: connect left of src -> right of tgt
                  x1 = srcPos.x;
                  y1 = srcPos.y + NODE_H / 2;
                  x2 = tgtPos.x + NODE_W;
                  y2 = tgtPos.y + NODE_H / 2;
                  const dx = Math.max(40, Math.abs(x1 - x2) * 0.45);
                  d = `M ${x1} ${y1} C ${x1 - dx} ${y1}, ${x2 + dx} ${y2}, ${x2} ${y2}`;
                } else if (srcPos.colIdx < tgtPos.colIdx) {
                  // Source is left of target (e.g. Unknown column on right)
                  x1 = srcPos.x + NODE_W;
                  y1 = srcPos.y + NODE_H / 2;
                  x2 = tgtPos.x;
                  y2 = tgtPos.y + NODE_H / 2;
                  const dx = Math.max(40, Math.abs(x2 - x1) * 0.45);
                  d = `M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}`;
                } else {
                  // Same column (circular cycle / intra-layer edge): arc along right side
                  x1 = srcPos.x + NODE_W;
                  y1 = srcPos.y + NODE_H / 2 - 6;
                  x2 = tgtPos.x + NODE_W;
                  y2 = tgtPos.y + NODE_H / 2 + 6;
                  const curveX = x1 + 42;
                  d = `M ${x1} ${y1} C ${curveX} ${y1}, ${curveX} ${y2}, ${x2} ${y2}`;
                }

                const style = edgeStrokeProps(edge);
                const dimmed = selectedNodeId && !connectedEdgeIds.has(edge.id);

                return (
                  <path
                    key={edge.id}
                    d={d}
                    fill="none"
                    stroke={style.stroke}
                    strokeWidth={connectedEdgeIds.has(edge.id) ? 2.2 : 1.5}
                    strokeDasharray={style.dash}
                    markerEnd={style.marker}
                    opacity={dimmed ? 0.16 : 0.88}
                  />
                );
              })}
            </svg>

            {/* Interactive Component Nodes */}
            {Array.from(layout.positions.values()).map(({ x, y, node }) => {
              const isSelected = selectedNodeId === node.id;
              const isNeighbor = connectedNodeIds.has(node.id);
              const dimmed = selectedNodeId && !isNeighbor;

              return (
                <button
                  key={node.id}
                  type="button"
                  onClick={() => onSelectNode(isSelected ? null : node.id)}
                  style={{ left: x, top: y, width: NODE_W, height: NODE_H }}
                  className={`absolute flex flex-col justify-between rounded border px-2.5 py-2 text-left shadow-[0_1px_2px_rgba(15,23,42,0.04)] transition-all focus:outline-none ${nodeBorderClass(
                    node,
                    isSelected,
                    isNeighbor
                  )} ${dimmed ? 'opacity-40' : 'opacity-100'}`}
                >
                  <div className="flex items-center justify-between gap-1">
                    <span className="truncate rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-700">
                      {node.metadataType}
                    </span>
                    <StatusBadge status={node.missingStatus} />
                  </div>

                  <div
                    title={node.fullName}
                    className="truncate font-mono text-xs font-semibold text-slate-900"
                  >
                    {node.fullName}
                  </div>

                  <div className="flex items-center justify-between text-[10px] text-slate-500">
                    <span>
                      Deps: <strong>{node.dependsOnCount}</strong> · Used by:{' '}
                      <strong>{node.usedByCount}</strong>
                    </span>
                    {node.inCycle && (
                      <span className="font-semibold text-red-600">Cyclic</span>
                    )}
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Node & Evidence Inspector Panel */}
      <div className="rounded border border-[#E2E8F0] bg-white p-4 lg:col-span-4">
        {!selectedNode ? (
          <div className="flex h-full flex-col items-center justify-center py-8 text-center">
            <GitBranch className="mb-2 h-6 w-6 text-slate-400" aria-hidden="true" />
            <h3 className="text-sm font-semibold text-slate-800">
              Component Evidence Inspector
            </h3>
            <p className="mt-1 max-w-xs text-xs text-slate-500">
              Click any component node in the graph or deployment layers to inspect its prerequisites, dependents, and detection evidence.
            </p>
          </div>
        ) : (
          <div className="space-y-4">
            <div className="border-b border-[#E2E8F0] pb-3">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="rounded bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-700">
                  {selectedNode.metadataType}
                </span>
                <StatusBadge status={selectedNode.missingStatus} showDot />
                {selectedNode.deploymentLayer && (
                  <span className="rounded border border-blue-200 bg-blue-50 px-2 py-0.5 text-xs font-medium text-blue-700">
                    Layer {selectedNode.deploymentLayer}
                  </span>
                )}
              </div>
              <h3 className="mt-2 break-all font-mono text-sm font-semibold text-slate-900">
                {selectedNode.fullName}
              </h3>
              {selectedNode.inCycle && (
                <div className="mt-2 flex items-center gap-1.5 rounded border border-red-200 bg-red-50 px-2.5 py-1.5 text-xs text-red-800">
                  <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-red-600" />
                  <span>Part of circular dependency ({selectedNode.cycleGroupId})</span>
                </div>
              )}
            </div>

            {/* Upstream Prerequisites (Depends On) */}
            <div>
              <h4 className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-600">
                Depends On ({selectedDependsOn.length})
              </h4>
              {selectedDependsOn.length === 0 ? (
                <p className="text-xs text-slate-500">
                  No outgoing dependencies detected for this component.
                </p>
              ) : (
                <ul className="max-h-48 space-y-2 overflow-y-auto pr-1">
                  {selectedDependsOn.map((edge) => (
                    <li
                      key={edge.id}
                      className="rounded border border-[#E2E8F0] bg-slate-50/70 p-2.5 text-xs"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <button
                          type="button"
                          onClick={() => onSelectNode(edge.targetId)}
                          className="flex min-w-0 items-center gap-1 font-mono font-medium text-[#2563EB] hover:underline"
                        >
                          <ArrowRight className="h-3 w-3 shrink-0" />
                          <span className="truncate">{edge.targetName}</span>
                        </button>
                        <StatusBadge status={edge.confidence} />
                      </div>
                      <div className="mt-1 flex flex-wrap items-center justify-between gap-1.5 text-[11px] text-slate-500">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span>{edge.targetType}</span>
                          <span>·</span>
                          <span>{edge.detectionMethod}</span>
                          <span>·</span>
                          <StatusBadge status={edge.missingStatus} />
                        </div>
                        {onAddDependency &&
                          !edge.inPackage &&
                          edge.targetType !== 'Unknown' && (() => {
                            const inDraft = draftComponentKeys.has(
                              `${edge.targetType}::${edge.targetName.toLowerCase()}`
                            );
                            return (
                              <button
                                type="button"
                                disabled={inDraft}
                                onClick={() => onAddDependency(edge)}
                                className={`inline-flex items-center gap-1 rounded border px-2 py-0.5 text-[11px] font-medium ${
                                  inDraft
                                    ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                                    : 'border-[#E2E8F0] bg-white text-[#2563EB] hover:bg-blue-50'
                                }`}
                              >
                                {inDraft ? (
                                  <>
                                    <Check className="h-3 w-3" />
                                    In Draft
                                  </>
                                ) : (
                                  <>
                                    <PackagePlus className="h-3 w-3" />
                                    Add
                                  </>
                                )}
                              </button>
                            );
                          })()}
                      </div>
                      {edge.evidence && (
                        <p className="mt-1 text-[11px] text-slate-600">
                          {edge.evidence}
                        </p>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </div>

            {/* Downstream Consumers (Used By) */}
            <div>
              <h4 className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-600">
                Used By ({selectedUsedBy.length})
              </h4>
              {selectedUsedBy.length === 0 ? (
                <p className="text-xs text-slate-500">
                  No components in this analysis depend on this item.
                </p>
              ) : (
                <ul className="max-h-40 space-y-1.5 overflow-y-auto pr-1">
                  {selectedUsedBy.map((edge) => (
                    <li
                      key={edge.id}
                      className="flex items-center justify-between gap-2 rounded border border-[#E2E8F0] bg-white px-2.5 py-2 text-xs"
                    >
                      <button
                        type="button"
                        onClick={() => onSelectNode(edge.sourceId)}
                        className="min-w-0 truncate font-mono font-medium text-[#2563EB] hover:underline"
                      >
                        {edge.sourceName}
                      </button>
                      <div className="flex shrink-0 items-center gap-1.5">
                        <span className="text-[11px] text-slate-500">
                          {edge.sourceType}
                        </span>
                        <StatusBadge status={edge.confidence} />
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            {selectedNode.metadataType === 'Unknown' && (
              <div className="flex items-start gap-2 rounded border border-amber-200 bg-amber-50 p-2.5 text-xs text-amber-900">
                <HelpCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
                <span>
                  Unverified dependency guard: XML or Tooling data was unavailable, so hidden dependencies may exist.
                </span>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
