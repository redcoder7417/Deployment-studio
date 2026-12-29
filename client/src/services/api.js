import axios from 'axios';

function resolveDefaultApiBaseUrl() {
  if (import.meta.env.VITE_API_BASE_URL) {
    return import.meta.env.VITE_API_BASE_URL;
  }
  if (
    typeof window !== 'undefined' &&
    window.location?.protocol?.startsWith('http') &&
    window.location.port !== '5173'
  ) {
    return '/api';
  }
  return 'http://localhost:5000/api';
}

const API_BASE_URL = resolveDefaultApiBaseUrl();

/**
 * Configured Axios instance for Deploy Studio backend API communication.
 */
const api = axios.create({
  baseURL: API_BASE_URL,
  timeout: 15000,
  headers: {
    'Content-Type': 'application/json',
    Accept: 'application/json',
  },
});

api.interceptors.request.use(
  (config) => {
    // Placeholder for future auth token injection
    const token = localStorage.getItem('deploy_studio_token');
    if (token) {
      config.headers.Authorization = `Bearer ${token}`;
    }
    return config;
  },
  (error) => Promise.reject(error)
);

api.interceptors.response.use(
  (response) => response,
  (error) => {
    const status = error?.response?.status;
    const reqUrl = String(error?.config?.url || '');
    if (status === 401 && !reqUrl.includes('/auth/login')) {
      localStorage.removeItem('deploy_studio_token');
      window.dispatchEvent(new CustomEvent('ds-auth-unauthorized'));
    }
    const message =
      error?.response?.data?.message ||
      error?.message ||
      'An unexpected network error occurred.';
    return Promise.reject(new Error(message));
  }
);

export { API_BASE_URL };
export default api;
