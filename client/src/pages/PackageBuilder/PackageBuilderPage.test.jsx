import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { AppProvider } from '../../context/AppContext';
import PackageBuilderPage from './PackageBuilderPage';
import organizationService from '../../services/organizationService';
import packageService from '../../services/packageService';
import metadataService from '../../services/metadataService';
import comparisonService from '../../services/comparisonService';

vi.mock('../../services/organizationService', () => ({
  default: {
    getAll: vi.fn(),
  },
}));

vi.mock('../../services/packageService', () => ({
  default: {
    getConfig: vi.fn(),
    generateManifest: vi.fn(),
    buildFromComparison: vi.fn(),
    listPackages: vi.fn(),
    createPackage: vi.fn(),
    getPackage: vi.fn(),
    updatePackage: vi.fn(),
    deletePackage: vi.fn(),
    listVersions: vi.fn(),
    restoreVersion: vi.fn(),
    importPackageXml: vi.fn(),
    validatePackage: vi.fn(),
    exportPackage: vi.fn(),
  },
}));

vi.mock('../../services/metadataService', () => ({
  default: {
    getMetadataTypes: vi.fn(),
    getMetadataComponents: vi.fn(),
  },
}));

vi.mock('../../services/comparisonService', () => ({
  default: {
    listComparisons: vi.fn(),
  },
}));

function renderPackageBuilder() {
  return render(
    <MemoryRouter>
      <AppProvider>
        <PackageBuilderPage />
      </AppProvider>
    </MemoryRouter>
  );
}

describe('PackageBuilderPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    metadataService.getMetadataTypes.mockResolvedValue({
      success: true,
      data: [],
    });
    organizationService.getAll.mockResolvedValue({
      organizations: [
        { id: 'org-1', name: 'Dev Org', alias: 'dev', connectionStatus: 'Connected' },
      ],
      oauthConfigured: false,
    });

    packageService.generateManifest.mockImplementation(async ({ apiVersion, components }) => {
      const members = components.map((c) => `        <members>${c.fullName}</members>`).join('\n');
      return {
        success: true,
        data: {
          apiVersion,
          totalComponents: components.length,
          duplicatesRemoved: 0,
          packageXml: `<?xml version="1.0" encoding="UTF-8"?>\n<Package xmlns="http://soap.sforce.com/2006/04/metadata">\n    <types>\n${members}\n        <name>ApexClass</name>\n    </types>\n    <version>${apiVersion}</version>\n</Package>`,
        },
      };
    });
  });

  it('adds components manually, prevents duplicates, updates API version, and copies package.xml', async () => {
    const user = userEvent.setup();
    const writeTextMock = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: writeTextMock },
      configurable: true,
    });

    renderPackageBuilder();

    await user.click(screen.getByRole('tab', { name: /Manual Entry/i }));
    const input = screen.getByLabelText(/Component API Names/i);
    await user.type(input, 'AccountController, BillingService');
    await user.click(screen.getByRole('button', { name: /Add Components/i }));

    await waitFor(() => {
      expect(screen.getByText('Package Contents (2)')).toBeInTheDocument();
      expect(screen.getAllByText(/AccountController/).length).toBeGreaterThanOrEqual(2);
    });

    // Duplicate entry skipped
    await user.type(input, 'accountcontroller');
    await user.click(screen.getByRole('button', { name: /Add Components/i }));
    expect(screen.getByText(/1 duplicate prevented/i)).toBeInTheDocument();

    // Change API version
    await user.selectOptions(screen.getByLabelText(/^API Version$/i), '61.0');
    await waitFor(() => {
      expect(packageService.generateManifest).toHaveBeenLastCalledWith(
        expect.objectContaining({ apiVersion: '61.0' })
      );
    });

    await user.click(screen.getByRole('button', { name: /Copy XML/i }));
    expect(writeTextMock).toHaveBeenCalled();
  });

  it('loads components by metadata type, hides already-added components, exposes QueueRoutingConfig, and imports from saved comparisons', async () => {
    const user = userEvent.setup();
    metadataService.getMetadataTypes.mockResolvedValue({
      success: true,
      data: [],
    });
    metadataService.getMetadataComponents.mockResolvedValue({
      success: true,
      data: {
        components: [
          { id: '1', fullName: 'OrderTriggerHandler', apiVersion: 62, status: 'Active' },
          { id: '2', fullName: 'BillingTriggerHelper', apiVersion: 62, status: 'Active' },
        ],
      },
    });
    comparisonService.listComparisons.mockResolvedValue({
      success: true,
      data: [
        {
          comparisonId: 'cmp-1',
          sourceOrg: { name: 'Dev Org' },
          targetOrg: { name: 'UAT Org' },
          summary: { added: 1, modified: 0 },
        },
      ],
    });
    packageService.buildFromComparison.mockResolvedValue({
      success: true,
      data: {
        sourceOrg: { id: 'org-1' },
        targetOrg: { id: 'org-2' },
        components: [{ metadataType: 'Flow', fullName: 'Lead_Flow-1' }],
      },
    });

    renderPackageBuilder();

    // Verify QueueRoutingConfig metadata type is selectable
    expect(
      screen.getByRole('option', { name: /QueueRoutingConfig/i })
    ).toBeInTheDocument();

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Load Components/i })).not.toBeDisabled();
    });

    await user.click(screen.getByRole('button', { name: /Load Components/i }));
    await waitFor(() => {
      expect(screen.getByText('OrderTriggerHandler')).toBeInTheDocument();
      expect(screen.getByText('BillingTriggerHelper')).toBeInTheDocument();
    });

    // Add only OrderTriggerHandler -> it must disappear from the loaded add-picker list immediately
    await user.click(screen.getByLabelText(/OrderTriggerHandler/i));
    await user.click(screen.getByRole('button', { name: /Add Selected \(1\)/i }));
    await waitFor(() => {
      expect(screen.getByText('Package Contents (1)')).toBeInTheDocument();
      expect(screen.getByText(/1 already in package hidden/i)).toBeInTheDocument();
    });
    expect(
      screen.queryByRole('checkbox', { name: /OrderTriggerHandler/i })
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole('checkbox', { name: /BillingTriggerHelper/i })
    ).toBeInTheDocument();

    // Add remaining BillingTriggerHelper -> shows all loaded components are in package
    await user.click(screen.getByRole('button', { name: /Add All \(1\)/i }));
    await waitFor(() => {
      expect(screen.getByText('Package Contents (2)')).toBeInTheDocument();
      expect(
        screen.getByText(/All 2 loaded ApexClass component\(s\) are already in Package Contents/i)
      ).toBeInTheDocument();
    });

    await user.click(screen.getByRole('tab', { name: /From Comparison/i }));
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Import from Comparison/i })).not.toBeDisabled();
    });
    await user.click(screen.getByRole('button', { name: /Import from Comparison/i }));

    await waitFor(() => {
      expect(screen.getByText('Package Contents (3)')).toBeInTheDocument();
      expect(screen.getAllByText('Lead_Flow-1').length).toBeGreaterThanOrEqual(2);
    });
  });

  it('imports package.xml, validates, saves package, loads saved packages, and restores versions', async () => {
    const user = userEvent.setup();

    packageService.importPackageXml.mockResolvedValue({
      success: true,
      data: {
        apiVersion: '62.0',
        components: [{ metadataType: 'ApexClass', fullName: 'ImportedClass' }],
        duplicatesRemoved: 0,
      },
    });
    packageService.validatePackage.mockResolvedValue({
      success: true,
      data: {
        valid: true,
        apiVersion: '62.0',
        totalComponents: 1,
        typesSummary: [{ metadataType: 'ApexClass', count: 1 }],
      },
    });
    packageService.createPackage.mockResolvedValue({
      success: true,
      data: {
        packageId: 'pkg-1',
        name: 'Sprint Release',
        description: 'Demo release',
        currentVersion: 1,
        apiVersion: '62.0',
        components: [{ metadataType: 'ApexClass', fullName: 'ImportedClass' }],
      },
    });
    packageService.listVersions.mockResolvedValue({
      success: true,
      data: [
        {
          versionNumber: 2,
          apiVersion: '62.0',
          components: [{ metadataType: 'ApexClass', fullName: 'ImportedClass' }, { metadataType: 'ApexClass', fullName: 'ExtraClass' }],
          packageXml: '<Package><types><members>ExtraClass</members><members>ImportedClass</members><name>ApexClass</name></types><version>62.0</version></Package>',
          diff: {
            isInitial: false,
            addedCount: 1,
            removedCount: 0,
            addedComponents: [{ metadataType: 'ApexClass', fullName: 'ExtraClass' }],
            removedComponents: [],
          },
          changeNote: 'v2 edit',
          createdAt: '2026-12-16T09:10:00.000Z',
        },
        {
          versionNumber: 1,
          apiVersion: '62.0',
          components: [{ metadataType: 'ApexClass', fullName: 'ImportedClass' }],
          packageXml: '<Package><types><members>ImportedClass</members><name>ApexClass</name></types><version>62.0</version></Package>',
          diff: {
            isInitial: true,
            addedCount: 1,
            removedCount: 0,
            addedComponents: [{ metadataType: 'ApexClass', fullName: 'ImportedClass' }],
            removedComponents: [],
          },
          changeNote: 'Initial',
          createdAt: '2026-12-16T09:00:00.000Z',
        },
      ],
    });
    packageService.restoreVersion.mockResolvedValue({
      success: true,
      data: {
        packageId: 'pkg-1',
        name: 'Sprint Release',
        currentVersion: 3,
        apiVersion: '62.0',
        components: [{ metadataType: 'ApexClass', fullName: 'ImportedClass' }],
      },
    });

    renderPackageBuilder();

    // 1. Import package.xml (requires user-typed Package Title)
    await user.click(screen.getByRole('button', { name: /Import XML/i }));
    await user.type(
      screen.getByLabelText(/package\.xml Content/i),
      '<Package><types><members>ImportedClass</members><name>ApexClass</name></types><version>62.0</version></Package>'
    );
    await user.click(screen.getByRole('button', { name: /Validate & Import/i }));
    expect(
      await screen.findByText(/Package title must be at least 2 characters/i)
    ).toBeInTheDocument();
    expect(packageService.importPackageXml).not.toHaveBeenCalled();

    await user.type(screen.getByLabelText(/Package Title/i), 'Sprint Import');
    await user.click(screen.getByRole('button', { name: /Validate & Import/i }));

    await waitFor(() => {
      expect(packageService.importPackageXml).toHaveBeenCalledWith(
        expect.objectContaining({ name: 'Sprint Import' })
      );
      expect(screen.getByText('Package Contents (1)')).toBeInTheDocument();
    });

    // 2. Validate Structure
    await user.click(screen.getByRole('button', { name: /^Validate$/i }));
    await waitFor(() => {
      expect(screen.getByText(/Package structure valid/i)).toBeInTheDocument();
    });

    // 3. Save Package -> v1
    await user.click(screen.getByRole('button', { name: /Save Package/i }));
    const saveDialog = screen.getByRole('dialog');
    await user.type(within(saveDialog).getByLabelText(/Package Name/i), 'Sprint Release');
    await user.click(within(saveDialog).getByRole('button', { name: /^Save Package$/i }));

    await waitFor(() => {
      expect(screen.getByText(/Sprint Release • v1/i)).toBeInTheDocument();
    });

    // 4. Open Versions modal, inspect v2 diff/snapshot, and restore v2 -> v3
    await user.click(screen.getByRole('button', { name: /Versions \(v1\)/i }));
    await waitFor(() => {
      expect(screen.getByText('Package Version History')).toBeInTheDocument();
      expect(screen.getByText('+ ApexClass: ExtraClass')).toBeInTheDocument();
    });
    await user.click(screen.getByRole('button', { name: /Restore/i }));

    await waitFor(() => {
      expect(screen.getByText(/Sprint Release • v3/i)).toBeInTheDocument();
    });
  });
});
