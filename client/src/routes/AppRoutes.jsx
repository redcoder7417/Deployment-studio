import { Navigate, Route, Routes } from 'react-router-dom';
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

export default function AppRoutes() {
  return (
    <Routes>
      <Route element={<AppLayout />}>
        <Route path="/" element={<Navigate to="/dashboard" replace />} />
        <Route path="/dashboard" element={<DashboardPage />} />
        <Route path="/organizations" element={<OrganizationsPage />} />
        <Route path="/metadata-explorer" element={<MetadataExplorerPage />} />
        <Route path="/org-comparison" element={<OrgComparisonPage />} />
        <Route path="/package-builder" element={<PackageBuilderPage />} />
        <Route path="/dependency-analysis" element={<DependencyAnalysisPage />} />
        <Route path="/risk-validation" element={<RiskValidationPage />} />
        <Route path="/deployments" element={<DeploymentsPage />} />
        <Route path="/process-monitor" element={<ProcessMonitorPage />} />
        <Route path="/deployment-tracker" element={<DeploymentTrackerPage />} />
        <Route path="/deployment-history" element={<DeploymentHistoryPage />} />
        <Route path="/ai-assistant" element={<AiAssistantPage />} />
        <Route path="/settings" element={<SettingsPage />} />

        <Route path="*" element={<Navigate to="/dashboard" replace />} />
      </Route>
    </Routes>
  );
}
