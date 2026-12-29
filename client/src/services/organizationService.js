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

  async connectWithToken(payload) {
    const response = await api.post('/organizations/connect-token', payload);
    return response.data;
  },

  async connectWithSfdx(payload) {
    const response = await api.post('/organizations/connect-sfdx', payload);
    return response.data;
  },

  async testConnection(id) {
    const response = await api.post(`/organizations/${id}/test`);
    return response.data;
  },

  async refreshToken(id) {
    const response = await api.post(`/organizations/${id}/refresh`);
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
