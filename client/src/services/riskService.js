import api from './api';

const RISK_TIMEOUT = 180000;

const riskService = {
  async analyzeRisk(
    { packageId = null, analysisId = null, sourceOrgId = null, targetOrgId = null, components = null },
    options = {}
  ) {
    const response = await api.post(
      '/risk/analyze',
      {
        ...(packageId ? { packageId } : {}),
        ...(analysisId ? { analysisId } : {}),
        ...(sourceOrgId ? { sourceOrgId } : {}),
        ...(targetOrgId ? { targetOrgId } : {}),
        ...(components && components.length > 0 ? { components } : {}),
      },
      {
        timeout: RISK_TIMEOUT,
        ...(options.signal ? { signal: options.signal } : {}),
        ...(options.operationId ? { operationId: options.operationId } : {}),
      }
    );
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
