import { useState } from 'react';
import { Copy, Check, Download, FileCode2 } from 'lucide-react';

export default function MetadataXmlViewer({
  xml,
  metaXml,
  fileName,
  fullName,
}) {
  const [activeTab, setActiveTab] = useState('primary');
  const [copied, setCopied] = useState(false);

  if (!xml) {
    return null;
  }

  const hasMetaTab = Boolean(metaXml);
  const displayedContent =
    activeTab === 'meta' && hasMetaTab ? metaXml : xml;
  const displayedFileName =
    activeTab === 'meta' && hasMetaTab
      ? `${fileName || fullName}-meta.xml`
      : fileName || `${fullName}.xml`;

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(displayedContent);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard API unavailable in restricted context
    }
  };

  const handleDownload = () => {
    const blob = new Blob([displayedContent], {
      type: 'application/xml;charset=utf-8',
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = displayedFileName.split('/').pop() || 'metadata.xml';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  return (
    <div className="rounded border border-[#E2E8F0] bg-white">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E2E8F0] bg-slate-50 px-3 py-2">
        <div className="flex items-center gap-2">
          <FileCode2 className="h-4 w-4 text-slate-500" aria-hidden="true" />
          <span className="font-mono text-xs font-medium text-slate-700">
            {displayedFileName}
          </span>
          {hasMetaTab && (
            <div className="ml-2 inline-flex rounded border border-[#E2E8F0] bg-white p-0.5">
              <button
                type="button"
                onClick={() => setActiveTab('primary')}
                className={`rounded px-2 py-0.5 text-[11px] font-medium ${
                  activeTab === 'primary'
                    ? 'bg-[#2563EB] text-white'
                    : 'text-slate-600 hover:bg-slate-50'
                }`}
              >
                Source
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('meta')}
                className={`rounded px-2 py-0.5 text-[11px] font-medium ${
                  activeTab === 'meta'
                    ? 'bg-[#2563EB] text-white'
                    : 'text-slate-600 hover:bg-slate-50'
                }`}
              >
                -meta.xml
              </button>
            </div>
          )}
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={handleCopy}
            className="inline-flex h-7 items-center gap-1 rounded border border-[#E2E8F0] bg-white px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            {copied ? (
              <>
                <Check className="h-3.5 w-3.5 text-emerald-600" aria-hidden="true" />
                Copied
              </>
            ) : (
              <>
                <Copy className="h-3.5 w-3.5 text-slate-500" aria-hidden="true" />
                Copy XML
              </>
            )}
          </button>
          <button
            type="button"
            onClick={handleDownload}
            className="inline-flex h-7 items-center gap-1 rounded border border-[#E2E8F0] bg-white px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            <Download className="h-3.5 w-3.5 text-slate-500" aria-hidden="true" />
            Download
          </button>
        </div>
      </div>

      <pre className="max-h-96 overflow-auto bg-slate-950 p-3.5 font-mono text-xs leading-relaxed text-slate-100">
        <code>{displayedContent}</code>
      </pre>
    </div>
  );
}
