import { useEffect, useRef, useState } from 'react';
import { Outlet, useLocation } from 'react-router-dom';
import Sidebar from './Sidebar';
import Header from './Header';
import AiAgentSidebar from './AiAgentSidebar';
import OperationProgressModal from '../common/OperationProgressModal';
import { useAppContext } from '../../context/AppContext';

export default function AppLayout() {
  const { sidebarCollapsed, toggleSidebar } = useAppContext();
  const [mobileOpen, setMobileOpen] = useState(false);
  const { pathname } = useLocation();
  const mainRef = useRef(null);
  const scrollPositionsRef = useRef(new Map());
  const prevPathRef = useRef(pathname);

  useEffect(() => {
    const el = mainRef.current;
    if (!el) return;
    if (prevPathRef.current !== pathname) {
      scrollPositionsRef.current.set(prevPathRef.current, el.scrollTop);
      prevPathRef.current = pathname;
      el.scrollTop = scrollPositionsRef.current.get(pathname) || 0;
    }
  }, [pathname]);

  return (
    <div className="flex h-screen overflow-hidden bg-gradient-to-br from-[#F4F7FB] via-[#F3F3FE] to-[#DBE1FF]/45 text-[#191B23]">
      <Sidebar
        collapsed={sidebarCollapsed}
        onToggleCollapse={toggleSidebar}
        mobileOpen={mobileOpen}
        onCloseMobile={() => setMobileOpen(false)}
      />

      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        <Header onOpenMobileNav={() => setMobileOpen(true)} />

        <div className="flex min-h-0 flex-1 overflow-hidden">
          <main ref={mainRef} className="min-w-0 flex-1 overflow-y-auto">
            <div className="mx-auto w-full max-w-[1440px] px-5 py-6 sm:px-6">
              <Outlet />
            </div>
          </main>

          <AiAgentSidebar />
        </div>
      </div>

      <OperationProgressModal />
    </div>
  );
}
