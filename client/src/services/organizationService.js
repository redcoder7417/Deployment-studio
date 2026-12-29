import api from './api';

/**
 * Organization API service layer backed by the Deploy Studio Express server.
 */
const organizationService = {
  async getAll() {
    const response = await api.get('/organizations');
    return response.data;
  },

  async getById(id) {
    const response = await api.get(`/organizations/${id}`);
    return response.data;
  },

  async initOAuth(payload) {
    const response = await api.post('/organizations/oauth/init', payload);
    return response.data;
  },

  async connectWithToken(payload, options = {}) {
    const response = await api.post('/organizations/connect-token', payload, {
      timeout: 60000,
      ...(options.signal ? { signal: options.signal } : {}),
      ...(options.operationId ? { operationId: options.operationId } : {}),
    });
    return response.data;
  },

  async connectWithSfdx(payload, options = {}) {
    const response = await api.post('/organizations/connect-sfdx', payload, {
      timeout: 60000,
      ...(options.signal ? { signal: options.signal } : {}),
      ...(options.operationId ? { operationId: options.operationId } : {}),
    });
    return response.data;
  },

  async testConnection(id, options = {}) {
    const response = await api.post(
      `/organizations/${id}/test`,
      {},
      {
        timeout: 60000,
        ...(options.signal ? { signal: options.signal } : {}),
        ...(options.operationId ? { operationId: options.operationId } : {}),
      }
    );
    return response.data;
  },

  async refreshToken(id, options = {}) {
    const response = await api.post(
      `/organizations/${id}/refresh`,
      {},
      {
        timeout: 60000,
        ...(options.signal ? { signal: options.signal } : {}),
        ...(options.operationId ? { operationId: options.operationId } : {}),
      }
    );
    return response.data;
  },

  async disconnect(id) {
    const response = await api.post(`/organizations/${id}/disconnect`);
    return response.data;
  },

  async update(id, payload) {
    const response = await api.patch(`/organizations/${id}`, payload);
    return response.data;
  },

  async remove(id) {
    const response = await api.delete(`/organizations/${id}`);
    return response.data;
  },
};

export default organizationService;
