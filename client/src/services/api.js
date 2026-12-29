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

let currentOperationContext = null;
let cachedApiToken = null;

async function resolveApiToken() {
  if (cachedApiToken) return cachedApiToken;

  if (
    typeof window !== 'undefined' &&
    typeof window.deployStudioDesktop?.getApiToken === 'function'
  ) {
    try {
      const token = await window.deployStudioDesktop.getApiToken();
      if (token) {
        cachedApiToken = token;
        return cachedApiToken;
      }
    } catch {
      // Ignore IPC lookup failure outside desktop frame
    }
  }

  if (typeof document !== 'undefined') {
    const meta = document.querySelector('meta[name="ds-api-token"]');
    const content = meta?.getAttribute('content')?.trim();
    if (content) {
      cachedApiToken = content;
      return cachedApiToken;
    }
  }

  return null;
}

export function setCurrentOperationContext(ctx) {
  currentOperationContext = ctx || null;
}

export function getCurrentOperationContext() {
  return currentOperationContext;
}

export function createOperationId(prefix = 'op') {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}-${crypto.randomUUID()}`;
  }
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

/**
 * Configured Axios instance for Deploy Studio backend API communication.
 */
const api = axios.create({
  baseURL: API_BASE_URL,
  timeout: 180000,
  headers: {
    'Content-Type': 'application/json',
    Accept: 'application/json',
  },
});

api.interceptors.request.use(async (config) => {
  const token = await resolveApiToken();
  if (token) {
    config.headers = config.headers || {};
    if (!config.headers['X-Deploy-Studio-Token']) {
      config.headers['X-Deploy-Studio-Token'] = token;
    }
  }

  if (!config?.skipOperationContext) {
    const activeOpId = config?.operationId || currentOperationContext?.operationId;
    const activeSignal = config?.signal || currentOperationContext?.signal;
    if (activeOpId) {
      config.headers = config.headers || {};
      if (!config.headers['X-Operation-Id']) {
        config.headers['X-Operation-Id'] = activeOpId;
      }
    }
    if (activeSignal && !config.signal) {
      config.signal = activeSignal;
    }
  }
  return config;
});

api.interceptors.response.use(
  (response) => response,
  (error) => {
    const isCancelled =
      axios.isCancel(error) ||
      error?.name === 'AbortError' ||
      error?.name === 'CanceledError' ||
      error?.code === 'ERR_CANCELED' ||
      error?.response?.data?.code === 'OPERATION_CANCELLED';

    const message = isCancelled
      ? error?.response?.data?.message || 'Process terminated by user.'
      : error?.response?.data?.message ||
        error?.message ||
        'An unexpected network error occurred.';

    const wrapped = new Error(message);
    wrapped.code = isCancelled
      ? 'OPERATION_CANCELLED'
      : error?.response?.data?.code || error?.code;
    wrapped.statusCode = error?.response?.status || (isCancelled ? 499 : undefined);
    wrapped.isCancelled = isCancelled;
    return Promise.reject(wrapped);
  }
);

export async function cancelServerOperation(operationId, reason = 'Process terminated by user.') {
  if (!operationId) return null;
  const response = await api.post(
    `/operations/${encodeURIComponent(operationId)}/cancel`,
    { reason },
    { timeout: 10000, skipOperationContext: true }
  );
  return response.data;
}

export function isCancelledError(error) {
  return Boolean(
    error?.isCancelled ||
      error?.code === 'OPERATION_CANCELLED' ||
      error?.code === 'ERR_CANCELED' ||
      error?.name === 'AbortError' ||
      error?.name === 'CanceledError'
  );
}

export { API_BASE_URL };
export default api;
