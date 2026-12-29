import { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  GitCompareArrows,
  Loader2,
  RefreshCw,
} from 'lucide-react';
import metadataService from '../../services/metadataService';
import Modal from '../common/Modal';
import FilterDropdown from '../common/FilterDropdown';
import StatusBadge from '../common/StatusBadge';

const AVAILABILITY_DISPLAY = {
  AVAILABLE_IN_BOTH: { label: 'Available in Both', badge: 'Succeeded' },
  SOURCE_ONLY: { label: 'Source Only', badge: 'Pending' },
  TARGET_ONLY: { label: 'Target Only', badge: 'In Progress' },
  MISSING_IN_BOTH: { label: 'Missing in Both', badge: 'Failed' },
  UNVERIFIED: { label: 'Unverified', badge: 'Disconnected' },
};

function formatShortDate(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toISOString().slice(0, 16).replace('T', ' ');
}

export default function ComponentAvailabilityModal({
  isOpen,
  onClose,
  sourceOrg,
  connectedOrgs = [],
  componentsToCheck = [],
}) {
  const targetOptions = useMemo(
    () =>
      connectedOrgs
        .filter((org) => org.id !== sourceOrg?.id)
        .map((org) => ({
          value: org.id,
          label: `${org.name} (${org.alias})`,
        })),
    [connectedOrgs, sourceOrg?.id]
  );

  const [targetOrgId, setTargetOrgId] = useState('');
  const [isChecking, setIsChecking] = useState(false);
  const [error, setError] = useState('');
  const [report, setReport] = useState(null);

  useEffect(() => {
    if (!isOpen) return;
    setReport(null);
    setError('');
    if (targetOptions.length > 0) {
      setTargetOrgId((prev) =>
        targetOptions.some((opt) => opt.value === prev)
          ? prev
          : targetOptions[0].value
      );
    } else {
      setTargetOrgId('');
    }
  }, [isOpen, targetOptions]);

  const runCheck = async (refresh = false) => {
    if (!sourceOrg?.id || !targetOrgId || componentsToCheck.length === 0) {
      return;
    }

    setIsChecking(true);
    setError('');

    try {
      const res = await metadataService.checkAvailability({
        sourceOrgId: sourceOrg.id,
        targetOrgId,
        components: componentsToCheck.map((c) => ({
          metadataType: c.metadataType,
          fullName: c.fullName,
        })),
        refresh,
        autoSync: true,
      });
      setReport(res.data);
    } catch (err) {
      setError(err.message || 'Failed to check cross-org component availability.');
    } finally {
      setIsChecking(false);
    }
  };

  useEffect(() => {
    if (isOpen && sourceOrg?.id && targetOrgId && componentsToCheck.length > 0) {
      runCheck(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, targetOrgId]);

  if (!isOpen) return null;

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title="Cross-Org Component Availability"
      subtitle={`Verify whether ${componentsToCheck.length} component${
        componentsToCheck.length === 1 ? '' : 's'
      } exist across source and target Salesforce organizations.`}
      maxWidth="max-w-4xl"
      footer={
        <>
          <button
            type="button"
            onClick={onClose}
            className="h-8.5 rounded border border-[#E2E8F0] bg-white px-3.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            Close
          </button>
          {targetOptions.length > 0 && (
            <button
              type="button"
              onClick={() => runCheck(true)}
              disabled={isChecking || !targetOrgId}
              className="inline-flex h-8.5 items-center gap-1.5 rounded bg-[#2563EB] px-3.5 text-xs font-medium text-white hover:bg-[#1D4ED8] disabled:opacity-50"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${isChecking ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
              Live Verify Both Orgs
            </button>
          )}
        </>
      }
    >
      {targetOptions.length === 0 ? (
        <div className="rounded border border-dashed border-[#E2E8F0] bg-slate-50 px-5 py-8 text-center text-xs text-slate-600">
          Connect at least two organizations to check component availability across environments.
        </div>
      ) : (
        <div className="space-y-4">
          {/* Org Pairing Bar */}
          <div className="grid grid-cols-1 gap-3 rounded border border-[#E2E8F0] bg-slate-50 p-3 sm:grid-cols-11 sm:items-end">
            <div className="sm:col-span-5">
              <div className="mb-1 text-xs font-medium text-slate-600">
                Source Organization
              </div>
              <div className="flex h-8.5 items-center rounded border border-[#E2E8F0] bg-white px-3 text-xs font-medium text-slate-800">
                {sourceOrg?.name} ({sourceOrg?.alias})
              </div>
            </div>

            <div className="hidden items-center justify-center pb-2 sm:col-span-1 sm:flex">
              <ArrowRight className="h-4 w-4 text-slate-400" aria-hidden="true" />
            </div>

            <div className="sm:col-span-5">
              <FilterDropdown
                id="availability-target-org"
                label="Target Organization"
                value={targetOrgId}
                onChange={setTargetOrgId}
                options={targetOptions}
              />
            </div>
          </div>

          {error && (
            <div
              role="alert"
              className="flex items-center gap-2 rounded border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800"
            >
              <AlertCircle className="h-4 w-4 shrink-0 text-red-600" aria-hidden="true" />
              <span>{error}</span>
            </div>
          )}

          {isChecking && (
            <div className="flex items-center justify-center py-8 text-xs text-slate-600">
              <Loader2
                className="mr-2 h-4 w-4 animate-spin text-[#2563EB]"
                aria-hidden="true"
              />
              Checking component availability across both organizations...
            </div>
          )}

          {!isChecking && report && (
            <>
              {/* Summary Strip */}
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
                <div className="rounded border border-[#E2E8F0] bg-white px-3 py-2">
                  <div className="text-[10px] uppercase text-slate-500">Total</div>
                  <div className="text-base font-semibold tabular-nums text-slate-900">
                    {report.summary.total}
                  </div>
                </div>
                <div className="rounded border border-emerald-200 bg-emerald-50/60 px-3 py-2">
                  <div className="text-[10px] uppercase text-emerald-700">
                    Both Orgs
                  </div>
                  <div className="text-base font-semibold tabular-nums text-emerald-800">
                    {report.summary.availableInBoth}
                  </div>
                </div>
                <div className="rounded border border-amber-200 bg-amber-50/60 px-3 py-2">
                  <div className="text-[10px] uppercase text-amber-700">
                    Source Only
                  </div>
                  <div className="text-base font-semibold tabular-nums text-amber-800">
                    {report.summary.sourceOnly}
                  </div>
                </div>
                <div className="rounded border border-blue-200 bg-blue-50/60 px-3 py-2">
                  <div className="text-[10px] uppercase text-blue-700">
                    Target Only
                  </div>
                  <div className="text-base font-semibold tabular-nums text-blue-800">
                    {report.summary.targetOnly}
                  </div>
                </div>
                <div className="rounded border border-red-200 bg-red-50/60 px-3 py-2">
                  <div className="text-[10px] uppercase text-red-700">
                    Missing / Unverified
                  </div>
                  <div className="text-base font-semibold tabular-nums text-red-800">
                    {report.summary.missingInBoth + report.summary.unverified}
                  </div>
                </div>
              </div>

              {/* Results Table */}
              <div className="max-h-80 overflow-auto rounded border border-[#E2E8F0]">
                <table className="min-w-full border-collapse text-left text-xs">
                  <thead className="sticky top-0 border-b border-[#E2E8F0] bg-slate-50 text-[11px] font-semibold uppercase text-slate-600">
                    <tr>
                      <th className="px-3 py-2">Component</th>
                      <th className="px-3 py-2">Availability</th>
                      <th className="px-3 py-2">Source Org</th>
                      <th className="px-3 py-2">Target Org</th>
                      <th className="px-3 py-2">XML / Notes</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E2E8F0] bg-white">
                    {report.results.map((row) => {
                      const disp =
                        AVAILABILITY_DISPLAY[row.availabilityStatus] || {
                          label: row.availabilityStatus,
                          badge: 'Draft',
                        };
                      return (
                        <tr key={`${row.metadataType}::${row.fullName}`}>
                          <td className="px-3 py-2">
                            <div className="font-mono font-medium text-slate-900">
                              {row.fullName}
                            </div>
                            <div className="text-[11px] text-slate-500">
                              {row.metadataType}
                            </div>
                          </td>
                          <td className="px-3 py-2">
                            <span className="inline-flex items-center gap-1.5">
                              <StatusBadge status={disp.badge} />
                              <span className="font-medium text-slate-700">
                                {disp.label}
                              </span>
                            </span>
                          </td>
                          <td className="px-3 py-2">
                            <div className="font-medium text-slate-800">
                              {row.source.exists
                                ? 'Present'
                                : row.source.status}
                            </div>
                            <div className="text-[11px] text-slate-500">
                              {row.source.apiVersion
                                ? `v${row.source.apiVersion} • `
                                : ''}
                              {formatShortDate(row.source.lastModifiedDate)}
                            </div>
                          </td>
                          <td className="px-3 py-2">
                            <div className="font-medium text-slate-800">
                              {row.target.exists
                                ? 'Present'
                                : row.target.status}
                            </div>
                            <div className="text-[11px] text-slate-500">
                              {row.target.apiVersion
                                ? `v${row.target.apiVersion} • `
                                : ''}
                              {formatShortDate(row.target.lastModifiedDate)}
                            </div>
                          </td>
                          <td className="px-3 py-2 text-[11px] text-slate-600">
                            {row.xmlComparison !== 'UNRETRIEVED' && (
                              <div className="mb-0.5 flex items-center gap-1 font-medium text-slate-800">
                                <GitCompareArrows
                                  className="h-3 w-3 text-[#2563EB]"
                                  aria-hidden="true"
                                />
                                {row.xmlComparison === 'IDENTICAL_XML'
                                  ? 'XML Checksums Match'
                                  : 'XML Checksums Differ'}
                              </div>
                            )}
                            {row.notes.length > 0
                              ? row.notes.join(' | ')
                              : row.xmlComparison === 'UNRETRIEVED'
                                ? 'XML not yet retrieved for both orgs'
                                : null}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>
      )}
    </Modal>
  );
}
