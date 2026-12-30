import { useState } from 'react';
import type { GraphNode } from './DependencyGraph';
import type { TaskPriority } from '../../types/task';
import { Input } from '../common/Input';
import { Textarea } from '../common/Textarea';
import { Button } from '../common/Button';
import { Modal } from '../common/Modal';

interface Fields {
  done_when: string | null;
  title: string;
  description: string | null;
  estimated_hours: number;
  priority: TaskPriority;
}

export function TaskEditor({ node, nodes, onClose, onSave, onDelete }: {
  node: GraphNode;
  nodes: GraphNode[];
  onClose: () => void;
  onSave: (fields: Fields, dependencies: string[]) => Promise<void>;
  onDelete?: () => Promise<void>;
}) {
  const [title, setTitle] = useState(node.label);
  const [description, setDescription] = useState(node.description ?? '');
  const [doneWhen, setDoneWhen] = useState(node.done_when ?? '');
  const [hours, setHours] = useState(String(node.estimated_hours ?? ''));
  const [priority, setPriority] = useState(node.priority as TaskPriority);
  const [deps, setDeps] = useState(node.dependencies.map(String));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [confirm, setConfirm] = useState(false);
  const unlocks = nodes.filter(other => other.dependencies.includes(node.id));
  const prerequisites = nodes.filter(other => deps.includes(String(other.id)));
  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError('');
    try { await action(); }
    catch (err) { setError(err instanceof Error ? err.message : 'Could not update this task.'); }
    finally { setBusy(false); }
  }
  return <Modal title="Task details" isOpen onClose={() => !busy && onClose()}>
    <form className="plan" onSubmit={e => {
      e.preventDefault();
      if (!confirm) void run(() => onSave({
        title: title.trim(), description: description.trim() || null, done_when: doneWhen.trim() || null,
        estimated_hours: Number(hours), priority,
      }, deps));
    }}>
      <Input label="Task title" required maxLength={200} value={title} onChange={e => setTitle(e.target.value)} />
      <Textarea label="Description" rows={4} maxLength={typeof node.id === 'string' ? 1000 : undefined}
        value={description} onChange={e => setDescription(e.target.value)} />
      <Textarea label="Done when" rows={2} maxLength={500} value={doneWhen}
        placeholder="What can you check to confirm this task is complete?"
        onChange={e => setDoneWhen(e.target.value)} />
      <Input label="Estimated hours" required type="number" min={0.1} max={10000} step="any"
        value={hours} onChange={e => setHours(e.target.value)} />
      <label>Priority<select className="form-select" value={priority} onChange={e => setPriority(e.target.value as TaskPriority)}>
        <option value="low">Low</option><option value="medium">Medium</option>
        <option value="high">High</option><option value="urgent">Urgent</option>
      </select></label>
      <p>Needs · {prerequisites.map(item => item.label).join(', ') || 'No prerequisites'}</p>
      {typeof node.id === 'string' && nodes.some(other => other.id !== node.id) &&
        <details className="plan-cuts">
          <summary>Edit prerequisites</summary>
          {nodes.filter(other => other.id !== node.id).map(other => {
            const id = String(other.id);
            return <label key={id}><input type="checkbox" checked={deps.includes(id)}
              onChange={e => setDeps(e.target.checked ? [...deps, id] : deps.filter(ref => ref !== id))} />
              {other.label}</label>;
          })}
        </details>}
      <p>Unlocks · {unlocks.map(item => item.label).join(', ') || 'No following tasks'}</p>
      {error && <p role="alert">{error}</p>}
      {confirm && onDelete ? <>
        <p>Delete this task and its dependency links?</p>
        <div className="plan-actions">
          <Button type="button" variant="outline" disabled={busy} onClick={() => setConfirm(false)}>Keep task</Button>
          <Button type="button" isLoading={busy} onClick={() => run(onDelete)}>Confirm delete</Button>
        </div>
      </> : <div className="plan-actions">
        {onDelete && <Button type="button" disabled={busy} variant="outline" onClick={() => setConfirm(true)}>Delete task</Button>}
        <Button type="button" disabled={busy} variant="secondary" onClick={onClose}>Cancel</Button>
        <Button type="submit" isLoading={busy} disabled={!title.trim()}>Save task</Button>
      </div>}
    </form>
  </Modal>;
}
