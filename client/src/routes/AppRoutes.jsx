import { useEffect, useMemo, useState } from 'react';
import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import AppLayout from '../components/layout/AppLayout';
import DashboardPage from '../pages/Dashboard/DashboardPage';
import OrganizationsPage from '../pages/Organizations/OrganizationsPage';
import MetadataExplorerPage from '../pages/MetadataExplorer/MetadataExplorerPage';
import OrgComparisonPage from '../pages/OrgComparison/OrgComparisonPage';
import PackageBuilderPage from '../pages/PackageBuilder/PackageBuilderPage';
import DependencyAnalysisPage from '../pages/DependencyAnalysis/DependencyAnalysisPage';
import RiskValidationPage from '../pages/RiskValidation/RiskValidationPage';
import DeploymentsPage from '../pages/Deployments/DeploymentsPage';
import ProcessMonitorPage from '../pages/ProcessMonitor/ProcessMonitorPage';
import DeploymentTrackerPage from '../pages/DeploymentTracker/DeploymentTrackerPage';
import DeploymentHistoryPage from '../pages/DeploymentHistory/DeploymentHistoryPage';
import AiAssistantPage from '../pages/AiAssistant/AiAssistantPage';
import SettingsPage from '../pages/Settings/SettingsPage';

const ROUTE_VIEWS = [
  { path: '/dashboard', render: () => <DashboardPage /> },
  { path: '/organizations', render: () => <OrganizationsPage /> },
  { path: '/metadata-explorer', render: () => <MetadataExplorerPage /> },
  { path: '/org-comparison', render: () => <OrgComparisonPage /> },
  { path: '/package-builder', render: () => <PackageBuilderPage /> },
  { path: '/dependency-analysis', render: () => <DependencyAnalysisPage /> },
  { path: '/risk-validation', render: () => <RiskValidationPage /> },
  { path: '/deployments', render: () => <DeploymentsPage /> },
  { path: '/process-monitor', render: () => <ProcessMonitorPage /> },
  { path: '/deployment-tracker', render: () => <DeploymentTrackerPage /> },
  { path: '/deployment-history', render: () => <DeploymentHistoryPage /> },
  { path: '/ai-assistant', render: () => <AiAssistantPage /> },
  { path: '/settings', render: () => <SettingsPage /> },
];

const KNOWN_PATHS = new Set(ROUTE_VIEWS.map((r) => r.path));

/**
 * Keeps visited tab pages mounted while switching routes so in-progress
 * retrievals, comparisons, analyses, filters, and drafts are preserved.
 */
function KeepAliveWorkspace() {
  const { pathname } = useLocation();
  const normalizedPath = KNOWN_PATHS.has(pathname) ? pathname : null;
  const [visitedPaths, setVisitedPaths] = useState(() =>
    normalizedPath ? [normalizedPath] : ['/dashboard']
  );

  useEffect(() => {
    if (!normalizedPath) return;
    setVisitedPaths((prev) =>
      prev.includes(normalizedPath) ? prev : [...prev, normalizedPath]
    );
  }, [normalizedPath]);

  const visitedSet = useMemo(() => new Set(visitedPaths), [visitedPaths]);

  if (!normalizedPath) {
    return <Navigate to="/dashboard" replace />;
  }

  return (
    <>
      {ROUTE_VIEWS.filter((route) => visitedSet.has(route.path)).map((route) => {
        const isActive = route.path === normalizedPath;
        return (
          <div
            key={route.path}
            style={{ display: isActive ? 'block' : 'none' }}
            aria-hidden={!isActive}
          >
            {route.render()}
          </div>
        );
      })}
    </>
  );
}

export default function AppRoutes() {
  return (
    <Routes>
      <Route element={<AppLayout />}>
        <Route path="/" element={<Navigate to="/dashboard" replace />} />
        <Route path="*" element={<KeepAliveWorkspace />} />
      </Route>
    </Routes>
  );
}
