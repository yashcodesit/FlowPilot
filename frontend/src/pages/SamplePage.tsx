import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { schedulingApi } from '../api/scheduling';
import { Loader } from '../components/common/Loader';
import { ScheduleTimeline } from '../components/workflow/ScheduleTimeline';
import { TaskEditor } from '../components/workflow/TaskEditor';
import { localDate } from '../components/workflow/calendar';
import type { WorkflowProposal, WorkflowGenerationResponse } from '../types/proposal';

function example(): WorkflowProposal {
  const today = localDate();
  return {
    title: 'Website launch', description: 'Prepare copy and design in parallel before publishing.',
    schedule_settings: { start_date: today, deadline: today, team_size: 2, hours_per_day: 6,
      working_days: [0, 1, 2, 3, 4, 5, 6], deferred_tasks: [] },
    tasks: [
      { ref: 'A', title: 'Approve brief', description: 'Confirm the audience and primary action.',
        done_when: 'The owner signs off on the page goal.', priority: 'high', estimated_hours: 1, depends_on: [] },
      { ref: 'B', title: 'Write copy', description: 'Draft the headline, benefits and signup invitation.',
        done_when: 'The editor approves the copy.', priority: 'medium', estimated_hours: 3, depends_on: ['A'] },
      { ref: 'C', title: 'Design page', description: 'Build the layout for phones and desktops.',
        done_when: 'The page fits both screen sizes.', priority: 'high', estimated_hours: 4, depends_on: ['A'] },
      { ref: 'D', title: 'Publish site', description: 'Insert the final copy and deploy the page.',
        done_when: 'A test signup succeeds on the live site.', priority: 'high', estimated_hours: 1, depends_on: ['B', 'C'] },
    ],
  };
}

export default function SamplePage() {
  const [result, setResult] = useState<WorkflowGenerationResponse | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    schedulingApi.sample(example(), controller.signal).then(data => {
      if (!controller.signal.aborted) setResult(data);
    }).catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => controller.abort();
  }, [revision]);

  if (failed) return <section className="card narrow">
    <p role="alert">The sample could not load. Please try again.</p>
    <button className="btn btn-primary" onClick={() => { setFailed(false); setRevision(revision + 1); }}>Retry</button>
  </section>;
  if (!result) return <Loader message="Calculating the example schedule…" />;
  const { proposal } = result;
  const nodes = proposal.tasks.map(task => ({ ...task, id: task.ref, label: task.title, dependencies: task.depends_on }));
  const selected = nodes.find(node => node.id === editing);
  return <div className="plan">
    <header>
      <h1>Website launch</h1>
      <p>Sample project · Try increasing Design page to 5 hours and see what happens to the deadline.
        Changes are sent for scheduling only and disappear when you leave.</p>
    </header>
    <ScheduleTimeline nodes={nodes} plan={result} onEdit={id => setEditing(String(id))}
      onAdjust={async (settings, apply) => {
        const next = await schedulingApi.sample({ ...proposal, schedule_settings: settings });
        if (apply) setResult(next);
        return next;
      }} />
    {selected && <TaskEditor node={selected} nodes={nodes} onClose={() => setEditing(null)}
      onSave={async (fields, depends_on) => {
        const tasks = proposal.tasks.map(task => task.ref === editing ? { ...task, ...fields, depends_on } : task);
        setResult(await schedulingApi.sample({ ...proposal, tasks }));
        setEditing(null);
      }} />}
    <Link to="/">Back to FlowPilot</Link>
  </div>;
}
