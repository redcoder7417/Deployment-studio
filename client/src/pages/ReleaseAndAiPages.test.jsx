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
import securityService from '../services/securityService';
import archiveService from '../services/archiveService';
import RiskValidationPage from './RiskValidation/RiskValidationPage';
import DeploymentsPage from './Deployments/DeploymentsPage';
import ProcessMonitorPage from './ProcessMonitor/ProcessMonitorPage';
import DeploymentTrackerPage from './DeploymentTracker/DeploymentTrackerPage';
import DeploymentHistoryPage from './DeploymentHistory/DeploymentHistoryPage';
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
    detectTestClasses: vi.fn(),
    checkValidationStatus: vi.fn(),
    startJob: vi.fn(),
    listJobs: vi.fn(),
    getJob: vi.fn(),
    refreshJob: vi.fn(),
    cancelJob: vi.fn(),
    quickDeploy: vi.fn(),
    getBackupInfo: vi.fn(),
    rollbackJob: vi.fn(),
    previewDestructive: vi.fn(),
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
  default: { askAgent: vi.fn(), assist: vi.fn(), analyzeErrors: vi.fn(), getUsage: vi.fn() },
}));
vi.mock('../services/securityService', () => ({
  default: {
    getStatus: vi.fn(),
    setupPassword: vi.fn(),
    verifyPassword: vi.fn(),
    recoverPassword: vi.fn(),
    listAuditLogs: vi.fn(),
  },
}));
vi.mock('../services/archiveService', () => ({
  default: {
    listArchives: vi.fn(),
    prepareBackupArchive: vi.fn(),
    resetHistory: vi.fn(),
    inspectArchive: vi.fn(),
    inspectUploadedArchive: vi.fn(),
    restoreFromArchive: vi.fn(),
    downloadArchiveBlob: vi.fn(),
  },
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
    securityService.getStatus.mockResolvedValue({
      data: {
        hasPassword: true,
        remainingRecoveryCodes: 8,
        failedAttempts: 0,
        isLocked: false,
        lockedUntil: null,
        remainingLockSeconds: 0,
      },
    });
    securityService.verifyPassword.mockResolvedValue({
      data: { verified: true },
    });
    securityService.listAuditLogs.mockResolvedValue({ data: [] });
    archiveService.listArchives.mockResolvedValue({
      data: {
        archiveDirectory: 'C:\\Users\\Test\\DeployStudioArchives',
        configuredArchiveDirectory: '',
        archives: [],
      },
    });
    deploymentService.checkValidationStatus.mockResolvedValue({
      data: {
        validated: true,
        validationJob: {
          jobId: 'job-val-match',
          deploymentName: 'Release Core (Validation)',
          completedAt: '2026-12-30T10:00:00.000Z',
        },
      },
    });
    deploymentService.detectTestClasses.mockResolvedValue({
      data: {
        hasApexInPackage: true,
        packagedApexCount: 2,
        suggestedTestLevel: 'RunSpecifiedTests',
        allPresentCount: 3,
        matchedCount: 2,
        allPresentCommaSeparated: 'OrderControllerTest, BillingUnitSuite, UnrelatedTest',
        matchedCommaSeparated: 'OrderControllerTest, BillingUnitSuite',
        allPresentTestClasses: [
          { name: 'OrderControllerTest', matched: true, inPackage: true, reasons: ['Included in Package'] },
          { name: 'BillingUnitSuite', matched: true, inPackage: false, reasons: ['References OrderController'] },
          { name: 'UnrelatedTest', matched: false, inPackage: false, reasons: ['Present @isTest class in org'] },
        ],
        matchedTestClasses: [
          { name: 'OrderControllerTest', matched: true },
          { name: 'BillingUnitSuite', matched: true },
        ],
        missingSourceTests: [],
        warnings: [],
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
        quickDeployEligible: true,
        componentsDeployed: 2,
        componentCount: 2,
        componentsErrors: 0,
        testsCompleted: 2,
        testsTotal: 2,
        testsFailed: 0,
      },
    });
    deploymentService.quickDeploy.mockResolvedValue({
      data: {
        jobId: 'job-qd-1',
        sfAsyncId: '0AfQD1',
        deploymentName: 'Release Core (Validation) (Quick Deploy)',
        status: 'Running',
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
    // Validations never ask for a deployment password
    expect(securityService.verifyPassword).not.toHaveBeenCalled();
    expect(securityService.setupPassword).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: /Quick Deploy/i }));
    expect(await screen.findByText('Confirm Production Quick Deploy')).toBeInTheDocument();
    await user.type(screen.getByLabelText(/Type Prod Org to confirm/i), 'Prod Org');
    await user.click(
      screen.getByRole('button', { name: /Continue to Deployment Authorization/i })
    );
    expect(await screen.findByText('Confirm Deployment Password')).toBeInTheDocument();
    await user.type(screen.getByLabelText(/^Deployment Password/i), 'MySecurePass123');
    await user.click(screen.getByRole('button', { name: /Verify & Continue/i }));
    await waitFor(() => {
      expect(deploymentService.quickDeploy).toHaveBeenCalledWith('job-val-2', {
        confirmDeploy: true,
        deploymentName: 'Release Core',
        confirmOrgName: 'Prod Org',
        deploymentPassword: 'MySecurePass123',
      });
    });
  });

  it('DeploymentsPage enforces confirmation modal before dispatching deployment', async () => {
    const user = userEvent.setup();
    riskService.analyzeRisk.mockResolvedValue({
      data: {
        assessmentId: 'risk-critical-1',
        riskScore: 82,
        riskLevel: 'Critical',
      },
    });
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

    // Production target should auto-default Test Level to RunLocalTests
    await waitFor(() => {
      expect(screen.getByLabelText('Test Level')).toHaveValue('RunLocalTests');
    });

    await user.click(screen.getByRole('button', { name: /Deploy Package/i }));
    expect(await screen.findByText('Confirm Salesforce Metadata Deployment')).toBeInTheDocument();

    const confirmBtn = screen.getByRole('button', { name: /Confirm & Deploy/i });
    const confirmCheckbox = screen.getByRole('checkbox', { name: /I confirm this deployment/i });
    await user.click(confirmCheckbox);
    expect(confirmBtn).toBeDisabled();

    // Critical risk requires override reason AND typing exact Production org name
    await user.type(
      await screen.findByLabelText(/Critical Risk Override Reason/i),
      'Approved emergency patch CHG-42'
    );
    expect(confirmBtn).toBeDisabled();

    await user.type(screen.getByLabelText(/Type Prod Org to confirm Production deployment/i), 'Prod Org');
    expect(confirmBtn).toBeEnabled();
    await user.click(confirmBtn);

    expect(await screen.findByText('Confirm Deployment Password')).toBeInTheDocument();
    await user.type(screen.getByLabelText(/^Deployment Password/i), 'MySecurePass123');
    await user.click(screen.getByRole('button', { name: /Verify & Continue/i }));

    await waitFor(() => {
      expect(deploymentService.startJob).toHaveBeenCalledWith(
        expect.objectContaining({
          deploymentName: 'Release Core',
          checkOnly: false,
          confirmDeploy: true,
          deploymentPassword: 'MySecurePass123',
          testLevel: 'RunLocalTests',
          confirmOrgName: 'Prod Org',
          criticalRiskOverrideReason: 'Approved emergency patch CHG-42',
        })
      );
    });
    expect(await screen.findByText(/SF Async ID: 0AfDEP/i)).toBeInTheDocument();
  });

  it('DeploymentsPage supports Destructive Changes preview and typed confirmation', async () => {
    const user = userEvent.setup();
    riskService.analyzeRisk.mockResolvedValue({
      data: { assessmentId: 'risk-med-1', riskScore: 40, riskLevel: 'Medium' },
    });
    deploymentService.previewDestructive.mockResolvedValue({
      data: {
        destructiveFileName: 'destructiveChanges.xml',
        componentCount: 1,
        requiredConfirmationText: 'DELETE Prod Org',
        destructiveChangesXml: '<Package><types><members>OldClass</members><name>ApexClass</name></types></Package>',
      },
    });
    deploymentService.startJob.mockResolvedValue({
      data: {
        jobId: 'job-del-1',
        sfAsyncId: '0AfDEL1',
        deploymentName: 'Destructive Delete',
        status: 'Succeeded',
        currentStage: 'Completed',
        componentsDeployed: 1,
        componentCount: 1,
        componentsErrors: 0,
        testsCompleted: 0,
        testsTotal: 0,
        testsFailed: 0,
      },
    });

    renderWithApp(<DeploymentsPage />);
    await waitFor(() => {
      expect(screen.getByRole('tab', { name: /Destructive Changes/i })).toBeInTheDocument();
    });

    await user.click(screen.getByRole('tab', { name: /Destructive Changes/i }));
    await user.type(screen.getByLabelText(/Components to Delete/i), 'ApexClass:OldClass');
    await user.click(screen.getByRole('button', { name: /Preview destructiveChanges\.xml/i }));

    expect(await screen.findByText(/<members>OldClass<\/members>/)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Delete Metadata/i }));
    const confirmBtn = screen.getByRole('button', { name: /Confirm & Delete/i });
    expect(confirmBtn).toBeDisabled();

    await user.click(screen.getByRole('checkbox', { name: /I confirm this destructive deletion/i }));
    expect(confirmBtn).toBeDisabled();

    await user.type(screen.getByLabelText(/Type Prod Org to confirm Production deployment/i), 'Prod Org');
    await user.type(screen.getByLabelText(/Type DELETE Prod Org/i), 'DELETE Prod Org');
    expect(confirmBtn).toBeEnabled();
    await user.click(confirmBtn);

    expect(await screen.findByText('Confirm Deployment Password')).toBeInTheDocument();
    await user.type(screen.getByLabelText(/^Deployment Password/i), 'MySecurePass123');
    await user.click(screen.getByRole('button', { name: /Verify & Continue/i }));

    await waitFor(() => {
      expect(deploymentService.startJob).toHaveBeenCalledWith(
        expect.objectContaining({
          operationType: 'destructive',
          deploymentPassword: 'MySecurePass123',
          confirmDestructiveText: 'DELETE Prod Org',
          confirmOrgName: 'Prod Org',
        })
      );
    });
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

  it('DeploymentHistoryPage and SettingsPage work end-to-end', async () => {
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

  it('opens AI Agent in collapsible right sidebar, explores app questions, and retains tab state across route switches', async () => {
    const user = userEvent.setup();
    aiService.askAgent.mockResolvedValue({
      data: {
        answer:
          '### Validation Summary\n\nWorking with **PROD** and **Dev**. Job `job-123` failed.\n\n- Check `AI_Agent_Conversation_Entry__c`\n- Verify `WhatsApp_Queue`',
        exploredSummary: {
          organizationsCount: 1,
          matchedMetadataCount: 2,
          jobsCount: 0,
        },
        llm: { usedExternalLlm: true, provider: 'gemini', model: 'gemini-3.5-flash-lite' },
      },
    });
    settingsService.getSettings.mockResolvedValue({
      data: {
        defaultApiVersion: '62.0',
        defaultTestLevel: 'NoTestRun',
        aiProvider: 'offline',
        aiModel: 'deterministic-rules',
      },
    });

    render(
      <MemoryRouter initialEntries={['/settings']}>
        <AppProvider>
          <AppRoutes />
        </AppProvider>
      </MemoryRouter>
    );

    // AI Assistant is no longer a separate left sidebar tab
    expect(screen.queryByRole('link', { name: 'AI Assistant' })).not.toBeInTheDocument();

    // Edit Settings input before switching tabs
    const apiVersionInput = await screen.findByLabelText(/Default API Version/i);
    await user.clear(apiVersionInput);
    await user.type(apiVersionInput, '64.0');

    // Open collapsible right AI Agent sidebar via Header button
    await user.click(screen.getByRole('button', { name: 'Toggle AI Agent sidebar' }));
    expect(screen.getByText('Workspace AI Agent')).toBeInTheDocument();

    // Ask the agent a question from Settings tab (should NOT open progress popup modal)
    await user.type(
      screen.getByLabelText('Ask Workspace AI Agent'),
      'What orgs are connected?'
    );
    await user.click(screen.getByRole('button', { name: 'Ask' }));
    expect(screen.queryByRole('button', { name: /Terminate Process/i })).not.toBeInTheDocument();

    await waitFor(() => {
      expect(aiService.askAgent).toHaveBeenCalledWith(
        expect.objectContaining({
          question: 'What orgs are connected?',
          activeTab: '/settings',
        })
      );
    });
    expect(
      await screen.findByText('Validation Summary')
    ).toBeInTheDocument();
    expect(screen.getByText('PROD').tagName).toBe('STRONG');
    expect(screen.getByText('job-123').tagName).toBe('CODE');
    expect(screen.queryByText(/\*\*PROD\*\*/)).not.toBeInTheDocument();

    // Switch to Dashboard tab and back to Settings — both Settings draft AND right AI Agent chat stay intact
    await user.click(screen.getByRole('link', { name: 'Dashboard' }));
    expect(await screen.findByRole('heading', { name: 'Dashboard' })).toBeInTheDocument();
    expect(
      screen.getByText('Validation Summary')
    ).toBeInTheDocument();

    await user.click(screen.getByRole('link', { name: 'Settings' }));
    expect(screen.getByLabelText(/Default API Version/i)).toHaveValue('64.0');

    // Collapse right AI Agent sidebar cleanly
    await user.click(screen.getByRole('button', { name: 'Collapse AI Agent sidebar' }));
    expect(screen.queryByText('Workspace AI Agent')).not.toBeInTheDocument();
  });

  it('SettingsPage requires re-entering API key when AI provider or base URL changes', async () => {
    const user = userEvent.setup();
    settingsService.getSettings.mockResolvedValue({
      data: {
        defaultApiVersion: '62.0',
        defaultTestLevel: 'NoTestRun',
        rollbackOnError: true,
        requireValidationBeforeProd: true,
        aiProvider: 'openai',
        aiModel: 'gpt-4o-mini',
        aiBaseUrl: '',
        redactSensitiveMetadata: true,
        hasAiApiKey: true,
      },
    });
    settingsService.updateSettings.mockResolvedValue({
      data: { aiProvider: 'custom', aiBaseUrl: 'https://gateway.example.com/v1', hasAiApiKey: true },
    });

    renderWithApp(<SettingsPage />);

    const providerSelect = await screen.findByLabelText(/LLM Provider/i);
    await user.selectOptions(providerSelect, 'custom');

    const baseUrlInput = await screen.findByLabelText(/Custom OpenAI-Compatible Base URL/i);
    await user.type(baseUrlInput, 'https://gateway.example.com/v1');

    expect(
      screen.getByText(/Provider or Base URL changed — re-enter your API key/i)
    ).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Save Settings/i }));
    expect(settingsService.updateSettings).not.toHaveBeenCalled();
    expect(
      await screen.findByText(/requires re-entering the API key/i)
    ).toBeInTheDocument();

    await user.type(screen.getByLabelText(/API Key/i), 'sk-new-custom-key');
    await user.click(screen.getByRole('button', { name: /Save Settings/i }));
    await waitFor(() => {
      expect(settingsService.updateSettings).toHaveBeenCalledWith(
        expect.objectContaining({
          aiProvider: 'custom',
          aiBaseUrl: 'https://gateway.example.com/v1',
          aiApiKey: 'sk-new-custom-key',
        })
      );
    });
  });

  it('prompts first-time deployment password setup with 8 recovery codes and aborts on Cancel', async () => {
    const user = userEvent.setup();
    securityService.getStatus.mockResolvedValue({
      data: {
        hasPassword: false,
        remainingRecoveryCodes: 0,
        failedAttempts: 0,
        isLocked: false,
        lockedUntil: null,
        remainingLockSeconds: 0,
      },
    });
    const fakeCodes = [
      'AAAA-BBBB-1111',
      'CCCC-DDDD-2222',
      'EEEE-FFFF-3333',
      'GGGG-HHHH-4444',
      'JJJJ-KKKK-5555',
      'LLLL-MMMM-6666',
      'NNNN-PPPP-7777',
      'QQQQ-RRRR-8888',
    ];
    securityService.setupPassword.mockResolvedValue({
      data: {
        configured: true,
        recoveryCodes: fakeCodes,
        status: { hasPassword: true, remainingRecoveryCodes: 8, isLocked: false },
      },
    });
    riskService.analyzeRisk.mockResolvedValue({
      data: { assessmentId: 'risk-low', riskScore: 20, riskLevel: 'Low' },
    });
    deploymentService.startJob.mockResolvedValue({
      data: {
        jobId: 'job-first-dep',
        deploymentName: 'Release Core',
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
      expect(screen.getByLabelText(/Deployment Title/i)).toHaveValue('Release Core');
    });

    // Open confirm modal then proceed to password setup
    await user.click(screen.getByRole('button', { name: /Deploy Package/i }));
    await user.click(screen.getByRole('checkbox', { name: /I confirm this deployment/i }));
    await user.type(screen.getByLabelText(/Type Prod Org to confirm Production deployment/i), 'Prod Org');
    await user.click(screen.getByRole('button', { name: /Confirm & Deploy/i }));

    expect(await screen.findByText('Set Deployment Password')).toBeInTheDocument();

    // Cancel aborts deployment cleanly without calling setupPassword or startJob
    await user.click(screen.getByRole('button', { name: /^Cancel$/i }));
    expect(deploymentService.startJob).not.toHaveBeenCalled();

    // Open again and complete setup -> 8 recovery codes shown once
    await user.click(screen.getByRole('button', { name: /Deploy Package/i }));
    await user.click(screen.getByRole('checkbox', { name: /I confirm this deployment/i }));
    await user.type(screen.getByLabelText(/Type Prod Org to confirm Production deployment/i), 'Prod Org');
    await user.click(screen.getByRole('button', { name: /Confirm & Deploy/i }));

    await user.type(await screen.findByLabelText(/^Deployment Password/i), 'ValidPass#2026');
    await user.type(screen.getByLabelText(/Confirm Deployment Password/i), 'ValidPass#2026');
    await user.click(
      screen.getByRole('button', { name: /Create Password & Generate Recovery Codes/i })
    );

    expect(await screen.findByText('Save Your 8 One-Time Recovery Codes')).toBeInTheDocument();
    expect(screen.getByText('AAAA-BBBB-1111')).toBeInTheDocument();
    expect(screen.getByText('QQQQ-RRRR-8888')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /I Saved These Codes — Continue/i }));
    await waitFor(() => {
      expect(deploymentService.startJob).toHaveBeenCalledWith(
        expect.objectContaining({
          deploymentPassword: 'ValidPass#2026',
          deploymentName: 'Release Core',
        })
      );
    });
  });

  it('supports offline recovery-code password reset and DeploymentHistoryPage reset & archive restore', async () => {
    const user = userEvent.setup();
    const rotatedCodes = [
      'R111-AAAA-2222',
      'R333-BBBB-4444',
      'R555-CCCC-6666',
      'R777-DDDD-8888',
      'R999-EEEE-0000',
      'R222-FFFF-1111',
      'R444-GGGG-3333',
      'R666-HHHH-5555',
    ];
    securityService.recoverPassword.mockResolvedValue({
      data: {
        recovered: true,
        recoveryCodes: rotatedCodes,
        status: { hasPassword: true, remainingRecoveryCodes: 8, isLocked: false },
      },
    });
    deploymentService.getAnalytics.mockResolvedValue({
      data: {
        summary: {
          totalJobs: 1,
          validationsTotal: 0,
          validationsPassed: 0,
          deploymentsTotal: 1,
          deploymentsSucceeded: 1,
          failedCount: 0,
          successRate: 100,
        },
        trends: [],
        targetOrgBreakdown: [],
        frequentlyFailingComponents: [],
      },
    });
    archiveService.listArchives.mockResolvedValue({
      data: {
        archiveDirectory: 'C:\\Users\\Test\\DeployStudioArchives',
        configuredArchiveDirectory: '',
        archives: [
          {
            archiveId: 'DeployStudio_Archive_2026-12-30_10-00-00',
            fileName: 'DeployStudio_Archive_2026-12-30_10-00-00.zip',
            manifestSha256: 'abc123def4567890abc123def4567890',
            jobCount: 1,
            backupCount: 1,
            sizeBytes: 4096,
            existsOnDisk: true,
            createdAt: '2026-12-30T10:00:00.000Z',
          },
        ],
      },
    });
    archiveService.resetHistory.mockResolvedValue({
      data: {
        archive: {
          archiveId: 'DeployStudio_Archive_2026-12-30_11-00-00',
          fileName: 'DeployStudio_Archive_2026-12-30_11-00-00.zip',
        },
        deletedJobs: 1,
        deletedBackups: 1,
        passwordCleared: true,
      },
    });
    archiveService.inspectArchive.mockResolvedValue({
      data: {
        verified: true,
        archive: { archiveId: 'DeployStudio_Archive_2026-12-30_10-00-00' },
        fileName: 'DeployStudio_Archive_2026-12-30_10-00-00.zip',
        manifestSha256: 'abc123def4567890abc123def4567890',
        backups: [
          {
            folder: '2026-12-30_Billing_Release_Prod_Org_job-1',
            jobId: 'job-1',
            title: 'Billing Release',
            date: '2026-12-30',
            targetOrg: { id: 'org-prod', name: 'Prod Org', environmentType: 'Production' },
            matchedConnectedOrg: { id: 'org-prod', name: 'Prod Org', environmentType: 'Production' },
            targetOrgMatched: true,
            hasRestorableBackup: true,
            restorableComponents: [{ metadataType: 'ApexClass', fullName: 'BillingCtrl' }],
            createdComponentsNeedingDestructiveChange: [],
          },
        ],
      },
    });
    archiveService.restoreFromArchive.mockResolvedValue({
      data: {
        rollbackJob: {
          jobId: 'job-restore-1',
          deploymentName: 'Restore: Billing Release',
          status: 'Succeeded',
        },
      },
    });

    renderWithApp(<DeploymentHistoryPage />);
    expect(await screen.findByText(/C:\\Users\\Test\\DeployStudioArchives/i)).toBeInTheDocument();

    // 1. Test Reset History modal + offline recovery code link
    await user.click(screen.getByRole('button', { name: /Reset History/i }));
    expect(await screen.findByText('Archive & Reset Deployment History')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Forgot password\? Recover/i }));

    expect(await screen.findByText('Recover Deployment Password')).toBeInTheDocument();
    await user.type(screen.getByLabelText(/One-Time Recovery Code/i), 'AAAA-BBBB-1111');
    await user.type(screen.getByLabelText(/^New Password/i), 'RecoveredPass99');
    await user.type(screen.getByLabelText(/Confirm New Password/i), 'RecoveredPass99');
    await user.click(
      screen.getByRole('button', { name: /Reset Password & Issue 8 New Codes/i })
    );

    expect(await screen.findByText('R111-AAAA-2222')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /I Saved These Codes — Continue/i }));

    expect(await screen.findByText('Archive & Reset Deployment History')).toBeInTheDocument();
    expect(screen.getByText(/Before Resetting History — Store Backup Archive ZIP\?/i)).toBeInTheDocument();
    await user.click(
      screen.getByRole('checkbox', { name: /Yes, store and SHA-256 verify/i })
    );
    await user.type(screen.getByLabelText(/Type RESET HISTORY to confirm/i), 'RESET HISTORY');
    await user.click(screen.getByRole('button', { name: /Archive & Reset History/i }));
    await waitFor(() => {
      expect(archiveService.resetHistory).toHaveBeenCalledWith({
        password: 'RecoveredPass99',
        confirmText: 'RESET HISTORY',
        archiveDir: 'C:\\Users\\Test\\DeployStudioArchives',
      });
    });

    // 2. Test Restore from Archive modal + checksum verification + target org check + rollback confirmations
    await user.click(screen.getByRole('button', { name: /^Restore$/i }));
    expect(await screen.findByText(/Checksum Verified/i)).toBeInTheDocument();
    expect(screen.getByText(/Matched Connected Org: Prod Org/i)).toBeInTheDocument();

    await user.click(screen.getByRole('checkbox', { name: /I confirm restoring this verified backup/i }));
    await user.type(screen.getByLabelText(/Type Prod Org to confirm Production restore/i), 'Prod Org');
    await user.click(screen.getByRole('button', { name: /Confirm Rollback Restore/i }));
    await waitFor(() => {
      expect(archiveService.restoreFromArchive).toHaveBeenCalledWith(
        expect.objectContaining({
          archiveId: 'DeployStudio_Archive_2026-12-30_10-00-00',
          jobId: 'job-1',
          targetOrgId: 'org-prod',
          confirmDeploy: true,
          confirmOrgName: 'Prod Org',
        })
      );
    });
  });

  it('DeploymentsPage blocks unvalidated packages from being deployed', async () => {
    deploymentService.checkValidationStatus.mockResolvedValue({
      data: { validated: false, validationJob: null },
    });

    renderWithApp(<DeploymentsPage />);

    expect(
      await screen.findByText(/Deployments can only be processed for validated packages/i)
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Deploy Package/i })).toBeDisabled();
  });

  it('RiskValidationPage auto-detects Apex test classes in comma-separated format and selects RunSpecifiedTests', async () => {
    const user = userEvent.setup();
    renderWithApp(<RiskValidationPage />);

    await waitFor(() => {
      expect(screen.getByText(/Release Core \(v1 • 2 items\)/i)).toBeInTheDocument();
    });

    await user.click(screen.getByRole('button', { name: /^Auto-Detect$/i }));

    await waitFor(() => {
      expect(screen.getByLabelText('Salesforce Test Level')).toHaveValue('RunSpecifiedTests');
      expect(screen.getByLabelText('Specified Test Classes')).toHaveValue(
        'OrderControllerTest, BillingUnitSuite, UnrelatedTest'
      );
    });

    expect(screen.getByText(/Detected Test Classes \(3\)/i)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Use Matched Only \(2\)/i }));
    expect(screen.getByLabelText('Specified Test Classes')).toHaveValue(
      'OrderControllerTest, BillingUnitSuite'
    );
  });
});
