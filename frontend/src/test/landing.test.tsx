import { afterEach, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import App from '../App';

const auth = vi.hoisted(() => ({ isAuthenticated: false, isLoading: false, user: null, token: '' }));
vi.mock('../pages/DashboardPage', () => ({ DashboardPage: () => <h1>My projects</h1> }));
vi.mock('../context/AuthContext', () => ({
  AuthProvider: ({ children }: { children: ReactNode }) => children,
  useAuth: () => auth,
}));

afterEach(() => {
  auth.isAuthenticated = false;
  auth.isLoading = false;
  auth.token = '';
  window.history.replaceState(null, '', '/');
});

it('opens the public home with registration and login links', () => {
  render(<App />);
  expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('clear next steps');
  expect(screen.getByRole('link', { name: 'Create a workflow' })).toHaveAttribute('href', '/register');
  expect(screen.getByRole('link', { name: 'Log in' })).toHaveAttribute('href', '/login');
  expect(window.location.pathname).toBe('/');
});

it('restores the dashboard without showing the landing page during session checks', async () => {
  auth.token = 'fixture';
  auth.isLoading = true;
  const view = render(<App />);
  expect(screen.queryByText(/clear next steps/i)).toBeNull();
  expect(window.location.pathname).toBe('/dashboard');
  auth.isLoading = false;
  auth.isAuthenticated = true;
  view.rerender(<App />);
  expect(await screen.findByText('My projects')).toBeInTheDocument();
});

it.each(['/', '/privacy', '/dashboard'])('keeps signed-in home navigation on the dashboard from %s', async path => {
  window.history.replaceState(null, '', path);
  auth.isAuthenticated = true;
  render(<App />);
  if (path === '/') expect(window.location.pathname).toBe('/dashboard');
  for (const name of ['FlowPilot', 'FlowPilot dashboard']) {
    const brand = screen.getByRole('link', { name });
    expect(brand).toHaveAttribute('href', '/dashboard');
    fireEvent.click(brand);
    expect(await screen.findByText('My projects')).toBeInTheDocument();
    expect(window.location.pathname).toBe('/dashboard');
  }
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
