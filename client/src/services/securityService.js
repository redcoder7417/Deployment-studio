import api from './api';

const securityService = {
  async getStatus() {
    const response = await api.get('/security/status');
    return response.data;
  },

  async setupPassword({ password, confirmPassword }) {
    const response = await api.post('/security/password/setup', {
      password,
      confirmPassword,
    });
    return response.data;
  },

  async verifyPassword(password) {
    const response = await api.post('/security/password/verify', {
      password,
    });
    return response.data;
  },

  async recoverPassword({ recoveryCode, newPassword, confirmPassword }) {
    const response = await api.post('/security/password/recover', {
      recoveryCode,
      newPassword,
      confirmPassword,
    });
    return response.data;
  },

  async listAuditLogs(limit = 100) {
    const response = await api.get('/security/audit-log', {
      params: { limit },
    });
    return response.data;
  },
};

export default securityService;
