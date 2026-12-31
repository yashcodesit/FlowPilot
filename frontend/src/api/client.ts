import axios, { AxiosError, InternalAxiosRequestConfig } from 'axios';

// Resolve API base URL from Vite environment variables (fallback to local backend port 8000)
const API_BASE_URL = (import.meta.env.VITE_API_BASE_URL || 'http://127.0.0.1:8000').replace(/\/+$/, '');

// In-memory token storage (with sessionStorage backup for page refreshes)
// Security Note: Storing tokens in sessionStorage is susceptible to XSS if malicious scripts execute.
// In high-security production environments, HttpOnly same-site cookies are recommended.
// Here we support the backend's Bearer token contract while minimizing token exposure.
let inMemoryToken: string | null = sessionStorage.getItem('flowpilot_token');

type UnauthorizedHandler = () => void;
let onUnauthorizedCallback: UnauthorizedHandler | null = null;

export const setAuthToken = (token: string | null): void => {
  inMemoryToken = token;
  if (token) {
    sessionStorage.setItem('flowpilot_token', token);
  } else {
    sessionStorage.removeItem('flowpilot_token');
  }
};

export const getAuthToken = (): string | null => {
  return inMemoryToken;
};

export const registerUnauthorizedHandler = (handler: UnauthorizedHandler): void => {
  onUnauthorizedCallback = handler;
};

export const apiClient = axios.create({
  baseURL: API_BASE_URL,
  headers: {
    'Content-Type': 'application/json',
  },
  timeout: 90_000,
});

// Request interceptor to attach JWT Bearer token
apiClient.interceptors.request.use(
  (config: InternalAxiosRequestConfig) => {
    const token = getAuthToken();
    if (token && config.headers) {
      config.headers.Authorization = `Bearer ${token}`;
    }
    return config;
  },
  (error) => Promise.reject(error)
);

// Centralized API Error Classification Function
export function formatApiError(
  error: AxiosError<{ detail?: string | Array<{ msg: string; loc?: string[] }> }>
): string {
  const isGeneration = error.config?.url?.includes('/workflows/generate') ?? false;

  // 1. Check for request timeout (client-side timeout)
  const isTimeout =
    error.code === 'ECONNABORTED' ||
    error.code === 'ETIMEDOUT' ||
    (typeof error.message === 'string' && error.message.toLowerCase().includes('timeout'));

  if (isTimeout && !error.response) {
    if (isGeneration) {
      return 'AI provider took too long to respond. Please retry.';
    }
    return 'Request timed out. Please try again.';
  }

  // 2. Check for backend connection failure (backend unreachable)
  if (!error.response) {
    if (error.request || error.code === 'ERR_NETWORK') {
      return 'Cannot connect to FlowPilot backend.';
    }
    return error.message || 'Network request failed.';
  }

  // 3. HTTP Response Received from Backend
  const status = error.response.status;
  const data = error.response.data;

  // Extract raw detail string if present
  let rawDetail = '';
  if (data && typeof data === 'object') {
    if (typeof data.detail === 'string') {
      rawDetail = data.detail;
    } else if (Array.isArray(data.detail)) {
      rawDetail = data.detail.map((err) => err.msg).join('; ');
    }
  }
  const lowerDetail = rawDetail.toLowerCase();

  // Rate Limiting (HTTP 429)
  if (status === 429) {
    const retryAfter = error.response.headers?.['retry-after'];
    if (retryAfter) {
      return `Rate limit exceeded. Please wait ${retryAfter} seconds before trying again.`;
    }
    if (isGeneration || lowerDetail.includes('ai') || lowerDetail.includes('service')) {
      return 'AI service rate limit exceeded. Please wait a moment and try again.';
    }
    return 'Rate limit exceeded. Please wait a moment before trying again.';
  }

  // Gateway Timeout (HTTP 504)
  if (status === 504) {
    return 'AI provider took too long to respond. Please retry.';
  }

  // Bad Gateway (HTTP 502)
  if (status === 502) {
    if (lowerDetail.includes('timed out') || lowerDetail.includes('timeout')) {
      return 'AI provider took too long to respond. Please retry.';
    }
    if (
      lowerDetail.includes('auth') ||
      lowerDetail.includes('credential') ||
      lowerDetail.includes('unauthorized') ||
      lowerDetail.includes('api key')
    ) {
      return 'AI service authentication failed. Please verify provider credentials with the administrator.';
    }
    if (
      lowerDetail.includes('parse') ||
      lowerDetail.includes('validat') ||
      lowerDetail.includes('structure') ||
      lowerDetail.includes('unreadable') ||
      lowerDetail.includes('empty response')
    ) {
      return 'AI returned an invalid workflow. Please retry.';
    }
    if (lowerDetail.includes('rate limit')) {
      return 'AI service rate limit exceeded. Please wait a moment and try again.';
    }
    if (isGeneration) {
      return 'AI service provider encountered an error. Please retry.';
    }
    return 'Bad gateway: upstream service encountered an error.';
  }

  // Service Unavailable (HTTP 503)
  if (status === 503) {
    if (
      lowerDetail.includes('not configured') ||
      lowerDetail.includes('missing') ||
      lowerDetail.includes('nvidia_api_key')
    ) {
      return 'AI workflow generation is not configured. Missing NVIDIA_API_KEY.';
    }
    return 'FlowPilot service is currently unavailable. Please try again later.';
  }

  // Unprocessable Entity (HTTP 422)
  if (status === 422) {
    if (isGeneration) {
      if (
        lowerDetail.includes('proposal') ||
        lowerDetail.includes('task') ||
        lowerDetail.includes('cycle') ||
        lowerDetail.includes('depend') ||
        lowerDetail.includes('scheduling')
      ) {
        return 'AI returned an invalid workflow. Please retry.';
      }
    }
    return rawDetail || 'Validation error. Please verify your input.';
  }

  // Payload Too Large (HTTP 413)
  if (status === 413) {
    return 'Request payload exceeds the maximum allowed size (1 MB). Please reduce request content.';
  }

  // Unauthorized (HTTP 401)
  if (status === 401) {
    return rawDetail || 'Your session has expired. Please log in again.';
  }

  // Forbidden (HTTP 403)
  if (status === 403) {
    return rawDetail || 'You do not have permission to perform this action.';
  }

  // Not Found (HTTP 404)
  if (status === 404) {
    return rawDetail || 'Requested resource not found.';
  }

  // Internal Server Error (HTTP 500 or any unhandled 5xx)
  if (status >= 500) {
    return 'An unexpected server error occurred. Please try again.';
  }

  // Default fallback
  return rawDetail || 'An unexpected error occurred.';
}

// Response interceptor to handle errors, rate limiting, and 401s
apiClient.interceptors.response.use(
  (response) => response,
  (error: AxiosError<{ detail?: string | Array<{ msg: string }> }>) => {
    // Handle 401 Unauthorized (invalid or expired token)
    const credentials = error.config?.headers?.Authorization;
    if (error.response?.status === 401 && error.config?.url !== '/auth/login' &&
        (!credentials || credentials === 'Bearer ' + getAuthToken())) {
      setAuthToken(null);
      if (onUnauthorizedCallback) {
        onUnauthorizedCallback();
      }
    }

    const message = formatApiError(error);
    return Promise.reject(new Error(message));
  }
);
