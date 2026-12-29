import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
} from 'react';
import organizationService from '../services/organizationService';
import deploymentService from '../services/deploymentService';
import authService from '../services/authService';

const AppContext = createContext(null);

export function AppProvider({ children }) {
  const [authUser, setAuthUser] = useState(null);
  const [authLoading, setAuthLoading] = useState(
    () => import.meta.env.MODE !== 'test' || Boolean(authService.getStoredToken?.())
  );
  const [organizations, setOrganizations] = useState([]);
  const [orgsLoading, setOrgsLoading] = useState(() =>
    Boolean(import.meta.env.MODE === 'test' || authService.getStoredToken())
  );
  const [orgsError, setOrgsError] = useState('');
  const [oauthConfigured, setOauthConfigured] = useState(false);
  const [backendConnected, setBackendConnected] = useState(false);

  const [deployments, setDeployments] = useState([]);
  const [deploymentsLoading, setDeploymentsLoading] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [globalSearch, setGlobalSearch] = useState('');
  const [activeEnvironment, setActiveEnvironment] = useState('Local Workspace');

  const [packageDraft, setPackageDraft] = useState({
    packageId: null,
    name: '',
    description: '',
    currentVersion: null,
    apiVersion: '62.0',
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
    setPackageDraft({
      packageId: null,
      name: '',
      description: '',
      currentVersion: null,
      apiVersion: '62.0',
      sourceOrgId: '',
      targetOrgId: '',
      components: [],
    });
  }, []);

  const loadSavedPackage = useCallback((pkg) => {
    setPackageDraft({
      packageId: pkg.packageId || null,
      name: pkg.name || '',
      description: pkg.description || '',
      currentVersion: pkg.currentVersion || null,
      apiVersion: pkg.apiVersion || '62.0',
      sourceOrgId: pkg.sourceOrgId || '',
      targetOrgId: pkg.targetOrgId || '',
      components: (pkg.components || []).map((c) => ({
        metadataType: c.metadataType,
        fullName: c.fullName,
        sourceOrigin: pkg.name ? `Package: ${pkg.name}` : 'Saved Package',
      })),
    });
  }, []);

  const setPackageAssociations = useCallback(({ sourceOrgId, targetOrgId }) => {
    setPackageDraft((prev) => ({
      ...prev,
      ...(sourceOrgId !== undefined ? { sourceOrgId } : {}),
      ...(targetOrgId !== undefined ? { targetOrgId } : {}),
    }));
  }, []);

  const setPackageApiVersion = useCallback((apiVersion) => {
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
      setOrganizations(data.organizations || []);
      setOauthConfigured(Boolean(data.oauthConfigured));
      setBackendConnected(true);
      refreshDeployments();
    } catch (error) {
      setBackendConnected(false);
      setOrgsError(
        error.message || 'Unable to reach Deploy Studio backend server.'
      );
    } finally {
      setOrgsLoading(false);
    }
  }, [refreshDeployments]);

  const loginUser = useCallback(async (username, password) => {
    const data = await authService.login(username, password);
    setAuthUser(data.user);
    return data.user;
  }, []);

  const logoutUser = useCallback(async () => {
    await authService.logout();
    setAuthUser(null);
    setOrganizations([]);
    setDeployments([]);
  }, []);

  useEffect(() => {
    let active = true;

    async function initSession() {
      try {
        const status = authService.getAuthStatus
          ? await authService.getAuthStatus()
          : { authRequired: true };

        if (!status?.authRequired) {
          if (active) {
            setAuthUser({
              userId: 'local-user',
              username: 'local',
              fullName: 'Local Workspace',
              role: 'user',
              isLocalStandalone: true,
            });
            setAuthLoading(false);
          }
          return;
        }

        const token = authService.getStoredToken();
        if (token) {
          const user = await authService.getMe();
          if (active) setAuthUser(user);
        }
      } catch {
        authService.setStoredToken(null);
        if (active) setAuthUser(null);
      } finally {
        if (active) setAuthLoading(false);
      }
    }

    initSession();

    const handleUnauthorized = () => {
      if (active) {
        setAuthUser(null);
        setAuthLoading(false);
      }
    };
    window.addEventListener('ds-auth-unauthorized', handleUnauthorized);
    return () => {
      active = false;
      window.removeEventListener('ds-auth-unauthorized', handleUnauthorized);
    };
  }, []);

  useEffect(() => {
    if (import.meta.env.MODE === 'test' || authUser) {
      fetchOrganizations();
    }
  }, [authUser, fetchOrganizations]);

  const initOAuthConnection = async (payload) => {
    return organizationService.initOAuth(payload);
  };

  const connectWithToken = async (payload) => {
    const data = await organizationService.connectWithToken(payload);
    setOrganizations((prev) => [data.organization, ...prev]);
    return data.organization;
  };

  const connectWithSfdx = async (payload) => {
    const data = await organizationService.connectWithSfdx(payload);
    setOrganizations((prev) => [data.organization, ...prev]);
    return data.organization;
  };

  const testOrganizationConnection = async (orgId) => {
    const data = await organizationService.testConnection(orgId);
    if (data.organization) {
      setOrganizations((prev) =>
        prev.map((org) => (org.id === orgId ? data.organization : org))
      );
    }
    return data;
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

  const removeOrganization = async (orgId) => {
    await organizationService.remove(orgId);
    setOrganizations((prev) => prev.filter((org) => org.id !== orgId));
  };

  const toggleSidebar = () => {
    setSidebarCollapsed((prev) => !prev);
  };

  return (
    <AppContext.Provider
      value={{
        authUser,
        authLoading,
        loginUser,
        logoutUser,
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
        globalSearch,
        setGlobalSearch,
        activeEnvironment,
        setActiveEnvironment,
        initOAuthConnection,
        connectWithToken,
        connectWithSfdx,
        testOrganizationConnection,
        disconnectOrganization,
        removeOrganization,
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
