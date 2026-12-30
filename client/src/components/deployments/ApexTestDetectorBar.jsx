import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Copy,
  FlaskConical,
  Loader2,
  Sparkles,
} from 'lucide-react';

function parseCommaList(text) {
  return String(text || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

/**
 * Interactive result bar for auto-detected Apex @isTest classes,
 * formatting selections into a comma-separated RunSpecifiedTests list.
 */
export default function ApexTestDetectorBar({
  detection = null,
  detecting = false,
  runTestsInput = '',
  onApplyCommaList,
  onDetect,
  canDetect = false,
  hasApexInDraft = false,
}) {
  const [copied, setCopied] = useState(false);
  const [showAllChips, setShowAllChips] = useState(false);

  const selectedList = useMemo(() => parseCommaList(runTestsInput), [runTestsInput]);
  const selectedSet = useMemo(
    () => new Set(selectedList.map((n) => n.toLowerCase())),
    [selectedList]
  );

  const handleToggleClass = (className) => {
    const lower = className.toLowerCase();
    let next;
    if (selectedSet.has(lower)) {
      next = selectedList.filter((n) => n.toLowerCase() !== lower);
    } else {
      next = [...selectedList, className];
    }
    onApplyCommaList(next.join(', '));
  };

  const handleCopy = async () => {
    if (!runTestsInput.trim()) return;
    try {
      await navigator.clipboard.writeText(runTestsInput.trim());
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard may be restricted
    }
  };

  if (!detection && !detecting) {
    if (!hasApexInDraft) return null;
    return (
      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-[10px] border border-[#2563EB]/25 bg-[#DBE1FF]/30 px-3.5 py-2 text-xs text-[#191B23]">
        <span className="inline-flex items-center gap-1.5">
          <FlaskConical className="h-3.5 w-3.5 text-[#004AC6]" aria-hidden="true" />
          <span>
            Package contains Apex metadata. Auto-detect present{' '}
            <code className="font-mono">@isTest</code> classes and format them
            comma-separated for <code className="font-mono">RunSpecifiedTests</code>.
          </span>
        </span>
        <button
          type="button"
          onClick={onDetect}
          disabled={!canDetect}
          className="inline-flex items-center gap-1.5 rounded-[8px] bg-[#004AC6] px-3 py-1.5 text-[11px] font-semibold text-white shadow-xs hover:bg-[#1D4ED8] disabled:opacity-45"
        >
          <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
          Auto-Detect Test Classes
        </button>
      </div>
    );
  }

  if (detecting) {
    return (
      <div className="mt-3 flex items-center gap-2 rounded-[10px] border border-[#C3C6D7]/70 bg-[#F3F3FE]/80 px-3.5 py-2.5 text-xs text-[#434655]">
        <Loader2 className="h-3.5 w-3.5 animate-spin text-[#004AC6]" aria-hidden="true" />
        <span>Scanning package and connected Salesforce orgs for @isTest classes...</span>
      </div>
    );
  }

  const allTests = detection?.allPresentTestClasses || [];
  const matchedTests = detection?.matchedTestClasses || [];
  const missingSource = detection?.missingSourceTests || [];
  const warnings = detection?.warnings || [];

  const CHIP_LIMIT = 24;
  const visibleTests = showAllChips ? allTests : allTests.slice(0, CHIP_LIMIT);

  return (
    <div className="mt-3 space-y-2.5 rounded-[12px] border border-[#2563EB]/25 bg-[#F3F3FE]/70 p-3.5 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 font-semibold text-[#191B23]">
            <FlaskConical className="h-3.5 w-3.5 text-[#004AC6]" aria-hidden="true" />
            Detected Test Classes ({detection.allPresentCount})
          </span>
          {detection.matchedCount > 0 && (
            <span className="rounded-full border border-[#0F766E]/25 bg-[#CCFBF1]/80 px-2 py-0.5 text-[11px] font-semibold text-[#115E59]">
              {detection.matchedCount} matched package
            </span>
          )}
          <span className="text-[11px] text-[#434655]">
            {selectedList.length} selected in comma-separated list
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {allTests.length > 0 && (
            <button
              type="button"
              onClick={() => onApplyCommaList(detection.allPresentCommaSeparated)}
              className="rounded border border-[#C3C6D7] bg-white px-2.5 py-1 text-[11px] font-semibold text-[#191B23] hover:bg-slate-50"
            >
              Use All Present ({allTests.length})
            </button>
          )}
          {matchedTests.length > 0 && matchedTests.length < allTests.length && (
            <button
              type="button"
              onClick={() => onApplyCommaList(detection.matchedCommaSeparated)}
              className="rounded border border-[#2563EB]/35 bg-[#DBE1FF]/50 px-2.5 py-1 text-[11px] font-semibold text-[#004AC6] hover:bg-[#DBE1FF]"
            >
              Use Matched Only ({matchedTests.length})
            </button>
          )}
          {runTestsInput.trim() && (
            <>
              <button
                type="button"
                onClick={handleCopy}
                className="inline-flex items-center gap-1 rounded border border-[#C3C6D7] bg-white px-2.5 py-1 text-[11px] font-medium text-[#434655] hover:bg-slate-50"
              >
                {copied ? (
                  <Check className="h-3 w-3 text-emerald-600" />
                ) : (
                  <Copy className="h-3 w-3" />
                )}
                {copied ? 'Copied' : 'Copy CSV'}
              </button>
              <button
                type="button"
                onClick={() => onApplyCommaList('')}
                className="rounded px-2 py-1 text-[11px] font-medium text-[#434655] hover:text-red-700"
              >
                Clear
              </button>
            </>
          )}
        </div>
      </div>

      {allTests.length === 0 ? (
        <p className="text-[11px] text-[#434655]">
          No local unmanaged Apex test classes were detected in the package or target organization.
        </p>
      ) : (
        <div className="flex flex-wrap gap-1.5">
          {visibleTests.map((t) => {
            const isSelected = selectedSet.has(t.name.toLowerCase());
            return (
              <button
                key={t.name}
                type="button"
                title={t.reasons?.join(' • ') || t.detectionMethod}
                onClick={() => handleToggleClass(t.name)}
                className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 font-mono text-[11px] transition-colors ${
                  isSelected
                    ? 'border-[#004AC6] bg-[#004AC6] font-semibold text-white'
                    : t.matched
                      ? 'border-[#2563EB]/40 bg-white text-[#004AC6] hover:bg-[#DBE1FF]/40'
                      : 'border-[#C3C6D7]/80 bg-white/90 text-[#434655] hover:bg-slate-100'
                }`}
              >
                {isSelected && <Check className="h-3 w-3" aria-hidden="true" />}
                <span>{t.name}</span>
                {t.matched && !isSelected && (
                  <span className="rounded bg-[#DBE1FF]/60 px-1 text-[9px] font-sans font-semibold text-[#004AC6]">
                    Match
                  </span>
                )}
              </button>
            );
          })}
          {allTests.length > CHIP_LIMIT && (
            <button
              type="button"
              onClick={() => setShowAllChips((prev) => !prev)}
              className="rounded-full border border-[#C3C6D7] bg-white px-2.5 py-0.5 text-[11px] font-medium text-[#004AC6] hover:underline"
            >
              {showAllChips
                ? 'Show fewer'
                : `+${allTests.length - CHIP_LIMIT} more`}
            </button>
          )}
        </div>
      )}

      {missingSource.length > 0 && (
        <div className="flex items-start gap-2 rounded border border-amber-300 bg-amber-50 px-3 py-2 text-[11px] text-amber-900">
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600" aria-hidden="true" />
          <span>
            Source org contains matching test class(es) not present in this package or target org:{' '}
            <code className="font-mono font-semibold">
              {missingSource.map((m) => m.name).join(', ')}
            </code>
            . Add them to your package if deploying new Apex code.
          </span>
        </div>
      )}

      {warnings.length > 0 && (
        <p className="text-[11px] text-[#737686]">
          Note: {warnings[0]}
        </p>
      )}
    </div>
  );
}
