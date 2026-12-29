import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  Plus,
  Building2,
  Trash2,
  RefreshCw,
  FolderSearch,
  Info,
  AlertCircle,
  CheckCircle2,
  Unplug,
  Activity,
  Key,
  ShieldCheck,
  SlidersHorizontal,
  Terminal,
} from 'lucide-react';
import { useAppContext } from '../../context/AppContext';
import PageHeader from '../../components/common/PageHeader';
import SearchInput from '../../components/common/SearchInput';
import FilterDropdown from '../../components/common/FilterDropdown';
import DataTable from '../../components/common/DataTable';
import StatusBadge from '../../components/common/StatusBadge';
import Modal from '../../components/common/Modal';

const CONNECTION_METHODS = [
  { value: 'oauth', label: 'OAuth 2.0 Web Flow' },
  { value: 'token', label: 'Access Token + Instance URL' },
  { value: 'sfdx', label: 'SFDX Auth URL (force://)' },
];

const INITIAL_FORM = {
  method: 'token',
  name: '',
  alias: '',
  environmentType: 'Development',
  customDomain: '',
  instanceUrl: '',
  accessToken: '',
  authUrl: '',
};

export default function OrganizationsPage() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const {
    organizations,
    orgsLoading,
    orgsError,
    oauthConfigured,
    backendConnected,
    fetchOrganizations,
    initOAuthConnection,
    connectWithToken,
    connectWithSfdx,
    testOrganizationConnection,
    disconnectOrganization,
    updateOrganizationApiVersion,
    removeOrganization,
  } = useAppContext();

  const [searchQuery, setSearchQuery] = useState('');
  const [envFilter, setEnvFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');

  const [isModalOpen, setIsModalOpen] = useState(false);
  const [formData, setFormData] = useState(INITIAL_FORM);
  const [formError, setFormError] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  const [testingOrgId, setTestingOrgId] = useState(null);
  const [feedback, setFeedback] = useState(null); // { type: 'success' | 'error', text: string }
  const [apiModalOrg, setApiModalOrg] = useState(null);
  const [apiOverrideInput, setApiOverrideInput] = useState('');
  const [apiOverrideError, setApiOverrideError] = useState('');
  const [apiSaving, setApiSaving] = useState(false);

  // Handle OAuth redirect callback query params
  useEffect(() => {
    const oauthStatus = searchParams.get('oauth');
    if (!oauthStatus) return;

    if (oauthStatus === 'success') {
      const alias = searchParams.get('alias') || '';
      setFeedback({
        type: 'success',
        text: `Salesforce organization ${alias ? `(${alias}) ` : ''}connected via OAuth 2.0.`,
      });
      fetchOrganizations();
    } else if (oauthStatus === 'error') {
      setFeedback({
        type: 'error',
        text:
          searchParams.get('message') ||
          'Salesforce OAuth authorization failed.',
      });
    }

    setSearchParams({}, { replace: true });
  }, [searchParams, setSearchParams, fetchOrganizations]);

  const filteredOrganizations = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return organizations.filter((org) => {
      const matchesSearch =
        !q ||
        org.name.toLowerCase().includes(q) ||
        org.alias.toLowerCase().includes(q) ||
        (org.username && org.username.toLowerCase().includes(q));
      const matchesEnv = !envFilter || org.environmentType === envFilter;
      const matchesStatus =
        !statusFilter || org.connectionStatus === statusFilter;
      return matchesSearch && matchesEnv && matchesStatus;
    });
  }, [organizations, searchQuery, envFilter, statusFilter]);

  const handleOpenModal = () => {
    setFormData({
      ...INITIAL_FORM,
      method: oauthConfigured ? 'oauth' : 'token',
    });
    setFormError('');
    setIsModalOpen(true);
  };

  const handleCloseModal = () => {
    if (isSubmitting) return;
    setIsModalOpen(false);
    setFormError('');
  };

  const handleSubmit = async (event) => {
    event.preventDefault();
    setFormError('');

    if (!formData.name.trim()) {
      setFormError('Organization Name is required.');
      return;
    }
    if (!formData.alias.trim()) {
      setFormError('Org Alias is required.');
      return;
    }
    if (!/^[a-zA-Z0-9_-]+$/.test(formData.alias.trim())) {
      setFormError(
        'Org Alias may only contain letters, numbers, hyphens, and underscores.'
      );
      return;
    }

    setIsSubmitting(true);
    try {
      if (formData.method === 'oauth') {
        const res = await initOAuthConnection({
          name: formData.name.trim(),
          alias: formData.alias.trim(),
          environmentType: formData.environmentType,
          customDomain: formData.customDomain.trim(),
        });
        window.location.href = res.authorizeUrl;
        return;
      }

      if (formData.method === 'token') {
        if (!formData.instanceUrl.trim() || !formData.accessToken.trim()) {
          setFormError('Instance URL and Access Token are required.');
          setIsSubmitting(false);
          return;
        }
        const created = await connectWithToken({
          name: formData.name.trim(),
          alias: formData.alias.trim(),
          environmentType: formData.environmentType,
          instanceUrl: formData.instanceUrl.trim(),
          accessToken: formData.accessToken.trim(),
        });
        setFeedback({
          type: 'success',
          text: `Connected "${created.name}" (${created.username}).`,
        });
        setIsModalOpen(false);
        return;
      }

      if (formData.method === 'sfdx') {
        if (!formData.authUrl.trim()) {
          setFormError('SFDX Auth URL is required.');
          setIsSubmitting(false);
          return;
        }
        const created = await connectWithSfdx({
          name: formData.name.trim(),
          alias: formData.alias.trim(),
          environmentType: formData.environmentType,
          authUrl: formData.authUrl.trim(),
        });
        setFeedback({
          type: 'success',
          text: `Connected "${created.name}" via SFDX Auth URL (${created.username}).`,
        });
        setIsModalOpen(false);
      }
    } catch (error) {
      setFormError(error.message || 'Failed to connect organization.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleTestConnection = async (org) => {
    setTestingOrgId(org.id);
    setFeedback(null);
    try {
      const result = await testOrganizationConnection(org.id);
      if (result.connected) {
        setFeedback({
          type: 'success',
          text: result.refreshed
            ? `Connection verified for "${org.name}" (access token refreshed).`
            : `Connection verified for "${org.name}".`,
        });
      } else {
        setFeedback({
          type: 'error',
          text: `Connection check failed for "${org.name}": ${result.message}`,
        });
      }
    } catch (error) {
      setFeedback({
        type: 'error',
        text: error.message || `Failed to test "${org.name}".`,
      });
    } finally {
      setTestingOrgId(null);
    }
  };

  const handleDisconnect = async (org) => {
    setFeedback(null);
    try {
      await disconnectOrganization(org.id);
      setFeedback({
        type: 'success',
        text: `Disconnected "${org.name}" and cleared stored tokens.`,
      });
    } catch (error) {
      setFeedback({
        type: 'error',
        text: error.message || `Failed to disconnect "${org.name}".`,
      });
    }
  };

  const handleRemove = async (org) => {
    setFeedback(null);
    try {
      await removeOrganization(org.id);
      setFeedback({
        type: 'success',
        text: `Removed organization "${org.name}".`,
      });
    } catch (error) {
      setFeedback({
        type: 'error',
        text: error.message || `Failed to remove "${org.name}".`,
      });
    }
  };

  const columns = [
    {
      key: 'name',
      header: 'Organization Name',
      render: (row) => (
        <div>
          <div className="font-medium text-slate-900">{row.name}</div>
          <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-slate-500">
            <span>{row.connectionMethod}</span>
            {row.organizationId && <span>• {row.organizationId}</span>}
            {(row.effectiveApiVersion || row.detectedApiVersion) && (
              <span className="rounded bg-[#EDEDF9] px-1.5 py-0.5 font-mono text-[10px] font-medium text-[#182D63]">
                API v{row.effectiveApiVersion || row.detectedApiVersion}
                {row.apiVersionOverride ? ' (Override)' : ' (Auto)'}
              </span>
            )}
          </div>
        </div>
      ),
    },
    {
      key: 'alias',
      header: 'Alias',
      render: (row) => (
        <code className="rounded bg-slate-100 px-1.5 py-0.5 text-xs text-slate-700">
          {row.alias}
        </code>
      ),
    },
    {
      key: 'environmentType',
      header: 'Environment Type',
      render: (row) => <StatusBadge status={row.environmentType} />,
    },
    {
      key: 'username',
      header: 'Username',
      render: (row) => (
        <div>
          <div className="font-mono text-xs text-slate-700">{row.username}</div>
          <div className="truncate max-w-[220px] text-[11px] text-slate-400">
            {row.instanceUrl}
          </div>
        </div>
      ),
    },
    {
      key: 'connectionStatus',
      header: 'Connection Status',
      render: (row) => (
        <div>
          <StatusBadge status={row.connectionStatus} showDot />
          {row.lastError && row.connectionStatus === 'Disconnected' && (
            <div
              className="mt-1 max-w-[180px] truncate text-[11px] text-red-600"
              title={row.lastError}
            >
              {row.lastError}
            </div>
          )}
        </div>
      ),
    },
    {
      key: 'lastConnected',
      header: 'Last Connected',
      cellClassName: 'text-xs text-slate-500 tabular-nums whitespace-nowrap',
    },
    {
      key: 'actions',
      header: 'Actions',
      align: 'right',
      render: (row) => {
        const isTesting = testingOrgId === row.id;
        return (
          <div className="flex items-center justify-end gap-1.5">
            <button
              type="button"
              onClick={() => handleTestConnection(row)}
              disabled={isTesting}
              title="Verify live connection against Salesforce"
              className="inline-flex h-8 items-center gap-1 rounded-[8px] border border-[#C3C6D7]/70 bg-[#F3F3FE] px-2.5 text-xs font-semibold text-[#191B23] hover:border-[#004AC6]/40 disabled:opacity-60"
            >
              <Activity
                className={`h-3.5 w-3.5 text-[#004AC6] ${isTesting ? 'animate-pulse' : ''}`}
                aria-hidden="true"
              />
              {isTesting ? 'Testing...' : 'Test'}
            </button>
            <button
              type="button"
              onClick={() => navigate('/metadata-explorer')}
              title="Inspect metadata in Explorer"
              className="inline-flex h-8 items-center gap-1 rounded-[8px] bg-[#DBE1FF] px-2.5 text-xs font-semibold text-[#182D63] hover:bg-[#DBE1FF]/80"
            >
              <FolderSearch className="h-3.5 w-3.5" aria-hidden="true" />
              Explore
            </button>
            <button
              type="button"
              onClick={() => {
                setApiModalOrg(row);
                setApiOverrideInput(row.apiVersionOverride || '');
                setApiOverrideError('');
              }}
              title="Configure organization Salesforce API version override"
              className="inline-flex h-8 items-center gap-1 rounded-[8px] border border-[#C3C6D7]/70 bg-white px-2 text-xs font-medium text-[#434655] hover:border-[#004AC6]/40 hover:text-[#191B23]"
            >
              <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
              API v{row.effectiveApiVersion || 'Auto'}
            </button>
            {row.connectionStatus === 'Connected' && (
              <button
                type="button"
                onClick={() => handleDisconnect(row)}
                title="Revoke token and disconnect"
                className="inline-flex h-8 items-center gap-1 rounded-[8px] border border-[#C3C6D7]/70 bg-[#F3F3FE] px-2.5 text-xs font-medium text-[#434655] hover:text-[#191B23]"
              >
                <Unplug className="h-3.5 w-3.5" aria-hidden="true" />
                Disconnect
              </button>
            )}
            <button
              type="button"
              onClick={() => handleRemove(row)}
              aria-label={`Remove ${row.name}`}
              title="Delete organization record"
              className="inline-flex h-8 w-8 items-center justify-center rounded-[8px] text-[#BA1A1A] hover:bg-[#FFDAD6]/60"
            >
              <Trash2 className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        );
      },
    },
  ];

  return (
    <div>
      <PageHeader
        title="Organizations"
        description="Manage Salesforce environments connected to Deploy Studio."
        badge={backendConnected ? 'API Connected' : 'API Offline'}
        actions={
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={fetchOrganizations}
              disabled={orgsLoading}
              className="stitch-btn-secondary text-xs"
            >
              <RefreshCw
                className={`h-4 w-4 text-[#004AC6] ${orgsLoading ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
              Refresh
            </button>
            <button
              type="button"
              onClick={handleOpenModal}
              disabled={!backendConnected}
              className="stitch-btn-primary text-xs"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              Add Organization
            </button>
          </div>
        }
      />

      {orgsError && (
        <div
          role="alert"
          className="mb-4 flex items-center justify-between gap-3 rounded border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-800"
        >
          <div className="flex items-center gap-2">
            <AlertCircle className="h-4 w-4 shrink-0 text-red-600" aria-hidden="true" />
            <span>
              <strong>Backend API Unavailable:</strong> {orgsError}. Ensure the server is running on port 5000.
            </span>
          </div>
          <button
            type="button"
            onClick={fetchOrganizations}
            className="shrink-0 font-semibold text-red-700 hover:underline"
          >
            Retry
          </button>
        </div>
      )}

      {feedback && (
        <div
          role="status"
          className={`mb-4 flex items-center justify-between gap-3 rounded border px-3.5 py-2 text-xs ${
            feedback.type === 'success'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
              : 'border-red-200 bg-red-50 text-red-800'
          }`}
        >
          <div className="flex items-center gap-2">
            {feedback.type === 'success' ? (
              <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" aria-hidden="true" />
            ) : (
              <AlertCircle className="h-4 w-4 shrink-0 text-red-600" aria-hidden="true" />
            )}
            <span>{feedback.text}</span>
          </div>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="font-medium hover:underline"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Filter Bar */}
      <div className="stitch-glass-panel mb-5 flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-1 flex-col gap-2.5 sm:flex-row sm:items-center">
          <SearchInput
            value={searchQuery}
            onChange={setSearchQuery}
            placeholder="Filter by name, alias, or username..."
            ariaLabel="Filter organizations"
            className="w-full sm:max-w-xs"
          />
          <FilterDropdown
            id="env-type-filter"
            value={envFilter}
            onChange={setEnvFilter}
            placeholder="All Environment Types"
            options={['Development', 'Sandbox', 'Production']}
            className="w-full sm:w-48"
          />
          <FilterDropdown
            id="conn-status-filter"
            value={statusFilter}
            onChange={setStatusFilter}
            placeholder="All Statuses"
            options={['Connected', 'Disconnected']}
            className="w-full sm:w-40"
          />
        </div>
        <div className="text-xs text-slate-500">
          Showing <span className="font-semibold text-slate-800">{filteredOrganizations.length}</span> of{' '}
          <span className="font-semibold text-slate-800">{organizations.length}</span> organizations
        </div>
      </div>

      {/* Table */}
      <DataTable
        columns={columns}
        data={filteredOrganizations}
        rowKey="id"
        isLoading={orgsLoading}
        loadingMessage="Loading connected Salesforce organizations..."
        emptyIcon={Building2}
        emptyTitle={
          organizations.length === 0
            ? 'No Salesforce organizations connected'
            : 'No matching organizations'
        }
        emptyDescription={
          organizations.length === 0
            ? 'Connect your Development, Sandbox, or Production Salesforce organization using OAuth 2.0, an Access Token, or an SFDX Auth URL.'
            : 'No organization records match the current search or filter criteria.'
        }
        emptyAction={
          organizations.length === 0 ? (
            <button
              type="button"
              onClick={handleOpenModal}
              disabled={!backendConnected}
              className="stitch-btn-primary text-xs"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              Connect Organization
            </button>
          ) : (
            <button
              type="button"
              onClick={() => {
                setSearchQuery('');
                setEnvFilter('');
                setStatusFilter('');
              }}
              className="stitch-btn-secondary text-xs"
            >
              Reset Filters
            </button>
          )
        }
      />

      {/* Add Organization Modal */}
      <Modal
        isOpen={isModalOpen}
        onClose={handleCloseModal}
        title="Connect Salesforce Organization"
        subtitle="Authenticate and verify a Salesforce org connection via the Deploy Studio backend."
        maxWidth="max-w-2xl"
        footer={
          <>
            <button
              type="button"
              onClick={handleCloseModal}
              disabled={isSubmitting}
              className="stitch-btn-secondary text-xs"
            >
              Cancel
            </button>
            <button
              type="submit"
              form="add-org-form"
              disabled={
                isSubmitting ||
                (formData.method === 'oauth' && !oauthConfigured)
              }
              className="stitch-btn-primary text-xs"
            >
              {isSubmitting
                ? 'Verifying...'
                : formData.method === 'oauth'
                  ? 'Continue to Salesforce Login'
                  : 'Verify & Connect'}
            </button>
          </>
        }
      >
        <form id="add-org-form" onSubmit={handleSubmit} className="space-y-4">
          {formError && (
            <div
              role="alert"
              className="rounded border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-700"
            >
              {formError}
            </div>
          )}

          <div className="space-y-2">
            <span className="block text-[12px] font-semibold uppercase tracking-wider text-[#434655]">
              Connection Method
            </span>
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
              {[
                { value: 'oauth', label: 'OAuth 2.0 Web Flow with PKCE', icon: ShieldCheck },
                { value: 'token', label: 'Access Token', icon: Key },
                { value: 'sfdx', label: 'SFDX Auth URL', icon: Terminal },
              ].map((opt) => {
                const OptIcon = opt.icon;
                const active = formData.method === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    aria-pressed={active}
                    onClick={() => {
                      setFormError('');
                      setFormData((prev) => ({ ...prev, method: opt.value }));
                    }}
                    className={`flex flex-col justify-between gap-2 rounded-[14px] p-3.5 text-left transition-all ${
                      active
                        ? 'border-2 border-[#004AC6] bg-[#2563EB]/10 shadow-md shadow-[#2563EB]/15'
                        : 'border border-[#C3C6D7]/70 bg-[#F3F3FE]/80 hover:border-[#004AC6]/40'
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <OptIcon
                        className={`h-4 w-4 ${active ? 'text-[#004AC6]' : 'text-[#434655]'}`}
                        aria-hidden="true"
                      />
                      {active && (
                        <span className="rounded-full bg-[#004AC6] px-2 py-0.5 text-[10px] font-semibold text-white">
                          Active
                        </span>
                      )}
                    </div>
                    <span className="font-headline text-xs font-semibold text-[#191B23]">
                      {opt.label}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {formData.method === 'oauth' && !oauthConfigured && (
            <div className="flex items-start gap-2 rounded border border-amber-200 bg-amber-50 p-2.5 text-xs text-amber-900">
              <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-700" aria-hidden="true" />
              <span>
                OAuth 2.0 Web Flow requires{' '}
                <code className="rounded bg-amber-100 px-1">SF_CLIENT_ID</code> in{' '}
                <code className="rounded bg-amber-100 px-1">server/.env</code>. Use{' '}
                <strong>Access Token</strong> or <strong>SFDX Auth URL</strong> if you do not have a Connected App configured yet.
              </span>
            </div>
          )}

          <div>
            <label
              htmlFor="org-name"
              className="mb-1 block text-xs font-medium text-slate-700"
            >
              Organization Name <span className="text-red-500">*</span>
            </label>
            <input
              id="org-name"
              type="text"
              value={formData.name}
              onChange={(e) =>
                setFormData((prev) => ({ ...prev, name: e.target.value }))
              }
              placeholder="e.g., UAT Sandbox"
              className="h-9 w-full rounded border border-[#E2E8F0] px-3 text-sm text-slate-800 placeholder:text-slate-400 focus:border-[#2563EB] focus:ring-1 focus:ring-[#2563EB] focus:outline-none"
            />
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label
                htmlFor="org-alias"
                className="mb-1 block text-xs font-medium text-slate-700"
              >
                Org Alias <span className="text-red-500">*</span>
              </label>
              <input
                id="org-alias"
                type="text"
                value={formData.alias}
                onChange={(e) =>
                  setFormData((prev) => ({ ...prev, alias: e.target.value }))
                }
                placeholder="e.g., uat-sbx"
                className="h-9 w-full rounded border border-[#E2E8F0] px-3 text-sm text-slate-800 placeholder:text-slate-400 focus:border-[#2563EB] focus:ring-1 focus:ring-[#2563EB] focus:outline-none"
              />
            </div>

            <FilterDropdown
              id="org-env-type"
              label="Environment Type"
              value={formData.environmentType}
              onChange={(val) =>
                setFormData((prev) => ({ ...prev, environmentType: val }))
              }
              options={['Development', 'Sandbox', 'Production']}
            />
          </div>

          {formData.method === 'oauth' && (
            <div>
              <label
                htmlFor="org-custom-domain"
                className="mb-1 block text-xs font-medium text-slate-700"
              >
                Custom My Domain URL (Optional)
              </label>
              <input
                id="org-custom-domain"
                type="url"
                value={formData.customDomain}
                onChange={(e) =>
                  setFormData((prev) => ({ ...prev, customDomain: e.target.value }))
                }
                placeholder="https://your-company.my.salesforce.com"
                className="h-9 w-full rounded border border-[#E2E8F0] px-3 text-sm text-slate-800 placeholder:text-slate-400 focus:border-[#2563EB] focus:ring-1 focus:ring-[#2563EB] focus:outline-none"
              />
            </div>
          )}

          {formData.method === 'token' && (
            <>
              <div>
                <label
                  htmlFor="org-instance-url"
                  className="mb-1 block text-xs font-medium text-slate-700"
                >
                  Instance URL <span className="text-red-500">*</span>
                </label>
                <input
                  id="org-instance-url"
                  type="url"
                  value={formData.instanceUrl}
                  onChange={(e) =>
                    setFormData((prev) => ({
                      ...prev,
                      instanceUrl: e.target.value,
                    }))
                  }
                  placeholder="https://your-domain.my.salesforce.com"
                  className="h-9 w-full rounded border border-[#E2E8F0] px-3 text-sm text-slate-800 placeholder:text-slate-400 focus:border-[#2563EB] focus:ring-1 focus:ring-[#2563EB] focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor="org-access-token"
                  className="mb-1 block text-xs font-medium text-slate-700"
                >
                  Access Token / Session ID <span className="text-red-500">*</span>
                </label>
                <textarea
                  id="org-access-token"
                  rows={3}
                  value={formData.accessToken}
                  onChange={(e) =>
                    setFormData((prev) => ({
                      ...prev,
                      accessToken: e.target.value,
                    }))
                  }
                  placeholder="00D..."
                  className="w-full rounded border border-[#E2E8F0] p-2.5 font-mono text-xs text-slate-800 placeholder:text-slate-400 focus:border-[#2563EB] focus:ring-1 focus:ring-[#2563EB] focus:outline-none"
                />
                <p className="mt-1 text-[11px] text-slate-500">
                  Token is verified live against Salesforce and encrypted with AES-256-GCM at rest.
                </p>
              </div>
            </>
          )}

          {formData.method === 'sfdx' && (
            <div>
              <label
                htmlFor="org-sfdx-url"
                className="mb-1 block text-xs font-medium text-slate-700"
              >
                SFDX Auth URL <span className="text-red-500">*</span>
              </label>
              <textarea
                id="org-sfdx-url"
                rows={3}
                value={formData.authUrl}
                onChange={(e) =>
                  setFormData((prev) => ({ ...prev, authUrl: e.target.value }))
                }
                placeholder="force://PlatformCLI::5Aep861...@your-domain.my.salesforce.com"
                className="w-full rounded border border-[#E2E8F0] p-2.5 font-mono text-xs text-slate-800 placeholder:text-slate-400 focus:border-[#2563EB] focus:ring-1 focus:ring-[#2563EB] focus:outline-none"
              />
              <p className="mt-1 text-[11px] text-slate-500">
                Obtained via <code className="rounded bg-slate-100 px-1">sf org display --verbose</code>. Refresh token is encrypted at rest.
              </p>
            </div>
          )}
        </form>
      </Modal>

      <Modal
        isOpen={Boolean(apiModalOrg)}
        onClose={() => setApiModalOrg(null)}
        title={`Salesforce API Version — ${apiModalOrg?.name || ''}`}
        size="sm"
        footer={
          <>
            <button
              type="button"
              onClick={() => setApiModalOrg(null)}
              className="stitch-btn-secondary text-xs"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={apiSaving}
              onClick={async () => {
                if (!apiModalOrg) return;
                setApiSaving(true);
                setApiOverrideError('');
                try {
                  const updated = await updateOrganizationApiVersion(
                    apiModalOrg.id,
                    apiOverrideInput.trim() || null
                  );
                  setFeedback({
                    type: 'success',
                    text: updated?.apiVersionOverride
                      ? `Set API version override for "${apiModalOrg.name}" to v${updated.apiVersionOverride}.`
                      : `Reverted "${apiModalOrg.name}" to auto-detected API version${updated?.detectedApiVersion ? ` (v${updated.detectedApiVersion})` : ''}.`,
                  });
                  setApiModalOrg(null);
                } catch (err) {
                  setApiOverrideError(err.message || 'Failed to update API version override.');
                } finally {
                  setApiSaving(false);
                }
              }}
              className="stitch-btn-primary text-xs"
            >
              {apiSaving ? 'Saving...' : 'Save Version'}
            </button>
          </>
        }
      >
        <div className="space-y-3 text-xs text-slate-700">
          <div className="rounded-[12px] border border-[#C3C6D7]/70 bg-[#F3F3FE]/85 p-3">
            <div>
              <strong>Auto-Detected Latest Version:</strong>{' '}
              {apiModalOrg?.detectedApiVersion
                ? `v${apiModalOrg.detectedApiVersion}`
                : 'Not yet detected (run Test)'}
            </div>
            {Array.isArray(apiModalOrg?.supportedApiVersions) &&
              apiModalOrg.supportedApiVersions.length > 0 && (
                <div className="mt-1 text-[11px] text-slate-500">
                  Org supports up to v{apiModalOrg.supportedApiVersions[0]} (
                  {apiModalOrg.supportedApiVersions.slice(0, 5).join(', ')}…)
                </div>
              )}
          </div>

          {apiOverrideError && (
            <div
              role="alert"
              className="rounded border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700"
            >
              {apiOverrideError}
            </div>
          )}

          <div>
            <label
              htmlFor="org-api-override"
              className="mb-1 block text-xs font-medium text-slate-700"
            >
              Manual Override (leave blank for Auto-Detect)
            </label>
            <input
              id="org-api-override"
              type="text"
              value={apiOverrideInput}
              onChange={(e) => setApiOverrideInput(e.target.value)}
              placeholder={
                apiModalOrg?.detectedApiVersion
                  ? `Auto (${apiModalOrg.detectedApiVersion})`
                  : 'e.g. 65.0'
              }
              className="h-9 w-full rounded border border-[#E2E8F0] px-3 font-mono text-xs text-slate-800 focus:border-[#2563EB] focus:outline-none"
            />
          </div>
        </div>
      </Modal>
    </div>
  );
}
