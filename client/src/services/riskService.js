import api from './api';

const riskService = {
  async analyzeRisk({ packageId = null, analysisId = null, sourceOrgId = null, targetOrgId = null, components = null }) {
    const response = await api.post('/risk/analyze', {
      ...(packageId ? { packageId } : {}),
      ...(analysisId ? { analysisId } : {}),
      ...(sourceOrgId ? { sourceOrgId } : {}),
      ...(targetOrgId ? { targetOrgId } : {}),
      ...(components && components.length > 0 ? { components } : {}),
    });
    return response.data;
  },

  async listAssessments({ packageId = null, limit = 20 } = {}) {
    const response = await api.get('/risk', {
      params: { ...(packageId ? { packageId } : {}), limit },
    });
    return response.data;
  },

  async getAssessment(assessmentId) {
    const response = await api.get(`/risk/${encodeURIComponent(assessmentId)}`);
    return response.data;
  },
};

export default riskService;
