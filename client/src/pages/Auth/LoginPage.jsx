import { useState } from 'react';
import { AlertCircle, Lock, ShieldCheck } from 'lucide-react';
import { useAppContext } from '../../context/AppContext';
import logoMark from '../../assets/deploy-studio-mark.svg';

export default function LoginPage() {
  const { loginUser } = useAppContext();

  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');

  const handleSubmit = async (e) => {
    e.preventDefault();
    setErrorMessage('');
    setSubmitting(true);
    try {
      await loginUser(username.trim(), password);
    } catch (err) {
      setErrorMessage(err.message || 'Sign in failed.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="flex min-h-screen flex-col bg-[#F5F6F8]">
      {/* Classic Enterprise Top Strip */}
      <header className="flex h-14 items-center justify-between border-b border-white/10 bg-[#172B4D] px-6 text-white">
        <div className="flex items-center gap-2.5">
          <img src={logoMark} alt="Deploy Studio logo" className="h-7 w-7" />
          <div>
            <div className="text-sm font-semibold tracking-tight">Deploy Studio</div>
            <div className="text-[11px] text-slate-300">Salesforce DevOps Platform</div>
          </div>
        </div>
        <span className="inline-flex items-center gap-1.5 rounded border border-white/15 bg-white/10 px-2.5 py-1 text-[11px] text-slate-200">
          <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
          Authorized Access Only
        </span>
      </header>

      <main className="flex flex-1 items-center justify-center p-4">
        <div className="w-full max-w-md rounded border border-[#E2E8F0] bg-white p-6 shadow-[0_1px_3px_rgba(15,23,42,0.06)]">
          <div className="mb-5 border-b border-[#E2E8F0] pb-4">
            <div className="flex items-center gap-2">
              <div className="flex h-8 w-8 items-center justify-center rounded bg-[#2563EB]/10 text-[#2563EB]">
                <Lock className="h-4 w-4" aria-hidden="true" />
              </div>
              <div>
                <h1 className="text-base font-semibold text-slate-900">
                  Sign in to Deploy Studio
                </h1>
                <p className="text-xs text-slate-500">
                  Enter the user credentials provisioned by your administrator.
                </p>
              </div>
            </div>
          </div>

          {errorMessage && (
            <div
              role="alert"
              className="mb-4 flex items-center gap-2 rounded border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800"
            >
              <AlertCircle className="h-4 w-4 shrink-0 text-red-600" aria-hidden="true" />
              <span>{errorMessage}</span>
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label
                htmlFor="login-username"
                className="mb-1 block text-xs font-medium text-slate-700"
              >
                Username
              </label>
              <input
                id="login-username"
                type="text"
                required
                autoComplete="username"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="Enter your assigned username"
                className="h-9 w-full rounded border border-[#E2E8F0] px-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#2563EB] focus:ring-1 focus:ring-[#2563EB] focus:outline-none"
              />
            </div>

            <div>
              <label
                htmlFor="login-password"
                className="mb-1 block text-xs font-medium text-slate-700"
              >
                Password
              </label>
              <input
                id="login-password"
                type="password"
                required
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Enter your password"
                className="h-9 w-full rounded border border-[#E2E8F0] px-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#2563EB] focus:ring-1 focus:ring-[#2563EB] focus:outline-none"
              />
            </div>

            <button
              type="submit"
              disabled={submitting || !username.trim() || !password}
              className="inline-flex h-9 w-full items-center justify-center rounded bg-[#2563EB] px-4 text-xs font-semibold text-white hover:bg-[#1D4ED8] disabled:cursor-not-allowed disabled:opacity-50"
            >
              {submitting ? 'Signing In...' : 'Sign In'}
            </button>
          </form>

          <div className="mt-5 border-t border-[#E2E8F0] pt-3 text-[11px] leading-relaxed text-slate-500">
            Accounts and deployment credits are managed centrally on the Admin Auth Server. Self-registration is disabled.
          </div>
        </div>
      </main>
    </div>
  );
}
