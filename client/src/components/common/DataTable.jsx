import { useEffect, useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import EmptyState from './EmptyState';
import LoadingState from './LoadingState';

export default function DataTable({
  columns = [],
  data = [],
  rowKey = 'id',
  pageSize = 50,
  isLoading = false,
  loadingMessage = 'Loading records...',
  emptyTitle = 'No matching records',
  emptyDescription = 'Adjust your filters or search query to view results.',
  emptyIcon,
  emptyAction,
  onRowClick,
}) {
  const [currentPage, setCurrentPage] = useState(1);

  useEffect(() => {
    setCurrentPage(1);
  }, [data]);

  const totalItems = data?.length || 0;
  const effectivePageSize = pageSize && pageSize > 0 ? pageSize : totalItems || 1;
  const totalPages = Math.max(1, Math.ceil(totalItems / effectivePageSize));
  const safePage = Math.min(currentPage, totalPages);

  const visibleRows = useMemo(() => {
    if (!data || data.length === 0) return [];
    if (!pageSize || pageSize <= 0 || data.length <= pageSize) return data;
    const start = (safePage - 1) * pageSize;
    return data.slice(start, start + pageSize);
  }, [data, pageSize, safePage]);

  if (isLoading) {
    return <LoadingState message={loadingMessage} />;
  }

  if (!data || data.length === 0) {
    return (
      <EmptyState
        icon={emptyIcon}
        title={emptyTitle}
        description={emptyDescription}
        action={emptyAction}
      />
    );
  }

  const startIdx = pageSize > 0 ? (safePage - 1) * pageSize + 1 : 1;
  const endIdx = pageSize > 0 ? Math.min(safePage * pageSize, totalItems) : totalItems;

  return (
    <div className="overflow-hidden rounded-[16px] border border-[#C3C6D7]/60 bg-white/85 shadow-[0_8px_24px_rgba(0,74,198,0.05)] backdrop-blur-xl">
      <div className="overflow-x-auto">
        <table className="min-w-full border-collapse text-left text-sm">
          <thead>
            <tr className="border-b border-[#C3C6D7]/60 bg-[#F3F3FE]/85">
              {columns.map((col) => (
                <th
                  key={col.key}
                  scope="col"
                  style={col.width ? { width: col.width } : undefined}
                  className={`px-4 py-3 text-[12px] font-semibold uppercase tracking-wide text-[#434655] whitespace-nowrap ${
                    col.align === 'right'
                      ? 'text-right'
                      : col.align === 'center'
                        ? 'text-center'
                        : 'text-left'
                  }`}
                >
                  {col.header}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-[#C3C6D7]/40 bg-transparent">
            {visibleRows.map((row, idx) => {
              const keyValue =
                typeof rowKey === 'function' ? rowKey(row) : row[rowKey] || idx;
              return (
                <tr
                  key={keyValue}
                  onClick={onRowClick ? () => onRowClick(row) : undefined}
                  className={`transition-colors hover:bg-[#F3F3FE]/65 ${
                    onRowClick ? 'cursor-pointer' : ''
                  }`}
                >
                  {columns.map((col) => (
                    <td
                      key={col.key}
                      className={`px-4 py-3 text-[13px] text-[#191B23] ${
                        col.align === 'right'
                          ? 'text-right'
                          : col.align === 'center'
                            ? 'text-center'
                            : 'text-left'
                      } ${col.cellClassName || ''}`}
                    >
                      {col.render ? col.render(row) : row[col.key]}
                    </td>
                  ))}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {pageSize > 0 && totalItems > pageSize && (
        <div className="flex items-center justify-between border-t border-[#C3C6D7]/50 bg-[#F3F3FE]/70 px-4 py-3 text-xs text-[#434655]">
          <span>
            Showing <strong className="text-[#191B23]">{startIdx}</strong>–
            <strong className="text-[#191B23]">{endIdx}</strong> of{' '}
            <strong className="text-[#191B23]">{totalItems}</strong>
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={safePage <= 1}
              onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
              className="inline-flex h-9 items-center gap-1 rounded-[10px] border border-[#C3C6D7]/70 bg-white/85 px-3.5 text-xs font-medium text-[#191B23] hover:bg-[#F3F3FE] disabled:opacity-45"
            >
              <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
              Prev
            </button>
            <span className="px-1.5 font-mono tabular-nums text-[#191B23]">
              Page {safePage} of {totalPages}
            </span>
            <button
              type="button"
              disabled={safePage >= totalPages}
              onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
              className="inline-flex h-9 items-center gap-1 rounded-[10px] border border-[#C3C6D7]/70 bg-white/85 px-3.5 text-xs font-medium text-[#191B23] hover:bg-[#F3F3FE] disabled:opacity-45"
            >
              Next
              <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
