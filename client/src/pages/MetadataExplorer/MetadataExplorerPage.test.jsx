import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import MetadataExplorerPage from './MetadataExplorerPage';
import { useAppContext } from '../../context/AppContext';
import metadataService from '../../services/metadataService';

vi.mock('../../context/AppContext', () => ({
  useAppContext: vi.fn(),
}));

vi.mock('../../services/metadataService', () => ({
  default: {
    getMetadataTypes: vi.fn(),
    getMetadataComponents: vi.fn(),
    getObjectFields: vi.fn(),
    getSyncHistory: vi.fn(),
    checkAvailability: vi.fn(),
    retrieveMetadata: vi.fn(),
    getRetrievalStatus: vi.fn(),
    getComponentDetails: vi.fn(),
  },
}));

const MOCK_TYPES = [
  { name: 'ApexClass', label: 'Apex Classes', supported: true },
  { name: 'ApexTrigger', label: 'Apex Triggers', supported: true },
  { name: 'CustomObject', label: 'Custom Objects', supported: true },
  { name: 'CustomField', label: 'Custom Fields', supported: true },
  { name: 'Flow', label: 'Flows', supported: true },
  { name: 'PermissionSet', label: 'Permission Sets', supported: true },
];

const MOCK_APEX_COMPONENTS = [
  {
    id: 'org-1::ApexClass::AccountController',
    name: 'AccountController',
    fullName: 'AccountController',
    type: 'ApexClass',
    metadataType: 'ApexClass',
    source: 'Metadata API + Tooling API',
    apiVersion: 62,
    namespacePrefix: null,
    lastModifiedDate: '2026-12-15T10:00:00.000Z',
    lastModifiedBy: 'E. Vance',
    createdDate: '2026-11-01T08:00:00.000Z',
    status: 'Active',
    hasXml: false,
  },
  {
    id: 'org-1::ApexClass::BillingService',
    name: 'BillingService',
    fullName: 'BillingService',
    type: 'ApexClass',
    metadataType: 'ApexClass',
    source: 'Metadata API + Tooling API',
    apiVersion: 61,
    namespacePrefix: 'acme',
    lastModifiedDate: '2026-12-14T09:00:00.000Z',
    lastModifiedBy: 'M. Patel',
    createdDate: '2026-12-10T08:00:00.000Z',
    status: 'Active',
    hasXml: false,
  },
];

function renderExplorer() {
  return render(
    <MemoryRouter>
      <MetadataExplorerPage />
    </MemoryRouter>
  );
}

describe('MetadataExplorerPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();

    useAppContext.mockReturnValue({
      organizations: [
        {
          id: 'org-1',
          name: 'Dev Org',
          alias: 'dev-org',
          connectionStatus: 'Connected',
        },
        {
          id: 'org-2',
          name: 'UAT Org',
          alias: 'uat-org',
          connectionStatus: 'Connected',
        },
        {
          id: 'org-3',
          name: 'Disconnected Org',
          alias: 'old-org',
          connectionStatus: 'Disconnected',
        },
      ],
      orgsLoading: false,
      backendConnected: true,
    });

    metadataService.getMetadataTypes.mockResolvedValue({
      success: true,
      data: MOCK_TYPES,
    });

    metadataService.getMetadataComponents.mockResolvedValue({
      success: true,
      data: {
        organizationId: 'org-1',
        metadataType: 'ApexClass',
        source: 'Metadata API + Tooling API',
        count: 2,
        cached: false,
        retrievedAt: '2026-12-16T09:00:00.000Z',
        warnings: [],
        components: MOCK_APEX_COMPONENTS,
      },
    });
  });

  it('shows connect organization guidance when no connected organizations exist', () => {
    useAppContext.mockReturnValue({
      organizations: [
        {
          id: 'org-3',
          name: 'Disconnected Org',
          alias: 'old-org',
          connectionStatus: 'Disconnected',
        },
      ],
      orgsLoading: false,
      backendConnected: true,
    });

    renderExplorer();

    expect(
      screen.getByText('No connected Salesforce organizations')
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: /Go to Organizations/i })
    ).toBeInTheDocument();
  });

  it('loads connected orgs only, displays metadata components, and filters by search', async () => {
    const user = userEvent.setup();
    renderExplorer();

    const orgSelect = screen.getByLabelText('Connected Organization');
    const options = within(orgSelect).getAllByRole('option');
    expect(options).toHaveLength(2);
    expect(options.map((o) => o.textContent)).not.toContain(
      'Disconnected Org (old-org)'
    );

    await waitFor(() => {
      expect(screen.getByText('AccountController')).toBeInTheDocument();
      expect(screen.getByText('BillingService')).toBeInTheDocument();
    });

    const searchInput = screen.getByLabelText('Search metadata components');
    await user.type(searchInput, 'Billing');

    expect(screen.queryByText('AccountController')).not.toBeInTheDocument();
    expect(screen.getByText('BillingService')).toBeInTheDocument();
  });

  it('switches metadata types, handles empty state, and supports refresh', async () => {
    const user = userEvent.setup();
    renderExplorer();

    await waitFor(() => {
      expect(screen.getByText('AccountController')).toBeInTheDocument();
    });

    metadataService.getMetadataComponents.mockResolvedValueOnce({
      success: true,
      data: {
        organizationId: 'org-1',
        metadataType: 'Flow',
        source: 'Metadata API',
        count: 0,
        cached: false,
        retrievedAt: '2026-12-16T09:01:00.000Z',
        warnings: [],
        components: [],
      },
    });

    await user.click(screen.getByRole('tab', { name: /Flows/i }));

    await waitFor(() => {
      expect(
        screen.getByText('No metadata components found')
      ).toBeInTheDocument();
    });

    await user.click(screen.getByRole('button', { name: /Refresh/i }));

    await waitFor(() => {
      expect(metadataService.getMetadataComponents).toHaveBeenLastCalledWith(
        'org-1',
        'Flow',
        { refresh: true, refreshMode: 'incremental', includeDeleted: false }
      );
    });
  });

  it('displays error state when metadata retrieval fails', async () => {
    metadataService.getMetadataComponents.mockRejectedValueOnce(
      new Error('Insufficient Salesforce permissions')
    );

    renderExplorer();

    await waitFor(() => {
      expect(
        screen.getByText('Insufficient Salesforce permissions')
      ).toBeInTheDocument();
    });
  });

  it('opens component details, retrieves XML, shows progress, and copies XML', async () => {
    const user = userEvent.setup();
    const writeTextMock = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: writeTextMock },
      configurable: true,
    });

    metadataService.getComponentDetails.mockResolvedValue({
      success: true,
      data: {
        ...MOCK_APEX_COMPONENTS[0],
        organizationName: 'Dev Org',
        hasXml: false,
        xml: null,
      },
    });

    metadataService.retrieveMetadata.mockResolvedValue({
      success: true,
      data: {
        jobId: 'ret-123',
        status: 'Running',
        currentStep: 'Waiting for Salesforce',
        totalComponents: 1,
        retrievedComponents: null,
        warnings: [],
      },
    });

    metadataService.getRetrievalStatus.mockResolvedValue({
      success: true,
      data: {
        jobId: 'ret-123',
        status: 'Completed',
        currentStep: 'Completed',
        completedAt: '2026-12-16T09:02:00.000Z',
        totalComponents: 1,
        retrievedComponents: 1,
        warnings: [],
        components: [
          {
            id: 'org-1::ApexClass::AccountController',
            fullName: 'AccountController',
            metadataType: 'ApexClass',
            hasXml: true,
            primaryFileName: 'classes/AccountController.cls',
            xml: 'public class AccountController {\n  public static void run() {}\n}',
            metaXml: '<ApexClass><apiVersion>62.0</apiVersion></ApexClass>',
          },
        ],
      },
    });

    renderExplorer();

    await waitFor(() => {
      expect(screen.getByText('AccountController')).toBeInTheDocument();
    });

    // Open details modal
    const viewButtons = screen.getAllByRole('button', {
      name: /View Details/i,
    });
    await user.click(viewButtons[0]);

    await waitFor(() => {
      expect(screen.getByText('Not retrieved yet')).toBeInTheDocument();
    });

    // Trigger XML retrieval inside modal
    const modal = screen.getByRole('dialog');
    await user.click(within(modal).getByRole('button', { name: /Retrieve XML/i }));

    await waitFor(() => {
      expect(
        screen.getByText(/Metadata XML Retrieval:/i)
      ).toBeInTheDocument();
    });

    await waitFor(
      () => {
        expect(
          screen.getByText(/public class AccountController/)
        ).toBeInTheDocument();
      },
      { timeout: 3000 }
    );

    await user.click(screen.getByRole('button', { name: /Copy XML/i }));
    expect(writeTextMock).toHaveBeenCalledWith(
      'public class AccountController {\n  public static void run() {}\n}'
    );
  });

  it('checks cross-org availability for selected components and opens sync history', async () => {
    const user = userEvent.setup();

    metadataService.checkAvailability.mockResolvedValue({
      success: true,
      data: {
        summary: {
          total: 1,
          availableInBoth: 1,
          sourceOnly: 0,
          targetOnly: 0,
          missingInBoth: 0,
          unverified: 0,
        },
        results: [
          {
            metadataType: 'ApexClass',
            fullName: 'AccountController',
            availabilityStatus: 'AVAILABLE_IN_BOTH',
            xmlComparison: 'UNRETRIEVED',
            source: { verified: true, exists: true, status: 'Active', apiVersion: 62 },
            target: { verified: true, exists: true, status: 'Active', apiVersion: 62 },
            notes: [],
          },
        ],
      },
    });

    metadataService.getSyncHistory.mockResolvedValue({
      success: true,
      data: [
        {
          syncId: 'sync-1',
          metadataType: 'ApexClass',
          syncMode: 'incremental',
          status: 'Succeeded',
          totalActive: 2,
          addedCount: 1,
          updatedCount: 0,
          deletedCount: 1,
          unchangedCount: 1,
          startedAt: '2026-12-16T09:00:00.000Z',
          completedAt: '2026-12-16T09:00:02.000Z',
        },
      ],
    });

    renderExplorer();

    await waitFor(() => {
      expect(screen.getByText('AccountController')).toBeInTheDocument();
    });

    await user.click(screen.getByLabelText('Select AccountController'));
    await user.click(
      screen.getByRole('button', { name: /Check Availability \(1\)/i })
    );

    await waitFor(() => {
      expect(
        screen.getByText('Cross-Org Component Availability')
      ).toBeInTheDocument();
      expect(screen.getByText('Available in Both')).toBeInTheDocument();
    });

    const availDialog = screen.getByRole('dialog');
    await user.click(within(availDialog).getByRole('button', { name: 'Close' }));

    await user.click(screen.getByRole('button', { name: /Sync History/i }));

    await waitFor(() => {
      expect(
        screen.getByText('Metadata Inventory Sync History')
      ).toBeInTheDocument();
      expect(screen.getByText('+1')).toBeInTheDocument();
      expect(screen.getByText('-1')).toBeInTheDocument();
    });
  });

  it('filters components by Modified Date and Created Date ranges', async () => {
    const user = userEvent.setup();

    renderExplorer();

    await waitFor(() => {
      expect(screen.getByText('AccountController')).toBeInTheDocument();
      expect(screen.getByText('BillingService')).toBeInTheDocument();
    });

    // Filter by Modified Date >= 2026-12-15 (only AccountController matches)
    const fromInput = screen.getByLabelText('Filter from date');
    await user.type(fromInput, '2026-12-15');
    expect(screen.getByText('AccountController')).toBeInTheDocument();
    expect(screen.queryByText('BillingService')).not.toBeInTheDocument();

    // Switch Date Filter Field to Created Date and set From = 2026-12-01 (only BillingService created 2026-12-10 matches)
    await user.click(screen.getByRole('button', { name: /Clear Dates/i }));
    const dateFieldSelect = document.getElementById('explorer-date-field');
    await user.selectOptions(dateFieldSelect, 'createdDate');
    await user.type(screen.getByLabelText('Filter from date'), '2026-12-01');
    expect(screen.getByText('BillingService')).toBeInTheDocument();
    expect(screen.queryByText('AccountController')).not.toBeInTheDocument();
  });

  it('fetches CustomObjects first then fetches fields for selected Object in two-step CustomField flow', async () => {
    const user = userEvent.setup();

    metadataService.getMetadataComponents.mockImplementation(async (_orgId, typeName) => {
      if (typeName === 'CustomObject') {
        return {
          success: true,
          data: {
            organizationId: 'org-1',
            metadataType: 'CustomObject',
            source: 'Metadata API',
            count: 2,
            components: [
              { id: 'obj-1', name: 'Account', fullName: 'Account', metadataType: 'CustomObject', status: 'Available' },
              { id: 'obj-2', name: 'Invoice__c', fullName: 'Invoice__c', metadataType: 'CustomObject', status: 'Available' },
            ],
          },
        };
      }
      return {
        success: true,
        data: {
          organizationId: 'org-1',
          metadataType: 'ApexClass',
          source: 'Metadata API + Tooling API',
          count: 2,
          cached: false,
          retrievedAt: '2026-12-16T09:00:00.000Z',
          warnings: [],
          components: MOCK_APEX_COMPONENTS,
        },
      };
    });

    metadataService.getObjectFields.mockResolvedValue({
      success: true,
      data: {
        organizationId: 'org-1',
        metadataType: 'CustomField',
        objectName: 'Account',
        source: 'SObject Describe + Tooling API',
        count: 1,
        retrievedAt: '2026-12-29T09:00:00.000Z',
        warnings: [],
        components: [
          {
            id: 'org-1::CustomField::Account.Tier__c',
            name: 'Tier__c',
            fullName: 'Account.Tier__c',
            type: 'CustomField',
            metadataType: 'CustomField',
            source: 'SObject Describe + Tooling API',
            apiVersion: null,
            namespacePrefix: null,
            lastModifiedDate: '2026-12-18T10:00:00.000Z',
            status: 'Custom Field',
            hasXml: false,
          },
        ],
      },
    });

    renderExplorer();

    await waitFor(() => {
      expect(screen.getByText('AccountController')).toBeInTheDocument();
    });

    // Switch to Custom Fields tab: Step 1 fetches CustomObject list (never org-wide CustomField listMetadata)
    await user.click(screen.getByRole('tab', { name: /Custom Fields/i }));

    await waitFor(() => {
      expect(metadataService.getMetadataComponents).toHaveBeenCalledWith(
        'org-1',
        'CustomObject',
        expect.any(Object)
      );
      expect(screen.getByText(/Two-Step CustomField Loading/i)).toBeInTheDocument();
    });

    expect(metadataService.getMetadataComponents).not.toHaveBeenCalledWith(
      'org-1',
      'CustomField',
      expect.anything()
    );

    const objSelect = screen.getByLabelText('Select Salesforce Object');
    await user.selectOptions(objSelect, 'Account');

    await waitFor(() => {
      expect(metadataService.getObjectFields).toHaveBeenCalledWith(
        'org-1',
        'Account',
        expect.objectContaining({ refresh: false })
      );
      expect(screen.getByText('Account.Tier__c')).toBeInTheDocument();
    });
  });

  it('displays Profile warning explaining retrieved Profile XML depends on other package contents', async () => {
    const user = userEvent.setup();
    metadataService.getMetadataTypes.mockResolvedValue({
      success: true,
      data: [
        ...MOCK_TYPES,
        { name: 'Profile', label: 'Profiles', supported: true },
      ],
    });
    metadataService.getMetadataComponents.mockImplementation(async (_orgId, type) => {
      if (type === 'Profile') {
        return {
          success: true,
          data: {
            organizationId: 'org-1',
            metadataType: 'Profile',
            source: 'Metadata API',
            count: 1,
            cached: false,
            retrievedAt: '2026-12-29T10:00:00.000Z',
            warnings: [
              'Profile warning: Salesforce Metadata API returns retrieved Profile XML depending on the other package contents in the same retrieve manifest.',
            ],
            components: [
              {
                id: 'org-1::Profile::Admin',
                name: 'Admin',
                fullName: 'Admin',
                type: 'Profile',
                metadataType: 'Profile',
                source: 'Metadata API',
                status: 'Available',
                hasXml: false,
              },
            ],
          },
        };
      }
      return {
        success: true,
        data: {
          organizationId: 'org-1',
          metadataType: 'ApexClass',
          source: 'Metadata API + Tooling API',
          count: 2,
          cached: false,
          retrievedAt: '2026-12-16T09:00:00.000Z',
          warnings: [],
          components: MOCK_APEX_COMPONENTS,
        },
      };
    });

    renderExplorer();

    await waitFor(() => {
      expect(screen.getByText('AccountController')).toBeInTheDocument();
    });

    await user.click(screen.getByRole('tab', { name: /Profiles/i }));

    expect(
      await screen.findByText(/other package contents in the same retrieve manifest/i)
    ).toBeInTheDocument();
  });
});
