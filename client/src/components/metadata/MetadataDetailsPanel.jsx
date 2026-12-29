import { FileCode2, GitCompareArrows, Loader2 } from 'lucide-react';
import Modal from '../common/Modal';
import StatusBadge from '../common/StatusBadge';
import MetadataXmlViewer from './MetadataXmlViewer';

function formatDate(isoString) {
  if (!isoString) return '—';
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return isoString;
  return date.toISOString().slice(0, 16).replace('T', ' ');
}

export default function MetadataDetailsPanel({
  isOpen,
  onClose,
  component,
  isLoading,
  isRetrievingXml,
  onRetrieveXml,
  onCheckAvailability,
  canCheckAvailability = false,
  organizationName,
}) {
  if (!isOpen) return null;

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={component?.name || 'Component Details'}
      subtitle={
        component
          ? `${component.metadataType} • ${organizationName || ''}`
          : 'Loading metadata details...'
      }
      maxWidth="max-w-3xl"
      footer={
        <>
          <button
            type="button"
            onClick={onClose}
            className="h-8.5 rounded border border-[#E2E8F0] bg-white px-3.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            Close
          </button>
          {component && canCheckAvailability && (
            <button
              type="button"
              onClick={() => onCheckAvailability?.(component)}
              className="inline-flex h-8.5 items-center gap-1.5 rounded border border-[#E2E8F0] bg-white px-3.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              <GitCompareArrows className="h-3.5 w-3.5 text-[#2563EB]" aria-hidden="true" />
              Check in Another Org
            </button>
          )}
          {component && (
            <button
              type="button"
              onClick={() => onRetrieveXml(component)}
              disabled={isRetrievingXml}
              className="inline-flex h-8.5 items-center gap-1.5 rounded bg-[#2563EB] px-4 text-xs font-medium text-white hover:bg-[#1D4ED8] disabled:opacity-50"
            >
              {isRetrievingXml ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <FileCode2 className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              {isRetrievingXml
                ? 'Retrieving XML...'
                : component.hasXml
                  ? 'Refresh XML'
                  : 'Retrieve XML'}
            </button>
          )}
        </>
      }
    >
      {isLoading ? (
        <div className="flex items-center justify-center py-10 text-xs text-slate-600">
          <Loader2
            className="mr-2 h-4 w-4 animate-spin text-[#2563EB]"
            aria-hidden="true"
          />
          Loading component details...
        </div>
      ) : component ? (
        <div className="space-y-4">
          <div className="grid grid-cols-1 gap-3 rounded border border-[#E2E8F0] bg-slate-50 p-3.5 sm:grid-cols-2">
            <div>
              <div className="text-[11px] font-medium uppercase tracking-wide text-slate-500">
                Component Name
              </div>
              <div className="mt-0.5 text-xs font-semibold text-slate-900">
                {component.name}
              </div>
            </div>
            <div>
              <div className="text-[11px] font-medium uppercase tracking-wide text-slate-500">
                Full API Name
              </div>
              <div className="mt-0.5 font-mono text-xs text-slate-800">
                {component.fullName}
              </div>
            </div>
            <div>
              <div className="text-[11px] font-medium uppercase tracking-wide text-slate-500">
                Metadata Type
              </div>
              <div className="mt-0.5 text-xs text-slate-800">
                {component.metadataType}
              </div>
            </div>
            <div>
              <div className="text-[11px] font-medium uppercase tracking-wide text-slate-500">
                Organization
              </div>
              <div className="mt-0.5 text-xs text-slate-800">
                {organizationName || component.organizationId || '—'}
              </div>
            </div>
            <div>
              <div className="text-[11px] font-medium uppercase tracking-wide text-slate-500">
                Namespace
              </div>
              <div className="mt-0.5 text-xs text-slate-800">
                {component.namespacePrefix || '—'}
              </div>
            </div>
            <div>
              <div className="text-[11px] font-medium uppercase tracking-wide text-slate-500">
                API Version
              </div>
              <div className="mt-0.5 tabular-nums text-xs text-slate-800">
                {component.apiVersion !== null && component.apiVersion !== undefined
                  ? component.apiVersion
                  : '—'}
              </div>
            </div>
            <div>
              <div className="text-[11px] font-medium uppercase tracking-wide text-slate-500">
                Created
              </div>
              <div className="mt-0.5 tabular-nums text-xs text-slate-800">
                {formatDate(component.createdDate)}
                {component.createdBy ? ` • ${component.createdBy}` : ''}
              </div>
            </div>
            <div>
              <div className="text-[11px] font-medium uppercase tracking-wide text-slate-500">
                Last Modified
              </div>
              <div className="mt-0.5 tabular-nums text-xs text-slate-800">
                {formatDate(component.lastModifiedDate)}
                {component.lastModifiedBy ? ` • ${component.lastModifiedBy}` : ''}
              </div>
            </div>
            <div>
              <div className="text-[11px] font-medium uppercase tracking-wide text-slate-500">
                Source of Information
              </div>
              <div className="mt-0.5 text-xs text-slate-800">
                {component.source}
              </div>
            </div>
            <div>
              <div className="text-[11px] font-medium uppercase tracking-wide text-slate-500">
                Status
              </div>
              <div className="mt-0.5">
                <StatusBadge status={component.status || 'Available'} />
              </div>
            </div>
            <div>
              <div className="text-[11px] font-medium uppercase tracking-wide text-slate-500">
                XML Availability
              </div>
              <div className="mt-0.5 text-xs font-medium text-slate-800">
                {component.hasXml ? 'Retrieved & Available' : 'Not retrieved yet'}
              </div>
            </div>
          </div>

          {component.hasXml && component.xml ? (
            <MetadataXmlViewer
              xml={component.xml}
              metaXml={component.metaXml}
              fileName={component.primaryFileName}
              fullName={component.fullName}
            />
          ) : (
            <div className="rounded border border-dashed border-[#E2E8F0] bg-slate-50/70 px-4 py-5 text-center text-xs text-slate-500">
              XML has not been retrieved for this component yet. Click{' '}
              <strong>Retrieve XML</strong> to fetch the actual definition from Salesforce.
            </div>
          )}
        </div>
      ) : null}
    </Modal>
  );
}
