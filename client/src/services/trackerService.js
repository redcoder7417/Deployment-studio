import api from './api';

const trackerService = {
  async exportWorkbook({
    format = 'xlsx',
    operationType = null,
    status = null,
    targetOrgId = null,
    search = null,
  } = {}) {
    const response = await api.get('/tracker/export', {
      params: {
        format,
        ...(operationType ? { operationType } : {}),
        ...(status ? { status } : {}),
        ...(targetOrgId ? { targetOrgId } : {}),
        ...(search ? { search } : {}),
      },
      responseType: 'blob',
    });
    return response.data;
  },
};

export default trackerService;
