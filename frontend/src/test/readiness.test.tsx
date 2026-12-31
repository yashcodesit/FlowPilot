import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import App from '../App';
import { authApi } from '../api/auth';
import { getAuthToken, setAuthToken } from '../api/client';
import { schedulingApi } from '../api/scheduling';
import { SlowNotice } from '../components/common/SlowNotice';
import { DependencyGraph } from '../components/workflow/DependencyGraph';
import { ProtectedRoute } from '../components/layout/ProtectedRoute';
import { AuthProvider } from '../context/AuthContext';

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  setAuthToken(null);
  history.replaceState(null, '', '/');
});

it('requests recovery and returns a generic response', async () => {
  const request = vi.spyOn(authApi, 'requestReset').mockResolvedValue();
  history.replaceState(null, '', '/login');
  render(<App />);
  fireEvent.click(screen.getByText('Forgot password?'));
  fireEvent.change(screen.getByLabelText('Email address'), { target: { value: 'case@example.com' } });
  fireEvent.click(screen.getByText('Send reset link'));
  expect(await screen.findByText(/If this email belongs/)).toBeInTheDocument();
  expect(request).toHaveBeenCalledOnce();
});

it('removes the fragment, checks confirmation, and returns to sign in', async () => {
  const reset = vi.spyOn(authApi, 'resetPassword').mockResolvedValue();
  history.replaceState(null, '', '/reset-password#' + 'x'.repeat(43));
  render(<App />);
  expect(location.hash).toBe('');
  const change = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
  change('New password', 'example-value');
  change('Confirm password', 'other-value');
  fireEvent.click(screen.getByText('Change password'));
  expect(screen.getByRole('alert')).toHaveTextContent('do not match');
  expect(reset).not.toHaveBeenCalled();
  change('Confirm password', 'example-value');
  fireEvent.click(screen.getByText('Change password'));
  expect(await screen.findByText(/Password changed/)).toBeInTheDocument();
  expect(reset).toHaveBeenCalledOnce();
});

it('retains sessions during a transient outage and allows a retry', async () => {
  setAuthToken('test-session');
  vi.spyOn(authApi, 'getMe').mockRejectedValueOnce(Error('Network'))
    .mockResolvedValueOnce({ id: 1, email: 'user@example.com', is_active: true, created_at: '' });
  render(<MemoryRouter><AuthProvider><ProtectedRoute>Project list</ProtectedRoute></AuthProvider></MemoryRouter>);
  const retry = await screen.findByText('Retry');
  expect(getAuthToken()).toBeTruthy();
  fireEvent.click(retry);
  expect(await screen.findByText('Project list')).toBeInTheDocument();
});

it('shows a delayed server message', () => {
  vi.useFakeTimers();
  render(<SlowNotice />);
  expect(screen.queryByRole('status')).toBeNull();
  act(() => vi.advanceTimersByTime(5001));
  expect(screen.getByRole('status')).toHaveTextContent('wake up');
});

it('opens graph tasks with the keyboard', () => {
  const edit = vi.fn();
  render(<DependencyGraph onSelectNode={edit} nodes={[{ id: 1, label: 'Publish', priority: 'medium', dependencies: [] }]} />);
  fireEvent.keyDown(screen.getByRole('button', { name: 'Edit Publish' }), { key: 'Enter' });
  expect(edit).toHaveBeenCalledWith(1);
});

it('allows guests to retry and edit an unsaved sample', async () => {
  const sample = vi.spyOn(schedulingApi, 'sample').mockRejectedValueOnce(Error('Network'))
    .mockImplementation(async proposal => ({ proposal, schedule_settings: proposal.schedule_settings,
      schedule: [], total_duration_hours: 0, deadline_warning: null, is_persisted: false, planning_assumptions: [] }));
  history.replaceState(null, '', '/sample');
  render(<App />);
  fireEvent.click(await screen.findByText('Retry', {}, { timeout: 4000 }));
  fireEvent.click(await screen.findByText('Design page'));
  fireEvent.change(screen.getByLabelText('Estimated hours'), { target: { value: '5' } });
  fireEvent.click(screen.getByText('Save task'));
  expect(await screen.findByText('5h estimate')).toBeInTheDocument();
  expect(sample).toHaveBeenCalledTimes(3);
  expect(location.pathname).toBe('/sample');
});

it('makes privacy information public', () => {
  history.replaceState(null, '', '/privacy');
  render(<App />);
  expect(screen.getByRole('heading', { name: 'Deleting your data' })).toBeInTheDocument();
});
