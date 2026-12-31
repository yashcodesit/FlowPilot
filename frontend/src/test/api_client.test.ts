import { warmAuthService } from '../api/auth';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  apiClient,
  setAuthToken,
  getAuthToken,
  registerUnauthorizedHandler,
  formatApiError,
} from '../api/client';

describe('Centralized API Client and Error Classification', () => {
  beforeEach(() => {
    setAuthToken(null);
    sessionStorage.clear();
  });

  it('starts a single health request while the user fills in the sign-in form', () => {
    const get = vi.spyOn(apiClient, 'get').mockResolvedValue({});
    try {
      warmAuthService();
      warmAuthService();
      expect(get).toHaveBeenCalledTimes(1);
      expect(get).toHaveBeenCalledWith('/health', { timeout: 90_000 });
    } finally {
      get.mockRestore();
    }
  });

  it('stores and retrieves authentication tokens', () => {
    expect(getAuthToken()).toBeNull();
    setAuthToken('test-jwt-token-123');
    expect(getAuthToken()).toBe('test-jwt-token-123');
    setAuthToken(null);
    expect(getAuthToken()).toBeNull();
  });

  it('keeps a newer session when an earlier request returns 401', async () => {
    setAuthToken('new-session');
    const reject = (apiClient.interceptors.response as any).handlers[0].rejected;
    await expect(reject({ config: { headers: { Authorization: 'Bearer previous' } },
      response: { status: 401 } })).rejects.toThrow();
    expect(getAuthToken()).toBe('new-session');
  });

  it('triggers registered unauthorized callback when receiving 401', async () => {
    const onUnauthorized = vi.fn();
    registerUnauthorizedHandler(onUnauthorized);

    const mockError = {
      response: {
        status: 401,
        data: { detail: 'Token has expired.' },
        headers: {},
      },
    };

    setAuthToken('expired-token');

    try {
      const errorInterceptor = (apiClient.interceptors.response as any).handlers[0].rejected;
      await errorInterceptor(mockError);
    } catch (err: any) {
      expect(err.message).toBe('Token has expired.');
    }

    expect(onUnauthorized).toHaveBeenCalled();
    expect(getAuthToken()).toBeNull();
  });

  describe('Error Classification Matrix', () => {
    it('classifies unreachable backend as "Cannot connect to FlowPilot backend."', () => {
      const mockNetworkError: any = {
        request: {},
        code: 'ERR_NETWORK',
        config: { url: '/workflows' },
      };

      const message = formatApiError(mockNetworkError);
      expect(message).toBe('Cannot connect to FlowPilot backend.');
    });

    it('classifies client-side timeout on AI generation as "AI provider took too long to respond. Please retry."', () => {
      const mockTimeoutError: any = {
        code: 'ECONNABORTED',
        message: 'timeout of 90000ms exceeded',
        request: {},
        config: { url: '/workflows/generate' },
      };

      const message = formatApiError(mockTimeoutError);
      expect(message).toBe('AI provider took too long to respond. Please retry.');
    });

    it('classifies generic client-side timeout as "Request timed out. Please try again."', () => {
      const mockTimeoutError: any = {
        code: 'ECONNABORTED',
        message: 'timeout of 30000ms exceeded',
        request: {},
        config: { url: '/workflows' },
      };

      const message = formatApiError(mockTimeoutError);
      expect(message).toBe('Request timed out. Please try again.');
    });

    it('classifies HTTP 504 Gateway Timeout as "AI provider took too long to respond. Please retry."', () => {
      const mock504Error: any = {
        response: {
          status: 504,
          data: { detail: 'AI service request timed out.' },
          headers: {},
        },
        config: { url: '/workflows/generate' },
      };

      const message = formatApiError(mock504Error);
      expect(message).toBe('AI provider took too long to respond. Please retry.');
    });

    it('classifies HTTP 502 timeout detail as "AI provider took too long to respond. Please retry."', () => {
      const mock502TimeoutError: any = {
        response: {
          status: 502,
          data: { detail: 'AI service timed out after 3 retries.' },
          headers: {},
        },
        config: { url: '/workflows/generate' },
      };

      const message = formatApiError(mock502TimeoutError);
      expect(message).toBe('AI provider took too long to respond. Please retry.');
    });

    it('classifies AI provider authentication failure safely without leaking credentials', () => {
      const mockAuthError: any = {
        response: {
          status: 502,
          data: { detail: 'AI service authentication failed.' },
          headers: {},
        },
        config: { url: '/workflows/generate' },
      };

      const message = formatApiError(mockAuthError);
      expect(message).toBe(
        'AI service authentication failed. Please verify provider credentials with the administrator.'
      );
      expect(message).not.toContain('API_KEY');
      expect(message).not.toContain('nvapi');
    });

    it('classifies rate limit errors with retry-after header and fallback', () => {
      const mockRateLimitWithHeader: any = {
        response: {
          status: 429,
          data: { detail: 'Rate limit exceeded' },
          headers: { 'retry-after': '30' },
        },
        config: { url: '/workflows/generate' },
      };

      const messageWithHeader = formatApiError(mockRateLimitWithHeader);
      expect(messageWithHeader).toBe('Rate limit exceeded. Please wait 30 seconds before trying again.');

      const mockRateLimitNoHeader: any = {
        response: {
          status: 429,
          data: { detail: 'Rate limit reached' },
          headers: {},
        },
        config: { url: '/workflows/generate' },
      };

      const messageNoHeader = formatApiError(mockRateLimitNoHeader);
      expect(messageNoHeader).toBe('AI service rate limit exceeded. Please wait a moment and try again.');
    });

    it('classifies invalid AI response and parsing failures as "AI returned an invalid workflow. Please retry."', () => {
      const mockParsingError: any = {
        response: {
          status: 502,
          data: { detail: 'Failed to parse structured workflow proposal from AI provider.' },
          headers: {},
        },
        config: { url: '/workflows/generate' },
      };

      const message = formatApiError(mockParsingError);
      expect(message).toBe('AI returned an invalid workflow. Please retry.');

      const mockValidation422Error: any = {
        response: {
          status: 422,
          data: { detail: 'Proposal validation failed: cyclic dependency detected.' },
          headers: {},
        },
        config: { url: '/workflows/generate' },
      };

      const message422 = formatApiError(mockValidation422Error);
      expect(message422).toBe('AI returned an invalid workflow. Please retry.');
    });

    it('classifies generic 500 server errors with a meaningful safe message', () => {
      const mock500Error: any = {
        response: {
          status: 500,
          data: { detail: 'Internal database trace error in thread 12' },
          headers: {},
        },
        config: { url: '/workflows' },
      };

      const message = formatApiError(mock500Error);
      expect(message).toBe('An unexpected server error occurred. Please try again.');
      expect(message).not.toContain('trace error');
    });

    it('classifies unconfigured AI service on HTTP 503', () => {
      const mock503Error: any = {
        response: {
          status: 503,
          data: { detail: 'AI workflow generation is not configured. Missing NVIDIA_API_KEY.' },
          headers: {},
        },
        config: { url: '/workflows/generate' },
      };

      const message = formatApiError(mock503Error);
      expect(message).toBe('AI workflow generation is not configured. Missing NVIDIA_API_KEY.');
    });

    it('handles HTTP 413 Payload Too Large with clear explanation', () => {
      const mock413Error: any = {
        response: {
          status: 413,
          data: { detail: 'Request body too large.' },
          headers: {},
        },
      };

      const message = formatApiError(mock413Error);
      expect(message).toContain('maximum allowed size (1 MB)');
    });
  });
});
