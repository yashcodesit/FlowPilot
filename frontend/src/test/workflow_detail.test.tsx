import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { Link, MemoryRouter, Route, Routes } from 'react-router-dom';
import { WorkflowDetailPage } from '../pages/WorkflowDetailPage';
import { workflowsApi } from '../api/workflows';
import { tasksApi } from '../api/tasks';
import { schedulingApi } from '../api/scheduling';

vi.mock('../context/AuthContext', () => ({
  useAuth: () => ({
    user: { id: 1, email: 'alex@example.com' },
    isAuthenticated: true,
  }),
}));

vi.mock('../api/workflows', () => ({
  workflowsApi: {
    getById: vi.fn(),
  },
}));

vi.mock('../api/tasks', () => ({
  tasksApi: {
    withDependencies: vi.fn(),
    updateStatus: vi.fn(),
    update: vi.fn(),
    create: vi.fn(),
    addDependency: vi.fn(),
  },
}));

vi.mock('../api/scheduling', () => ({
  schedulingApi: {
    getSchedule: vi.fn(),
  },
}));

describe('WorkflowDetailPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('submits the default two-hour estimate through the task form', async () => {
    vi.mocked(workflowsApi.getById).mockResolvedValue({
      id: 55, user_id: 1, title: 'Plan', description: null, status: 'draft',
      created_at: '2026-10-25T12:00:00Z',
    });
    vi.mocked(tasksApi.withDependencies).mockResolvedValue([]);
    vi.mocked(schedulingApi.getSchedule).mockRejectedValue(new Error('Empty schedule'));
    render(
      <MemoryRouter initialEntries={['/workflows/55']}>
        <Routes>
          <Route path="/workflows/:workflowId" element={<WorkflowDetailPage />} />
        </Routes>
      </MemoryRouter>
    );

    fireEvent.click(await screen.findByRole('button', { name: /add task/i }));
    fireEvent.change(screen.getByLabelText('Task Title'), { target: { value: 'Review' } });
    const duration = screen.getByRole('spinbutton', { name: /estimated duration/i });
    expect(duration).toHaveValue(2);
    expect(duration).toBeValid();
    expect(duration).toHaveAttribute('max', '10000');
    expect(duration).toHaveAttribute('step', 'any');
    fireEvent.click(screen.getByRole('button', { name: 'Create Task' }));
    await waitFor(() => expect(tasksApi.create).toHaveBeenCalledWith(
      55, expect.objectContaining({ title: 'Review', estimated_hours: 2 }), expect.any(AbortSignal),
    ));
  });

  it('renders workflow details, tasks, and handles task status changes', async () => {
    vi.mocked(workflowsApi.getById).mockResolvedValue({
      id: 55,
      user_id: 1,
      title: 'Infrastructure Automation',
      description: 'Terraform and Kubernetes setup',
      status: 'draft',
      created_at: '2026-10-25T12:00:00Z',
    });

    vi.mocked(tasksApi.withDependencies).mockResolvedValue([
      {
        id: 501,
        workflow_id: 55,
        title: 'Provision VPC',
        description: 'Create multi-az VPC',
        status: 'pending',
        priority: 'high',
        estimated_hours: 3.5,
        due_at: null,
        created_at: '2026-10-25T12:00:00Z',
      },
    ]);

    const initialSchedule = {
      workflow_id: 55,
      workflow_title: 'Infrastructure Automation',
      schedule: [
        {
          task_id: 501, start_date: '2026-10-26', finish_date: '2026-10-26',
          title: 'Provision VPC',
          estimated_hours: 3.5,
          depends_on: [],
          earliest_start_hour: 0,
          earliest_finish_hour: 3.5,
        },
      ],
      total_duration_hours: 3.5,
    };
    vi.mocked(schedulingApi.getSchedule).mockResolvedValue(initialSchedule);

    render(
      <MemoryRouter initialEntries={['/workflows/55']}>
        <Routes>
          <Route path="/workflows/:workflowId" element={<WorkflowDetailPage />} />
        </Routes>
      </MemoryRouter>
    );

    // Verify Title & Tasks
    await waitFor(() => {
      expect(screen.getByText('Infrastructure Automation')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /Provision VPC/ })).toBeInTheDocument();
      expect(screen.getAllByText('Provision VPC')).toHaveLength(1);
    });

    vi.mocked(schedulingApi.getSchedule).mockResolvedValueOnce({
      ...initialSchedule, schedule: [{ ...initialSchedule.schedule[0], start_date: '2026-10-27', finish_date: '2026-10-28' }],
    });
    const statusSelect = screen.getByDisplayValue('Pending');
    fireEvent.change(statusSelect, { target: { value: 'late' } });

    await waitFor(() => {
      expect(tasksApi.updateStatus).toHaveBeenCalledWith(55, 501, 'late', expect.any(AbortSignal));
    });
    expect(await screen.findByText(/→ 2026-10-27 – 2026-10-28/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Provision VPC/ }));
    fireEvent.change(screen.getByLabelText('Estimated hours'), { target: { value: '6' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save task' }));
    await waitFor(() => expect(tasksApi.update).toHaveBeenCalledWith(
      55, 501, expect.objectContaining({ estimated_hours: 6 }), expect.any(AbortSignal)));
    await waitFor(() => expect(schedulingApi.getSchedule).toHaveBeenCalledTimes(3));
  });

  it('rolls back only the failed card and identifies missing estimates', async () => {
    vi.mocked(workflowsApi.getById).mockResolvedValue({
      id: 1, title: 'Plan', status: 'draft', description: null, created_at: '',
    });
    const task = { workflow_id: 1, description: null, estimated_hours: null, due_at: null,
      priority: 'medium' as const, status: 'pending' as const, created_at: '', depends_on: [] };
    vi.mocked(tasksApi.withDependencies).mockResolvedValue([
      { ...task, id: 1, title: 'First' }, { ...task, id: 2, title: 'Second' },
    ]);
    let reject!: (error: Error) => void;
    vi.mocked(tasksApi.updateStatus).mockImplementationOnce(() => new Promise((_, fail) => { reject = fail; }));
    render(<MemoryRouter initialEntries={['/workflows/1']}><Routes>
      <Route path="/workflows/:workflowId" element={<WorkflowDetailPage />} />
    </Routes></MemoryRouter>);
    const [first, second] = await screen.findAllByDisplayValue('Pending');
    fireEvent.change(first, { target: { value: 'blocked' } });
    fireEvent.change(second, { target: { value: 'completed' } });
    reject(new Error('Update failed'));
    await screen.findByText('Update failed');
    expect(first).toHaveValue('pending');
    expect(second).toHaveValue('completed');
    expect(screen.getByText(/estimate required\. add hours/i)).toBeInTheDocument();
    expect(schedulingApi.getSchedule).not.toHaveBeenCalled();
  });

  it('aborts outstanding reads when switching workflows', async () => {
    vi.mocked(workflowsApi.getById).mockReturnValueOnce(new Promise(() => {}))
      .mockResolvedValueOnce({ id: 2, title: 'Second workflow', description: null, status: 'draft', created_at: '' });
    vi.mocked(tasksApi.withDependencies).mockResolvedValue([]);
    render(<MemoryRouter initialEntries={['/workflows/1']}><Link to="/workflows/2">Open second</Link><Routes>
      <Route path="/workflows/:workflowId" element={<WorkflowDetailPage />} />
    </Routes></MemoryRouter>);
    const signal = vi.mocked(workflowsApi.getById).mock.calls[0][1]!;
    expect(tasksApi.withDependencies).toHaveBeenCalledWith(1, signal);
    fireEvent.click(screen.getByText('Open second'));
    expect(await screen.findByText('Second workflow')).toBeInTheDocument();
    expect(signal.aborted).toBe(true);
    expect(vi.mocked(workflowsApi.getById).mock.calls[1][1]?.aborted).toBe(false);
  });
});
