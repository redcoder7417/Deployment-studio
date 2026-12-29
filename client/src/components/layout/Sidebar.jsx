import { NavLink } from 'react-router-dom';
import { PanelLeftClose, PanelLeftOpen, X } from 'lucide-react';
import { SIDEBAR_GROUPS } from '../../utils/navigation';
import logoMark from '../../assets/deploy-studio-mark.svg';

export default function Sidebar({
  collapsed,
  onToggleCollapse,
  mobileOpen,
  onCloseMobile,
}) {
  return (
    <>
      {mobileOpen && (
        <div
          className="fixed inset-0 z-30 bg-slate-900/45 lg:hidden"
          onClick={onCloseMobile}
          aria-hidden="true"
        />
      )}

      <aside
        aria-label="Primary navigation"
        className={`fixed inset-y-0 left-0 z-40 flex flex-col bg-[#172B4D] text-slate-200 transition-all duration-150 lg:static lg:translate-x-0 ${
          collapsed ? 'w-16' : 'w-60'
        } ${mobileOpen ? 'translate-x-0' : '-translate-x-full lg:translate-x-0'}`}
      >
        {/* Brand Header */}
        <div
          className={`flex h-14 shrink-0 items-center border-b border-white/10 ${
            collapsed ? 'justify-center px-2' : 'justify-between px-4'
          }`}
        >
          <NavLink
            to="/dashboard"
            onClick={onCloseMobile}
            className="flex min-w-0 items-center gap-2.5 focus:outline-none"
            title="Deploy Studio"
          >
            <img
              src={logoMark}
              alt="Deploy Studio logo"
              className="h-7 w-7 shrink-0"
            />
            {!collapsed && (
              <div className="min-w-0 leading-tight">
                <div className="truncate text-sm font-semibold tracking-tight text-white">
                  Deploy Studio
                </div>
                <div className="truncate text-[11px] text-slate-400">
                  Salesforce DevOps
                </div>
              </div>
            )}
          </NavLink>

          <button
            type="button"
            onClick={onCloseMobile}
            aria-label="Close navigation menu"
            className="rounded p-1 text-slate-400 hover:bg-white/10 hover:text-white lg:hidden"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Navigation Groups */}
        <nav className="flex-1 overflow-y-auto px-2 py-3">
          {SIDEBAR_GROUPS.map((group, groupIdx) => (
            <div key={group.id} className={groupIdx > 0 ? 'mt-4' : ''}>
              {!collapsed ? (
                <div className="mb-1.5 px-2.5 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                  {group.label}
                </div>
              ) : (
                groupIdx > 0 && (
                  <div className="mx-2 my-2 border-t border-white/10" />
                )
              )}

              <ul className="space-y-0.5">
                {group.items.map((item) => {
                  const Icon = item.icon;
                  return (
                    <li key={item.id}>
                      <NavLink
                        to={item.path}
                        onClick={onCloseMobile}
                        title={collapsed ? item.label : undefined}
                        className={({ isActive }) =>
                          `group flex items-center gap-2.5 rounded px-2.5 py-2 text-[13px] font-medium transition-colors ${
                            collapsed ? 'justify-center px-0' : ''
                          } ${
                            isActive
                              ? 'bg-[#2563EB] text-white'
                              : 'text-slate-300 hover:bg-[#1E3A63] hover:text-white'
                          }`
                        }
                      >
                        <Icon
                          className="h-4 w-4 shrink-0"
                          aria-hidden="true"
                        />
                        {!collapsed && (
                          <span className="truncate">{item.label}</span>
                        )}
                      </NavLink>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </nav>

        {/* Collapse Control & Version */}
        <div className="shrink-0 border-t border-white/10 p-2">
          <button
            type="button"
            onClick={onToggleCollapse}
            aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            className={`flex w-full items-center gap-2 rounded px-2.5 py-2 text-xs font-medium text-slate-300 transition-colors hover:bg-[#1E3A63] hover:text-white ${
              collapsed ? 'justify-center px-0' : 'justify-between'
            }`}
          >
            {!collapsed && (
              <span className="text-[11px] text-slate-400">
                Foundation v0.1
              </span>
            )}
            {collapsed ? (
              <PanelLeftOpen className="h-4 w-4" aria-hidden="true" />
            ) : (
              <PanelLeftClose className="h-4 w-4" aria-hidden="true" />
            )}
          </button>
        </div>
      </aside>
    </>
  );
}
