import { useMemo, useState } from 'react';
import {
  ArrowUpDown,
  ChevronLeft,
  ChevronRight,
  Eye,
  FileCode2,
  FolderSearch,
} from 'lucide-react';
import DataTable from '../common/DataTable';
import StatusBadge from '../common/StatusBadge';

const PAGE_SIZE = 25;

function formatModifiedDate(iso) {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toISOString().slice(0, 16).replace('T', ' ');
}

export default function MetadataTable({
  components = [],
  isLoading = false,
  selectedFullNames = [],
  onToggleSelect,
  onToggleSelectAllVisible,
  onViewDetails,
  onRetrieveXml,
  retrievingFullName = null,
}) {
  const [sortField, setSortField] = useState('fullName');
  const [sortDir, setSortDir] = useState('asc');
  const [currentPage, setCurrentPage] = useState(1);

  const sortedComponents = useMemo(() => {
    const copy = [...components];
    copy.sort((a, b) => {
      let valA = a[sortField] ?? '';
      let valB = b[sortField] ?? '';

      if (sortField === 'apiVersion') {
        valA = Number(valA || 0);
        valB = Number(valB || 0);
        return sortDir === 'asc' ? valA - valB : valB - valA;
      }

      const strA = String(valA).toLowerCase();
      const strB = String(valB).toLowerCase();
      if (strA === strB) return 0;
      const cmp = strA < strB ? -1 : 1;
      return sortDir === 'asc' ? cmp : -cmp;
    });
    return copy;
  }, [components, sortField, sortDir]);

  const totalPages = Math.max(1, Math.ceil(sortedComponents.length / PAGE_SIZE));
  const safePage = Math.min(currentPage, totalPages);

  const paginatedRows = useMemo(() => {
    const start = (safePage - 1) * PAGE_SIZE;
    return sortedComponents.slice(start, start + PAGE_SIZE);
  }, [sortedComponents, safePage]);

  const selectedSet = useMemo(
    () => new Set(selectedFullNames),
    [selectedFullNames]
  );

  const allVisibleSelected =
    paginatedRows.length > 0 &&
    paginatedRows.every((row) => selectedSet.has(row.fullName));

  const toggleSort = (field) => {
    setCurrentPage(1);
    if (sortField === field) {
      setSortDir((prev) => (prev === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortField(field);
      setSortDir('asc');
    }
  };

  const renderSortHeader = (label, field) => (
    <button
      type="button"
      onClick={() => toggleSort(field)}
      className="inline-flex items-center gap-1 uppercase hover:text-slate-900"
    >
      <span>{label}</span>
      <ArrowUpDown className="h-3 w-3 text-slate-400" aria-hidden="true" />
    </button>
  );

  const columns = [
    {
      key: 'select',
      width: '36px',
      header: (
        <input
          type="checkbox"
          aria-label="Select all visible components"
          checked={allVisibleSelected}
          onChange={() => onToggleSelectAllVisible?.(paginatedRows)}
          className="h-3.5 w-3.5 rounded border-slate-300 text-[#2563EB]"
        />
      ),
      render: (row) => (
        <input
          type="checkbox"
          aria-label={`Select ${row.fullName}`}
          checked={selectedSet.has(row.fullName)}
          onChange={() => onToggleSelect?.(row.fullName)}
          className="h-3.5 w-3.5 rounded border-slate-300 text-[#2563EB]"
        />
      ),
    },
    {
      key: 'fullName',
      header: renderSortHeader('Component Name', 'fullName'),
      render: (row) => (
        <div className={row.inventoryState === 'Deleted' ? 'opacity-65' : ''}>
          <div className="font-mono text-xs font-medium text-slate-900">
            {row.fullName}
          </div>
          {row.tableEnumOrId && (
            <div className="text-[11px] text-slate-500">
              Object: {row.tableEnumOrId}
            </div>
          )}
        </div>
      ),
    },
    {
      key: 'metadataType',
      header: 'Metadata Type',
      render: (row) => (
        <span className="rounded bg-slate-100 px-2 py-0.5 text-xs text-slate-700">
          {row.metadataType}
        </span>
      ),
    },
    {
      key: 'apiVersion',
      header: renderSortHeader('API Version', 'apiVersion'),
      align: 'center',
      render: (row) => (
        <span className="tabular-nums text-xs text-slate-600">
          {row.apiVersion !== null && row.apiVersion !== undefined
            ? row.apiVersion
            : '—'}
        </span>
      ),
    },
    {
      key: 'namespacePrefix',
      header: 'Namespace',
      render: (row) => (
        <span className="text-xs text-slate-600">
          {row.namespacePrefix || '—'}
        </span>
      ),
    },
    {
      key: 'createdDate',
      header: renderSortHeader('Created', 'createdDate'),
      cellClassName: 'whitespace-nowrap text-xs text-slate-500 tabular-nums',
      render: (row) => formatModifiedDate(row.createdDate),
    },
    {
      key: 'lastModifiedDate',
      header: renderSortHeader('Last Modified', 'lastModifiedDate'),
      cellClassName: 'whitespace-nowrap text-xs text-slate-500 tabular-nums',
      render: (row) => formatModifiedDate(row.lastModifiedDate),
    },
    {
      key: 'status',
      header: 'Status',
      render: (row) => (
        <div className="flex items-center gap-1.5">
          <StatusBadge
            status={
              row.inventoryState === 'Deleted'
                ? 'Deleted'
                : row.status || 'Available'
            }
          />
          {row.hasXml && (
            <span className="rounded border border-emerald-200 bg-emerald-50 px-1.5 py-0.5 text-[10px] font-medium text-emerald-700">
              XML
            </span>
          )}
        </div>
      ),
    },
    {
      key: 'actions',
      header: 'Actions',
      align: 'right',
      render: (row) => {
        const isRetrieving = retrievingFullName === row.fullName;
        return (
          <div className="flex items-center justify-end gap-1.5">
            <button
              type="button"
              onClick={() => onViewDetails(row)}
              className="inline-flex h-7 items-center gap-1 rounded border border-[#E2E8F0] bg-white px-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              <Eye className="h-3.5 w-3.5 text-slate-500" aria-hidden="true" />
              View Details
            </button>
            <button
              type="button"
              onClick={() => onRetrieveXml(row)}
              disabled={isRetrieving}
              className="inline-flex h-7 items-center gap-1 rounded border border-[#E2E8F0] bg-white px-2 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
            >
              <FileCode2
                className="h-3.5 w-3.5 text-[#2563EB]"
                aria-hidden="true"
              />
              {isRetrieving ? 'Retrieving...' : 'Retrieve XML'}
            </button>
          </div>
        );
      },
    },
  ];

  return (
    <div className="space-y-3">
      <DataTable
        columns={columns}
        data={paginatedRows}
        rowKey="id"
        isLoading={isLoading}
        loadingMessage="Retrieving metadata components from Salesforce..."
        emptyIcon={FolderSearch}
        emptyTitle="No metadata components found"
        emptyDescription="Salesforce returned zero components matching the selected metadata type and search filter."
      />

      {!isLoading && sortedComponents.length > PAGE_SIZE && (
        <div className="flex items-center justify-between rounded border border-[#E2E8F0] bg-white px-3.5 py-2 text-xs text-slate-600">
          <div>
            Showing{' '}
            <strong className="text-slate-900">
              {(safePage - 1) * PAGE_SIZE + 1}
            </strong>
            –
            <strong className="text-slate-900">
              {Math.min(safePage * PAGE_SIZE, sortedComponents.length)}
            </strong>{' '}
            of{' '}
            <strong className="text-slate-900">{sortedComponents.length}</strong>{' '}
            components
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
              disabled={safePage <= 1}
              className="inline-flex h-7 items-center gap-1 rounded border border-[#E2E8F0] bg-white px-2 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-45"
            >
              <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
              Prev
            </button>
            <span className="px-2 tabular-nums">
              Page {safePage} of {totalPages}
            </span>
            <button
              type="button"
              onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
              disabled={safePage >= totalPages}
              className="inline-flex h-7 items-center gap-1 rounded border border-[#E2E8F0] bg-white px-2 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-45"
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
