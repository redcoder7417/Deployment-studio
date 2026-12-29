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
  LogOut,
} from 'lucide-react';
import { useAppContext } from '../../context/AppContext';
import { getRouteMeta } from '../../utils/navigation';
import {
  MOCK_METADATA_COMPONENTS,
  MOCK_NOTIFICATIONS,
} from '../../utils/mockData';
import { useClickOutside } from '../../hooks/useClickOutside';

export default function Header({ onOpenMobileNav }) {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const {
    authUser,
    logoutUser,
    organizations,
    deployments,
    globalSearch,
    setGlobalSearch,
    activeEnvironment,
    setActiveEnvironment,
  } = useAppContext();

  const displayName = authUser?.fullName || authUser?.username || 'Authorized User';
  const usernameLabel = authUser?.username ? `@${authUser.username}` : 'Normal User Session';
  const initials = displayName
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0].toUpperCase())
    .join('') || 'DS';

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

    const mdMatches = MOCK_METADATA_COMPONENTS.filter(
      (item) =>
        item.apiName.toLowerCase().includes(q) ||
        item.type.toLowerCase().includes(q)
    )
      .slice(0, 3)
      .map((item) => ({
        id: item.id,
        category: 'Metadata',
        title: item.apiName,
        subtitle: `${item.type} • v${item.apiVersion}`,
        path: '/metadata-explorer',
        icon: Database,
      }));

    const depMatches = deployments
      .filter(
        (dep) =>
          dep.deploymentName.toLowerCase().includes(q) ||
          dep.jobId.toLowerCase().includes(q)
      )
      .slice(0, 3)
      .map((dep) => ({
        id: dep.id,
        category: 'Deployment',
        title: dep.deploymentName,
        subtitle: `${dep.jobId} • ${dep.deploymentStatus}`,
        path: '/deployment-tracker',
        icon: ClipboardCheck,
      }));

    return [...orgMatches, ...mdMatches, ...depMatches];
  }, [globalSearch, organizations, deployments]);

  const handleSelectSearchResult = (path) => {
    setOpenMenu(null);
    setGlobalSearch('');
    navigate(path);
  };

  return (
    <header className="sticky top-0 z-20 flex h-14 shrink-0 items-center justify-between gap-4 border-b border-[#E2E8F0] bg-white px-4 sm:px-6">
      {/* Left: Mobile Menu + Breadcrumb + Page Title */}
      <div className="flex min-w-0 items-center gap-3">
        <button
          type="button"
          onClick={onOpenMobileNav}
          aria-label="Open navigation menu"
          className="rounded border border-[#E2E8F0] p-1.5 text-slate-600 hover:bg-slate-50 lg:hidden"
        >
          <Menu className="h-4 w-4" />
        </button>

        <div className="min-w-0">
          <nav
            aria-label="Breadcrumb"
            className="hidden items-center gap-1 text-[11px] text-slate-500 sm:flex"
          >
            {routeMeta.breadcrumb.map((crumb, idx) => (
              <span key={crumb} className="flex items-center gap-1">
                {idx > 0 && (
                  <ChevronRight className="h-3 w-3 text-slate-400" aria-hidden="true" />
                )}
                <span
                  className={
                    idx === routeMeta.breadcrumb.length - 1
                      ? 'font-medium text-slate-700'
                      : ''
                  }
                >
                  {crumb}
                </span>
              </span>
            ))}
          </nav>
          <div className="truncate text-sm font-semibold text-slate-900">
            {routeMeta.pageTitle}
          </div>
        </div>
      </div>

      {/* Right: Global Search + Environment + Notifications + Help + Profile */}
      <div className="flex items-center gap-2 sm:gap-2.5">
        {/* Global Search */}
        <div ref={searchRef} className="relative hidden md:block md:w-64 lg:w-72">
          <Search
            className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-slate-400"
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
            className="h-8 w-full rounded border border-[#E2E8F0] bg-[#F5F6F8] pr-3 pl-8 text-xs text-slate-800 placeholder:text-slate-400 focus:border-[#2563EB] focus:bg-white focus:ring-1 focus:ring-[#2563EB] focus:outline-none"
          />

          {openMenu === 'search' && globalSearch.trim().length > 0 && (
            <div className="absolute right-0 left-0 z-30 mt-1.5 rounded border border-[#E2E8F0] bg-white shadow-md">
              <div className="border-b border-[#E2E8F0] bg-slate-50 px-3 py-1.5 text-[11px] font-medium text-slate-500">
                Quick Search (Demo Data)
              </div>
              {searchResults.length === 0 ? (
                <div className="px-3 py-3 text-xs text-slate-500">
                  No matching demo records found.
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
            className="flex h-8 items-center gap-1.5 rounded border border-[#E2E8F0] bg-slate-50 px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-100"
          >
            <span
              className="h-2 w-2 rounded-full bg-amber-500"
              aria-hidden="true"
            />
            <span className="hidden sm:inline">{activeEnvironment}</span>
            <ChevronDown className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
          </button>

          {openMenu === 'env' && (
            <div className="absolute right-0 z-30 mt-1.5 w-60 rounded border border-[#E2E8F0] bg-white p-1.5 shadow-md">
              <div className="px-2 py-1 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                Workspace Context
              </div>
              {['Demo Workspace', 'Non-Production Preview'].map((env) => (
                <button
                  key={env}
                  type="button"
                  onClick={() => {
                    setActiveEnvironment(env);
                    setOpenMenu(null);
                  }}
                  className={`flex w-full items-center justify-between rounded px-2 py-1.5 text-left text-xs ${
                    activeEnvironment === env
                      ? 'bg-blue-50 font-medium text-[#2563EB]'
                      : 'text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  <span>{env}</span>
                  <span className="text-[10px] text-slate-400">Local</span>
                </button>
              ))}
              <div className="mt-1 border-t border-[#E2E8F0] px-2 pt-1.5 text-[11px] text-slate-500">
                Displaying local demonstration data only. No live Salesforce orgs connected.
              </div>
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
            className="relative flex h-8 w-8 items-center justify-center rounded border border-[#E2E8F0] bg-white text-slate-600 hover:bg-slate-50 hover:text-slate-900"
          >
            <Bell className="h-4 w-4" aria-hidden="true" />
            <span
              className="absolute top-1.5 right-1.5 h-1.5 w-1.5 rounded-full bg-[#2563EB]"
              aria-hidden="true"
            />
          </button>

          {openMenu === 'notifications' && (
            <div className="absolute right-0 z-30 mt-1.5 w-80 rounded border border-[#E2E8F0] bg-white shadow-md">
              <div className="flex items-center justify-between border-b border-[#E2E8F0] px-3.5 py-2.5">
                <span className="text-xs font-semibold text-slate-800">
                  Notifications
                </span>
                <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-600">
                  Demo Feed
                </span>
              </div>
              <ul className="divide-y divide-[#E2E8F0]">
                {MOCK_NOTIFICATIONS.map((item) => (
                  <li key={item.id} className="px-3.5 py-2.5 hover:bg-slate-50">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-medium text-slate-800">
                        {item.title}
                      </span>
                      <span className="shrink-0 text-[10px] text-slate-400">
                        {item.time}
                      </span>
                    </div>
                    <p className="mt-0.5 text-[11px] text-slate-500">
                      {item.detail}
                    </p>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>

        {/* Help */}
        <div ref={helpRef} className="relative">
          <button
            type="button"
            onClick={() =>
              setOpenMenu((prev) => (prev === 'help' ? null : 'help'))
            }
            aria-label="Help and documentation"
            aria-expanded={openMenu === 'help'}
            className="flex h-8 w-8 items-center justify-center rounded border border-[#E2E8F0] bg-white text-slate-600 hover:bg-slate-50 hover:text-slate-900"
          >
            <HelpCircle className="h-4 w-4" aria-hidden="true" />
          </button>

          {openMenu === 'help' && (
            <div className="absolute right-0 z-30 mt-1.5 w-72 rounded border border-[#E2E8F0] bg-white p-3.5 shadow-md">
              <div className="flex items-center gap-2 text-xs font-semibold text-slate-800">
                <Info className="h-4 w-4 text-[#2563EB]" aria-hidden="true" />
                Deploy Studio Foundation
              </div>
              <p className="mt-1.5 text-xs leading-relaxed text-slate-600">
                This initial UI release demonstrates navigation, organization
                management, metadata browsing, comparison previews, and
                deployment tracking using local sample data.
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
            className="flex h-8 items-center gap-2 rounded border border-[#E2E8F0] bg-white pr-2 pl-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            <span className="flex h-5 w-5 items-center justify-center rounded bg-[#172B4D] text-[10px] font-semibold text-white">
              {initials}
            </span>
            <span className="hidden sm:inline">{displayName}</span>
            <ChevronDown className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
          </button>

          {openMenu === 'profile' && (
            <div className="absolute right-0 z-30 mt-1.5 w-60 rounded border border-[#E2E8F0] bg-white shadow-md">
              <div className="border-b border-[#E2E8F0] px-3.5 py-2.5">
                <div className="text-xs font-semibold text-slate-900">
                  {displayName}
                </div>
                <div className="text-[11px] text-slate-500">
                  {authUser?.isLocalStandalone
                    ? 'Standalone Local Workspace'
                    : `${usernameLabel} • Standard User`}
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
              <div className="border-t border-[#E2E8F0] bg-slate-50 px-3 py-2 flex items-center justify-between gap-2">
                <span className="text-[11px] text-slate-500">
                  {authUser?.isLocalStandalone ? 'Open-access mode' : 'Authorized session'}
                </span>
                {!authUser?.isLocalStandalone && (
                  <button
                    type="button"
                    onClick={async () => {
                      setOpenMenu(null);
                      await logoutUser();
                    }}
                    className="inline-flex items-center gap-1 rounded border border-[#E2E8F0] bg-white px-2 py-1 text-[11px] font-medium text-red-600 hover:bg-red-50"
                  >
                    <LogOut className="h-3 w-3" aria-hidden="true" />
                    Sign Out
                  </button>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </header>
  );
}
