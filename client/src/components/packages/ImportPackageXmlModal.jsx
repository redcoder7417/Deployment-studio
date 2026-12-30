import { useState } from 'react';
import { FileInput } from 'lucide-react';
import packageService from '../../services/packageService';
import Modal from '../common/Modal';

export default function ImportPackageXmlModal({
  isOpen,
  onClose,
  onImported,
}) {
  const [packageTitle, setPackageTitle] = useState('');
  const [xmlText, setXmlText] = useState('');
  const [error, setError] = useState('');
  const [isImporting, setIsImporting] = useState(false);

  if (!isOpen) return null;

  const handleFileChange = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    setXmlText(text);
    setError('');
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');

    if (!packageTitle.trim() || packageTitle.trim().length < 2) {
      setError('Package title must be at least 2 characters.');
      return;
    }

    if (!xmlText.trim()) {
      setError('Paste package.xml content or upload a .xml file.');
      return;
    }

    setIsImporting(true);
    try {
      const res = await packageService.importPackageXml({
        name: packageTitle.trim(),
        xml: xmlText,
        save: false,
      });
      onImported(res.data);
      setPackageTitle('');
      setXmlText('');
      onClose();
    } catch (err) {
      setError(err.message || 'Invalid package.xml structure.');
    } finally {
      setIsImporting(false);
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title="Import package.xml"
      subtitle="Parse and structurally validate an existing Salesforce package.xml manifest."
      maxWidth="max-w-2xl"
      footer={
        <>
          <button
            type="button"
            onClick={onClose}
            disabled={isImporting}
            className="h-8.5 rounded border border-[#E2E8F0] bg-white px-3.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            Cancel
          </button>
          <button
            type="submit"
            form="import-package-form"
            disabled={isImporting}
            className="h-8.5 rounded bg-[#2563EB] px-4 text-xs font-medium text-white hover:bg-[#1D4ED8] disabled:opacity-50"
          >
            {isImporting ? 'Validating...' : 'Validate & Import'}
          </button>
        </>
      }
    >
      <form id="import-package-form" noValidate onSubmit={handleSubmit} className="space-y-3.5">
        {error && (
          <div
            role="alert"
            className="rounded border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-700"
          >
            {error}
          </div>
        )}

        <div>
          <label
            htmlFor="import-pkg-title"
            className="mb-1 block text-xs font-medium text-slate-700"
          >
            Package Title <span className="text-red-500">*</span>
          </label>
          <input
            id="import-pkg-title"
            type="text"
            required
            value={packageTitle}
            onChange={(e) => setPackageTitle(e.target.value)}
            placeholder="e.g. Q4 Billing Release Package"
            className="h-9 w-full rounded border border-[#E2E8F0] bg-white px-3 text-xs text-slate-800 focus:border-[#2563EB] focus:ring-1 focus:ring-[#2563EB] focus:outline-none"
          />
        </div>

        <div className="flex items-center justify-between rounded border border-dashed border-[#E2E8F0] bg-slate-50 px-3.5 py-2.5">
          <span className="text-xs text-slate-600">
            Upload a <code className="rounded bg-slate-200 px-1">package.xml</code> file or paste XML below
          </span>
          <label className="inline-flex cursor-pointer items-center gap-1.5 rounded border border-[#E2E8F0] bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50">
            <FileInput className="h-3.5 w-3.5 text-slate-500" aria-hidden="true" />
            Choose File
            <input
              type="file"
              accept=".xml,text/xml,application/xml"
              onChange={handleFileChange}
              className="hidden"
            />
          </label>
        </div>

        <div>
          <label
            htmlFor="import-xml-textarea"
            className="mb-1 block text-xs font-medium text-slate-700"
          >
            package.xml Content
          </label>
          <textarea
            id="import-xml-textarea"
            rows={10}
            value={xmlText}
            onChange={(e) => setXmlText(e.target.value)}
            placeholder={'<?xml version="1.0" encoding="UTF-8"?>\n<Package xmlns="http://soap.sforce.com/2006/04/metadata">\n    <types>\n        <members>AccountController</members>\n        <name>ApexClass</name>\n    </types>\n    <version>65.0</version>\n</Package>'}
            className="w-full rounded border border-[#E2E8F0] bg-slate-950 p-3 font-mono text-xs text-slate-100 placeholder:text-slate-500 focus:border-[#2563EB] focus:ring-1 focus:ring-[#2563EB] focus:outline-none"
          />
        </div>
      </form>
    </Modal>
  );
}
