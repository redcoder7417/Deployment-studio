import { NavLink } from 'react-router-dom';
import { PanelLeftClose, PanelLeftOpen, X } from 'lucide-react';
import { useAppContext } from '../../context/AppContext';
import { SIDEBAR_GROUPS } from '../../utils/navigation';
import logoMark from '../../assets/deploy-studio-mark.svg';

export default function Sidebar({
  collapsed,
  onToggleCollapse,
  mobileOpen,
  onCloseMobile,
}) {
  const { workspaceApiVersion } = useAppContext();
  return (
    <>
      {mobileOpen && (
        <div
          className="fixed inset-0 z-30 bg-[#191B23]/25 backdrop-blur-sm lg:hidden"
          onClick={onCloseMobile}
          aria-hidden="true"
        />
      )}

      <aside
        aria-label="Primary navigation"
        className={`fixed inset-y-0 left-0 z-40 flex flex-col border-r border-[#C3C6D7]/60 bg-white/75 text-[#191B23] backdrop-blur-xl transition-all duration-150 lg:static lg:translate-x-0 ${
          collapsed ? 'w-[74px]' : 'w-64'
        } ${mobileOpen ? 'translate-x-0 shadow-2xl' : '-translate-x-full lg:translate-x-0'}`}
      >
        {/* Brand Header */}
        <div
          className={`flex h-16 shrink-0 items-center border-b border-[#C3C6D7]/50 ${
            collapsed ? 'justify-center px-2' : 'justify-between px-4'
          }`}
        >
          <NavLink
            to="/dashboard"
            onClick={onCloseMobile}
            className="flex min-w-0 items-center gap-3 focus:outline-none"
            title="Deploy Studio"
          >
            <img
              src={logoMark}
              alt="Deploy Studio logo"
              className="h-8 w-8 shrink-0 rounded-[8px] shadow-md shadow-[#2563EB]/30"
            />
            {!collapsed && (
              <div className="min-w-0 leading-tight">
                <div className="font-headline truncate text-[16px] font-bold tracking-tight text-[#191B23]">
                  Deploy Studio
                </div>
                <div className="font-mono truncate text-[11px] text-[#434655]">
                  Salesforce DevOps
                </div>
              </div>
            )}
          </NavLink>

          <button
            type="button"
            onClick={onCloseMobile}
            aria-label="Close navigation menu"
            className="rounded-[10px] p-1.5 text-[#434655] hover:bg-[#F3F3FE] hover:text-[#191B23] lg:hidden"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Navigation Groups */}
        <nav className="flex-1 overflow-y-auto px-3 py-4">
          {SIDEBAR_GROUPS.map((group, groupIdx) => (
            <div key={group.id} className={groupIdx > 0 ? 'mt-5' : ''}>
              {!collapsed ? (
                <div className="mb-1.5 px-3 text-[11px] font-semibold uppercase tracking-wider text-[#434655]/85">
                  {group.label}
                </div>
              ) : (
                groupIdx > 0 && (
                  <div className="mx-2 my-2.5 border-t border-[#C3C6D7]/50" />
                )
              )}

              <ul className="space-y-1">
                {group.items.map((item) => {
                  const Icon = item.icon;
                  return (
                    <li key={item.id}>
                      <NavLink
                        to={item.path}
                        onClick={onCloseMobile}
                        title={collapsed ? item.label : undefined}
                        className={({ isActive }) =>
                          `group flex items-center gap-3 rounded-[12px] px-3 py-2.5 text-[13px] transition-all duration-150 ${
                            collapsed ? 'justify-center px-0' : ''
                          } ${
                            isActive
                              ? 'bg-[#004AC6] font-semibold text-white shadow-md shadow-[#2563EB]/30 ring-1 ring-[#2563EB]/40'
                              : 'font-medium text-[#434655] hover:bg-[#F3F3FE] hover:text-[#191B23]'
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

        {/* Footer Status & Collapse Control */}
        <div className="shrink-0 border-t border-[#C3C6D7]/50 p-3">
          <button
            type="button"
            onClick={onToggleCollapse}
            aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            className={`flex w-full items-center gap-2.5 rounded-[12px] border border-[#C3C6D7]/60 bg-[#F3F3FE]/85 px-3 py-2.5 text-xs font-medium text-[#191B23] transition-colors hover:border-[#004AC6]/40 hover:bg-white ${
              collapsed ? 'justify-center px-0' : 'justify-between'
            }`}
          >
            {!collapsed && (
              <span className="flex items-center gap-2 min-w-0">
                <span className="h-2.5 w-2.5 shrink-0 rounded-full bg-[#0F766E] shadow-xs shadow-[#0F766E]/50" />
                <span className="truncate font-mono text-[11px] text-[#434655]">
                  SFDC API v{workspaceApiVersion || '65.0'}
                </span>
              </span>
            )}
            {collapsed ? (
              <PanelLeftOpen className="h-4 w-4 text-[#004AC6]" aria-hidden="true" />
            ) : (
              <PanelLeftClose className="h-4 w-4 text-[#434655]" aria-hidden="true" />
            )}
          </button>
        </div>
      </aside>
    </>
  );
}
