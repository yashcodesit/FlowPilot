import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { BrowserRouter, MemoryRouter, Route, Routes } from 'react-router-dom';
import { LoginPage } from '../pages/LoginPage';
import { RegisterPage } from '../pages/RegisterPage';
import { ProtectedRoute } from '../components/layout/ProtectedRoute';
import { AuthProvider, useAuth } from '../context/AuthContext';
import { setAuthToken } from '../api/client';
import { authApi } from '../api/auth';

vi.mock('../api/auth', () => ({
  warmAuthService: vi.fn(),
  authApi: {
    login: vi.fn(),
    register: vi.fn(),
    getMe: vi.fn(),
  },
}));

describe('Auth Pages and Flow', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setAuthToken(null);
  });

  it('opens the dashboard using the profile returned by login', async () => {
    const user = { id: 1, email: 'user@example.com', is_active: true, created_at: '2026-01-01' };
    vi.mocked(authApi.login).mockResolvedValueOnce({ access_token: 'test-session', token_type: 'bearer', user });
    const Profile = () => <p>{useAuth().user?.email}</p>;
    render(<MemoryRouter initialEntries={['/login']}><AuthProvider><Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route path="/dashboard" element={<Profile />} />
    </Routes></AuthProvider></MemoryRouter>);
    fireEvent.change(screen.getByLabelText(/email address/i), { target: { value: user.email } });
    fireEvent.change(screen.getByLabelText(/password/i), { target: { value: 'test-password' } });
    fireEvent.click(screen.getByRole('button', { name: /sign in/i }));
    expect(await screen.findByText(user.email)).toBeInTheDocument();
    expect(authApi.getMe).not.toHaveBeenCalled();
  });

  it('renders login form and requires email and password', async () => {
    render(
      <BrowserRouter>
        <AuthProvider>
          <LoginPage />
        </AuthProvider>
      </BrowserRouter>
    );

    expect(screen.getByRole('heading', { name: /welcome to flowpilot/i })).toBeInTheDocument();
    expect(screen.getByLabelText(/email address/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/password/i)).toBeInTheDocument();

    const submitBtn = screen.getByRole('button', { name: /sign in/i });
    fireEvent.click(submitBtn);

    // Form prevents submission without values
    expect(authApi.login).not.toHaveBeenCalled();
  });

  it('validates registration password length and matching confirmation', async () => {
    render(
      <BrowserRouter>
        <AuthProvider>
          <RegisterPage />
        </AuthProvider>
      </BrowserRouter>
    );

    fireEvent.change(screen.getByLabelText(/email address/i), {
      target: { value: 'user@example.com' },
    });
    fireEvent.change(screen.getByLabelText(/^password/i), {
      target: { value: 'short' },
    });
    fireEvent.change(screen.getByLabelText(/confirm password/i), {
      target: { value: 'short' },
    });

    fireEvent.click(screen.getByRole('button', { name: /create account/i }));

    expect(await screen.findByRole('alert')).toHaveTextContent(/at least 8 characters/i);
    expect(authApi.register).not.toHaveBeenCalled();

    // Test mismatched passwords
    fireEvent.change(screen.getByLabelText(/^password/i), {
      target: { value: 'Password123!' },
    });
    fireEvent.change(screen.getByLabelText(/confirm password/i), {
      target: { value: 'Mismatch123!' },
    });

    fireEvent.click(screen.getByRole('button', { name: /create account/i }));

    expect(await screen.findByText(/passwords do not match/i)).toBeInTheDocument();
    expect(authApi.register).not.toHaveBeenCalled();
  });

  it('redirects unauthenticated users in ProtectedRoute to login', async () => {
    // Component to test protected route behavior
    const ProtectedContent = () => <div>Secret Dashboard Content</div>;

    render(
      <MemoryRouter initialEntries={['/dashboard']}>
        <AuthProvider>
          <Routes>
            <Route path="/login" element={<div>Login Page Redirect Target</div>} />
            <Route
              path="/dashboard"
              element={
                <ProtectedRoute>
                  <ProtectedContent />
                </ProtectedRoute>
              }
            />
          </Routes>
        </AuthProvider>
      </MemoryRouter>
    );

    // Unauthenticated user should be redirected to Login
    await waitFor(() => {
      expect(screen.getByText(/login page redirect target/i)).toBeInTheDocument();
    });
    expect(screen.queryByText(/secret dashboard content/i)).not.toBeInTheDocument();
  });
});
