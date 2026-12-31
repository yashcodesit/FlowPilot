import { apiClient } from './client';
import { TokenResponse, User, UserLoginRequest, UserRegisterRequest } from '../types/auth';

// An idle free web service can take about a minute to start.
const authRequest = { timeout: 90_000 };
let lastWarmup = -Infinity;

export function warmAuthService() {
  const now = performance.now();
  if (now - lastWarmup < 60_000) return;
  lastWarmup = now;
  void apiClient.get('/health', authRequest).catch(() => {});
}

export const authApi = {
  async requestReset(email: string) {
    await apiClient.post('/auth/forgot-password', { email }, authRequest);
  },
  async resetPassword(token: string, password: string) {
    await apiClient.post('/auth/reset-password', { token, password }, authRequest);
  },
  login: async (credentials: UserLoginRequest): Promise<TokenResponse> => {
    const response = await apiClient.post<TokenResponse>('/auth/login', credentials, authRequest);
    return response.data;
  },

  register: async (userData: UserRegisterRequest): Promise<User> => {
    const response = await apiClient.post<User>('/auth/register', userData, authRequest);
    return response.data;
  },

  async deleteAccount(password: string): Promise<void> {
    await apiClient.delete('/auth/me', { data: { password }, ...authRequest });
  },

  getMe: async (): Promise<User> => {
    const response = await apiClient.get<User>('/auth/me', authRequest);
    return response.data;
  },
};
