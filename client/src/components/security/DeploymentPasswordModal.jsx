import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Copy,
  Download,
  KeyRound,
  Lock,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import Modal from '../common/Modal';
import securityService from '../../services/securityService';

function buildRecoveryCodesText(codes, contextLabel) {
  const lines = [
    'Deploy Studio — One-Time Deployment Recovery Codes',
    `Generated: ${new Date().toISOString()}`,
    `Context: ${contextLabel || 'Deployment Security'}`,
    '',
    'IMPORTANT:',
    '- Store these recovery codes offline in a secure location.',
    '- Each code can be used ONCE to reset your deployment password without deleting history.',
    '- Once viewed or downloaded here, these plaintext codes cannot be displayed again.',
    '',
    ...codes.map((code, index) => `${index + 1}. ${code}`),
    '',
  ];
  return lines.join('\n');
}

function downloadTextFile(filename, text) {
  const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

/**
 * Modal handling deployment password setup (first real deployment),
 * password verification, and offline one-time recovery-code reset.
 */
export default function DeploymentPasswordModal({
  isOpen,
  onClose,
  onAuthorized,
  initialStatus = null,
  actionLabel = 'Deploy to Salesforce',
  initialMode = null,
}) {
  const [status, setStatus] = useState(initialStatus);
  const [mode, setMode] = useState('verify'); // 'setup' | 'verify' | 'recover' | 'codes'
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [recoveryCode, setRecoveryCode] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmNewPassword, setConfirmNewPassword] = useState('');
  const [generatedCodes, setGeneratedCodes] = useState([]);
  const [authorizedPassword, setAuthorizedPassword] = useState('');
  const [codesContext, setCodesContext] = useState('');
  const [copiedCodes, setCopiedCodes] = useState(false);
  const [isLoadingStatus, setIsLoadingStatus] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!isOpen) return undefined;
    let active = true;

    setPassword('');
    setConfirmPassword('');
    setRecoveryCode('');
    setNewPassword('');
    setConfirmNewPassword('');
    setGeneratedCodes([]);
    setAuthorizedPassword('');
    setCopiedCodes(false);
    setError('');

    const applyStatus = (nextStatus) => {
      setStatus(nextStatus);
      if (initialMode) {
        setMode(initialMode);
      } else {
        setMode(nextStatus?.hasPassword ? 'verify' : 'setup');
      }
    };

    if (initialStatus) {
      applyStatus(initialStatus);
    }

    setIsLoadingStatus(true);
    securityService
      .getStatus()
      .then((res) => {
        if (!active) return;
        applyStatus(res?.data || { hasPassword: false });
      })
      .catch(() => {
        if (!active) return;
        if (!initialStatus) {
          setMode(initialMode || 'setup');
        }
      })
      .finally(() => {
        if (active) setIsLoadingStatus(false);
      });

    return () => {
      active = false;
    };
  }, [isOpen, initialStatus, initialMode]);

  const isLocked = Boolean(status?.isLocked);

  const handleSetupSubmit = async (e) => {
    e.preventDefault();
    setError('');
    if (password.length < 10) {
      setError('Password must be at least 10 characters long.');
      return;
    }
    if (password !== confirmPassword) {
      setError('Password confirmation does not match.');
      return;
    }

    setIsSubmitting(true);
    try {
      const res = await securityService.setupPassword({
        password,
        confirmPassword,
      });
      const codes = res?.data?.recoveryCodes || [];
      setStatus(res?.data?.status || { hasPassword: true, remainingRecoveryCodes: codes.length });
      setGeneratedCodes(codes);
      setAuthorizedPassword(password);
      setCodesContext('Initial Deployment Password Setup');
      setPassword('');
      setConfirmPassword('');
      setMode('codes');
    } catch (err) {
      setError(
        err.response?.data?.message ||
          err.message ||
          'Failed to set deployment password.'
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleVerifySubmit = async (e) => {
    e.preventDefault();
    setError('');
    if (!password) {
      setError('Enter your deployment password.');
      return;
    }

    setIsSubmitting(true);
    try {
      await securityService.verifyPassword(password);
      const verifiedPassword = password;
      setPassword('');
      onAuthorized?.(verifiedPassword);
    } catch (err) {
      const resData = err.response?.data;
      if (resData?.code === 'AUTH_LOCKED') {
        setStatus((prev) => ({ ...(prev || {}), isLocked: true }));
      }
      setError(
        resData?.message ||
          err.message ||
          'Invalid deployment password.'
      );
      securityService
        .getStatus()
        .then((res) => setStatus(res?.data || null))
        .catch(() => {});
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleRecoverSubmit = async (e) => {
    e.preventDefault();
    setError('');
    if (!recoveryCode.trim()) {
      setError('Enter one of your 8 saved recovery codes.');
      return;
    }
    if (newPassword.length < 10) {
      setError('New password must be at least 10 characters long.');
      return;
    }
    if (newPassword !== confirmNewPassword) {
      setError('New password confirmation does not match.');
      return;
    }

    setIsSubmitting(true);
    try {
      const res = await securityService.recoverPassword({
        recoveryCode: recoveryCode.trim(),
        newPassword,
        confirmPassword: confirmNewPassword,
      });
      const codes = res?.data?.recoveryCodes || [];
      setStatus(res?.data?.status || { hasPassword: true, remainingRecoveryCodes: codes.length });
      setGeneratedCodes(codes);
      setAuthorizedPassword(newPassword);
      setCodesContext('Password Reset via One-Time Recovery Code');
      setRecoveryCode('');
      setNewPassword('');
      setConfirmNewPassword('');
      setMode('codes');
    } catch (err) {
      const resData = err.response?.data;
      setError(
        resData?.message ||
          err.message ||
          'Recovery failed. Check your recovery code and try again.'
      );
      securityService
        .getStatus()
        .then((res) => setStatus(res?.data || null))
        .catch(() => {});
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleCopyCodes = async () => {
    try {
      await navigator.clipboard.writeText(
        buildRecoveryCodesText(generatedCodes, codesContext)
      );
      setCopiedCodes(true);
      setTimeout(() => setCopiedCodes(false), 2000);
    } catch {
      // Clipboard may be restricted in headless test contexts
    }
  };

  const handleDownloadCodes = () => {
    const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
    downloadTextFile(
      `DeployStudio_Recovery_Codes_${stamp}.txt`,
      buildRecoveryCodesText(generatedCodes, codesContext)
    );
  };

  const modalTitle =
    mode === 'codes'
      ? 'Save Your 8 One-Time Recovery Codes'
      : mode === 'setup'
        ? 'Set Deployment Password'
        : mode === 'recover'
          ? 'Recover Deployment Password'
          : 'Confirm Deployment Password';

  const modalSubtitle =
    mode === 'codes'
      ? 'Shown once only. Store these offline before continuing.'
      : mode === 'setup'
        ? `Required before executing "${actionLabel}". Validations do not require a password.`
        : mode === 'recover'
          ? 'Works offline using a one-time recovery code. History is never deleted.'
          : `Enter your deployment password to proceed with "${actionLabel}".`;

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={modalTitle}
      subtitle={modalSubtitle}
      maxWidth="max-w-xl"
    >
      {isLoadingStatus && mode !== 'codes' && (
        <div className="mb-3 flex items-center gap-2 text-xs text-slate-500">
          <RefreshCw className="h-3.5 w-3.5 animate-spin text-blue-600" />
          Checking local security status...
        </div>
      )}

      {isLocked && mode !== 'setup' && (
        <div className="mb-4 flex items-start gap-2.5 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700">
          <Lock className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
          <div>
            <p className="font-semibold">
              Deployment authorization locked for 15 minutes
            </p>
            <p className="mt-0.5 text-red-600">
              5 failed password or recovery code attempts were recorded.
              {status?.lockedUntil ? ` Locked until ${status.lockedUntil}.` : ''}
            </p>
          </div>
        </div>
      )}

      {error && (
        <div className="mb-4 flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-red-600" />
          <span>{error}</span>
        </div>
      )}

      {mode === 'setup' && (
        <form onSubmit={handleSetupSubmit} className="space-y-4">
          <div className="rounded-lg border border-blue-200 bg-blue-50 px-3.5 py-2.5 text-xs text-blue-900">
            No deployment password has been configured yet. Create a password (minimum 10 characters) to authorize real deployments. Canceling stops the deployment.
          </div>

          <div>
            <label
              htmlFor="ds-setup-password"
              className="mb-1 block text-xs font-medium text-slate-700"
            >
              Deployment Password <span className="text-red-500">*</span>
            </label>
            <input
              id="ds-setup-password"
              type="password"
              minLength={10}
              required
              autoComplete="new-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Minimum 10 characters"
              className="w-full rounded-md border border-slate-200 bg-white px-3 py-2 text-sm text-slate-800 focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
            />
          </div>

          <div>
            <label
              htmlFor="ds-setup-confirm-password"
              className="mb-1 block text-xs font-medium text-slate-700"
            >
              Confirm Deployment Password <span className="text-red-500">*</span>
            </label>
            <input
              id="ds-setup-confirm-password"
              type="password"
              minLength={10}
              required
              autoComplete="new-password"
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              placeholder="Re-enter your deployment password"
              className="w-full rounded-md border border-slate-200 bg-white px-3 py-2 text-sm text-slate-800 focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
            />
          </div>

          <div className="flex items-center justify-end gap-2.5 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-md border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isSubmitting}
              className="inline-flex items-center gap-1.5 rounded-md bg-blue-600 px-4 py-2 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-50"
            >
              <ShieldCheck className="h-3.5 w-3.5" />
              {isSubmitting ? 'Saving...' : 'Create Password & Generate Recovery Codes'}
            </button>
          </div>
        </form>
      )}

      {mode === 'verify' && (
        <form onSubmit={handleVerifySubmit} className="space-y-4">
          <div>
            <div className="mb-1 flex items-center justify-between">
              <label
                htmlFor="ds-verify-password"
                className="text-xs font-medium text-slate-700"
              >
                Deployment Password <span className="text-red-500">*</span>
              </label>
              <button
                type="button"
                onClick={() => {
                  setError('');
                  setMode('recover');
                }}
                className="text-xs font-medium text-blue-600 hover:underline"
              >
                Forgot password? Use recovery code
              </button>
            </div>
            <input
              id="ds-verify-password"
              type="password"
              required
              disabled={isLocked}
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Enter deployment password"
              className="w-full rounded-md border border-slate-200 bg-white px-3 py-2 text-sm text-slate-800 focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500 disabled:bg-slate-100"
            />
            {status?.failedAttempts > 0 && !isLocked && (
              <p className="mt-1 text-[11px] text-amber-700">
                Failed attempts: {status.failedAttempts} of 5 before 15-minute lockout.
              </p>
            )}
          </div>

          <div className="flex items-center justify-end gap-2.5 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-md border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isSubmitting || isLocked}
              className="inline-flex items-center gap-1.5 rounded-md bg-blue-600 px-4 py-2 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-50"
            >
              <Lock className="h-3.5 w-3.5" />
              {isSubmitting ? 'Verifying...' : 'Verify & Continue'}
            </button>
          </div>
        </form>
      )}

      {mode === 'recover' && (
        <form onSubmit={handleRecoverSubmit} className="space-y-4">
          <div className="rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900">
            Using a recovery code works offline, never deletes your deployment history, invalidates all remaining old recovery codes, and issues 8 new one-time codes.
          </div>

          <div>
            <label
              htmlFor="ds-recovery-code"
              className="mb-1 block text-xs font-medium text-slate-700"
            >
              One-Time Recovery Code <span className="text-red-500">*</span>
            </label>
            <input
              id="ds-recovery-code"
              type="text"
              required
              disabled={isLocked}
              value={recoveryCode}
              onChange={(e) => setRecoveryCode(e.target.value)}
              placeholder="e.g. ABCD-EFGH-JKLM"
              className="w-full rounded-md border border-slate-200 bg-white px-3 py-2 font-mono text-sm uppercase text-slate-800 focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500 disabled:bg-slate-100"
            />
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label
                htmlFor="ds-recover-new-password"
                className="mb-1 block text-xs font-medium text-slate-700"
              >
                New Password <span className="text-red-500">*</span>
              </label>
              <input
                id="ds-recover-new-password"
                type="password"
                minLength={10}
                required
                disabled={isLocked}
                autoComplete="new-password"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="Min 10 characters"
                className="w-full rounded-md border border-slate-200 bg-white px-3 py-2 text-sm text-slate-800 focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500 disabled:bg-slate-100"
              />
            </div>
            <div>
              <label
                htmlFor="ds-recover-confirm-password"
                className="mb-1 block text-xs font-medium text-slate-700"
              >
                Confirm New Password <span className="text-red-500">*</span>
              </label>
              <input
                id="ds-recover-confirm-password"
                type="password"
                minLength={10}
                required
                disabled={isLocked}
                autoComplete="new-password"
                value={confirmNewPassword}
                onChange={(e) => setConfirmNewPassword(e.target.value)}
                placeholder="Repeat new password"
                className="w-full rounded-md border border-slate-200 bg-white px-3 py-2 text-sm text-slate-800 focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500 disabled:bg-slate-100"
              />
            </div>
          </div>

          <div className="flex items-center justify-between pt-2">
            <button
              type="button"
              onClick={() => {
                setError('');
                setMode('verify');
              }}
              className="text-xs font-medium text-slate-600 hover:text-slate-900"
            >
              Back to password
            </button>
            <div className="flex items-center gap-2.5">
              <button
                type="button"
                onClick={onClose}
                className="rounded-md border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={isSubmitting || isLocked}
                className="inline-flex items-center gap-1.5 rounded-md bg-blue-600 px-4 py-2 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-50"
              >
                <KeyRound className="h-3.5 w-3.5" />
                {isSubmitting ? 'Resetting...' : 'Reset Password & Issue 8 New Codes'}
              </button>
            </div>
          </div>
        </form>
      )}

      {mode === 'codes' && (
        <div className="space-y-4">
          <div className="rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900">
            <strong>Save these 8 one-time recovery codes now.</strong> They are hashed on disk and will never be shown again. Download them as a text file or copy them offline.
          </div>

          <div className="grid grid-cols-2 gap-2 rounded-lg border border-slate-200 bg-slate-50 p-3">
            {generatedCodes.map((code, index) => (
              <div
                key={code}
                className="flex items-center justify-between rounded border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-800"
              >
                <span className="text-[10px] text-slate-400">#{index + 1}</span>
                <span className="font-semibold tracking-wider">{code}</span>
              </div>
            ))}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleDownloadCodes}
                className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                <Download className="h-3.5 w-3.5" />
                Download .txt
              </button>
              <button
                type="button"
                onClick={handleCopyCodes}
                className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                {copiedCodes ? (
                  <Check className="h-3.5 w-3.5 text-emerald-600" />
                ) : (
                  <Copy className="h-3.5 w-3.5" />
                )}
                {copiedCodes ? 'Copied' : 'Copy All'}
              </button>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="rounded-md border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => onAuthorized?.(authorizedPassword)}
                className="inline-flex items-center gap-1.5 rounded-md bg-blue-600 px-4 py-1.5 text-xs font-medium text-white hover:bg-blue-700"
              >
                <Check className="h-3.5 w-3.5" />
                I Saved These Codes — Continue
              </button>
            </div>
          </div>
        </div>
      )}
    </Modal>
  );
}
