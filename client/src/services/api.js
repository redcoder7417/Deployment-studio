import axios from 'axios';

function resolveDefaultApiBaseUrl() {
  if (
    import.meta.env.PROD ||
    (typeof window !== 'undefined' &&
      window.location?.protocol?.startsWith('http') &&
      window.location.port !== '5173')
  ) {
    return '/api';
  }
  return import.meta.env.VITE_API_BASE_URL || 'http://localhost:5000/api';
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

api.interceptors.response.use(
  (response) => response,
  (error) => {
    const message =
      error?.response?.data?.message ||
      error?.message ||
      'An unexpected network error occurred.';
    return Promise.reject(new Error(message));
  }
);

export { API_BASE_URL };
export default api;
