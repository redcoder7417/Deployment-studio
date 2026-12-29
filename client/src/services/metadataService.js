import api from './api';

const METADATA_REQUEST_TIMEOUT = 300000;

const metadataService = {
  async getMetadataTypes(orgId, { refresh = false, signal = undefined, operationId = undefined } = {}) {
    const response = await api.get(
      `/organizations/${encodeURIComponent(orgId)}/metadata/types`,
      {
        params: refresh ? { refresh: 'true' } : undefined,
        timeout: METADATA_REQUEST_TIMEOUT,
        ...(signal ? { signal } : {}),
        ...(operationId ? { operationId } : {}),
      }
    );
    return response.data;
  },

  async getMetadataComponents(
    orgId,
    type,
    {
      refresh = false,
      refreshMode = 'full',
      includeDeleted = false,
      objectName = null,
      signal = undefined,
      operationId = undefined,
    } = {}
  ) {
    const response = await api.get(
      `/organizations/${encodeURIComponent(orgId)}/metadata/components`,
      {
        params: {
          type,
          ...(objectName ? { objectName } : {}),
          ...(refresh ? { refresh: 'true', refreshMode } : {}),
          ...(includeDeleted ? { includeDeleted: 'true' } : {}),
        },
        timeout: METADATA_REQUEST_TIMEOUT,
        ...(signal ? { signal } : {}),
        ...(operationId ? { operationId } : {}),
      }
    );
    return response.data;
  },

  async getObjectFields(
    orgId,
    objectName,
    {
      refresh = false,
      includeDeleted = false,
      signal = undefined,
      operationId = undefined,
    } = {}
  ) {
    const response = await api.get(
      `/organizations/${encodeURIComponent(orgId)}/metadata/objects/${encodeURIComponent(
        objectName
      )}/fields`,
      {
        params: {
          ...(refresh ? { refresh: 'true' } : {}),
          ...(includeDeleted ? { includeDeleted: 'true' } : {}),
        },
        timeout: METADATA_REQUEST_TIMEOUT,
        ...(signal ? { signal } : {}),
        ...(operationId ? { operationId } : {}),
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

  async checkAvailability(
    {
      sourceOrgId,
      targetOrgId,
      components,
      refresh = false,
      autoSync = true,
    },
    options = {}
  ) {
    const response = await api.post(
      '/metadata/availability',
      {
        sourceOrgId,
        targetOrgId,
        components,
        refresh,
        autoSync,
      },
      {
        timeout: METADATA_REQUEST_TIMEOUT,
        ...(options.signal ? { signal: options.signal } : {}),
        ...(options.operationId ? { operationId: options.operationId } : {}),
      }
    );
    return response.data;
  },

  async retrieveMetadata(
    orgId,
    { metadataType, fullNames, async = true },
    options = {}
  ) {
    const response = await api.post(
      `/organizations/${encodeURIComponent(orgId)}/metadata/retrieve`,
      { metadataType, fullNames, async },
      {
        timeout: METADATA_REQUEST_TIMEOUT,
        ...(options.signal ? { signal: options.signal } : {}),
        ...(options.operationId ? { operationId: options.operationId } : {}),
      }
    );
    return response.data;
  },

  async getRetrievalStatus(orgId, jobId, options = {}) {
    const response = await api.get(
      `/organizations/${encodeURIComponent(orgId)}/metadata/retrieve/${encodeURIComponent(
        jobId
      )}`,
      {
        timeout: METADATA_REQUEST_TIMEOUT,
        ...(options.signal ? { signal: options.signal } : {}),
        ...(options.operationId ? { operationId: options.operationId } : {}),
      }
    );
    return response.data;
  },

  async getComponentDetails(orgId, type, fullName, options = {}) {
    const response = await api.get(
      `/organizations/${encodeURIComponent(orgId)}/metadata/components/${encodeURIComponent(
        type
      )}/${encodeURIComponent(fullName)}`,
      {
        timeout: METADATA_REQUEST_TIMEOUT,
        ...(options.signal ? { signal: options.signal } : {}),
        ...(options.operationId ? { operationId: options.operationId } : {}),
      }
    );
    return response.data;
  },
};

export default metadataService;
