import { useState } from 'react';
import { CalendarDays, GitBranch, ArrowRight, Pencil, Diamond } from 'lucide-react';
import { DependencyGraph, type GraphNode } from './DependencyGraph';
import { Modal } from '../common/Modal';
import { Button } from '../common/Button';
import type { CalendarSettings, PlanSchedule, Timing } from '../../types/schedule';
import type { TaskStatus } from '../../types/task';
import { localDate } from './calendar';
import './timeline.css';

function dateLabel(value?: string | null) {
  if (!value) return '—';
  return new Date(value + 'T00:00:00').toLocaleDateString(undefined, {
    day: 'numeric', month: 'short', year: 'numeric',
  });
}

export function CalendarFields({ value, change, disabled }: {
  value: CalendarSettings;
  change: (settings: CalendarSettings) => void;
  disabled?: boolean;
}) {
  return <fieldset className="plan-calendar" disabled={disabled}>
    <label>Start date<input className="form-input" type="date" required value={value.start_date}
      onChange={e => change({ ...value, start_date: e.target.value })} /></label>
    <label>Deadline (optional)<input className="form-input" type="date" min={value.start_date} value={value.deadline || ''}
      onChange={e => change({ ...value, deadline: e.target.value || null })} /></label>
    <label>People<input className="form-input" type="number" required min={1} value={value.team_size || ''}
      onChange={e => change({ ...value, team_size: Number(e.target.value) })} /></label>
    <label>Hours per person per day<input className="form-input" type="number" required min={0.1} max={24} step="any"
      value={value.hours_per_day || ''} onChange={e => change({ ...value, hours_per_day: Number(e.target.value) })} /></label>
    <div className="workdays" role="group" aria-label="Working days">
      <strong>Working days</strong>
      {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((day, index) => {
        const chosen = value.working_days.includes(index);
        return <button type="button" key={day} aria-pressed={chosen} disabled={chosen && value.working_days.length === 1}
          onClick={() => change({ ...value, working_days: chosen
            ? value.working_days.filter(i => i !== index) : [...value.working_days, index].sort() })}>{day}</button>;
      })}
    </div>
  </fieldset>;
}

interface Props {
  children?: React.ReactNode;
  nodes: GraphNode[];
  plan: PlanSchedule | null;
  onEdit: (id: GraphNode['id']) => void;
  onAdjust: (settings: CalendarSettings, apply: boolean) => Promise<PlanSchedule>;
  onStatus?: (id: number, status: TaskStatus) => Promise<void>;
  onRetry?: () => void;
}

function verdict(plan: PlanSchedule) {
  if (plan.paused_task_ids?.length) return 'Blocked';
  if (!plan.schedule.length && plan.remaining_start) return 'All scheduled work done';
  if (!plan.schedule.length) return 'No tasks scheduled';
  if (plan.fits == null) return 'No deadline';
  return plan.fits ? 'Fits' : "Doesn't fit";
}

function AdjustPlan({ plan, nodes, onAdjust, close }: Pick<Props, 'nodes' | 'onAdjust'> & {
  plan: PlanSchedule; close: () => void;
}) {
  const [settings, setSettings] = useState(plan.schedule_settings!);
  const [preview, setPreview] = useState<PlanSchedule | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  function change(next: CalendarSettings) {
    setSettings(next);
    setPreview(null);
    setError('');
  }
  async function submit(apply: boolean) {
    setBusy(true);
    setError('');
    try {
      const result = await onAdjust(settings, apply);
      if (apply) close();
      else setPreview(result);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not calculate this change.');
    } finally {
      setBusy(false);
    }
  }
  return <Modal isOpen title="Adjust your plan" onClose={() => !busy && close()}>
    <form onSubmit={e => { e.preventDefault(); void submit(false); }}>
      <CalendarFields value={settings} change={change} disabled={busy} />
      <details className="plan-cuts">
        <summary>Set aside optional tasks</summary>
        <p>Choose work you can skip. You can restore it here later. Keep prerequisites for tasks still in the plan.</p>
        {nodes.map(node => {
          const id = String(node.id);
          const checked = settings.deferred_tasks.includes(id);
          const needed = nodes.some(other => !settings.deferred_tasks.includes(String(other.id)) && other.dependencies.includes(node.id));
          return <label key={id}><input type="checkbox" checked={checked}
            disabled={busy || (!checked && (needed || node.status === 'completed' || settings.deferred_tasks.length === nodes.length - 1))}
            onChange={() => change({ ...settings, deferred_tasks: checked
              ? settings.deferred_tasks.filter(ref => ref !== id) : [...settings.deferred_tasks, id] })} />
            {node.label}{needed && !checked ? ' (required)' : ''}
          </label>;
        })}
      </details>
      {preview && <div className="plan-preview" role="status">
        <strong>{verdict(preview)}</strong>
        <p>{dateLabel(plan.finish_date)} → {dateLabel(preview.finish_date)}</p>
        <p>Estimated effort · {preview.working_days_required} working days · {preview.total_work_hours} hours</p>
      </div>}
      {error && <p role="alert">{error}</p>}
      <div className="plan-actions">
        <Button type="button" variant="outline" disabled={busy} onClick={close}>Cancel</Button>
        <Button type="submit" disabled={busy} variant={preview ? 'secondary' : 'primary'}>Preview changes</Button>
        {preview && <Button type="button" isLoading={busy} onClick={() => submit(true)}>Apply changes</Button>}
      </div>
    </form>
  </Modal>;
}

function TaskState({ node, onStatus }: { node: GraphNode; onStatus: NonNullable<Props['onStatus']> }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  return <div>
    <select aria-label={'Status of ' + node.label} className="form-select" value={node.status} disabled={busy}
      onChange={async e => {
        setBusy(true);
        setError('');
        try { await onStatus(Number(node.id), e.target.value as TaskStatus); }
        catch (err) { setError(err instanceof Error ? err.message : 'Could not change status.'); }
        finally { setBusy(false); }
      }}>
      <option value="pending">Pending</option><option value="in_progress">In progress</option>
      <option value="blocked">Blocked</option><option value="late">Late</option>
      <option value="completed">Done</option>
    </select>
    {error && <p role="alert">{error}</p>}
  </div>;
}

const dayNumber = (day: string) => Date.parse(day + 'T00:00:00Z') / 86400000;

export function ScheduleTimeline({ nodes, plan, onEdit, onAdjust, onStatus, onRetry, children }: Props) {
  const [graph, setGraph] = useState(false);
  const [adjusting, setAdjusting] = useState(false);
  const settings = plan?.schedule_settings;
  const today = localDate();
  const workday = settings?.working_days.includes((dayNumber(today) + 3) % 7);
  const byId = new Map(nodes.map(node => [String(node.id), node]));
  const timings = new Map<string, Timing>();
  for (const row of plan?.schedule ?? []) timings.set(String(row.task_id ?? row.task_ref), row);
  const ordered = [...timings.keys()].map(id => byId.get(id)).filter((node): node is GraphNode => !!node);
  const rows = [...ordered, ...nodes.filter(node => !timings.has(String(node.id)))];
  const current = rows.filter(node => {
    const row = timings.get(String(node.id));
    return workday && row?.start_date && row.finish_date && row.start_date <= today && today <= row.finish_date &&
      node.status !== 'completed' && node.status !== 'blocked';
  });
  const first = settings ? dayNumber(plan?.remaining_start ?? settings.start_date) : 0;
  const span = Math.max(1, ...Array.from(timings.values(), row =>
    row.finish_date ? dayNumber(row.finish_date) - first + 1 : 1));
  const paused = new Set(plan?.paused_task_ids);
  const missing = nodes.some(node => node.estimated_hours == null);
  if (!nodes.length) return <p>No tasks yet. Add a task to start planning.</p>;
  return <section className="plan" aria-label="Project schedule">
    {plan && settings ? <>
      <div className="plan-summary">
        <div><span>Deadline · {settings.deadline ? dateLabel(settings.deadline) : 'Open'}</span>
          <h2>{verdict(plan)}</h2></div>
        <div><span>Estimated finish</span><h3>{dateLabel(plan.finish_date)}</h3>
          <p>{paused.size ? 'Resolve blockers to estimate the finish.' :
            plan.working_days_required + ' working days · ' + plan.total_work_hours + 'h estimated'}</p></div>
        <div><span>Today · {dateLabel(today)}</span>
          {current.length ? current.map(node => <button key={node.id} className="today-task" onClick={() => onEdit(node.id)}>
            {node.label}<ArrowRight size={15} /></button>) : <p>No open tasks scheduled today.</p>}
        </div>
      </div>
      <div className="plan-options">
        <p>{plan.fits === false ? 'Try more hours per day, a later deadline, or set aside optional tasks.'
          : settings.team_size + (settings.team_size === 1 ? ' person' : ' people') + ' · ' + settings.hours_per_day + 'h per person per day'}</p>
        <Button size="sm" variant="secondary" onClick={() => setAdjusting(true)}>Adjust plan</Button>
      </div>
      {adjusting && <AdjustPlan plan={plan} nodes={nodes} onAdjust={onAdjust} close={() => setAdjusting(false)} />}
    </> : missing ? <p>Estimate required. Add hours to each task before calculating the schedule.</p>
      : <p role="status">{onRetry ? 'Schedule unavailable. ' : 'Updating schedule…'}
        {onRetry && <button className="btn btn-outline btn-sm" onClick={onRetry}>Retry</button>}</p>}
    {children}
    <div className="plan-switch">
      <button aria-pressed={!graph} onClick={() => setGraph(false)}><CalendarDays size={16} /> Timeline</button>
      <button aria-pressed={graph} onClick={() => setGraph(true)}><GitBranch size={16} /> Dependency graph</button>
    </div>
    {graph ? <>
      <p>Follow arrows from prerequisites to the work they unlock. Drag to pan or use the zoom controls.</p>
      <DependencyGraph nodes={nodes} onSelectNode={onEdit} />
    </> : <>
      <p>Critical tasks have no spare time. A delay moves the estimated finish. Select a task to edit it.</p>
      {onStatus && <p>Done frees up time. Blocked pauses dependent tasks. Late adds one working day to the estimate.</p>}
      <div className="plan-rows">
        {rows.map(node => {
          const row = timings.get(String(node.id));
          const skipped = settings?.deferred_tasks.includes(String(node.id));
          const dated = row?.start_date && row.finish_date;
          return <div className="plan-row" key={node.id}>
            <button type="button" onClick={() => onEdit(node.id)}>
              <span><strong>{node.label}</strong> <Pencil size={13} aria-hidden="true" />
                {node.done_when && <small><strong>Done when</strong> · {node.done_when}</small>}
                <small>{node.estimated_hours == null ? 'Estimate required' : node.estimated_hours + 'h estimate'}
                  {node.status === 'late' && row && ' + 1 working day'}
                  {settings && settings.team_size > 1 && row?.worker && ' · Person ' + row.worker}
                  {row?.is_critical ? <b><Diamond size={11} fill="currentColor" /> Critical</b> :
                    row?.slack_hours != null && ' · ' + row.slack_hours + 'h slack'}</small>
              </span>
              <span>{skipped ? 'Set aside' : node.status === 'completed' ? 'Finished' :
                paused.has(Number(node.id)) ? (node.status === 'blocked' ? 'Paused' : 'Waiting on a blocker') : dated ? <>
                {dateLabel(row.start_date)}{row.start_date !== row.finish_date && ' – ' + dateLabel(row.finish_date)}
                <span className="plan-track"><i className={row.is_critical ? 'critical' : ''}
                  style={{ marginLeft: (dayNumber(row.start_date!) - first) / span * 100 + '%',
                    width: (dayNumber(row.finish_date!) - dayNumber(row.start_date!) + 1) / span * 100 + '%' }} /></span>
              </> : 'Unscheduled'}</span>
            </button>
            {onStatus && !skipped && <TaskState node={node} onStatus={onStatus} />}
          </div>;
        })}
      </div>
    </>}
  </section>;
}
