import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { BrowserRouter } from 'react-router-dom';
import { DashboardPage } from '../pages/DashboardPage';
import { workflowsApi } from '../api/workflows';
import { tasksApi } from '../api/tasks';

vi.mock('../context/AuthContext', () => ({
  useAuth: () => ({
    user: { id: 1, email: 'alex@example.com', is_active: true, created_at: '2026-01-01' },
    isAuthenticated: true,
  }),
}));

vi.mock('../api/workflows', () => ({
  workflowsApi: {
    list: vi.fn(),
  },
}));

vi.mock('../api/tasks', () => ({
  tasksApi: {
    listByWorkflow: vi.fn(),
  },
}));

describe('DashboardPage Component', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders loading indicator initially', () => {
    vi.mocked(workflowsApi.list).mockReturnValue(new Promise(() => {})); // Never resolves
    render(
      <BrowserRouter>
        <DashboardPage />
      </BrowserRouter>
    );

    expect(screen.getByText(/loading your workflows/i)).toBeInTheDocument();
  });

  it('renders meaningful empty state when user has no workflows', async () => {
    vi.mocked(workflowsApi.list).mockResolvedValue([]);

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
    vi.mocked(workflowsApi.list).mockResolvedValue([
      {
        id: 101,
        user_id: 1,
        title: 'Mobile App Launch',
        description: 'Launch iOS and Android versions',
        status: 'draft',
        created_at: '2026-10-20T10:00:00Z',
      },
    ]);

    vi.mocked(tasksApi.listByWorkflow).mockResolvedValue([
      {
        id: 1,
        workflow_id: 101,
        title: 'Task 1',
        description: null,
        status: 'completed',
        priority: 'high',
        estimated_hours: 4,
        due_at: null,
        created_at: '2026-10-20T10:00:00Z',
      },
      {
        id: 2,
        workflow_id: 101,
        title: 'Task 2',
        description: null,
        status: 'pending',
        priority: 'medium',
        estimated_hours: 4,
        due_at: null,
        created_at: '2026-10-20T10:00:00Z',
      },
    ]);

    render(
      <BrowserRouter>
        <DashboardPage />
      </BrowserRouter>
    );

    await waitFor(() => {
      expect(screen.getByText('Mobile App Launch')).toBeInTheDocument();
    });

    expect(screen.getByText(/1 \/ 2 tasks \(50%\)/i)).toBeInTheDocument();
    expect(screen.getByText('#101')).toBeInTheDocument();
  });
});
