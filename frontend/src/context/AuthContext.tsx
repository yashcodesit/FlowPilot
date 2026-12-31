import React, { createContext, useContext, useEffect, useState, useCallback } from 'react';
import { User, UserLoginRequest, UserRegisterRequest } from '../types/auth';
import { authApi } from '../api/auth';
import { getAuthToken, registerUnauthorizedHandler, setAuthToken } from '../api/client';

interface AuthContextType {
  user: User | null;
  token: string | null;
  isAuthenticated: boolean;
  isLoading: boolean;
  sessionError?: boolean;
  login: (credentials: UserLoginRequest) => Promise<void>;
  register: (userData: UserRegisterRequest) => Promise<void>;
  logout: () => void;
  refreshUser: () => Promise<void>;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<User | null>(null);
  const [token, setTokenState] = useState<string | null>(getAuthToken());
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [sessionError, setSessionError] = useState(false);

  const logout = useCallback(() => {
    setSessionError(false);
    setAuthToken(null);
    setTokenState(null);
    setUser(null);
  }, []);

  const refreshUser = useCallback(async () => {
    const currentToken = getAuthToken();
    if (!currentToken) {
      setUser(null);
      setIsLoading(false);
      return;
    }

    setIsLoading(true);
    setSessionError(false);
    try {
      const currentUser = await authApi.getMe();
      if (currentToken === getAuthToken()) setUser(currentUser);
    } catch {
      // The API interceptor clears rejected sessions. Keep the token on network errors.
      if (currentToken === getAuthToken()) setSessionError(true);
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    // Register 401 handler with the centralized API client
    registerUnauthorizedHandler(() => {
      logout();
    });

    refreshUser();
  }, [logout, refreshUser]);

  const login = async (credentials: UserLoginRequest) => {
    const tokenResp = await authApi.login(credentials);
    setSessionError(false);
    setAuthToken(tokenResp.access_token);
    setTokenState(tokenResp.access_token);

    // Support the previous API response during rolling deployments.
    const profile = tokenResp.user ?? await authApi.getMe();
    setUser(profile);
  };

  const register = async (userData: UserRegisterRequest) => {
    await authApi.register(userData);
    // Automatically log in after registration
    await login({ email: userData.email, password: userData.password });
  };

  const value: AuthContextType = {
    user,
    token,
    isAuthenticated: !!token && !!user,
    isLoading,
    sessionError,
    login,
    register,
    logout,
    refreshUser,
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
};

export const useAuth = (): AuthContextType => {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
};
