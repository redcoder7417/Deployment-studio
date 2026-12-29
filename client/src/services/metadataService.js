import api from './api';

const METADATA_REQUEST_TIMEOUT = 120000;

const metadataService = {
  async getMetadataTypes(orgId, { refresh = false } = {}) {
    const response = await api.get(
      `/organizations/${encodeURIComponent(orgId)}/metadata/types`,
      {
        params: refresh ? { refresh: 'true' } : undefined,
        timeout: METADATA_REQUEST_TIMEOUT,
      }
    );
    return response.data;
  },

  async getMetadataComponents(
    orgId,
    type,
    { refresh = false, refreshMode = 'full', includeDeleted = false } = {}
  ) {
    const response = await api.get(
      `/organizations/${encodeURIComponent(orgId)}/metadata/components`,
      {
        params: {
          type,
          ...(refresh ? { refresh: 'true', refreshMode } : {}),
          ...(includeDeleted ? { includeDeleted: 'true' } : {}),
        },
        timeout: METADATA_REQUEST_TIMEOUT,
      }
    );
    return response.data;
  },

  async getSyncHistory(orgId, { type = null, limit = 25 } = {}) {
    const response = await api.get(
      `/organizations/${encodeURIComponent(orgId)}/metadata/history`,
      {
        params: {
          ...(type ? { type } : {}),
          limit,
        },
        timeout: METADATA_REQUEST_TIMEOUT,
      }
    );
    return response.data;
  },

  async checkAvailability({
    sourceOrgId,
    targetOrgId,
    components,
    refresh = false,
    autoSync = true,
  }) {
    const response = await api.post(
      '/metadata/availability',
      {
        sourceOrgId,
        targetOrgId,
        components,
        refresh,
        autoSync,
      },
      { timeout: METADATA_REQUEST_TIMEOUT }
    );
    return response.data;
  },

  async retrieveMetadata(orgId, { metadataType, fullNames, async = true }) {
    const response = await api.post(
      `/organizations/${encodeURIComponent(orgId)}/metadata/retrieve`,
      { metadataType, fullNames, async },
      { timeout: METADATA_REQUEST_TIMEOUT }
    );
    return response.data;
  },

  async getRetrievalStatus(orgId, jobId) {
    const response = await api.get(
      `/organizations/${encodeURIComponent(orgId)}/metadata/retrieve/${encodeURIComponent(
        jobId
      )}`,
      { timeout: METADATA_REQUEST_TIMEOUT }
    );
    return response.data;
  },

  async getComponentDetails(orgId, type, fullName) {
    const response = await api.get(
      `/organizations/${encodeURIComponent(orgId)}/metadata/components/${encodeURIComponent(
        type
      )}/${encodeURIComponent(fullName)}`,
      { timeout: METADATA_REQUEST_TIMEOUT }
    );
    return response.data;
  },
};

export default metadataService;
