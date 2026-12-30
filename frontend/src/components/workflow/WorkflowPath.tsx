import { useState } from 'react';
import { ArrowDown, Check, ChevronDown, GitBranch } from 'lucide-react';
import type { GraphNode } from './DependencyGraph';
import './workflow-path.css';

export function groupByPrerequisites(nodes: GraphNode[]) {
  const stages: GraphNode[][] = [];
  const placed = new Set<GraphNode['id']>();
  while (placed.size < nodes.length) {
    const stage = nodes.filter(node =>
      !placed.has(node.id) && node.dependencies.every(id => placed.has(id))
    );
    if (!stage.length) return null;
    stages.push(stage);
    stage.forEach(node => placed.add(node.id));
  }
  return stages;
}

export function WorkflowPath({ nodes, onEdit }: {
  nodes: GraphNode[];
  onEdit?: (id: string) => void;
}) {
  const [showAll, setShowAll] = useState(false);
  const [selected, setSelected] = useState<GraphNode['id']>();
  if (!nodes.length) return null;
  const stages = groupByPrerequisites(nodes);
  if (!stages) return <p role="alert">Check the prerequisites for a loop or missing task before continuing.</p>;
  const byId = new Map(nodes.map(node => [node.id, node]));
  const ready = nodes.filter(node => node.status !== 'completed' && node.status !== 'blocked' &&
    node.dependencies.every(id => byId.get(id)?.status === 'completed'));
  const start = ready.find(node => node.status === 'in_progress') ?? ready[0];
  const active = selected === '' || (selected !== undefined && byId.has(selected)) ? selected : start?.id;
  const previewCount = Math.max(3, stages.findIndex(stage => start && stage.includes(start)) + 1);
  const visibleStages = showAll ? stages : stages.slice(0, previewCount);
  const hours = nodes.reduce((sum, node) => sum + (node.estimated_hours ?? 0), 0);
  return (
    <section className="workflow-path" aria-label="Workflow path">
      <header>
        <h2><GitBranch size={21} /> How the work flows</h2>
        <span>{nodes.length} {nodes.length === 1 ? 'task' : 'tasks'} · {nodes.some(node => node.estimated_hours == null)
          ? 'Estimates incomplete' : hours.toLocaleString(undefined, { maximumFractionDigits: 2 }) + ' hours of work'}</span>
      </header>
      <p>{start ? <>
        {start.status === 'in_progress' ? 'Continue with ' : 'Start with '}<strong>{start.label}</strong>.
        {ready.length > 1 && ' Other ready tasks can run alongside it if you have capacity.'}
      </> : nodes.every(node => node.status === 'completed') ? 'All tasks are complete.' : 'Resolve blocked tasks to move forward.'}</p>
      <ol>
        {visibleStages.map((stage, index) => (
          <li key={index}>
            <div className="stage-label">
              <span>{index + 1}</span>
              {index === 0 ? 'Start here' : index === stages.length - 1 ? 'Finish' : 'Next'}
              {stage.length > 1 && <small>Can run in parallel once prerequisites are met</small>}
            </div>
            <div className="stage-tasks">
              {stage.map(node => {
                const open = active === node.id;
                const next = nodes.filter(other => other.dependencies.includes(node.id));
                return (
                  <article key={node.id}>
                    <button type="button" aria-expanded={open} onClick={() => setSelected(open ? '' : node.id)}>
                      {node.status === 'completed' && <Check size={16} aria-label="Completed" />}
                      <strong>{node.label || 'Untitled task'}</strong>
                      <span>{node.estimated_hours == null ? 'Estimate required' : node.estimated_hours + 'h'}</span>
                      <ChevronDown aria-hidden="true" size={16} />
                    </button>
                    <p>{node.dependencies.length
                      ? 'After ' + node.dependencies.map(id => byId.get(id)?.label).join(' + ')
                      : 'No prerequisites'}</p>
                    {open && <div className="path-explanation">
                      {node.description && <p>{node.description}</p>}
                      <p>{next.length ? 'Unlocks ' + next.map(task => task.label).join(' and ') : 'No further tasks depend on this step.'}</p>
                      {onEdit && <button type="button" className="btn btn-secondary btn-sm" onClick={() => onEdit(String(node.id))}>Edit this task</button>}
                    </div>}
                  </article>
                );
              })}
            </div>
            {index < stages.length - 1 && <ArrowDown className="path-arrow" size={18} aria-hidden="true" />}
          </li>
        ))}
      </ol>
      {stages.length > previewCount && <button type="button" className="btn btn-outline btn-sm" aria-expanded={showAll}
        onClick={() => setShowAll(!showAll)}>{showAll ? 'Show fewer stages' : 'Show all ' + stages.length + ' stages'}</button>}
    </section>
  );
}
