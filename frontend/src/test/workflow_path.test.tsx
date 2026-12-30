import { render, screen, fireEvent } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { WorkflowPath } from '../components/workflow/WorkflowPath';

const nodes = [
  { id: 'C', label: 'Rehearse', priority: 'medium', dependencies: ['A', 'B'], estimated_hours: 2 },
  { id: 'A', label: 'Book lab', priority: 'high', dependencies: [], estimated_hours: 1 },
  { id: 'B', label: 'Prepare slides', priority: 'medium', dependencies: [], estimated_hours: 3 },
];

it('groups parallel tasks and explains a handoff independently of input order', () => {
  const edit = vi.fn();
  render(<WorkflowPath nodes={nodes} onEdit={edit} />);
  const stages = screen.getAllByRole('listitem');
  expect(stages).toHaveLength(2);
  expect(stages[0]).toHaveTextContent('Can run in parallel');
  expect(stages[1]).toHaveTextContent('After Book lab + Prepare slides');
  expect(screen.getByText('Unlocks Rehearse')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: /Rehearse/ }));
  fireEvent.click(screen.getByText('Edit this task'));
  expect(edit).toHaveBeenCalledWith('C');
});

it('updates guidance after completion and rejects circular prerequisites', () => {
  const { rerender } = render(<WorkflowPath nodes={nodes.map(node =>
    ({ ...node, status: node.id === 'C' ? 'pending' : 'completed' }))} />);
  expect(screen.getByRole('button', { name: /Rehearse/ })).toHaveAttribute('aria-expanded', 'true');
  rerender(<WorkflowPath nodes={[{ ...nodes[1], dependencies: ['A'] }]} />);
  expect(screen.getByRole('alert')).toHaveTextContent('loop');
});
