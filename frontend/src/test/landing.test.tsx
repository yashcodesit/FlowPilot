import { afterEach, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import App from '../App';

const auth = vi.hoisted(() => ({ isAuthenticated: false, isLoading: false, user: null }));
vi.mock('../context/AuthContext', () => ({
  AuthProvider: ({ children }: { children: ReactNode }) => children,
  useAuth: () => auth,
}));

afterEach(() => {
  auth.isAuthenticated = false;
  window.history.replaceState(null, '', '/');
});

it('opens the public home with registration and login links', () => {
  render(<App />);
  expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('clear next steps');
  expect(screen.getByRole('link', { name: 'Create a workflow' })).toHaveAttribute('href', '/register');
  expect(screen.getByRole('link', { name: 'Log in' })).toHaveAttribute('href', '/login');
  expect(window.location.pathname).toBe('/');
});

it('offers signed-in visitors their dashboard from the same public home', () => {
  auth.isAuthenticated = true;
  render(<App />);
  expect(screen.getByRole('link', { name: 'Open dashboard' })).toHaveAttribute('href', '/dashboard');
  expect(window.location.pathname).toBe('/');
});

it('still requires login for a direct dashboard visit', () => {
  window.history.replaceState(null, '', '/dashboard');
  render(<App />);
  expect(window.location.pathname).toBe('/login');
});

it.each(['/', '/login', '/register'])('includes the shared footer at %s', (path) => {
  window.history.replaceState(null, '', path);
  render(<App />);
  expect(screen.getByRole('contentinfo')).toContainElement(screen.getByRole('navigation', { name: 'Footer' }));
  expect(screen.getByRole('link', { name: 'Product guide' })).toHaveAttribute('href', '/#how-it-works');
});
