import api from './api';

const TOKEN_STORAGE_KEY = 'deploy_studio_token';

const authService = {
  getStoredToken() {
    return localStorage.getItem(TOKEN_STORAGE_KEY);
  },

  setStoredToken(token) {
    if (token) {
      localStorage.setItem(TOKEN_STORAGE_KEY, token);
    } else {
      localStorage.removeItem(TOKEN_STORAGE_KEY);
    }
  },

  async getAuthStatus() {
    try {
      const response = await api.get('/health');
      return {
        authRequired: Boolean(response.data?.authRequired),
      };
    } catch {
      return {
        authRequired: import.meta.env.VITE_AUTH_REQUIRED === 'true',
      };
    }
  },

  async login(username, password) {
    const response = await api.post('/auth/login', { username, password });
    const data = response.data?.data;
    if (data?.token) {
      this.setStoredToken(data.token);
    }
    return data;
  },

  async getMe() {
    const response = await api.get('/auth/me');
    return response.data?.data?.user || null;
  },

  async logout() {
    try {
      await api.post('/auth/logout');
    } catch {
      // Clear local session regardless of network state
    } finally {
      this.setStoredToken(null);
    }
  },
};

export default authService;
