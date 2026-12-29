import { getApiAuthToken } from '../src/config/apiSecurity.js';

export function apiFetch(url, options = {}) {
  const token = getApiAuthToken();
  const headers = {
    ...(token ? { 'X-Deploy-Studio-Token': token } : {}),
    ...(options.headers || {}),
  };
  return fetch(url, { ...options, headers });
}
