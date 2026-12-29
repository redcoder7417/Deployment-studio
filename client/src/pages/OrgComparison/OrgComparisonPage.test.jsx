import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import OrgComparisonPage from './OrgComparisonPage';
import { useAppContext } from '../../context/AppContext';
import comparisonService from '../../services/comparisonService';
import metadataService from '../../services/metadataService';

vi.mock('../../context/AppContext', () => ({
  useAppContext: vi.fn(),
}));

vi.mock('../../services/metadataService', () => ({
  default: {
    getMetadataComponents: vi.fn(),
  },
}));

vi.mock('../../services/comparisonService', () => ({
  default: {
    runComparison: vi.fn(),
    listComparisons: vi.fn(),
    getComparison: vi.fn(),
    deleteComparison: vi.fn(),
    compareComponent: vi.fn(),
    exportComparison: vi.fn(),
  },
}));

const MOCK_COMPARISON_RESULT = {
  comparisonId: 'cmp-001',
  sourceOrg: { id: 'org-1', name: 'Dev Org', alias: 'dev' },
  targetOrg: { id: 'org-2', name: 'UAT Org', alias: 'uat' },
  comparisonMode: 'inventory',
  status: 'Completed with Warnings',
  completedAt: '2026-12-16T09:15:00.000Z',
  summary: {
    totalCompared: 4,
    totalDifferences: 3,
    added: 1,
    modified: 1,
    deleted: 1,
    unchanged: 1,
  },
  warnings: ['Flow skipped: Unsupported in UAT Org.'],
  items: [
    {
      id: 'item-1',
      metadataType: 'ApexClass',
      fullName: 'NewFeatureService',
      changeType: 'Added',
      comparisonBasis: 'presence',
      sourceExists: true,
      targetExists: false,
      source: { fullName: 'NewFeatureService', apiVersion: 62, status: 'Active', lastModifiedDate: '2026-12-16T08:00:00.000Z' },
      target: null,
      changeSummary: 'New in source org; missing in target org',
    },
    {
      id: 'item-2',
      metadataType: 'ApexClass',
      fullName: 'AccountController',
      changeType: 'Modified',
      comparisonBasis: 'normalized_metadata',
      sourceExists: true,
      targetExists: true,
      source: { fullName: 'AccountController', apiVersion: 62, status: 'Active', lastModifiedDate: '2026-12-15T08:00:00.000Z' },
      target: { fullName: 'AccountController', apiVersion: 61, status: 'Active', lastModifiedDate: '2026-12-10T08:00:00.000Z' },
      changeSummary: 'API version differs (62 vs 61)',
    },
    {
      id: 'item-3',
      metadataType: 'CustomObject',
      fullName: 'Invoice__c',
      changeType: 'Unchanged',
      comparisonBasis: 'normalized_metadata',
      sourceExists: true,
      targetExists: true,
      source: { fullName: 'Invoice__c', lastModifiedDate: '2026-12-01T08:00:00.000Z' },
      target: { fullName: 'Invoice__c', lastModifiedDate: '2026-12-01T08:00:00.000Z' },
      changeSummary: 'Normalized metadata attributes match',
    },
    {
      id: 'item-4',
      metadataType: 'ApexClass',
      fullName: 'LegacyHelper',
      changeType: 'Deleted',
      comparisonBasis: 'presence',
      sourceExists: false,
      targetExists: true,
      source: null,
      target: { fullName: 'LegacyHelper', apiVersion: 60, status: 'Active', lastModifiedDate: '2026-11-15T08:00:00.000Z' },
      changeSummary: 'Missing in source org; present in target org',
    },
  ],
};

function renderPage() {
  return render(
    <MemoryRouter>
      <OrgComparisonPage />
    </MemoryRouter>
  );
}

describe('OrgComparisonPage', () => {
  const addPackageComponentsMock = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    useAppContext.mockReturnValue({
      organizations: [
        { id: 'org-1', name: 'Dev Org', alias: 'dev', connectionStatus: 'Connected' },
        { id: 'org-2', name: 'UAT Org', alias: 'uat', connectionStatus: 'Connected' },
      ],
      orgsLoading: false,
      backendConnected: true,
      packageDraft: { components: [] },
      addPackageComponents: addPackageComponentsMock,
    });
  });

  it('requires at least two connected organizations', () => {
    useAppContext.mockReturnValue({
      organizations: [
        { id: 'org-1', name: 'Dev Org', alias: 'dev', connectionStatus: 'Connected' },
        { id: 'org-3', name: 'Old Org', alias: 'old', connectionStatus: 'Disconnected' },
      ],
      orgsLoading: false,
      backendConnected: true,
    });

    renderPage();

    expect(
      screen.getByText('At least two connected organizations are required')
    ).toBeInTheDocument();
  });

  it('runs org comparison, displays warnings and diffs, filters, and inspects component XML diff', async () => {
    const user = userEvent.setup();
    comparisonService.runComparison.mockResolvedValue({
      success: true,
      data: MOCK_COMPARISON_RESULT,
    });
    comparisonService.compareComponent.mockResolvedValue({
      success: true,
      data: {
        metadataType: 'ApexClass',
        fullName: 'AccountController',
        changeType: 'Modified',
        comparisonBasis: 'xml_content',
        xmlComparison: 'DIFFERENT_XML',
        source: { primaryFileName: 'classes/AccountController.cls' },
        target: { primaryFileName: 'classes/AccountController.cls' },
        diff: {
          identical: false,
          truncated: false,
          stats: { addedLines: 1, removedLines: 1, unchangedLines: 1 },
          lines: [
            { type: 'context', sourceLine: 1, targetLine: 1, text: 'public class AccountController {' },
            { type: 'add', sourceLine: 2, targetLine: null, text: '  Integer version = 2;' },
            { type: 'remove', sourceLine: null, targetLine: 2, text: '  Integer version = 1;' },
          ],
        },
        metaDiff: {
          identical: false,
          truncated: false,
          stats: { addedLines: 1, removedLines: 1, unchangedLines: 0 },
          lines: [
            { type: 'add', sourceLine: 1, targetLine: null, text: '<apiVersion>62.0</apiVersion>' },
            { type: 'remove', sourceLine: null, targetLine: 1, text: '<apiVersion>61.0</apiVersion>' },
          ],
        },
        warnings: [],
      },
    });
    comparisonService.exportComparison.mockResolvedValue(
      new Blob(['Metadata Type,Component API Name\n'], { type: 'text/csv' })
    );

    // Mock URL & anchor click in jsdom
    URL.createObjectURL = vi.fn(() => 'blob:mock-url');
    URL.revokeObjectURL = vi.fn();
    const clickSpy = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => {});

    renderPage();

    // No metadata type should be selected initially and Compare stays disabled until selected
    const scopeSelect = document.getElementById('comparison-scope-type');
    expect(scopeSelect.value).toBe('');
    expect(screen.getByRole('button', { name: /^Compare$/i })).toBeDisabled();

    await user.selectOptions(scopeSelect, 'ApexClass');
    await user.click(screen.getByRole('button', { name: /^Compare$/i }));

    await waitFor(() => {
      expect(screen.getByText(/Flow skipped: Unsupported in UAT Org/i)).toBeInTheDocument();
      expect(screen.getByText('NewFeatureService')).toBeInTheDocument();
      expect(screen.getByText('AccountController')).toBeInTheDocument();
      expect(screen.getByText('Invoice__c')).toBeInTheDocument();
      expect(screen.getByText('LegacyHelper')).toBeInTheDocument();
      const table = screen.getByRole('table');
      expect(within(table).getByText('OIS (Only in Source)')).toBeInTheDocument();
      expect(within(table).getByText('Both (Modified)')).toBeInTheDocument();
      expect(within(table).getByText('OIT (Only in Target)')).toBeInTheDocument();
      expect(within(table).getByText('Both (Same)')).toBeInTheDocument();
    });

    // Test Export CSV button
    await user.click(screen.getByRole('button', { name: /Export CSV/i }));
    await waitFor(() => {
      expect(comparisonService.exportComparison).toHaveBeenCalledWith(
        'cmp-001',
        expect.objectContaining({ format: 'csv' })
      );
    });
    expect(clickSpy).toHaveBeenCalled();
    clickSpy.mockRestore();

    // Filter by Modified
    await user.selectOptions(
      screen.getByDisplayValue('All Change Types'),
      'Modified'
    );
    expect(screen.queryByText('NewFeatureService')).not.toBeInTheDocument();
    expect(screen.getByText('AccountController')).toBeInTheDocument();

    // Open component-level Side-by-Side Diff Viewer modal
    await user.click(screen.getByRole('button', { name: /Compare XML/i }));

    await waitFor(() => {
      expect(screen.getByText('Integer version = 2;')).toBeInTheDocument();
      expect(screen.getByText('Integer version = 1;')).toBeInTheDocument();
    });

    // Search within diff
    const diffSearch = screen.getByLabelText('Search within differences');
    await user.type(diffSearch, 'version = 2');
    expect(screen.getByText('1/1')).toBeInTheDocument();

    // Switch to -meta.xml tab and Unified view
    await user.click(screen.getByRole('button', { name: '-meta.xml' }));
    await user.click(screen.getByRole('button', { name: /Unified/i }));
    expect(screen.getByText('62.0')).toBeInTheDocument();
    expect(screen.getByText('61.0')).toBeInTheDocument();
  }, 15000);

  it('loads saved comparisons from ComparisonHistoryModal and handles API error', async () => {
    const user = userEvent.setup();
    comparisonService.listComparisons.mockResolvedValue({
      success: true,
      data: [
        {
          comparisonId: 'cmp-001',
          sourceOrg: { id: 'org-1', name: 'Dev Org', alias: 'dev' },
          targetOrg: { id: 'org-2', name: 'UAT Org', alias: 'uat' },
          status: 'Completed',
          summary: { added: 1, modified: 1, deleted: 0 },
          completedAt: '2026-12-16T09:15:00.000Z',
        },
      ],
    });
    comparisonService.getComparison.mockResolvedValue({
      success: true,
      data: MOCK_COMPARISON_RESULT,
    });

    renderPage();

    await user.click(screen.getByRole('button', { name: /Saved Comparisons/i }));

    await waitFor(() => {
      expect(screen.getByText('Saved Organization Comparisons')).toBeInTheDocument();
      expect(screen.getByText('Dev Org → UAT Org')).toBeInTheDocument();
    });

    const dialog = screen.getByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Load' }));

    await waitFor(() => {
      expect(screen.getByText('NewFeatureService')).toBeInTheDocument();
    });

    // Select a component via checkbox and add selected to package
    await user.click(screen.getByLabelText('Select NewFeatureService'));
    await user.click(
      screen.getByRole('button', { name: /Add Selected to Package \(1\)/i })
    );
    expect(addPackageComponentsMock).toHaveBeenCalledWith(
      [
        {
          metadataType: 'ApexClass',
          fullName: 'NewFeatureService',
          sourceOrigin: 'Org Comparison',
        },
      ],
      { sourceOrgId: 'org-1', targetOrgId: 'org-2' }
    );
    expect(
      await screen.findByText(/Added 1 selected component to Package Builder Draft/i)
    ).toBeInTheDocument();

    // Row-level Add button
    const rowAddBtns = screen.getAllByRole('button', { name: /^Add$/i });
    await user.click(rowAddBtns[1]);
    expect(addPackageComponentsMock).toHaveBeenCalledTimes(2);
  });

  it('requires selecting an Object in two-step flow before comparing CustomField metadata', async () => {
    const user = userEvent.setup();
    metadataService.getMetadataComponents.mockResolvedValue({
      success: true,
      data: {
        components: [{ fullName: 'Account' }, { fullName: 'Invoice__c' }],
      },
    });
    comparisonService.runComparison.mockResolvedValue({
      success: true,
      data: {
        ...MOCK_COMPARISON_RESULT,
        warnings: [],
        items: [
          {
            id: 'cf-1',
            metadataType: 'CustomField',
            fullName: 'Account.Tier__c',
            changeType: 'Added',
            comparisonBasis: 'presence',
            sourceExists: true,
            targetExists: false,
            source: { fullName: 'Account.Tier__c', status: 'Custom Field' },
            target: null,
            changeSummary: 'New in source org; missing in target org',
          },
        ],
        summary: {
          totalCompared: 1,
          totalDifferences: 1,
          added: 1,
          modified: 0,
          deleted: 0,
          unchanged: 0,
        },
      },
    });

    renderPage();

    const scopeSelect = document.getElementById('comparison-scope-type');
    await user.selectOptions(scopeSelect, 'CustomField');

    await waitFor(() => {
      expect(screen.getByText(/Two-Step CustomField Comparison/i)).toBeInTheDocument();
      expect(metadataService.getMetadataComponents).toHaveBeenCalledWith(
        'org-1',
        'CustomObject',
        { refresh: false }
      );
    });

    // Compare button stays disabled until object is chosen
    const compareBtn = screen.getByRole('button', { name: /^Compare$/i });
    expect(compareBtn).toBeDisabled();

    const objSelect = document.getElementById('comparison-object-select');
    await user.selectOptions(objSelect, 'Account');
    expect(compareBtn).toBeEnabled();

    await user.click(compareBtn);

    await waitFor(() => {
      expect(comparisonService.runComparison).toHaveBeenCalledWith(
        expect.objectContaining({
          sourceOrgId: 'org-1',
          targetOrgId: 'org-2',
          metadataTypes: ['CustomField'],
          objectName: 'Account',
        })
      );
      expect(screen.getByText('Account.Tier__c')).toBeInTheDocument();
    });
  });
});
