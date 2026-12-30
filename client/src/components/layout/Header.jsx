import { useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import {
  Bell,
  HelpCircle,
  ChevronRight,
  ChevronDown,
  Menu,
  Search,
  User,
  Settings,
  Database,
  Building2,
  ClipboardCheck,
  Info,
  Bot,
} from 'lucide-react';
import { useAppContext } from '../../context/AppContext';
import { getRouteMeta } from '../../utils/navigation';
import { useClickOutside } from '../../hooks/useClickOutside';

export default function Header({ onOpenMobileNav }) {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const {
    organizations,
    deployments,
    packageDraft,
    aiAgentOpen,
    toggleAiAgent,
    globalSearch,
    setGlobalSearch,
  } = useAppContext();

  const connectedOrgs = useMemo(
    () => organizations.filter((o) => o.connectionStatus === 'Connected'),
    [organizations]
  );

  const displayName = 'Local Workspace';
  const initials = 'DS';

  const routeMeta = getRouteMeta(pathname);

  const [openMenu, setOpenMenu] = useState(null); // 'search' | 'env' | 'notifications' | 'help' | 'profile' | null

  const searchRef = useRef(null);
  const envRef = useRef(null);
  const notifRef = useRef(null);
  const helpRef = useRef(null);
  const profileRef = useRef(null);

  useClickOutside(searchRef, () => {
    if (openMenu === 'search') setOpenMenu(null);
  }, openMenu === 'search');
  useClickOutside(envRef, () => {
    if (openMenu === 'env') setOpenMenu(null);
  }, openMenu === 'env');
  useClickOutside(notifRef, () => {
    if (openMenu === 'notifications') setOpenMenu(null);
  }, openMenu === 'notifications');
  useClickOutside(helpRef, () => {
    if (openMenu === 'help') setOpenMenu(null);
  }, openMenu === 'help');
  useClickOutside(profileRef, () => {
    if (openMenu === 'profile') setOpenMenu(null);
  }, openMenu === 'profile');

  const searchResults = useMemo(() => {
    const q = globalSearch.trim().toLowerCase();
    if (!q) return [];

    const orgMatches = organizations
      .filter(
        (org) =>
          org.name.toLowerCase().includes(q) ||
          org.alias.toLowerCase().includes(q) ||
          org.environmentType.toLowerCase().includes(q)
      )
      .slice(0, 3)
      .map((org) => ({
        id: org.id,
        category: 'Organization',
        title: org.name,
        subtitle: `${org.alias} • ${org.environmentType}`,
        path: '/organizations',
        icon: Building2,
      }));

    const pkgMatches = (packageDraft?.components || [])
      .filter(
        (item) =>
          String(item.fullName || '').toLowerCase().includes(q) ||
          String(item.metadataType || '').toLowerCase().includes(q)
      )
      .slice(0, 3)
      .map((item) => ({
        id: `pkg-${item.metadataType}-${item.fullName}`,
        category: 'Package Draft',
        title: item.fullName,
        subtitle: `${item.metadataType} • ${item.sourceOrigin || 'Package Builder'}`,
        path: '/package-builder',
        icon: Database,
      }));

    const depMatches = deployments
      .filter(
        (dep) =>
          String(dep.deploymentName || '').toLowerCase().includes(q) ||
          String(dep.jobId || '').toLowerCase().includes(q)
      )
      .slice(0, 3)
      .map((dep) => ({
        id: dep.jobId || dep.id,
        category: 'Deployment',
        title: dep.deploymentName,
        subtitle: `${dep.jobId} • ${dep.status || dep.deploymentStatus}`,
        path: '/process-monitor',
        icon: ClipboardCheck,
      }));

    return [...orgMatches, ...pkgMatches, ...depMatches];
  }, [globalSearch, organizations, deployments, packageDraft]);

  const handleSelectSearchResult = (path) => {
    setOpenMenu(null);
    setGlobalSearch('');
    navigate(path);
  };

  return (
    <header className="sticky top-0 z-20 flex h-16 shrink-0 items-center justify-between gap-4 border-b border-[#C3C6D7]/60 bg-white/70 px-4 backdrop-blur-xl sm:px-6">
      {/* Left: Mobile Menu + Breadcrumb + Page Title */}
      <div className="flex min-w-0 items-center gap-3">
        <button
          type="button"
          onClick={onOpenMobileNav}
          aria-label="Open navigation menu"
          className="rounded-[12px] border border-[#C3C6D7]/60 bg-white/80 p-2 text-[#434655] hover:bg-[#F3F3FE] lg:hidden"
        >
          <Menu className="h-4 w-4" />
        </button>

        <div className="min-w-0">
          <nav
            aria-label="Breadcrumb"
            className="hidden items-center gap-1 text-[11px] text-[#434655] sm:flex"
          >
            {routeMeta.breadcrumb.map((crumb, idx) => (
              <span key={crumb} className="flex items-center gap-1">
                {idx > 0 && (
                  <ChevronRight className="h-3 w-3 text-[#737686]" aria-hidden="true" />
                )}
                <span
                  className={
                    idx === routeMeta.breadcrumb.length - 1
                      ? 'font-semibold text-[#191B23]'
                      : ''
                  }
                >
                  {crumb}
                </span>
              </span>
            ))}
          </nav>
          <div className="font-headline truncate text-[16px] font-bold text-[#191B23]">
            {routeMeta.pageTitle}
          </div>
        </div>
      </div>

      {/* Right: Global Search + Environment + Notifications + Help + Profile */}
      <div className="flex items-center gap-2 sm:gap-2.5">
        {/* Global Search */}
        <div ref={searchRef} className="relative hidden md:block md:w-60 lg:w-72">
          <Search
            className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-[#434655]"
            aria-hidden="true"
          />
          <input
            type="text"
            value={globalSearch}
            onFocus={() => setOpenMenu('search')}
            onChange={(e) => {
              setGlobalSearch(e.target.value);
              setOpenMenu('search');
            }}
            placeholder="Search orgs, metadata, jobs..."
            aria-label="Global search"
            className="h-10 w-full rounded-[12px] border border-[#C3C6D7]/60 bg-[#F3F3FE]/85 pr-3 pl-9 text-xs text-[#191B23] placeholder:text-[#434655]/80 focus:border-[#004AC6] focus:bg-white focus:ring-2 focus:ring-[#2563EB]/20 focus:outline-none"
          />

          {openMenu === 'search' && globalSearch.trim().length > 0 && (
            <div className="absolute right-0 left-0 z-30 mt-2 overflow-hidden rounded-[16px] border border-[#C3C6D7]/60 bg-white/95 shadow-xl backdrop-blur-xl">
              <div className="border-b border-[#E2E8F0] bg-slate-50 px-3 py-1.5 text-[11px] font-medium text-slate-500">
                Quick Search
              </div>
              {searchResults.length === 0 ? (
                <div className="px-3 py-3 text-xs text-slate-500">
                  No matching organizations, package items, or jobs found.
                </div>
              ) : (
                <ul className="max-h-72 divide-y divide-[#E2E8F0] overflow-y-auto">
                  {searchResults.map((result) => {
                    const Icon = result.icon;
                    return (
                      <li key={result.id}>
                        <button
                          type="button"
                          onClick={() => handleSelectSearchResult(result.path)}
                          className="flex w-full items-start gap-2.5 px-3 py-2 text-left hover:bg-slate-50"
                        >
                          <Icon
                            className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-400"
                            aria-hidden="true"
                          />
                          <div className="min-w-0 flex-1">
                            <div className="truncate text-xs font-medium text-slate-800">
                              {result.title}
                            </div>
                            <div className="truncate text-[11px] text-slate-500">
                              {result.category} • {result.subtitle}
                            </div>
                          </div>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          )}
        </div>

        {/* Environment Indicator */}
        <div ref={envRef} className="relative">
          <button
            type="button"
            onClick={() =>
              setOpenMenu((prev) => (prev === 'env' ? null : 'env'))
            }
            aria-label="Active workspace environment"
            aria-expanded={openMenu === 'env'}
            className="inline-flex h-10 items-center gap-2 rounded-full border border-[#0F766E]/25 bg-[#CCFBF1]/70 px-3.5 text-xs font-semibold text-[#115E59] transition-colors hover:bg-[#CCFBF1]"
          >
            <span
              className="h-2 w-2 rounded-full bg-[#0F766E]"
              aria-hidden="true"
            />
            <span className="hidden sm:inline">
              {connectedOrgs.length > 0
                ? `${connectedOrgs.length} Connected Org${connectedOrgs.length === 1 ? '' : 's'}`
                : 'No Orgs Connected'}
            </span>
            <ChevronDown className="h-3.5 w-3.5 text-[#115E59]/70" aria-hidden="true" />
          </button>

          {openMenu === 'env' && (
            <div className="absolute right-0 z-30 mt-2 w-64 rounded-[16px] border border-[#C3C6D7]/60 bg-white/95 p-2 shadow-xl backdrop-blur-xl">
              <div className="px-2 py-1 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                Connected Environments
              </div>
              {connectedOrgs.length === 0 ? (
                <div className="px-2 py-2 text-xs text-slate-500">
                  No Salesforce organizations connected yet.
                </div>
              ) : (
                <ul className="max-h-48 space-y-0.5 overflow-y-auto">
                  {connectedOrgs.map((org) => (
                    <li
                      key={org.id}
                      className="flex items-center justify-between rounded px-2 py-1.5 text-xs text-slate-700"
                    >
                      <span className="truncate font-medium">{org.name}</span>
                      <span className="ml-2 shrink-0 rounded bg-slate-100 px-1.5 py-0.5 text-[10px] text-slate-600">
                        {org.environmentType}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
              <button
                type="button"
                onClick={() => {
                  setOpenMenu(null);
                  navigate('/organizations');
                }}
                className="mt-1.5 w-full border-t border-[#E2E8F0] px-2 pt-2 text-left text-[11px] font-semibold text-[#004AC6] hover:underline"
              >
                Manage Organizations →
              </button>
            </div>
          )}
        </div>

        {/* Notifications */}
        <div ref={notifRef} className="relative">
          <button
            type="button"
            onClick={() =>
              setOpenMenu((prev) =>
                prev === 'notifications' ? null : 'notifications'
              )
            }
            aria-label="Notifications"
            aria-expanded={openMenu === 'notifications'}
            className="relative flex h-10 w-10 items-center justify-center rounded-[12px] border border-[#C3C6D7]/60 bg-white/80 text-[#434655] backdrop-blur-md transition-colors hover:bg-[#F3F3FE] hover:text-[#191B23]"
          >
            <Bell className="h-4 w-4" aria-hidden="true" />
            {deployments.some(
              (d) =>
                d.status === 'Running' ||
                d.status === 'Queued' ||
                d.status === 'Failed' ||
                d.status === 'Unknown'
            ) && (
              <span
                className="absolute top-2 right-2 h-2 w-2 rounded-full bg-[#2563EB]"
                aria-hidden="true"
              />
            )}
          </button>

          {openMenu === 'notifications' && (
            <div className="absolute right-0 z-30 mt-2 w-80 overflow-hidden rounded-[16px] border border-[#C3C6D7]/60 bg-white/95 shadow-xl backdrop-blur-xl">
              <div className="flex items-center justify-between border-b border-[#E2E8F0] px-3.5 py-2.5">
                <span className="text-xs font-semibold text-slate-800">
                  Recent Activity
                </span>
                <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-600">
                  {deployments.length} Job{deployments.length === 1 ? '' : 's'}
                </span>
              </div>
              {deployments.length === 0 ? (
                <div className="px-3.5 py-4 text-xs text-slate-500">
                  No recent validation or deployment activity.
                </div>
              ) : (
                <ul className="max-h-72 divide-y divide-[#E2E8F0] overflow-y-auto">
                  {deployments.slice(0, 5).map((item) => (
                    <li key={item.jobId}>
                      <button
                        type="button"
                        onClick={() => {
                          setOpenMenu(null);
                          navigate('/process-monitor');
                        }}
                        className="w-full px-3.5 py-2.5 text-left hover:bg-slate-50"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="truncate text-xs font-medium text-slate-800">
                            {item.deploymentName}
                          </span>
                          <span className="shrink-0 rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-600">
                            {item.status}
                          </span>
                        </div>
                        <p className="mt-0.5 truncate text-[11px] text-slate-500">
                          {item.targetOrg?.name || 'Target Org'} •{' '}
                          {String(item.completedAt || item.startedAt || '')
                            .slice(0, 16)
                            .replace('T', ' ')}
                        </p>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>

        {/* AI Agent Right Sidebar Toggle */}
        <button
          type="button"
          onClick={toggleAiAgent}
          aria-label="Toggle AI Agent sidebar"
          aria-expanded={aiAgentOpen}
          className={`inline-flex h-10 items-center gap-2 rounded-[12px] px-4 text-xs font-semibold transition-all duration-150 active:scale-95 ${
            aiAgentOpen
              ? 'bg-[#2563EB] text-white shadow-lg shadow-[#2563EB]/35 ring-1 ring-[#2563EB]/50'
              : 'bg-[#004AC6] text-white shadow-md shadow-[#2563EB]/30 ring-1 ring-[#2563EB]/40 hover:bg-[#2563EB]'
          }`}
        >
          <Bot className="h-4 w-4" aria-hidden="true" />
          <span className="font-headline hidden sm:inline">AI Agent</span>
        </button>

        {/* Help */}
        <div ref={helpRef} className="relative">
          <button
            type="button"
            onClick={() =>
              setOpenMenu((prev) => (prev === 'help' ? null : 'help'))
            }
            aria-label="Help and documentation"
            aria-expanded={openMenu === 'help'}
            className="flex h-10 w-10 items-center justify-center rounded-[12px] border border-[#C3C6D7]/60 bg-white/80 text-[#434655] backdrop-blur-md transition-colors hover:bg-[#F3F3FE] hover:text-[#191B23]"
          >
            <HelpCircle className="h-4 w-4" aria-hidden="true" />
          </button>

          {openMenu === 'help' && (
            <div className="absolute right-0 z-30 mt-2 w-72 rounded-[16px] border border-[#C3C6D7]/60 bg-white/95 p-4 shadow-xl backdrop-blur-xl">
              <div className="flex items-center gap-2 text-xs font-semibold text-slate-800">
                <Info className="h-4 w-4 text-[#2563EB]" aria-hidden="true" />
                Deploy Studio
              </div>
              <p className="mt-1.5 text-xs leading-relaxed text-slate-600">
                Standalone Salesforce DevOps workspace for metadata exploration,
                org comparison, dependency analysis, check-only validation,
                password-protected deployments, and verified history archives.
              </p>
              <div className="mt-2.5 border-t border-[#E2E8F0] pt-2 text-[11px] text-slate-500">
                API Target:{' '}
                <code className="rounded bg-slate-100 px-1 py-0.5 text-slate-700">
                  {import.meta.env.VITE_API_BASE_URL || 'http://localhost:5000/api'}
                </code>
              </div>
            </div>
          )}
        </div>

        {/* User Profile Menu */}
        <div ref={profileRef} className="relative">
          <button
            type="button"
            onClick={() =>
              setOpenMenu((prev) => (prev === 'profile' ? null : 'profile'))
            }
            aria-label="User profile menu"
            aria-expanded={openMenu === 'profile'}
            className="flex h-10 items-center gap-2 rounded-[12px] border border-[#C3C6D7]/60 bg-white/80 pr-3 pl-2 text-xs font-medium text-[#191B23] backdrop-blur-md transition-colors hover:bg-[#F3F3FE]"
          >
            <span className="flex h-6 w-6 items-center justify-center rounded-[8px] bg-[#004AC6] text-[10px] font-semibold text-white shadow-xs shadow-[#2563EB]/30">
              {initials}
            </span>
            <span className="hidden sm:inline">{displayName}</span>
            <ChevronDown className="h-3.5 w-3.5 text-[#737686]" aria-hidden="true" />
          </button>

          {openMenu === 'profile' && (
            <div className="absolute right-0 z-30 mt-2 w-60 overflow-hidden rounded-[16px] border border-[#C3C6D7]/60 bg-white/95 shadow-xl backdrop-blur-xl">
              <div className="border-b border-[#E2E8F0] px-3.5 py-2.5">
                <div className="text-xs font-semibold text-slate-900">
                  Deploy Studio
                </div>
                <div className="text-[11px] text-slate-500">
                  Standalone Local Workspace
                </div>
              </div>
              <div className="p-1">
                <button
                  type="button"
                  onClick={() => {
                    setOpenMenu(null);
                    navigate('/organizations');
                  }}
                  className="flex w-full items-center gap-2 rounded px-2.5 py-1.5 text-left text-xs text-slate-700 hover:bg-slate-50"
                >
                  <User className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
                  Connected Environments
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setOpenMenu(null);
                    navigate('/settings');
                  }}
                  className="flex w-full items-center gap-2 rounded px-2.5 py-1.5 text-left text-xs text-slate-700 hover:bg-slate-50"
                >
                  <Settings className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
                  Platform Settings
                </button>
              </div>
              <div className="border-t border-[#E2E8F0] bg-slate-50 px-3 py-2 text-[11px] text-slate-500">
                Standalone local mode • Credentials encrypted locally
              </div>
            </div>
          )}
        </div>
      </div>
    </header>
  );
}
