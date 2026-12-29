import { useEffect, useState } from 'react';
import packageService from '../../services/packageService';
import Modal from '../common/Modal';
import FilterDropdown from '../common/FilterDropdown';

export default function SavePackageModal({
  isOpen,
  onClose,
  packageDraft,
  organizations = [],
  onSaved,
}) {
  const isEditing = Boolean(packageDraft?.packageId);

  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [sourceOrgId, setSourceOrgId] = useState('');
  const [targetOrgId, setTargetOrgId] = useState('');
  const [changeNote, setChangeNote] = useState('');
  const [error, setError] = useState('');
  const [isSaving, setIsSaving] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    setName(packageDraft.name || '');
    setDescription(packageDraft.description || '');
    setSourceOrgId(packageDraft.sourceOrgId || '');
    setTargetOrgId(packageDraft.targetOrgId || '');
    setChangeNote('');
    setError('');
  }, [isOpen, packageDraft]);

  if (!isOpen) return null;

  const orgOptions = organizations.map((o) => ({
    value: o.id,
    label: `${o.name} (${o.alias})`,
  }));

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');

    if (!name.trim() || name.trim().length < 2) {
      setError('Package name must be at least 2 characters.');
      return;
    }
    if (sourceOrgId && targetOrgId && sourceOrgId === targetOrgId) {
      setError('Source and Target organizations cannot be the same.');
      return;
    }

    setIsSaving(true);
    try {
      const payload = {
        name: name.trim(),
        description: description.trim(),
        sourceOrgId: sourceOrgId || null,
        targetOrgId: targetOrgId || null,
        apiVersion: packageDraft.apiVersion,
        components: packageDraft.components.map((c) => ({
          metadataType: c.metadataType,
          fullName: c.fullName,
        })),
        changeNote: changeNote.trim(),
      };

      const res = isEditing
        ? await packageService.updatePackage(packageDraft.packageId, payload)
        : await packageService.createPackage(payload);

      onSaved(res.data, isEditing);
      onClose();
    } catch (err) {
      setError(err.message || 'Failed to save deployment package.');
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={
        isEditing
          ? `Save New Version (v${(packageDraft.currentVersion || 1) + 1})`
          : 'Save Deployment Package'
      }
      subtitle={`${packageDraft.components.length} component(s) • API v${packageDraft.apiVersion}`}
      footer={
        <>
          <button
            type="button"
            onClick={onClose}
            disabled={isSaving}
            className="h-8.5 rounded border border-[#E2E8F0] bg-white px-3.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            Cancel
          </button>
          <button
            type="submit"
            form="save-package-form"
            disabled={isSaving}
            className="h-8.5 rounded bg-[#2563EB] px-4 text-xs font-medium text-white hover:bg-[#1D4ED8] disabled:opacity-50"
          >
            {isSaving
              ? 'Saving...'
              : isEditing
                ? `Save v${(packageDraft.currentVersion || 1) + 1}`
                : 'Save Package'}
          </button>
        </>
      }
    >
      <form id="save-package-form" onSubmit={handleSubmit} className="space-y-3.5">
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
            htmlFor="save-pkg-name"
            className="mb-1 block text-xs font-medium text-slate-700"
          >
            Package Name <span className="text-red-500">*</span>
          </label>
          <input
            id="save-pkg-name"
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="e.g. Sprint 25 Billing Release"
            className="h-9 w-full rounded border border-[#E2E8F0] px-3 text-sm text-slate-800 placeholder:text-slate-400 focus:border-[#2563EB] focus:ring-1 focus:ring-[#2563EB] focus:outline-none"
          />
        </div>

        <div>
          <label
            htmlFor="save-pkg-desc"
            className="mb-1 block text-xs font-medium text-slate-700"
          >
            Description
          </label>
          <textarea
            id="save-pkg-desc"
            rows={2}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Release scope or change summary..."
            className="w-full rounded border border-[#E2E8F0] p-2.5 text-xs text-slate-800 placeholder:text-slate-400 focus:border-[#2563EB] focus:ring-1 focus:ring-[#2563EB] focus:outline-none"
          />
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <FilterDropdown
            id="save-pkg-source-org"
            label="Source Organization"
            value={sourceOrgId}
            onChange={setSourceOrgId}
            placeholder="None selected"
            options={orgOptions}
          />
          <FilterDropdown
            id="save-pkg-target-org"
            label="Target Organization"
            value={targetOrgId}
            onChange={setTargetOrgId}
            placeholder="None selected"
            options={orgOptions}
          />
        </div>

        <div>
          <label
            htmlFor="save-pkg-note"
            className="mb-1 block text-xs font-medium text-slate-700"
          >
            Version Note
          </label>
          <input
            id="save-pkg-note"
            type="text"
            value={changeNote}
            onChange={(e) => setChangeNote(e.target.value)}
            placeholder={
              isEditing
                ? 'e.g. Added BillingSyncService trigger handler'
                : 'Initial package version'
            }
            className="h-8.5 w-full rounded border border-[#E2E8F0] px-3 text-xs text-slate-800 placeholder:text-slate-400 focus:border-[#2563EB] focus:ring-1 focus:ring-[#2563EB] focus:outline-none"
          />
        </div>
      </form>
    </Modal>
  );
}
