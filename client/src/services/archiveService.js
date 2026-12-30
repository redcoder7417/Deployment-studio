import api from './api';

const archiveService = {
  async listArchives() {
    const response = await api.get('/archives');
    return response.data;
  },

  async resetHistory({ password, confirmText }) {
    const response = await api.post('/archives/reset-history', {
      password,
      confirmText,
    });
    return response.data;
  },

  async inspectArchive(archiveId) {
    const response = await api.get(
      `/archives/${encodeURIComponent(archiveId)}/inspect`
    );
    return response.data;
  },

  async inspectUploadedArchive(archiveBase64) {
    const response = await api.post('/archives/inspect-upload', {
      archiveBase64,
    });
    return response.data;
  },

  async restoreFromArchive(payload) {
    const response = await api.post('/archives/restore', payload, {
      timeout: 300000,
    });
    return response.data;
  },

  async downloadArchiveBlob(archiveId) {
    const response = await api.get(
      `/archives/${encodeURIComponent(archiveId)}/download`,
      { responseType: 'blob' }
    );
    return response;
  },
};

export default archiveService;
