import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { AppProvider } from '../../context/AppContext';
import DependencyAnalysisPage from './DependencyAnalysisPage';
import organizationService from '../../services/organizationService';
import packageService from '../../services/packageService';
import dependencyService from '../../services/dependencyService';

vi.mock('../../services/organizationService', () => ({
  default: {
    getAll: vi.fn(),
  },
}));

vi.mock('../../services/packageService', () => ({
  default: {
    listPackages: vi.fn(),
    getPackage: vi.fn(),
    updatePackage: vi.fn(),
  },
}));

vi.mock('../../services/dependencyService', () => ({
  default: {
    analyzeDependencies: vi.fn(),
    listAnalyses: vi.fn(),
    getAnalysis: vi.fn(),
    getDependencyGraph: vi.fn(),
    deleteAnalysis: vi.fn(),
  },
}));

function renderDependencyAnalysis() {
  return render(
    <MemoryRouter initialEntries={['/dependency-analysis']}>
      <AppProvider>
        <Routes>
          <Route path="/dependency-analysis" element={<DependencyAnalysisPage />} />
          <Route path="/package-builder" element={<div>Package Builder Target</div>} />
        </Routes>
      </AppProvider>
    </MemoryRouter>
  );
}

describe('DependencyAnalysisPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    dependencyService.listAnalyses.mockResolvedValue({ data: [] });
  });

  it('shows connect organization empty state when no connected orgs exist', async () => {
    organizationService.getAll.mockResolvedValue({
      organizations: [],
      oauthConfigured: false,
    });
    packageService.listPackages.mockResolvedValue({ data: [] });

    renderDependencyAnalysis();

    await waitFor(() => {
      expect(
        screen.getByText('No connected Salesforce organizations')
      ).toBeInTheDocument();
    });
    expect(screen.getByRole('button', { name: /go to organizations/i })).toBeInTheDocument();
  });

  it('runs dependency analysis on a saved package, filters edges, displays honesty notice, and adds missing dependencies to package', async () => {
    const user = userEvent.setup();

    organizationService.getAll.mockResolvedValue({
      organizations: [
        { id: 'org-dev', name: 'Dev Sandbox', alias: 'DEV', connectionStatus: 'Connected' },
        { id: 'org-uat', name: 'UAT Sandbox', alias: 'UAT', connectionStatus: 'Connected' },
      ],
      oauthConfigured: false,
    });

    packageService.listPackages.mockResolvedValue({
      data: [
        {
          packageId: 'pkg-1',
          name: 'Checkout Release',
          currentVersion: 1,
          componentCount: 1,
          sourceOrgId: 'org-dev',
          targetOrgId: 'org-uat',
        },
      ],
    });

    dependencyService.analyzeDependencies.mockResolvedValue({
      success: true,
      data: {
        analysisId: 'dep-1',
        packageId: 'pkg-1',
        packageName: 'Checkout Release',
        status: 'Completed with Warnings',
        warnings: ['Tooling MetadataComponentDependency disabled; using static parsing.'],
        summary: {
          rootCount: 1,
          totalEdges: 3,
          verifiedCount: 1,
          inferredCount: 1,
          unknownCount: 1,
          missingFromPackageCount: 1,
          missingFromTargetCount: 1,
        },
        edges: [
          {
            id: 'edge-1',
            sourceType: 'ApexClass',
            sourceName: 'OrderController',
            targetType: 'ApexClass',
            targetName: 'BillingService',
            confidence: 'Verified',
            detectionMethod: 'Tooling API',
            evidence: 'Salesforce Tooling API MetadataComponentDependency',
            inPackage: false,
            existsInTargetOrg: false,
            missingStatus: 'Missing',
          },
          {
            id: 'edge-2',
            sourceType: 'ApexClass',
            sourceName: 'OrderController',
            targetType: 'CustomObject',
            targetName: 'Invoice__c',
            confidence: 'Inferred',
            detectionMethod: 'Apex Parser',
            evidence: 'SOQL reference to Invoice__c',
            inPackage: true,
            existsInTargetOrg: true,
            missingStatus: 'In Package',
          },
          {
            id: 'edge-3',
            sourceType: 'Flow',
            sourceName: 'OpaqueFlow',
            targetType: 'Unknown',
            targetName: 'Unverified (XML unavailable)',
            confidence: 'Unknown',
            detectionMethod: 'Static Analysis Guard',
            evidence: 'Component XML could not be retrieved',
            inPackage: false,
            existsInTargetOrg: null,
            missingStatus: 'Unverified',
          },
        ],
      },
    });

    renderDependencyAnalysis();

    await screen.findByText(
      /Checkout Release \(v1 • 1 items\)/i,
      {},
      { timeout: 5000 }
    );

    // Honesty disclaimer should be visible
    expect(
      screen.getByText(/Detection is not guaranteed to be 100% exhaustive/i)
    ).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /^analyze$/i }));

    await waitFor(() => {
      expect(dependencyService.analyzeDependencies).toHaveBeenCalledWith(
        expect.objectContaining({
          packageId: 'pkg-1',
          sourceOrgId: 'org-dev',
          targetOrgId: 'org-uat',
        })
      );
    });

    expect(await screen.findByText('BillingService')).toBeInTheDocument();
    expect(screen.getByText('Invoice__c')).toBeInTheDocument();
    expect(screen.getByText('Unverified (XML unavailable)')).toBeInTheDocument();
    expect(
      screen.getByText(/Tooling MetadataComponentDependency disabled/i)
    ).toBeInTheDocument();

    // Filter by Confidence = Verified
    const confidenceSelect = document.getElementById('dep-confidence-filter');
    await user.selectOptions(confidenceSelect, 'Verified');
    expect(screen.getByText('BillingService')).toBeInTheDocument();
    expect(screen.queryByText('Invoice__c')).not.toBeInTheDocument();

    // Reset confidence filter and search by target name
    await user.selectOptions(confidenceSelect, '');
    const searchInput = screen.getByLabelText('Filter dependency edges');
    await user.type(searchInput, 'Invoice');
    expect(screen.getByText('Invoice__c')).toBeInTheDocument();
    expect(screen.queryByText('BillingService')).not.toBeInTheDocument();
    await user.clear(searchInput);

    // Add individual dependency row directly to draft without leaving page
    const rowAddBtn = screen.getByRole('button', { name: /^Add to Package$/i });
    await user.click(rowAddBtn);
    expect(
      await screen.findByText(/Added ApexClass "BillingService" to Package Builder Draft/i)
    ).toBeInTheDocument();

    // Save missing dependencies directly into the analyzed saved package
    packageService.getPackage.mockResolvedValue({
      data: {
        packageId: 'pkg-1',
        name: 'Checkout Release',
        currentVersion: 1,
        components: [{ metadataType: 'ApexClass', fullName: 'OrderController' }],
      },
    });
    packageService.updatePackage.mockResolvedValue({
      data: {
        packageId: 'pkg-1',
        name: 'Checkout Release',
        currentVersion: 2,
        componentCount: 2,
      },
    });
    const savePkgBtn = screen.getByRole('button', { name: /Save Missing to Package/i });
    await user.click(savePkgBtn);
    expect(
      await screen.findByText(/Saved 1 dependency component\(s\) into "Checkout Release" \(v2\)/i)
    ).toBeInTheDocument();

    // Also test Analysis History modal load & delete
    dependencyService.listAnalyses.mockResolvedValue({
      data: [
        {
          analysisId: 'dep-old-1',
          packageName: 'Older Run',
          sourceOrg: { id: 'org-dev', name: 'Dev Sandbox' },
          targetOrg: { id: 'org-uat', name: 'UAT Sandbox' },
          status: 'Completed',
          summary: { rootCount: 1, totalEdges: 2, missingFromPackageCount: 0 },
          createdAt: '2026-12-16T08:00:00.000Z',
        },
      ],
    });
    dependencyService.deleteAnalysis.mockResolvedValue({ success: true });

    await user.click(screen.getByRole('button', { name: /Analysis History/i }));
    expect(await screen.findByText('Saved Dependency Analyses')).toBeInTheDocument();
    await user.click(screen.getByLabelText('Delete analysis dep-old-1'));
    await waitFor(() => {
      expect(dependencyService.deleteAnalysis).toHaveBeenCalledWith('dep-old-1');
    });
    await user.click(screen.getByRole('button', { name: /^Close$/i }));

    // Also test header "Add Missing to Package (N)" navigation shortcut when missing items remain
    const addBtn = screen.queryByRole('button', { name: /add missing to package/i });
    if (addBtn) {
      await user.click(addBtn);
      expect(await screen.findByText('Package Builder Target')).toBeInTheDocument();
    }
  });

  it('displays error banner when dependency analysis request fails', async () => {
    const user = userEvent.setup();

    organizationService.getAll.mockResolvedValue({
      organizations: [
        { id: 'org-dev', name: 'Dev Sandbox', alias: 'DEV', connectionStatus: 'Connected' },
      ],
      oauthConfigured: false,
    });
    packageService.listPackages.mockResolvedValue({
      data: [{ packageId: 'pkg-err', name: 'Broken Pkg', currentVersion: 1, componentCount: 1 }],
    });
    dependencyService.analyzeDependencies.mockRejectedValue(
      new Error('Salesforce session expired')
    );

    renderDependencyAnalysis();

    await screen.findByText(
      /Broken Pkg \(v1 • 1 items\)/i,
      {},
      { timeout: 5000 }
    );

    await user.click(screen.getByRole('button', { name: /^analyze$/i }));

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Salesforce session expired');
  });

  it('switches to Dependency Graph & Order view, displays circular warnings, deployment layers, and node evidence inspector', async () => {
    const user = userEvent.setup();

    organizationService.getAll.mockResolvedValue({
      organizations: [
        { id: 'org-dev', name: 'Dev Sandbox', alias: 'DEV', connectionStatus: 'Connected' },
      ],
      oauthConfigured: false,
    });
    packageService.listPackages.mockResolvedValue({
      data: [{ packageId: 'pkg-graph', name: 'Graph Release', currentVersion: 1, componentCount: 2 }],
    });
    dependencyService.analyzeDependencies.mockResolvedValue({
      success: true,
      data: {
        analysisId: 'dep-graph-1',
        packageId: 'pkg-graph',
        packageName: 'Graph Release',
        status: 'Completed with Warnings',
        warnings: [],
        summary: {
          rootCount: 2,
          totalEdges: 2,
          verifiedCount: 2,
          inferredCount: 0,
          unknownCount: 0,
          missingFromPackageCount: 1,
          missingFromTargetCount: 1,
        },
        edges: [
          {
            id: 'e-1',
            sourceType: 'ApexClass',
            sourceName: 'OrderController',
            targetType: 'ApexClass',
            targetName: 'BillingService',
            confidence: 'Verified',
            detectionMethod: 'Tooling API',
            evidence: 'Tooling ref OrderController -> BillingService',
            inPackage: false,
            missingStatus: 'Missing',
          },
        ],
      },
    });
    dependencyService.getDependencyGraph.mockResolvedValue({
      success: true,
      data: {
        analysisId: 'dep-graph-1',
        summary: {
          totalNodes: 2,
          unknownPlaceholderNodes: 0,
          totalEdges: 2,
          verifiedEdges: 2,
          inferredEdges: 0,
          unknownEdges: 0,
          cycleCount: 1,
          layerCount: 2,
          missingFromPackageCount: 1,
        },
        nodes: [
          {
            id: 'ApexClass::billingservice',
            metadataType: 'ApexClass',
            fullName: 'BillingService',
            isRoot: false,
            inPackage: false,
            missingStatus: 'Missing',
            dependsOnCount: 1,
            usedByCount: 1,
            inCycle: true,
            cycleGroupId: 'cycle-1',
            deploymentLayer: 1,
          },
          {
            id: 'ApexClass::ordercontroller',
            metadataType: 'ApexClass',
            fullName: 'OrderController',
            isRoot: true,
            inPackage: true,
            missingStatus: 'In Package',
            dependsOnCount: 1,
            usedByCount: 1,
            inCycle: true,
            cycleGroupId: 'cycle-1',
            deploymentLayer: 1,
          },
        ],
        edges: [
          {
            id: 'e-1',
            sourceId: 'ApexClass::ordercontroller',
            targetId: 'ApexClass::billingservice',
            sourceType: 'ApexClass',
            sourceName: 'OrderController',
            targetType: 'ApexClass',
            targetName: 'BillingService',
            confidence: 'Verified',
            detectionMethod: 'Tooling API',
            evidence: 'Tooling ref OrderController -> BillingService',
            inPackage: false,
            missingStatus: 'Missing',
            inCycle: true,
            cycleGroupId: 'cycle-1',
          },
        ],
        cycles: [
          {
            cycleId: 'cycle-1',
            components: [
              { id: 'ApexClass::billingservice', metadataType: 'ApexClass', fullName: 'BillingService' },
              { id: 'ApexClass::ordercontroller', metadataType: 'ApexClass', fullName: 'OrderController' },
            ],
            description: 'Mutual dependency cycle involving ApexClass:BillingService ↔ ApexClass:OrderController',
            recommendation: 'Deploy cyclic components together in a single package.',
          },
        ],
        deploymentLayers: [
          {
            layer: 1,
            label: 'Layer 1',
            role: 'Standalone / Parallel Components',
            hasCycle: true,
            missingCount: 1,
            components: [
              {
                id: 'ApexClass::billingservice',
                metadataType: 'ApexClass',
                fullName: 'BillingService',
                inPackage: false,
                missingStatus: 'Missing',
                inCycle: true,
              },
              {
                id: 'ApexClass::ordercontroller',
                metadataType: 'ApexClass',
                fullName: 'OrderController',
                inPackage: true,
                missingStatus: 'In Package',
                inCycle: true,
              },
            ],
          },
        ],
      },
    });

    renderDependencyAnalysis();

    await screen.findByText(
      /Graph Release \(v1 • 2 items\)/i,
      {},
      { timeout: 5000 }
    );

    await user.click(screen.getByRole('button', { name: /^analyze$/i }));
    await screen.findByRole('button', { name: /Dependency Graph & Order/i });

    await user.click(screen.getByRole('button', { name: /Dependency Graph & Order/i }));

    await waitFor(() => {
      expect(dependencyService.getDependencyGraph).toHaveBeenCalledWith('dep-graph-1');
    });

    expect(await screen.findByText(/Circular Dependencies Detected \(1\)/i)).toBeInTheDocument();
    expect(screen.getByText(/Ordered Deployment Sequence \(1 Layer\)/i)).toBeInTheDocument();

    // Select OrderController node in graph to verify evidence inspector
    const orderBtns = screen.getAllByRole('button', { name: /OrderController/i });
    await user.click(orderBtns[0]);
    expect(
      screen.getByText('Tooling ref OrderController -> BillingService')
    ).toBeInTheDocument();
  });
});
