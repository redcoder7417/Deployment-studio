import api from './api';

const AI_TIMEOUT = 180000;

const aiService = {
  async askAgent(payload, options = {}) {
    const response = await api.post('/ai/agent', payload, {
      timeout: AI_TIMEOUT,
      ...(options.signal ? { signal: options.signal } : {}),
      ...(options.operationId ? { operationId: options.operationId } : {}),
    });
    return response.data;
  },

  async assist(payload, options = {}) {
    const response = await api.post('/ai/assist', payload, {
      timeout: AI_TIMEOUT,
      ...(options.signal ? { signal: options.signal } : {}),
      ...(options.operationId ? { operationId: options.operationId } : {}),
    });
    return response.data;
  },

  async analyzeErrors(rawErrorText, options = {}) {
    const response = await api.post(
      '/ai/analyze-errors',
      { rawErrorText },
      {
        timeout: AI_TIMEOUT,
        ...(options.signal ? { signal: options.signal } : {}),
        ...(options.operationId ? { operationId: options.operationId } : {}),
      }
    );
    return response.data;
  },

  async getUsage(limit = 25) {
    const response = await api.get('/ai/usage', { params: { limit } });
    return response.data;
  },
};

export default aiService;
