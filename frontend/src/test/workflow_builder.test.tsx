import { schedulingApi } from '../api/scheduling';
vi.mock('../api/scheduling', () => ({ schedulingApi: { preview: vi.fn() } }));
import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { BrowserRouter } from 'react-router-dom';
import { WorkflowBuilderPage } from '../pages/WorkflowBuilderPage';
import { generationApi } from '../api/generation';
import { proposalsApi } from '../api/proposals';

vi.mock('../context/AuthContext', () => ({
  useAuth: () => ({
    user: { id: 1, email: 'alex@example.com' },
    isAuthenticated: true,
  }),
}));

vi.mock('../api/generation', () => ({
  generationApi: {
    generate: vi.fn(),
    chat: vi.fn(),
  },
}));

vi.mock('../api/proposals', () => ({
  proposalsApi: {
    commit: vi.fn(),
  },
}));

const mockNavigate = vi.fn();
vi.mock('react-router-dom', async () => {
  const actual = await vi.importActual('react-router-dom');
  return {
    ...actual,
    useNavigate: () => mockNavigate,
  };
});

describe('WorkflowBuilderPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.removeItem('flowpilot:draft:v1:1');
  });

  it('restores the active account’s draft and undoes edits without generating again', () => {
    localStorage.setItem('flowpilot:draft:v1:2', JSON.stringify({
      goal: 'Another account', calendar: { working_days: [0] }, generationResponse: null,
    }));
    const first = render(<BrowserRouter><WorkflowBuilderPage /></BrowserRouter>);
    expect(screen.getByLabelText(/what would you like to achieve/i)).toHaveValue('');
    fireEvent.change(screen.getByLabelText(/what would you like to achieve/i), { target: { value: 'Launch newsletter' } });
    first.unmount();
    render(<BrowserRouter><WorkflowBuilderPage /></BrowserRouter>);
    expect(screen.getByDisplayValue('Launch newsletter')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('People'), { target: { value: '5' } });
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    expect(screen.getByLabelText('People')).toHaveValue(1);
    expect(localStorage.getItem('flowpilot:draft:v1:2')).toContain('Another account');
    localStorage.removeItem('flowpilot:draft:v1:2');
    expect(generationApi.generate).not.toHaveBeenCalled();
  });

  it('keeps changes in memory and warns when browser storage is full', () => {
    const write = vi.spyOn(Storage.prototype, 'setItem').mockImplementationOnce(() => { throw Error('Full'); });
    try {
      render(<BrowserRouter><WorkflowBuilderPage /></BrowserRouter>);
      fireEvent.change(screen.getByLabelText(/what would you like to achieve/i), { target: { value: 'Plan a class' } });
      expect(screen.getByDisplayValue('Plan a class')).toBeInTheDocument();
      expect(screen.getByText(/autosave unavailable/i)).toBeInTheDocument();
    } finally {
      write.mockRestore();
    }
  });

  it('answers follow-up questions using the current brief without generating or saving a plan', async () => {
    vi.mocked(generationApi.chat).mockResolvedValueOnce('Start with your audience.').mockResolvedValueOnce('Pick one launch channel.');
    render(<BrowserRouter><WorkflowBuilderPage /></BrowserRouter>);
    fireEvent.change(screen.getByLabelText(/what would you like to achieve/i), { target: { value: 'Launch a newsletter' } });
    fireEvent.click(screen.getByText('Ask the planning assistant'));
    fireEvent.click(screen.getByRole('button', { name: 'What details should I include?' }));
    expect(await screen.findByText('Start with your audience.')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Your question'), { target: { value: 'What comes next?' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    expect(await screen.findByText('Pick one launch channel.')).toBeInTheDocument();
    expect(generationApi.chat).toHaveBeenLastCalledWith('What comes next?', expect.stringContaining('Launch a newsletter'),
      [{ role: 'user', content: 'What details should I include?' }, { role: 'assistant', content: 'Start with your audience.' }], expect.any(AbortSignal));
    expect(generationApi.generate).not.toHaveBeenCalled();
    expect(proposalsApi.commit).not.toHaveBeenCalled();
  });

  it('only asks for missing facts and keeps answers in the generation request', async () => {
    vi.mocked(generationApi.generate).mockRejectedValueOnce(new Error('Try again'));
    render(<BrowserRouter><WorkflowBuilderPage /></BrowserRouter>);
    const goal = screen.getByLabelText(/what would you like to achieve/i);
    fireEvent.change(goal, { target: { value: 'Organize a workshop' } });
    expect(screen.getByRole('group', { name: 'Clarifying questions' }).querySelectorAll('input')).toHaveLength(3);
    fireEvent.change(goal, { target: { value: 'Organize a workshop for students with an existing venue' } });
    expect(screen.queryByLabelText('Who is this for?')).toBeNull();
    expect(screen.queryByLabelText('What do you already have?')).toBeNull();
    fireEvent.change(screen.getByLabelText('How will you know it worked?'), { target: { value: '20 signups' } });
    fireEvent.click(screen.getByRole('button', { name: /generate workflow plan/i }));
    await screen.findByText('Try again');
    expect(generationApi.generate).toHaveBeenCalledWith(expect.objectContaining({ success_criteria: '20 signups' }));
  });

  it('skips clarification when the brief already covers the three facts', () => {
    render(<BrowserRouter><WorkflowBuilderPage /></BrowserRouter>);
    fireEvent.change(screen.getByLabelText(/what would you like to achieve/i), {
      target: { value: 'Get 20 signups for students using an existing website' },
    });
    expect(screen.queryByRole('group', { name: 'Clarifying questions' })).toBeNull();
  });

  it('requires goal input before generating', () => {
    render(
      <BrowserRouter>
        <WorkflowBuilderPage />
      </BrowserRouter>
    );

    const generateBtn = screen.getByRole('button', { name: /generate workflow plan/i });
    fireEvent.click(generateBtn);

    expect(generationApi.generate).not.toHaveBeenCalled();
  });

  it('generates proposal and displays review interface', async () => {
    const mockProposal = {
      title: 'Generated Web Store',
      description: 'AI Generated proposal description',
      tasks: [
        {
          ref: 'T1',
          title: 'Database Schema Design',
          description: 'Design PostgreSQL schema',
          done_when: 'A fresh database accepts the migration.',
          priority: 'high' as const,
          estimated_hours: 4.0,
          depends_on: [],
        },
        {
          ref: 'T3',
          title: 'Implement API Routes',
          description: 'Build FastAPI routes',
          priority: 'medium' as const,
          estimated_hours: 8.0,
          depends_on: ['T1'],
        },
      ],
    };

    vi.mocked(generationApi.generate).mockResolvedValue({
      proposal: mockProposal,
      schedule: [
        {
          task_ref: 'T1',
          temporary_id: 1,
          title: 'Database Schema Design',
          estimated_hours: 4.0,
          depends_on: [],
          earliest_start_hour: 0,
          earliest_finish_hour: 4.0,
        },
        {
          task_ref: 'T3',
          temporary_id: 2,
          title: 'Implement API Routes',
          estimated_hours: 8.0,
          depends_on: ['T1'],
          earliest_start_hour: 4.0,
          earliest_finish_hour: 12.0,
        },
      ],
      total_duration_hours: 12.0,
      deadline_warning: null,
      is_persisted: false,
      planning_assumptions: [],
    });

    render(
      <BrowserRouter>
        <WorkflowBuilderPage />
      </BrowserRouter>
    );

    const textarea = screen.getByLabelText(/what would you like to achieve/i);
    fireEvent.change(textarea, { target: { value: 'Build an online store' } });

    const generateBtn = screen.getByRole('button', { name: /generate workflow plan/i });
    fireEvent.click(generateBtn);

    // Verify AI generation API call
    expect(generationApi.generate).toHaveBeenCalledWith(
      expect.objectContaining({
        goal: 'Build an online store',
      })
    );

    // Should transition to Review & Edit stage
    await waitFor(() => {
      expect(screen.getByText(/unsaved draft/i)).toBeInTheDocument();
      expect(screen.getByDisplayValue('Generated Web Store')).toBeInTheDocument();
      expect(screen.getByText('Database Schema Design')).toBeInTheDocument();
      expect(screen.getByText('Implement API Routes')).toBeInTheDocument();
    });
    vi.mocked(schedulingApi.preview).mockImplementation(async proposal => ({
      proposal, schedule: [], total_duration_hours: 14, deadline_warning: null,
      planning_assumptions: [], is_persisted: false,
    }));
    expect(screen.getByText('Done when')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Database Schema Design/ }));
    expect(screen.getByLabelText('Done when')).toHaveValue('A fresh database accepts the migration.');
    fireEvent.change(screen.getByLabelText('Done when'), { target: { value: 'All migrations pass twice.' } });
    expect(screen.getByText(/Unlocks · Implement API Routes/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Estimated hours'), { target: { value: '5' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save task' }));
    expect(await screen.findByText('5h estimate')).toBeInTheDocument();
    expect(screen.getByText(/All migrations pass twice/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    expect(screen.getByText('4h estimate')).toBeInTheDocument();
    expect(schedulingApi.preview).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: /add task/i }));
    expect(screen.getByDisplayValue('New Task 2')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Save task' }));
    await screen.findByText('New Task 2');
    expect(schedulingApi.preview).toHaveBeenCalledTimes(2);

    // Test approving & committing workflow
    const approveBtn = screen.getByRole('button', { name: /save workflow/i });
    fireEvent.click(approveBtn);

    // Confirmation Modal appears
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(screen.getByText(/this plan will appear on your dashboard/i)).toBeInTheDocument();

    vi.mocked(proposalsApi.commit).mockResolvedValue({
      workflow_id: 42,
      title: 'Generated Web Store',
      description: null,
      status: 'draft',
      user_id: 1,
      created_at: '2026-10-26T00:00:00Z',
      tasks: [],
      dependencies: [],
      schedule: [],
      total_duration_hours: 12,
      is_persisted: true,
    });

    const confirmCommitBtn = screen.getByRole('button', { name: /confirm and save/i });
    fireEvent.click(confirmCommitBtn);

    await waitFor(() => {
      expect(vi.mocked(proposalsApi.commit).mock.calls[0][0].tasks.map(task => task.ref))
        .toEqual(['T1', 'T3', 'T2']);
      expect(mockNavigate).toHaveBeenCalledWith('/workflows/42');
      expect(localStorage.getItem('flowpilot:draft:v1:1')).toBeNull();
    });
  });

  it('stops adding tasks at 30', async () => {
    const tasks = Array.from({ length: 30 }, (_, i) => ({
      ref: `T${i + 2}`, title: `Task ${i + 2}`, priority: 'medium' as const,
      estimated_hours: 1, depends_on: [], description: null,
    }));
    vi.mocked(generationApi.generate).mockResolvedValue({
      proposal: { title: 'Plan', description: null, tasks },
      schedule: [], total_duration_hours: 1, deadline_warning: null,
      planning_assumptions: [], is_persisted: false,
    });
    render(<BrowserRouter><WorkflowBuilderPage /></BrowserRouter>);
    fireEvent.change(screen.getByLabelText(/what would you like to achieve/i), {
      target: { value: 'Plan the project' },
    });
    fireEvent.click(screen.getByRole('button', { name: /generate workflow plan/i }));
    const add = (await screen.findByText('Add Task')).closest('button')!;
    expect(add).toBeDisabled();
    fireEvent.click(add);
    expect(screen.getAllByText('1h estimate')).toHaveLength(30);
  });

  it('displays accurate AI provider timeout error message when generation times out', async () => {
    vi.mocked(generationApi.generate).mockRejectedValue(
      new Error('AI provider took too long to respond. Please retry.')
    );

    render(
      <BrowserRouter>
        <WorkflowBuilderPage />
      </BrowserRouter>
    );

    const textarea = screen.getByLabelText(/what would you like to achieve/i);
    fireEvent.change(textarea, { target: { value: 'Build microservices platform' } });

    const generateBtn = screen.getByRole('button', { name: /generate workflow plan/i });
    fireEvent.click(generateBtn);

    await waitFor(() => {
      expect(
        screen.getByText('AI provider took too long to respond. Please retry.')
      ).toBeInTheDocument();
    });
  });

  it('displays backend unreachable message when server connection fails', async () => {
    vi.mocked(generationApi.generate).mockRejectedValue(
      new Error('Cannot connect to FlowPilot backend.')
    );

    render(
      <BrowserRouter>
        <WorkflowBuilderPage />
      </BrowserRouter>
    );

    const textarea = screen.getByLabelText(/what would you like to achieve/i);
    fireEvent.change(textarea, { target: { value: 'Build website' } });

    const generateBtn = screen.getByRole('button', { name: /generate workflow plan/i });
    fireEvent.click(generateBtn);

    await waitFor(() => {
      expect(screen.getByText('Cannot connect to FlowPilot backend.')).toBeInTheDocument();
    });
  });

  // ============================================================================
  // Character Limit and Validation Tests (5,000 characters)
  // ============================================================================

  it('displays live character counter updating as user types', () => {
    render(
      <BrowserRouter>
        <WorkflowBuilderPage />
      </BrowserRouter>
    );

    const counter = screen.getByTestId('goal-char-counter');
    expect(counter).toHaveTextContent('0 / 5,000');

    const textarea = screen.getByLabelText(/what would you like to achieve/i);
    fireEvent.change(textarea, { target: { value: 'Create enterprise analytics portal' } });

    expect(counter).toHaveTextContent('34 / 5,000');
  });

  it('displays approaching limit warning when input reaches 4,500 characters', () => {
    render(
      <BrowserRouter>
        <WorkflowBuilderPage />
      </BrowserRouter>
    );

    const textarea = screen.getByLabelText(/what would you like to achieve/i);
    const text4500 = 'x'.repeat(4500);
    fireEvent.change(textarea, { target: { value: text4500 } });

    expect(screen.getByText(/approaching character limit/i)).toBeInTheDocument();
    expect(screen.getByTestId('goal-char-counter')).toHaveTextContent('4,500 / 5,000');
  });

  it('accepts exactly 5,000 characters and allows successful submission', async () => {
    vi.mocked(generationApi.generate).mockResolvedValue({
      proposal: {
        title: 'Large Scale Platform',
        description: 'Comprehensive spec',
        tasks: [],
      },
      schedule: [],
      total_duration_hours: 40,
      deadline_warning: null,
      is_persisted: false,
      planning_assumptions: [],
    });

    render(
      <BrowserRouter>
        <WorkflowBuilderPage />
      </BrowserRouter>
    );

    const textarea = screen.getByLabelText(/what would you like to achieve/i);
    const text5000 = 'Build platform: ' + 'a'.repeat(5000 - 16);
    expect(text5000.length).toBe(5000);

    fireEvent.change(textarea, { target: { value: text5000 } });

    const counter = screen.getByTestId('goal-char-counter');
    expect(counter).toHaveTextContent('5,000 / 5,000');

    const generateBtn = screen.getByRole('button', { name: /generate workflow plan/i });
    expect(generateBtn).not.toBeDisabled();

    fireEvent.click(generateBtn);

    await waitFor(() => {
      expect(generationApi.generate).toHaveBeenCalledWith(
        expect.objectContaining({
          goal: text5000,
        })
      );
    });
  });

  it('prevents submission, shows limit exceeded message, and disables submit when input exceeds 5,000 characters', async () => {
    render(
      <BrowserRouter>
        <WorkflowBuilderPage />
      </BrowserRouter>
    );

    const textarea = screen.getByLabelText(/what would you like to achieve/i);
    const text5001 = 'a'.repeat(5001);
    fireEvent.change(textarea, { target: { value: text5001 } });

    expect(screen.getByText(/character limit exceeded/i)).toBeInTheDocument();
    expect(screen.getByTestId('goal-char-counter')).toHaveTextContent('5,001 / 5,000');

    const generateBtn = screen.getByRole('button', { name: /generate workflow plan/i });
    expect(generateBtn).toBeDisabled();

    // Directly attempt submitting form
    const form = textarea.closest('form');
    expect(form).not.toBeNull();
    fireEvent.submit(form!);

    // Must not call generate API
    expect(generationApi.generate).not.toHaveBeenCalled();

    // Must display clear validation error
    await waitFor(() => {
      expect(
        screen.getAllByText(/goal description exceeds the maximum limit of 5,000 characters/i).length
      ).toBeGreaterThanOrEqual(1);
    });
  });

  it('rejects empty and whitespace-only prompt with clear validation error', async () => {
    render(
      <BrowserRouter>
        <WorkflowBuilderPage />
      </BrowserRouter>
    );

    const textarea = screen.getByLabelText(/what would you like to achieve/i);
    fireEvent.change(textarea, { target: { value: '     ' } });

    const form = textarea.closest('form');
    fireEvent.submit(form!);

    expect(generationApi.generate).not.toHaveBeenCalled();
    await waitFor(() => {
      expect(
        screen.getByText(/please provide a project goal or request description/i)
      ).toBeInTheDocument();
    });
  });
});
