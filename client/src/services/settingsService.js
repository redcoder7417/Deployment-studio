import api from './api';

const settingsService = {
  async getSettings() {
    const response = await api.get('/settings');
    return response.data;
  },

  async updateSettings(payload) {
    const response = await api.put('/settings', payload);
    return response.data;
  },

  async detectAiModels(payload) {
    const response = await api.post('/settings/detect-ai-models', payload);
    return response.data;
  },
};

export default settingsService;
