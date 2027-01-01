import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, render, screen, waitFor, fireEvent, within } from '@testing-library/react';
import { BrowserRouter } from 'react-router-dom';
import { DashboardPage } from '../pages/DashboardPage';
import { workflowsApi } from '../api/workflows';

vi.mock('../context/AuthContext', () => ({
  useAuth: () => ({
    user: { id: 1, email: 'alex@example.com', is_active: true, created_at: '2026-01-01' },
    isAuthenticated: true,
  }),
}));

vi.mock('../api/workflows', () => ({
  workflowsApi: {
    daily: vi.fn(),
    summary: vi.fn(),
  },
}));

describe('DashboardPage Component', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(workflowsApi.daily).mockResolvedValue({ items: [], unavailable: 0 });
  });

  it('links today and overdue tasks across projects independently of the workflow page', async () => {
    vi.mocked(workflowsApi.summary).mockResolvedValue({ total: 0, items: [] });
    const item = { task_id: 1, title: 'Proofread', workflow_id: 12, workflow_title: 'Report',
      due: '2026-01-05', overdue: false, paused: false };
    vi.mocked(workflowsApi.daily).mockResolvedValueOnce({ items: [item,
      { ...item, task_id: 2, workflow_id: 57, title: 'Book room', overdue: true }], unavailable: 0 });
    render(<BrowserRouter><DashboardPage /></BrowserRouter>);
    expect(await screen.findByText('Today · 1')).toBeInTheDocument();
    expect(screen.getByText('Overdue · 1')).toBeInTheDocument();
    expect(screen.getByText('Book room').closest('a')).toHaveAttribute('href', '/workflows/57');
    expect(screen.getByText('Proofread').closest('a')).toHaveAttribute('href', '/workflows/12');
  });

  it('updates at local midnight and on returning from sleep without duplicate requests', async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date(2027, 0, 1, 23, 59, 59));
      vi.mocked(workflowsApi.summary).mockResolvedValue({ total: 0, items: [] });
      const page = render(<BrowserRouter><DashboardPage /></BrowserRouter>);
      await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
      vi.setSystemTime(new Date(2027, 0, 4, 9));
      await act(async () => { fireEvent.focus(window); });
      await act(async () => { fireEvent(document, new Event('visibilitychange')); });
      page.unmount();
      await vi.advanceTimersByTimeAsync(86400000);
      expect(vi.mocked(workflowsApi.daily).mock.calls.map(([day]) => day))
        .toEqual(['2027-01-01', '2027-01-02', '2027-01-04']);
    } finally {
      vi.useRealTimers();
    }
  });

  it('renders loading indicator initially', () => {
    vi.mocked(workflowsApi.summary).mockReturnValue(new Promise(() => {})); // Never resolves
    render(
      <BrowserRouter>
        <DashboardPage />
      </BrowserRouter>
    );

    expect(screen.getByText(/loading your workflows/i)).toBeInTheDocument();
  });

  it('renders meaningful empty state when user has no workflows', async () => {
    vi.mocked(workflowsApi.summary).mockResolvedValue({ total: 0, items: [] });

    render(
      <BrowserRouter>
        <DashboardPage />
      </BrowserRouter>
    );

    await waitFor(() => {
      expect(screen.getByText(/no workflows yet/i)).toBeInTheDocument();
    });

    expect(screen.getByRole('button', { name: /create your first workflow/i })).toBeInTheDocument();
  });

  it('renders workflow cards with calculated progress from actual tasks', async () => {
    vi.mocked(workflowsApi.summary).mockResolvedValueOnce({ total: 51, items: [
      {
        id: 101, task_count: 2, completed_task_count: 1,
        user_id: 1,
        title: 'Mobile App Launch',
        description: 'Launch iOS and Android versions',
        status: 'draft',
        created_at: '2026-10-20T10:00:00Z',
      },
    ] }).mockResolvedValueOnce({ total: 51, items: [{
      id: 102, title: 'Page two', task_count: 0, completed_task_count: 0,
      description: null, status: 'draft', created_at: '2026-10-20T10:00:00Z',
    }] });

    render(
      <BrowserRouter>
        <DashboardPage />
      </BrowserRouter>
    );

    await waitFor(() => {
      expect(screen.getByText('Mobile App Launch')).toBeInTheDocument();
    });

    expect(screen.getByText(/1 \/ 2 tasks \(50%\)/i)).toBeInTheDocument();
    const link = screen.getByRole('link', { name: 'Mobile App Launch' });
    expect(link).toHaveAttribute('href', '/workflows/101');
    const opener = screen.getByTitle('Delete workflow');
    opener.focus();
    fireEvent.click(opener);
    const dialog = screen.getByRole('dialog', { name: 'Delete Workflow' });
    expect(dialog).toHaveFocus();
    fireEvent.keyDown(dialog, { key: 'Tab', shiftKey: true });
    expect(within(dialog).getByRole('button', { name: 'Delete Workflow' })).toHaveFocus();
    fireEvent.keyDown(document.activeElement!, { key: 'Tab' });
    expect(within(dialog).getByLabelText('Close modal')).toHaveFocus();
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    expect(opener).toHaveFocus();
    expect(screen.getByText('51 workflows total')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    expect(await screen.findByRole('link', { name: 'Page two' })).toBeInTheDocument();
    expect(workflowsApi.summary).toHaveBeenLastCalledWith(50, 50, expect.any(AbortSignal));
    expect(screen.getByRole('button', { name: 'Next' })).toBeDisabled();
  });
});
