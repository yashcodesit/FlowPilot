import { apiClient } from './client';
import { TokenResponse, User, UserLoginRequest, UserRegisterRequest } from '../types/auth';

export const authApi = {
  login: async (credentials: UserLoginRequest): Promise<TokenResponse> => {
    const response = await apiClient.post<TokenResponse>('/auth/login', credentials);
    return response.data;
  },

  register: async (userData: UserRegisterRequest): Promise<User> => {
    const response = await apiClient.post<User>('/auth/register', userData);
    return response.data;
  },

  getMe: async (): Promise<User> => {
    const response = await apiClient.get<User>('/auth/me');
    return response.data;
  },
};
