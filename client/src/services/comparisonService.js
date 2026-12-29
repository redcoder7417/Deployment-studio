import api from './api';

const COMPARISON_TIMEOUT = 300000;

const comparisonService = {
  async runComparison(
    {
      sourceOrgId,
      targetOrgId,
      metadataTypes = null,
      objectName = null,
      scope = 'core',
      refresh = false,
    },
    options = {}
  ) {
    const response = await api.post(
      '/comparisons',
      {
        sourceOrgId,
        targetOrgId,
        ...(metadataTypes && metadataTypes.length > 0
          ? { metadataTypes }
          : { scope }),
        ...(objectName ? { objectName } : {}),
        refresh,
      },
      {
        timeout: COMPARISON_TIMEOUT,
        ...(options.signal ? { signal: options.signal } : {}),
        ...(options.operationId ? { operationId: options.operationId } : {}),
      }
    );
    return response.data;
  },

  async listComparisons({ limit = 20 } = {}) {
    const response = await api.get('/comparisons', {
      params: { limit },
      timeout: COMPARISON_TIMEOUT,
    });
    return response.data;
  },

  async getComparison(comparisonId, params = {}) {
    const response = await api.get(
      `/comparisons/${encodeURIComponent(comparisonId)}`,
      {
        params,
        timeout: COMPARISON_TIMEOUT,
      }
    );
    return response.data;
  },

  async deleteComparison(comparisonId) {
    const response = await api.delete(
      `/comparisons/${encodeURIComponent(comparisonId)}`,
      { timeout: COMPARISON_TIMEOUT }
    );
    return response.data;
  },

  async compareComponent({
    sourceOrgId,
    targetOrgId,
    metadataType,
    fullName,
    targetFullName = null,
    refresh = false,
  }) {
    const response = await api.post(
      '/comparisons/component',
      {
        sourceOrgId,
        targetOrgId,
        metadataType,
        fullName,
        ...(targetFullName ? { targetFullName } : {}),
        refresh,
      },
      { timeout: COMPARISON_TIMEOUT }
    );
    return response.data;
  },

  async exportComparison(
    comparisonId,
    { format = 'csv', changeType = '', metadataType = '', search = '' } = {}
  ) {
    const response = await api.get(
      `/comparisons/${encodeURIComponent(comparisonId)}/export`,
      {
        params: {
          format,
          ...(changeType ? { changeType } : {}),
          ...(metadataType ? { metadataType } : {}),
          ...(search ? { search } : {}),
        },
        responseType: 'blob',
        timeout: COMPARISON_TIMEOUT,
      }
    );
    return response.data;
  },
};

export default comparisonService;
