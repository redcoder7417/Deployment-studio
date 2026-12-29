import api from './api';

const PACKAGE_TIMEOUT = 120000;

const packageService = {
  async getConfig() {
    const response = await api.get('/packages/config', {
      timeout: PACKAGE_TIMEOUT,
    });
    return response.data;
  },

  async generateManifest({ apiVersion, components }) {
    const response = await api.post(
      '/packages/manifest',
      { apiVersion, components },
      { timeout: PACKAGE_TIMEOUT }
    );
    return response.data;
  },

  async buildFromComparison({
    comparisonId,
    changeTypes = ['Added', 'Modified'],
    metadataTypes = null,
    apiVersion,
  }) {
    const response = await api.post(
      '/packages/from-comparison',
      {
        comparisonId,
        changeTypes,
        ...(metadataTypes && metadataTypes.length > 0 ? { metadataTypes } : {}),
        ...(apiVersion ? { apiVersion } : {}),
      },
      { timeout: PACKAGE_TIMEOUT }
    );
    return response.data;
  },

  async listPackages({ limit = 50 } = {}) {
    const response = await api.get('/packages', {
      params: { limit },
      timeout: PACKAGE_TIMEOUT,
    });
    return response.data;
  },

  async createPackage(payload) {
    const response = await api.post('/packages', payload, {
      timeout: PACKAGE_TIMEOUT,
    });
    return response.data;
  },

  async getPackage(packageId, version = null) {
    const response = await api.get(
      `/packages/${encodeURIComponent(packageId)}`,
      {
        params: version ? { version } : undefined,
        timeout: PACKAGE_TIMEOUT,
      }
    );
    return response.data;
  },

  async updatePackage(packageId, payload) {
    const response = await api.put(
      `/packages/${encodeURIComponent(packageId)}`,
      payload,
      { timeout: PACKAGE_TIMEOUT }
    );
    return response.data;
  },

  async deletePackage(packageId) {
    const response = await api.delete(
      `/packages/${encodeURIComponent(packageId)}`,
      { timeout: PACKAGE_TIMEOUT }
    );
    return response.data;
  },

  async listVersions(packageId) {
    const response = await api.get(
      `/packages/${encodeURIComponent(packageId)}/versions`,
      { timeout: PACKAGE_TIMEOUT }
    );
    return response.data;
  },

  async restoreVersion(packageId, versionNumber) {
    const response = await api.post(
      `/packages/${encodeURIComponent(packageId)}/versions/${encodeURIComponent(
        versionNumber
      )}/restore`,
      {},
      { timeout: PACKAGE_TIMEOUT }
    );
    return response.data;
  },

  async importPackageXml(payload) {
    const response = await api.post('/packages/import', payload, {
      timeout: PACKAGE_TIMEOUT,
    });
    return response.data;
  },

  async validatePackage(payload) {
    const response = await api.post('/packages/validate', payload, {
      timeout: PACKAGE_TIMEOUT,
    });
    return response.data;
  },

  async exportPackage(packageId, { format = 'xml', version = null } = {}) {
    const response = await api.get(
      `/packages/${encodeURIComponent(packageId)}/export`,
      {
        params: {
          format,
          ...(version ? { version } : {}),
        },
        responseType: 'blob',
        timeout: PACKAGE_TIMEOUT,
      }
    );
    return response.data;
  },
};

export default packageService;
