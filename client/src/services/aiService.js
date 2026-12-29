import api from './api';

const AI_TIMEOUT = 45000;

const aiService = {
  async askAgent(payload) {
    const response = await api.post('/ai/agent', payload, {
      timeout: AI_TIMEOUT,
    });
    return response.data;
  },

  async assist(payload) {
    const response = await api.post('/ai/assist', payload, {
      timeout: AI_TIMEOUT,
    });
    return response.data;
  },

  async analyzeErrors(rawErrorText) {
    const response = await api.post('/ai/analyze-errors', { rawErrorText });
    return response.data;
  },

  async getUsage(limit = 25) {
    const response = await api.get('/ai/usage', { params: { limit } });
    return response.data;
  },
};

export default aiService;
