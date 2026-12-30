import api from './api';

const DEPLOY_TIMEOUT = 300000;

const deploymentService = {
  async detectTestClasses(payload, options = {}) {
    const response = await api.post('/deployments/detect-tests', payload, {
      timeout: DEPLOY_TIMEOUT,
      ...(options.signal ? { signal: options.signal } : {}),
    });
    return response.data;
  },

  async checkValidationStatus(payload) {
    const response = await api.post('/deployments/validation-status', payload);
    return response.data;
  },

  async startJob(payload, options = {}) {
    const response = await api.post('/deployments', payload, {
      timeout: DEPLOY_TIMEOUT,
      ...(options.signal ? { signal: options.signal } : {}),
      ...(options.operationId ? { operationId: options.operationId } : {}),
    });
    return response.data;
  },

  async listJobs({
    operationType = null,
    status = null,
    targetOrgId = null,
    search = null,
    limit = 50,
  } = {}) {
    const response = await api.get('/deployments', {
      params: {
        ...(operationType ? { operationType } : {}),
        ...(status ? { status } : {}),
        ...(targetOrgId ? { targetOrgId } : {}),
        ...(search ? { search } : {}),
        limit,
      },
    });
    return response.data;
  },

  async getJob(jobId) {
    const response = await api.get(
      `/deployments/${encodeURIComponent(jobId)}`
    );
    return response.data;
  },

  async refreshJob(jobId) {
    const response = await api.post(
      `/deployments/${encodeURIComponent(jobId)}/refresh`
    );
    return response.data;
  },

  async cancelJob(jobId) {
    const response = await api.post(
      `/deployments/${encodeURIComponent(jobId)}/cancel`
    );
    return response.data;
  },

  async quickDeploy(jobId, payload = { confirmDeploy: true }) {
    const response = await api.post(
      `/deployments/${encodeURIComponent(jobId)}/quick-deploy`,
      payload,
      { timeout: DEPLOY_TIMEOUT }
    );
    return response.data;
  },

  async getBackupInfo(jobId) {
    const response = await api.get(
      `/deployments/${encodeURIComponent(jobId)}/backup`
    );
    return response.data;
  },

  async rollbackJob(jobId, payload = { confirmDeploy: true }) {
    const response = await api.post(
      `/deployments/${encodeURIComponent(jobId)}/rollback`,
      payload,
      { timeout: DEPLOY_TIMEOUT }
    );
    return response.data;
  },

  async previewDestructive(payload) {
    const response = await api.post('/deployments/destructive-preview', payload);
    return response.data;
  },

  async getAnalytics() {
    const response = await api.get('/deployments/analytics');
    return response.data;
  },
};

export default deploymentService;
