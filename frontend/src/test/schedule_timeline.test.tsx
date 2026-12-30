import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { ScheduleTimeline } from '../components/workflow/ScheduleTimeline';
import { localDate } from '../components/workflow/calendar';

const today = localDate();
const settings = {
  team_size: 1, hours_per_day: 2, working_days: [0, 1, 2, 3, 4, 5, 6],
  deferred_tasks: [], start_date: today, deadline: today,
};
const nodes = [
  { id: 'A', label: 'Book lab', priority: 'medium', dependencies: [], estimated_hours: 2 },
  { id: 'B', label: 'Rehearse', priority: 'medium', dependencies: ['A'], estimated_hours: 2 },
];
const plan = {
  schedule_settings: settings, fits: false, finish_date: '2099-12-31', total_work_hours: 4, working_days_required: 2,
  schedule: nodes.map((node, i) => ({
    task_ref: node.id, start_date: i ? '2099-12-31' : today, finish_date: i ? '2099-12-31' : today,
    earliest_start_hour: i * 2, earliest_finish_hour: i * 2 + 2, is_critical: true,
  })),
};

it('opens on the dated timeline with critical work and only actionable tasks for today', () => {
  const edit = vi.fn();
  const props = { nodes, plan, onEdit: edit, onAdjust: vi.fn() };
  const { rerender } = render(<ScheduleTimeline {...props} />);
  expect(screen.getByText("Doesn't fit")).toBeInTheDocument();
  expect(screen.getAllByText('Critical')).toHaveLength(2);
  expect(screen.getByRole('button', { name: 'Timeline' })).toHaveAttribute('aria-pressed', 'true');
  fireEvent.click(screen.getByRole('button', { name: 'Book lab' }));
  expect(edit).toHaveBeenCalledWith('A');
  rerender(<ScheduleTimeline {...props} nodes={[{ ...nodes[0], status: 'completed' }, nodes[1]]} />);
  expect(screen.getByText('No open tasks scheduled today.')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: /Dependency graph/ }));
  expect(screen.queryByText('Critical')).toBeNull();
});

it('protects prerequisites and requires a fresh preview before applying changes', async () => {
  const adjust = vi.fn().mockResolvedValue({ ...plan, fits: true, finish_date: today });
  render(<ScheduleTimeline nodes={nodes} plan={plan} onEdit={vi.fn()} onAdjust={adjust} />);
  fireEvent.click(screen.getByText('Adjust plan'));
  fireEvent.click(screen.getByText('Set aside optional tasks'));
  expect(screen.getByLabelText('Book lab (required)')).toBeDisabled();
  fireEvent.click(screen.getByLabelText('Rehearse'));
  fireEvent.click(screen.getByText('Preview changes'));
  expect(await screen.findByText('Fits')).toBeInTheDocument();
  expect(screen.getByText("Doesn't fit")).toBeInTheDocument();
  expect(adjust).toHaveBeenCalledWith({ ...settings, deferred_tasks: ['B'] }, false);
  fireEvent.change(screen.getByLabelText('Hours per person per day'), { target: { value: '6' } });
  expect(screen.queryByText('Apply changes')).toBeNull();
  fireEvent.click(screen.getByText('Preview changes'));
  fireEvent.click(await screen.findByText('Apply changes'));
  await waitFor(() => expect(adjust).toHaveBeenLastCalledWith({ ...settings, deferred_tasks: ['B'], hours_per_day: 6 }, true));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
});
