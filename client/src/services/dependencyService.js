import api from './api';

const DEPENDENCY_TIMEOUT = 300000;

const dependencyService = {
  async analyzeDependencies(
    {
      packageId = null,
      sourceOrgId,
      targetOrgId = null,
      components = null,
      retrieveMissingXml = true,
      useToolingDependencyApi = true,
    },
    options = {}
  ) {
    const response = await api.post(
      '/dependencies/analyze',
      {
        ...(packageId ? { packageId } : {}),
        sourceOrgId,
        ...(targetOrgId ? { targetOrgId } : {}),
        ...(components && components.length > 0 ? { components } : {}),
        retrieveMissingXml,
        useToolingDependencyApi,
      },
      {
        timeout: DEPENDENCY_TIMEOUT,
        ...(options.signal ? { signal: options.signal } : {}),
        ...(options.operationId ? { operationId: options.operationId } : {}),
      }
    );
    return response.data;
  },

  async listAnalyses({ packageId = null, limit = 25 } = {}) {
    const response = await api.get('/dependencies', {
      params: {
        ...(packageId ? { packageId } : {}),
        limit,
      },
      timeout: DEPENDENCY_TIMEOUT,
    });
    return response.data;
  },

  async getAnalysis(analysisId) {
    const response = await api.get(
      `/dependencies/${encodeURIComponent(analysisId)}`,
      { timeout: DEPENDENCY_TIMEOUT }
    );
    return response.data;
  },

  async getDependencyGraph(analysisId) {
    const response = await api.get(
      `/dependencies/${encodeURIComponent(analysisId)}/graph`,
      { timeout: DEPENDENCY_TIMEOUT }
    );
    return response.data;
  },

  async deleteAnalysis(analysisId) {
    const response = await api.delete(
      `/dependencies/${encodeURIComponent(analysisId)}`,
      { timeout: DEPENDENCY_TIMEOUT }
    );
    return response.data;
  },
};

export default dependencyService;
