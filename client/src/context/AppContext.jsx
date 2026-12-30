import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from 'react';
import {
  cancelServerOperation,
  createOperationId,
  getCurrentOperationContext,
  setCurrentOperationContext,
} from '../services/api';
import organizationService from '../services/organizationService';
import deploymentService from '../services/deploymentService';
import settingsService from '../services/settingsService';

const DEFAULT_FALLBACK_API_VERSION = '65.0';

const AppContext = createContext(null);

export function AppProvider({ children }) {
  const [organizations, setOrganizations] = useState([]);
  const [orgsLoading, setOrgsLoading] = useState(true);
  const [orgsError, setOrgsError] = useState('');
  const [oauthConfigured, setOauthConfigured] = useState(false);
  const [backendConnected, setBackendConnected] = useState(false);

  const [deployments, setDeployments] = useState([]);
  const [deploymentsLoading, setDeploymentsLoading] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [aiAgentOpen, setAiAgentOpen] = useState(false);
  const [aiAgentRequest, setAiAgentRequest] = useState(null);
  const [globalSearch, setGlobalSearch] = useState('');
  const [activeEnvironment, setActiveEnvironment] = useState('Local Workspace');
  const [activeOperations, setActiveOperations] = useState([]);
  const operationControllersRef = useRef(new Map());
  const [workspaceDefaultApiVersion, setWorkspaceDefaultApiVersion] = useState(
    DEFAULT_FALLBACK_API_VERSION
  );
  const userChangedApiVersionRef = useRef(false);

  const [packageDraft, setPackageDraft] = useState({
    packageId: null,
    name: '',
    description: '',
    currentVersion: null,
    apiVersion: DEFAULT_FALLBACK_API_VERSION,
    sourceOrgId: '',
    targetOrgId: '',
    components: [],
  });

  const addPackageComponents = useCallback((items = [], meta = {}) => {
    let addedCount = 0;
    let skippedDuplicates = 0;

    setPackageDraft((prev) => {
      const existingKeys = new Set(
        prev.components.map(
          (c) => `${c.metadataType}::${c.fullName.toLowerCase()}`
        )
      );
      const nextComponents = [...prev.components];

      for (const item of items) {
        if (!item?.metadataType || !item?.fullName) continue;
        const cleanName = String(item.fullName).trim();
        if (!cleanName) continue;
        const key = `${item.metadataType}::${cleanName.toLowerCase()}`;
        if (existingKeys.has(key)) {
          skippedDuplicates += 1;
          continue;
        }
        existingKeys.add(key);
        addedCount += 1;
        nextComponents.push({
          metadataType: item.metadataType,
          fullName: cleanName,
          sourceOrigin: item.sourceOrigin || 'Manual',
        });
      }

      return {
        ...prev,
        name: meta.name !== undefined ? meta.name : prev.name,
        sourceOrgId: meta.sourceOrgId || prev.sourceOrgId,
        targetOrgId: meta.targetOrgId || prev.targetOrgId,
        components: nextComponents,
      };
    });

    return { addedCount, skippedDuplicates };
  }, []);

  const removePackageComponent = useCallback((metadataType, fullName) => {
    setPackageDraft((prev) => ({
      ...prev,
      components: prev.components.filter(
        (c) =>
          !(
            c.metadataType === metadataType &&
            c.fullName.toLowerCase() === fullName.toLowerCase()
          )
      ),
    }));
  }, []);

  const clearPackageDraft = useCallback(() => {
    setPackageDraft((prev) => ({
      ...prev,
      components: [],
    }));
  }, []);

  const resetPackageDraft = useCallback(() => {
    userChangedApiVersionRef.current = false;
    setPackageDraft({
      packageId: null,
      name: '',
      description: '',
      currentVersion: null,
      apiVersion: workspaceDefaultApiVersion || DEFAULT_FALLBACK_API_VERSION,
      sourceOrgId: '',
      targetOrgId: '',
      components: [],
    });
  }, [workspaceDefaultApiVersion]);

  const loadSavedPackage = useCallback(
    (pkg) => {
      userChangedApiVersionRef.current = Boolean(pkg.apiVersion);
      setPackageDraft({
        packageId: pkg.packageId || null,
        name: pkg.name || '',
        description: pkg.description || '',
        currentVersion: pkg.currentVersion || null,
        apiVersion:
          pkg.apiVersion ||
          workspaceDefaultApiVersion ||
          DEFAULT_FALLBACK_API_VERSION,
        sourceOrgId: pkg.sourceOrgId || '',
        targetOrgId: pkg.targetOrgId || '',
        components: (pkg.components || []).map((c) => ({
          metadataType: c.metadataType,
          fullName: c.fullName,
          sourceOrigin: pkg.name ? `Package: ${pkg.name}` : 'Saved Package',
        })),
      });
    },
    [workspaceDefaultApiVersion]
  );

  const setPackageAssociations = useCallback(({ sourceOrgId, targetOrgId }) => {
    setPackageDraft((prev) => ({
      ...prev,
      ...(sourceOrgId !== undefined ? { sourceOrgId } : {}),
      ...(targetOrgId !== undefined ? { targetOrgId } : {}),
    }));
  }, []);

  const setPackageApiVersion = useCallback((apiVersion) => {
    userChangedApiVersionRef.current = true;
    setPackageDraft((prev) => ({
      ...prev,
      apiVersion,
    }));
  }, []);

  const refreshDeployments = useCallback(async () => {
    setDeploymentsLoading(true);
    try {
      const res = await deploymentService.listJobs({ limit: 50 });
      setDeployments(res.data || []);
    } catch {
      // Keep existing list if backend temporarily unreachable
    } finally {
      setDeploymentsLoading(false);
    }
  }, []);

  const fetchOrganizations = useCallback(async () => {
    setOrgsLoading(true);
    setOrgsError('');
    try {
      const data = await organizationService.getAll();
      const orgList = data.organizations || [];
      setOrganizations(orgList);
      setOauthConfigured(Boolean(data.oauthConfigured));
      setBackendConnected(true);
      refreshDeployments();
      settingsService
        .getSettings?.()
        ?.then((res) => {
          const defaultVer = res?.data?.defaultApiVersion;
          if (defaultVer) {
            setWorkspaceDefaultApiVersion(defaultVer);
          }
        })
        .catch(() => {});
      const detectedOrgVersion = orgList.find(
        (o) => o.connectionStatus === 'Connected' && o.effectiveApiVersion
      )?.effectiveApiVersion;
      if (detectedOrgVersion && !userChangedApiVersionRef.current) {
        setPackageDraft((prev) =>
          prev.packageId ? prev : { ...prev, apiVersion: detectedOrgVersion }
        );
      }
    } catch (error) {
      setBackendConnected(false);
      setOrgsError(
        error.message || 'Unable to reach Deploy Studio backend server.'
      );
    } finally {
      setOrgsLoading(false);
    }
  }, [refreshDeployments]);

  useEffect(() => {
    fetchOrganizations();
  }, [fetchOrganizations]);

  const updateOperation = useCallback((operationId, patch) => {
    setActiveOperations((prev) =>
      prev.map((op) =>
        op.operationId === operationId ? { ...op, ...patch } : op
      )
    );
  }, []);

  const unregisterOperation = useCallback((operationId) => {
    operationControllersRef.current.delete(operationId);
    setActiveOperations((prev) =>
      prev.filter((op) => op.operationId !== operationId)
    );
  }, []);

  const registerOperation = useCallback(
    ({
      operationId = null,
      title = 'Processing Operation',
      stage = 'Communicating with Salesforce...',
      detail = '',
      cancellable = true,
      onTerminate = null,
    } = {}) => {
      const id = operationId || createOperationId('op');
      const controller = new AbortController();
      operationControllersRef.current.set(id, { controller, onTerminate });

      setActiveOperations((prev) => [
        ...prev.filter((op) => op.operationId !== id),
        {
          operationId: id,
          title,
          stage,
          detail,
          cancellable,
          startedAtMs: Date.now(),
          terminating: false,
        },
      ]);

      return {
        operationId: id,
        signal: controller.signal,
        updateStage: (nextStage, nextDetail) => {
          updateOperation(id, {
            ...(nextStage !== undefined ? { stage: nextStage } : {}),
            ...(nextDetail !== undefined ? { detail: nextDetail } : {}),
          });
        },
        complete: () => unregisterOperation(id),
      };
    },
    [unregisterOperation, updateOperation]
  );

  const terminateOperation = useCallback(
    async (operationId, reason = 'Process terminated by user.') => {
      updateOperation(operationId, {
        terminating: true,
        stage: 'Terminating process...',
      });

      const entry = operationControllersRef.current.get(operationId);
      if (entry?.controller && !entry.controller.signal.aborted) {
        entry.controller.abort(new Error(reason));
      }

      if (typeof entry?.onTerminate === 'function') {
        try {
          await entry.onTerminate(reason);
        } catch {
          // Best-effort custom cleanup
        }
      }

      try {
        await cancelServerOperation(operationId, reason);
      } catch {
        // Backend operation may already have completed or disconnected
      }

      unregisterOperation(operationId);
    },
    [unregisterOperation, updateOperation]
  );

  const runTrackedOperation = useCallback(
    async (
      {
        title = 'Processing Operation',
        stage = 'Communicating with Salesforce...',
        detail = '',
        cancellable = true,
        onTerminate = null,
        showModal = true,
      } = {},
      taskFn
    ) => {
      if (!showModal) {
        return taskFn({
          operationId: null,
          signal: undefined,
          updateStage: () => {},
        });
      }

      const handle = registerOperation({
        title,
        stage,
        detail,
        cancellable,
        onTerminate,
      });

      const prevCtx = getCurrentOperationContext();
      setCurrentOperationContext({
        operationId: handle.operationId,
        signal: handle.signal,
      });

      try {
        return await taskFn({
          operationId: handle.operationId,
          signal: handle.signal,
          updateStage: handle.updateStage,
        });
      } finally {
        setCurrentOperationContext(prevCtx);
        handle.complete();
      }
    },
    [registerOperation]
  );

  const initOAuthConnection = async (payload) => {
    return organizationService.initOAuth(payload);
  };

  const connectWithToken = async (payload) => {
    return runTrackedOperation(
      {
        title: 'Connecting Salesforce Org',
        stage: 'Verifying access token and retrieving org identity...',
        detail: payload?.instanceUrl || '',
      },
      async ({ signal, operationId }) => {
        const data = await organizationService.connectWithToken(payload, {
          signal,
          operationId,
        });
        setOrganizations((prev) => [data.organization, ...prev]);
        return data.organization;
      }
    );
  };

  const connectWithSfdx = async (payload) => {
    return runTrackedOperation(
      {
        title: 'Connecting via SFDX Auth URL',
        stage: 'Exchanging refresh token and verifying Salesforce org...',
      },
      async ({ signal, operationId }) => {
        const data = await organizationService.connectWithSfdx(payload, {
          signal,
          operationId,
        });
        setOrganizations((prev) => [data.organization, ...prev]);
        return data.organization;
      }
    );
  };

  const testOrganizationConnection = async (orgId) => {
    return runTrackedOperation(
      {
        title: 'Testing Salesforce Connection',
        stage: 'Validating OAuth credentials against Salesforce API...',
      },
      async ({ signal, operationId }) => {
        const data = await organizationService.testConnection(orgId, {
          signal,
          operationId,
        });
        if (data.organization) {
          setOrganizations((prev) =>
            prev.map((org) => (org.id === orgId ? data.organization : org))
          );
        }
        return data;
      }
    );
  };

  const disconnectOrganization = async (orgId) => {
    const data = await organizationService.disconnect(orgId);
    if (data.organization) {
      setOrganizations((prev) =>
        prev.map((org) => (org.id === orgId ? data.organization : org))
      );
    }
    return data.organization;
  };

  const updateOrganizationApiVersion = async (orgId, apiVersionOverride) => {
    const data = await organizationService.update(orgId, {
      apiVersionOverride: apiVersionOverride || null,
    });
    if (data.organization) {
      setOrganizations((prev) =>
        prev.map((org) => (org.id === orgId ? data.organization : org))
      );
    }
    return data.organization;
  };

  const removeOrganization = async (orgId) => {
    await organizationService.remove(orgId);
    setOrganizations((prev) => prev.filter((org) => org.id !== orgId));
  };

  const workspaceApiVersion =
    organizations.find(
      (o) => o.connectionStatus === 'Connected' && o.effectiveApiVersion
    )?.effectiveApiVersion || workspaceDefaultApiVersion;

  const toggleSidebar = () => {
    setSidebarCollapsed((prev) => !prev);
  };

  const toggleAiAgent = useCallback(() => {
    setAiAgentOpen((prev) => !prev);
  }, []);

  const openAiAgent = useCallback(({ jobId = null, question = '' } = {}) => {
    setAiAgentOpen(true);
    if (jobId || question) {
      setAiAgentRequest({
        id: `${Date.now()}-${Math.random()}`,
        jobId,
        question,
      });
    }
  }, []);

  return (
    <AppContext.Provider
      value={{
        organizations,
        orgsLoading,
        orgsError,
        oauthConfigured,
        backendConnected,
        fetchOrganizations,
        deployments,
        deploymentsLoading,
        refreshDeployments,
        sidebarCollapsed,
        setSidebarCollapsed,
        toggleSidebar,
        aiAgentOpen,
        setAiAgentOpen,
        toggleAiAgent,
        aiAgentRequest,
        openAiAgent,
        globalSearch,
        setGlobalSearch,
        activeEnvironment,
        setActiveEnvironment,
        initOAuthConnection,
        connectWithToken,
        connectWithSfdx,
        testOrganizationConnection,
        disconnectOrganization,
        updateOrganizationApiVersion,
        removeOrganization,
        workspaceApiVersion,
        activeOperations,
        registerOperation,
        updateOperation,
        unregisterOperation,
        terminateOperation,
        runTrackedOperation,
        packageDraft,
        addPackageComponents,
        removePackageComponent,
        clearPackageDraft,
        resetPackageDraft,
        loadSavedPackage,
        setPackageAssociations,
        setPackageApiVersion,
      }}
    >
      {children}
    </AppContext.Provider>
  );
}

export function useAppContext() {
  const ctx = useContext(AppContext);
  if (!ctx) {
    throw new Error('useAppContext must be used within an AppProvider');
  }
  return ctx;
}
