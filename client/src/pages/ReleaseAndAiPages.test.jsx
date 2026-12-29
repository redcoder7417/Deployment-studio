import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { AppProvider } from '../context/AppContext';
import organizationService from '../services/organizationService';
import packageService from '../services/packageService';
import riskService from '../services/riskService';
import deploymentService from '../services/deploymentService';
import trackerService from '../services/trackerService';
import settingsService from '../services/settingsService';
import aiService from '../services/aiService';
import RiskValidationPage from './RiskValidation/RiskValidationPage';
import DeploymentsPage from './Deployments/DeploymentsPage';
import ProcessMonitorPage from './ProcessMonitor/ProcessMonitorPage';
import DeploymentTrackerPage from './DeploymentTracker/DeploymentTrackerPage';
import DeploymentHistoryPage from './DeploymentHistory/DeploymentHistoryPage';
import AiAssistantPage from './AiAssistant/AiAssistantPage';
import SettingsPage from './Settings/SettingsPage';
import AppRoutes from '../routes/AppRoutes';

vi.mock('../services/organizationService', () => ({
  default: { getAll: vi.fn() },
}));
vi.mock('../services/packageService', () => ({
  default: { listPackages: vi.fn() },
}));
vi.mock('../services/riskService', () => ({
  default: { analyzeRisk: vi.fn(), listAssessments: vi.fn() },
}));
vi.mock('../services/deploymentService', () => ({
  default: {
    startJob: vi.fn(),
    listJobs: vi.fn(),
    getJob: vi.fn(),
    refreshJob: vi.fn(),
    cancelJob: vi.fn(),
    getAnalytics: vi.fn(),
  },
}));
vi.mock('../services/trackerService', () => ({
  default: { exportWorkbook: vi.fn() },
}));
vi.mock('../services/settingsService', () => ({
  default: { getSettings: vi.fn(), updateSettings: vi.fn(), detectAiModels: vi.fn() },
}));
vi.mock('../services/aiService', () => ({
  default: { assist: vi.fn(), analyzeErrors: vi.fn(), getUsage: vi.fn() },
}));

function renderWithApp(ui) {
  return render(
    <MemoryRouter>
      <AppProvider>{ui}</AppProvider>
    </MemoryRouter>
  );
}

describe('DS-011 through DS-020 Release, Tracking, AI & Settings Pages', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    organizationService.getAll.mockResolvedValue({
      organizations: [
        { id: 'org-dev', name: 'Dev Sandbox', alias: 'DEV', environmentType: 'Sandbox', connectionStatus: 'Connected' },
        { id: 'org-prod', name: 'Prod Org', alias: 'PROD', environmentType: 'Production', connectionStatus: 'Connected' },
      ],
      oauthConfigured: false,
    });
    packageService.listPackages.mockResolvedValue({
      data: [
        {
          packageId: 'pkg-1',
          name: 'Release Core',
          currentVersion: 1,
          componentCount: 2,
          sourceOrgId: 'org-dev',
          targetOrgId: 'org-prod',
        },
      ],
    });
    deploymentService.listJobs.mockResolvedValue({
      data: [
        {
          jobId: 'job-1',
          sfAsyncId: '0Af000000000111',
          deploymentName: 'Release Core (Validation)',
          sourceOrg: { id: 'org-dev', name: 'Dev Sandbox' },
          targetOrg: { id: 'org-prod', name: 'Prod Org' },
          operationType: 'validation',
          checkOnly: true,
          testLevel: 'RunLocalTests',
          status: 'Succeeded',
          validationStatus: 'Validated',
          deploymentStatus: 'Validation Only',
          currentStage: 'Completed',
          componentCount: 2,
          componentsDeployed: 2,
          componentsErrors: 0,
          startedAt: '2026-12-16T10:00:00.000Z',
          completedAt: '2026-12-16T10:01:00.000Z',
          events: [{ id: 'ev-1', stage: 'Completed', level: 'info', message: 'Validated cleanly', createdAt: '2026-12-16T10:01:00.000Z' }],
          details: { componentFailures: [] },
        },
      ],
    });
    deploymentService.getJob.mockResolvedValue({
      data: {
        jobId: 'job-1',
        sfAsyncId: '0Af000000000111',
        deploymentName: 'Release Core (Validation)',
        sourceOrg: { id: 'org-dev', name: 'Dev Sandbox' },
        targetOrg: { id: 'org-prod', name: 'Prod Org' },
        testLevel: 'RunLocalTests',
        status: 'Succeeded',
        events: [{ id: 'ev-1', stage: 'Completed', level: 'info', message: 'Validated cleanly', createdAt: '2026-12-16T10:01:00.000Z' }],
        details: { componentFailures: [] },
      },
    });
  });

  it('RiskValidationPage runs risk analysis and check-only validation', async () => {
    const user = userEvent.setup();
    riskService.analyzeRisk.mockResolvedValue({
      data: {
        assessmentId: 'risk-1',
        riskScore: 62,
        riskLevel: 'High',
        totalComponents: 2,
        findingCount: 1,
        blockingCount: 1,
        requiresTests: true,
        recommendations: ['Run Check-Only Validation'],
        findings: [
          {
            id: 'f-1',
            severity: 'High',
            category: 'Environment',
            metadataType: 'Organization',
            componentName: 'Prod Org',
            reason: 'Production target',
            recommendation: 'Validate first',
          },
        ],
      },
    });
    deploymentService.startJob.mockResolvedValue({
      data: {
        jobId: 'job-val-2',
        sfAsyncId: '0AfVAL',
        deploymentName: 'Release Core (Validation)',
        status: 'Succeeded',
        currentStage: 'Completed',
        componentsDeployed: 2,
        componentCount: 2,
        componentsErrors: 0,
        testsCompleted: 2,
        testsTotal: 2,
        testsFailed: 0,
      },
    });

    renderWithApp(<RiskValidationPage />);

    await waitFor(() => {
      expect(screen.getByText(/Release Core \(v1 • 2 items\)/i)).toBeInTheDocument();
    });

    await user.click(screen.getByRole('button', { name: /Analyze Risk/i }));
    expect(await screen.findByText('62/100')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Run Check-Only Validation/i }));
    expect(await screen.findByText(/SF ID: 0AfVAL/i)).toBeInTheDocument();
  });

  it('DeploymentsPage enforces confirmation modal before dispatching deployment', async () => {
    const user = userEvent.setup();
    deploymentService.startJob.mockResolvedValue({
      data: {
        jobId: 'job-dep-1',
        sfAsyncId: '0AfDEP',
        deploymentName: 'Release Core Release',
        status: 'Succeeded',
        currentStage: 'Completed',
        componentsDeployed: 2,
        componentCount: 2,
        componentsErrors: 0,
        testsCompleted: 0,
        testsTotal: 0,
        testsFailed: 0,
      },
    });

    renderWithApp(<DeploymentsPage />);

    await waitFor(() => {
      expect(screen.getByText(/Release Core \(v1 • 2 items\)/i)).toBeInTheDocument();
    });

    await user.click(screen.getByRole('button', { name: /Deploy Package/i }));
    expect(await screen.findByText('Confirm Salesforce Metadata Deployment')).toBeInTheDocument();

    const confirmCheckbox = screen.getByRole('checkbox', { name: /I confirm this deployment/i });
    await user.click(confirmCheckbox);
    await user.click(screen.getByRole('button', { name: /Confirm & Deploy/i }));

    await waitFor(() => {
      expect(deploymentService.startJob).toHaveBeenCalledWith(
        expect.objectContaining({ checkOnly: false, confirmDeploy: true })
      );
    });
    expect(await screen.findByText(/SF Async ID: 0AfDEP/i)).toBeInTheDocument();
  });

  it('ProcessMonitorPage and DeploymentTrackerPage render persisted jobs and export Excel', async () => {
    const user = userEvent.setup();
    trackerService.exportWorkbook.mockResolvedValue(new Blob(['xlsx'], { type: 'application/octet-stream' }));
    URL.createObjectURL = vi.fn(() => 'blob:mock-xlsx');
    URL.revokeObjectURL = vi.fn();
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});

    renderWithApp(<ProcessMonitorPage />);
    expect(await screen.findByText('Validated cleanly')).toBeInTheDocument();

    renderWithApp(<DeploymentTrackerPage />);
    await waitFor(() => {
      expect(screen.getAllByText('Release Core (Validation)').length).toBeGreaterThanOrEqual(1);
    });
    await user.click(screen.getByRole('button', { name: /Export Excel/i }));
    await waitFor(() => {
      expect(trackerService.exportWorkbook).toHaveBeenCalledWith(
        expect.objectContaining({ format: 'xlsx' })
      );
    });
    clickSpy.mockRestore();
  });

  it('DeploymentHistoryPage, AiAssistantPage, and SettingsPage work end-to-end', async () => {
    const user = userEvent.setup();
    deploymentService.getAnalytics.mockResolvedValue({
      data: {
        summary: {
          totalJobs: 1,
          validationsTotal: 1,
          validationsPassed: 1,
          deploymentsTotal: 0,
          deploymentsSucceeded: 0,
          failedCount: 0,
          successRate: 100,
        },
        trends: [{ date: '2026-12-16', succeeded: 1, failed: 0, total: 1 }],
        targetOrgBreakdown: [{ targetOrgName: 'Prod Org', succeeded: 1, failed: 0 }],
        frequentlyFailingComponents: [],
      },
    });
    aiService.getUsage.mockResolvedValue({ data: [] });
    aiService.assist.mockResolvedValue({
      data: {
        answer: 'Missing dependency BillingService detected.',
        errorAnalysis: { category: 'Missing Dependency', severity: 'High' },
        verifiedFacts: ['Job failed with missing reference'],
        assumptions: ['Target org lacks BillingService'],
        llm: { usedExternalLlm: false, provider: 'offline', model: 'deterministic-rules' },
      },
    });
    settingsService.getSettings.mockResolvedValue({
      data: {
        defaultApiVersion: '62.0',
        defaultTestLevel: 'NoTestRun',
        rollbackOnError: true,
        requireValidationBeforeProd: true,
        aiProvider: 'offline',
        aiModel: 'gpt-4o-mini',
        aiBaseUrl: '',
        redactSensitiveMetadata: true,
        hasAiApiKey: false,
      },
    });
    settingsService.updateSettings.mockResolvedValue({
      data: { defaultApiVersion: '63.0', aiProvider: 'gemini', aiModel: 'gemini-3.5-flash-lite', hasAiApiKey: true },
    });
    settingsService.detectAiModels.mockResolvedValue({
      data: {
        provider: 'gemini',
        recommendedModel: 'gemini-3.5-flash-lite',
        verified: true,
        models: ['gemini-3.5-flash-lite', 'gemini-3.5-flash'],
      },
    });

    renderWithApp(<DeploymentHistoryPage />);
    expect(await screen.findByText('100%')).toBeInTheDocument();

    renderWithApp(<AiAssistantPage />);
    await user.type(screen.getByLabelText(/Paste Salesforce Error/i), 'no ApexClass named BillingService');
    await user.click(screen.getByRole('button', { name: /Analyze & Explain/i }));
    expect(await screen.findByText('Missing dependency BillingService detected.')).toBeInTheDocument();

    renderWithApp(<SettingsPage />);
    await waitFor(() => {
      expect(screen.getByLabelText(/Default API Version/i)).toHaveValue('62.0');
    });
    await user.type(screen.getByLabelText(/API Key/i), 'AIzaSyFakeKeyForAutoDetection123456');
    await waitFor(() => {
      expect(settingsService.detectAiModels).toHaveBeenCalled();
    });
    expect(await screen.findByText(/Detected 2 model\(s\) for gemini; selected gemini-3.5-flash-lite/i)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Save Settings/i }));
    expect(await screen.findByText('Workspace settings saved securely.')).toBeInTheDocument();
  });

  it('retains tab page state when switching between sidebar routes', async () => {
    const user = userEvent.setup();
    aiService.getUsage.mockResolvedValue({ data: [] });
    settingsService.getSettings.mockResolvedValue({
      data: {
        defaultApiVersion: '62.0',
        defaultTestLevel: 'NoTestRun',
        aiProvider: 'offline',
        aiModel: 'deterministic-rules',
      },
    });

    render(
      <MemoryRouter initialEntries={['/ai-assistant']}>
        <AppProvider>
          <AppRoutes />
        </AppProvider>
      </MemoryRouter>
    );

    const errorInput = await screen.findByLabelText(/Paste Salesforce Error/i);
    await user.type(errorInput, 'Keep this draft across tabs');

    // Switch to Settings tab via sidebar
    await user.click(screen.getByRole('link', { name: 'Settings' }));
    expect(await screen.findByLabelText(/Default API Version/i)).toHaveValue('62.0');

    // Switch back to AI Assistant tab and confirm typed text is still preserved
    await user.click(screen.getByRole('link', { name: 'AI Assistant' }));
    expect(screen.getByLabelText(/Paste Salesforce Error/i)).toHaveValue('Keep this draft across tabs');
  });
});
