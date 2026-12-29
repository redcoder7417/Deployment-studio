import { useMemo, useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  Columns2,
  FileCode2,
  Rows3,
} from 'lucide-react';
import SearchInput from '../common/SearchInput';
import {
  buildSideBySideRows,
  collapseUnchangedRows,
  tokenizeXmlLine,
} from '../../utils/diffUtils';

const TOKEN_CLASSES = {
  tag: 'text-sky-300',
  attr: 'text-amber-300',
  string: 'text-emerald-300',
  comment: 'text-slate-500 italic',
  text: 'text-slate-200',
};

function HighlightedCode({ text, searchQuery }) {
  const tokens = useMemo(() => tokenizeXmlLine(text), [text]);
  const q = searchQuery.trim().toLowerCase();

  if (!q || !String(text || '').toLowerCase().includes(q)) {
    return (
      <>
        {tokens.map((tok, i) => (
          <span key={i} className={TOKEN_CLASSES[tok.type] || TOKEN_CLASSES.text}>
            {tok.value}
          </span>
        ))}
      </>
    );
  }

  // Highlight matching search substrings cleanly
  const raw = String(text);
  const parts = [];
  let cursor = 0;
  const lower = raw.toLowerCase();

  while (cursor < raw.length) {
    const found = lower.indexOf(q, cursor);
    if (found === -1) {
      parts.push({ text: raw.slice(cursor), match: false });
      break;
    }
    if (found > cursor) {
      parts.push({ text: raw.slice(cursor, found), match: false });
    }
    parts.push({ text: raw.slice(found, found + q.length), match: true });
    cursor = found + q.length;
  }

  return (
    <>
      {parts.map((part, idx) =>
        part.match ? (
          <mark
            key={idx}
            className="rounded-xs bg-amber-400/90 px-0.5 text-slate-950"
          >
            {part.text}
          </mark>
        ) : (
          <span key={idx} className="text-slate-200">
            {part.text}
          </span>
        )
      )}
    </>
  );
}

export default function SideBySideDiffViewer({
  diff,
  metaDiff,
  sourceLabel = 'Source Org',
  targetLabel = 'Target Org',
  sourceFileName,
  targetFileName,
}) {
  const [viewMode, setViewMode] = useState('split'); // 'split' | 'unified'
  const [activeFileTab, setActiveFileTab] = useState('primary'); // 'primary' | 'meta'
  const [onlyChanges, setOnlyChanges] = useState(false);
  const [expandedBlocks, setExpandedBlocks] = useState(() => new Set());
  const [searchQuery, setSearchQuery] = useState('');
  const [activeMatchIdx, setActiveMatchIdx] = useState(0);

  const activeDiff =
    activeFileTab === 'meta' && metaDiff ? metaDiff : diff;

  const sideBySideRows = useMemo(
    () => buildSideBySideRows(activeDiff?.lines || []),
    [activeDiff]
  );

  const visibleSplitRows = useMemo(
    () =>
      collapseUnchangedRows(sideBySideRows, {
        onlyChanges,
        contextLines: 3,
        expandedBlocks,
      }),
    [sideBySideRows, onlyChanges, expandedBlocks]
  );

  const visibleUnifiedRows = useMemo(() => {
    const unified = (activeDiff?.lines || []).map((line) => ({
      kind: 'line',
      change: line.type,
      line,
    }));
    return collapseUnchangedRows(unified, {
      onlyChanges,
      contextLines: 3,
      expandedBlocks,
    });
  }, [activeDiff, onlyChanges, expandedBlocks]);

  const displayedRows =
    viewMode === 'split' ? visibleSplitRows : visibleUnifiedRows;

  const matchIndices = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return [];
    const indices = [];
    displayedRows.forEach((row, idx) => {
      if (row.kind !== 'line') return;
      if (viewMode === 'split') {
        const hitLeft = row.left?.text?.toLowerCase().includes(q);
        const hitRight = row.right?.text?.toLowerCase().includes(q);
        if (hitLeft || hitRight) indices.push(idx);
      } else if (row.line?.text?.toLowerCase().includes(q)) {
        indices.push(idx);
      }
    });
    return indices;
  }, [displayedRows, searchQuery, viewMode]);

  const safeMatchIdx =
    matchIndices.length > 0 ? activeMatchIdx % matchIndices.length : 0;
  const activeRowIndex =
    matchIndices.length > 0 ? matchIndices[safeMatchIdx] : -1;

  if (!activeDiff?.lines) {
    return null;
  }

  const handleExpandBlock = (blockId) => {
    setExpandedBlocks((prev) => {
      const next = new Set(prev);
      next.add(blockId);
      return next;
    });
  };

  return (
    <div className="overflow-hidden rounded border border-[#E2E8F0] bg-white">
      {/* Viewer Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E2E8F0] bg-slate-50 px-3 py-2">
        <div className="flex flex-wrap items-center gap-2">
          <FileCode2 className="h-4 w-4 text-slate-500" aria-hidden="true" />
          <span className="font-mono text-xs font-medium text-slate-700">
            {activeFileTab === 'meta'
              ? `${sourceFileName || targetFileName || 'component'}-meta.xml`
              : sourceFileName || targetFileName || 'metadata.xml'}
          </span>

          {metaDiff && (
            <div className="inline-flex rounded border border-[#E2E8F0] bg-white p-0.5">
              <button
                type="button"
                onClick={() => {
                  setActiveFileTab('primary');
                  setExpandedBlocks(new Set());
                }}
                className={`rounded px-2 py-0.5 text-[11px] font-medium ${
                  activeFileTab === 'primary'
                    ? 'bg-[#2563EB] text-white'
                    : 'text-slate-600 hover:bg-slate-50'
                }`}
              >
                Source / XML
              </button>
              <button
                type="button"
                onClick={() => {
                  setActiveFileTab('meta');
                  setExpandedBlocks(new Set());
                }}
                className={`rounded px-2 py-0.5 text-[11px] font-medium ${
                  activeFileTab === 'meta'
                    ? 'bg-[#2563EB] text-white'
                    : 'text-slate-600 hover:bg-slate-50'
                }`}
              >
                -meta.xml
              </button>
            </div>
          )}

          <div className="inline-flex rounded border border-[#E2E8F0] bg-white p-0.5">
            <button
              type="button"
              onClick={() => setViewMode('split')}
              className={`inline-flex items-center gap-1 rounded px-2 py-0.5 text-[11px] font-medium ${
                viewMode === 'split'
                  ? 'bg-[#172B4D] text-white'
                  : 'text-slate-600 hover:bg-slate-50'
              }`}
            >
              <Columns2 className="h-3 w-3" aria-hidden="true" />
              Side-by-Side
            </button>
            <button
              type="button"
              onClick={() => setViewMode('unified')}
              className={`inline-flex items-center gap-1 rounded px-2 py-0.5 text-[11px] font-medium ${
                viewMode === 'unified'
                  ? 'bg-[#172B4D] text-white'
                  : 'text-slate-600 hover:bg-slate-50'
              }`}
            >
              <Rows3 className="h-3 w-3" aria-hidden="true" />
              Unified
            </button>
          </div>

          <label className="inline-flex cursor-pointer items-center gap-1.5 pl-1 text-xs text-slate-700">
            <input
              type="checkbox"
              checked={onlyChanges}
              onChange={(e) => {
                setOnlyChanges(e.target.checked);
                setExpandedBlocks(new Set());
              }}
              className="h-3.5 w-3.5 rounded border-slate-300 text-[#2563EB]"
            />
            <span>Changes only</span>
          </label>
        </div>

        {/* Search within diff */}
        <div className="flex items-center gap-1.5">
          <SearchInput
            value={searchQuery}
            onChange={(val) => {
              setSearchQuery(val);
              setActiveMatchIdx(0);
            }}
            placeholder="Search in diff..."
            ariaLabel="Search within differences"
            className="w-44 sm:w-52"
          />
          {searchQuery.trim() && (
            <div className="flex items-center gap-1 text-[11px] text-slate-600">
              <span className="tabular-nums">
                {matchIndices.length > 0
                  ? `${safeMatchIdx + 1}/${matchIndices.length}`
                  : '0/0'}
              </span>
              <button
                type="button"
                aria-label="Previous match"
                disabled={matchIndices.length === 0}
                onClick={() =>
                  setActiveMatchIdx((prev) =>
                    matchIndices.length === 0
                      ? 0
                      : (prev - 1 + matchIndices.length) % matchIndices.length
                  )
                }
                className="rounded border border-[#E2E8F0] bg-white p-1 hover:bg-slate-100 disabled:opacity-40"
              >
                <ChevronUp className="h-3 w-3" />
              </button>
              <button
                type="button"
                aria-label="Next match"
                disabled={matchIndices.length === 0}
                onClick={() =>
                  setActiveMatchIdx((prev) =>
                    matchIndices.length === 0
                      ? 0
                      : (prev + 1) % matchIndices.length
                  )
                }
                className="rounded border border-[#E2E8F0] bg-white p-1 hover:bg-slate-100 disabled:opacity-40"
              >
                <ChevronDown className="h-3 w-3" />
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Column Headers */}
      {viewMode === 'split' && (
        <div className="grid grid-cols-2 border-b border-slate-800 bg-slate-900 text-[11px] font-medium text-slate-300">
          <div className="border-r border-slate-800 px-3 py-1.5">
            Source: <span className="text-white">{sourceLabel}</span>
          </div>
          <div className="px-3 py-1.5">
            Target: <span className="text-white">{targetLabel}</span>
          </div>
        </div>
      )}

      {/* Diff Lines */}
      <div className="max-h-[420px] overflow-auto bg-slate-950 font-mono text-[11px] leading-5">
        {viewMode === 'split'
          ? visibleSplitRows.map((row, rowIdx) => {
              if (row.kind === 'collapsed') {
                return (
                  <div
                    key={row.blockId}
                    className="border-y border-slate-800 bg-slate-900/90 px-3 py-1 text-center text-[11px] text-slate-400"
                  >
                    <button
                      type="button"
                      onClick={() => handleExpandBlock(row.blockId)}
                      className="text-sky-400 hover:underline"
                    >
                      Show {row.hiddenCount} unchanged line
                      {row.hiddenCount === 1 ? '' : 's'}
                    </button>
                  </div>
                );
              }

              const isFocusedMatch = rowIdx === activeRowIndex;
              return (
                <div
                  key={`${rowIdx}-${row.left?.lineNumber}-${row.right?.lineNumber}`}
                  className={`grid grid-cols-2 ${
                    isFocusedMatch ? 'ring-1 ring-amber-400 ring-inset' : ''
                  }`}
                >
                  {/* Left: Source */}
                  <div
                    className={`flex min-w-0 border-r border-slate-800 px-2 ${
                      row.left?.marker === '+'
                        ? 'bg-emerald-950/55'
                        : !row.left
                          ? 'bg-slate-900/50'
                          : ''
                    }`}
                  >
                    <span className="w-9 shrink-0 select-none pr-2 text-right text-slate-500">
                      {row.left?.lineNumber ?? ''}
                    </span>
                    <span
                      className={`w-4 shrink-0 select-none font-bold ${
                        row.left?.marker === '+'
                          ? 'text-emerald-400'
                          : 'text-slate-600'
                      }`}
                    >
                      {row.left?.marker ?? ''}
                    </span>
                    <span className="min-w-0 flex-1 whitespace-pre-wrap break-all">
                      {row.left ? (
                        <HighlightedCode
                          text={row.left.text}
                          searchQuery={searchQuery}
                        />
                      ) : null}
                    </span>
                  </div>

                  {/* Right: Target */}
                  <div
                    className={`flex min-w-0 px-2 ${
                      row.right?.marker === '-'
                        ? 'bg-red-950/55'
                        : !row.right
                          ? 'bg-slate-900/50'
                          : ''
                    }`}
                  >
                    <span className="w-9 shrink-0 select-none pr-2 text-right text-slate-500">
                      {row.right?.lineNumber ?? ''}
                    </span>
                    <span
                      className={`w-4 shrink-0 select-none font-bold ${
                        row.right?.marker === '-'
                          ? 'text-red-400'
                          : 'text-slate-600'
                      }`}
                    >
                      {row.right?.marker ?? ''}
                    </span>
                    <span className="min-w-0 flex-1 whitespace-pre-wrap break-all">
                      {row.right ? (
                        <HighlightedCode
                          text={row.right.text}
                          searchQuery={searchQuery}
                        />
                      ) : null}
                    </span>
                  </div>
                </div>
              );
            })
          : visibleUnifiedRows.map((row, rowIdx) => {
              if (row.kind === 'collapsed') {
                return (
                  <div
                    key={row.blockId}
                    className="border-y border-slate-800 bg-slate-900/90 px-3 py-1 text-center text-[11px] text-slate-400"
                  >
                    <button
                      type="button"
                      onClick={() => handleExpandBlock(row.blockId)}
                      className="text-sky-400 hover:underline"
                    >
                      Show {row.hiddenCount} unchanged line
                      {row.hiddenCount === 1 ? '' : 's'}
                    </button>
                  </div>
                );
              }

              const line = row.line;
              const isFocusedMatch = rowIdx === activeRowIndex;
              return (
                <div
                  key={`${rowIdx}-${line.sourceLine}-${line.targetLine}`}
                  className={`flex px-3 ${
                    line.type === 'add'
                      ? 'bg-emerald-950/55'
                      : line.type === 'remove'
                        ? 'bg-red-950/55'
                        : ''
                  } ${isFocusedMatch ? 'ring-1 ring-amber-400 ring-inset' : ''}`}
                >
                  <span className="w-9 shrink-0 select-none pr-2 text-right text-slate-500">
                    {line.sourceLine ?? ''}
                  </span>
                  <span className="w-9 shrink-0 select-none pr-2 text-right text-slate-500">
                    {line.targetLine ?? ''}
                  </span>
                  <span
                    className={`w-4 shrink-0 select-none font-bold ${
                      line.type === 'add'
                        ? 'text-emerald-400'
                        : line.type === 'remove'
                          ? 'text-red-400'
                          : 'text-slate-600'
                    }`}
                  >
                    {line.type === 'add' ? '+' : line.type === 'remove' ? '-' : ' '}
                  </span>
                  <span className="min-w-0 flex-1 whitespace-pre-wrap break-all">
                    <HighlightedCode
                      text={line.text}
                      searchQuery={searchQuery}
                    />
                  </span>
                </div>
              );
            })}
      </div>

      {activeDiff.truncated && (
        <div className="border-t border-[#E2E8F0] bg-amber-50 px-3 py-1.5 text-[11px] text-amber-800">
          Diff preview truncated at 600 lines per file to preserve browser responsiveness.
        </div>
      )}
    </div>
  );
}
