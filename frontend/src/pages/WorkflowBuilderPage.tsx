import { TaskEditor } from '../components/workflow/TaskEditor';
import { schedulingApi } from '../api/scheduling';
import { useAuth } from '../context/AuthContext';
import { useDraft } from '../components/workflow/useDraft';
import { PlanningChat } from '../components/workflow/PlanningChat';
import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Sparkles,
  ArrowRight,
  Plus,
  CheckCircle,
  AlertTriangle,
} from 'lucide-react';
import { generationApi } from '../api/generation';
import { proposalsApi } from '../api/proposals';
import {
  WorkflowGenerateRequest,
  WorkflowProposal,
} from '../types/proposal';
import { Button } from '../components/common/Button';
import { Card } from '../components/common/Card';
import { Input } from '../components/common/Input';
import { Textarea } from '../components/common/Textarea';
import { Modal } from '../components/common/Modal';
import { ErrorAlert } from '../components/common/ErrorAlert';
import type { GraphNode } from '../components/workflow/DependencyGraph';
import { ScheduleTimeline, CalendarFields } from '../components/workflow/ScheduleTimeline';

const EXAMPLE_PROMPTS = [
  'Build and deploy a responsive portfolio website with Next.js, contact form, SEO optimization, and Vercel hosting.',
  'Organize a two-week product launch: market research, landing page development, QA, marketing preparation, and launch coordination.',
  'Migrate legacy MySQL database to PostgreSQL with zero-downtime replication, schema migration, and data verification.',
];

const MAX_PROPOSAL_TASKS = 30;
const MAX_GOAL_LENGTH = 5000;
const GOAL_WARNING_THRESHOLD = 4500;

const questions = [
  { key: 'audience', label: 'Who is this for?', hint: 'First-year students',
    supplied: /\b(for (?!\d+ (?:days?|weeks?|months?)\b)\w+|audience|customers?|users?|students?|attendees?|readers?|myself)\b/i },
  { key: 'starting_point', label: 'What do you already have?', hint: 'A venue and a draft agenda',
    supplied: /\b(already|existing|from scratch|nothing yet|have a|have an|ready|starting with)\b/i },
  { key: 'success_criteria', label: 'How will you know it worked?', hint: '20 people register and attend',
    supplied: /\b(success|done when|goal is|at least|target|measured by|verified|\d+ (?:signups|registrations|sales|attendees|orders|downloads))\b/i },
] as const;

export const WorkflowBuilderPage: React.FC = () => {
  const { user } = useAuth();
  return user ? <Builder key={user.id} userId={user.id} /> : null;
};

function Builder({ userId }: { userId: number }) {
  const navigate = useNavigate();
  const { draft, edit, undo, canUndo, clear, warning } = useDraft(userId);
  const { goal, calendar, experienceLevel, additionalContext, generationResponse } = draft;
  const answers = draft.answers ?? {};
  const missing = questions.filter(({ key, supplied }) =>
    answers[key] || !supplied.test(goal + ' ' + additionalContext));
  const editableProposal = generationResponse?.proposal;
  const setEditableProposal = (proposal: WorkflowProposal) => {
    if (generationResponse) edit({ generationResponse: { ...generationResponse, proposal } });
  };
  const [isGenerating, setIsGenerating] = useState(false);
  const [editing, setEditing] = useState<GraphNode | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Commit Modal State
  const [isCommitModalOpen, setIsCommitModalOpen] = useState(false);
  const [isCommitting, setIsCommitting] = useState(false);

  // Character limit metrics
  const isApproachingLimit = goal.length >= GOAL_WARNING_THRESHOLD && goal.length <= MAX_GOAL_LENGTH;
  const isExceeded = goal.length > MAX_GOAL_LENGTH;

  // Handle AI Proposal Generation
  const handleGenerate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!goal.trim()) {
      setError('Please provide a project goal or request description.');
      return;
    }
    if (goal.trim().length < 3) {
      setError('Goal must be at least 3 characters long.');
      return;
    }
    if (goal.length > MAX_GOAL_LENGTH) {
      setError(`Goal description exceeds the maximum limit of ${MAX_GOAL_LENGTH.toLocaleString()} characters. Please shorten your prompt.`);
      return;
    }

    setIsGenerating(true);
    setError(null);

    const payload: WorkflowGenerateRequest = {
      goal: goal.trim(),
      ...answers,
      ...calendar,
      experience_level: experienceLevel,
      additional_context: additionalContext.trim() || null,
    };

    try {
      const response = await generationApi.generate(payload);
      document.documentElement.scrollTop = 0;
      edit({ generationResponse: response });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'AI generation failed. Please try again or refine your prompt.');
    } finally {
      setIsGenerating(false);
    }
  };

  async function preview(next: WorkflowProposal, apply: boolean) {
    const result = await schedulingApi.preview(next);
    if (apply) {
      edit({ generationResponse: result });
    }
    return result;
  }

  const handleAddTask = () => {
    if (!editableProposal || editableProposal.tasks.length >= MAX_PROPOSAL_TASKS) return;
    const refs = new Set(editableProposal.tasks.map((task) => task.ref));
    let nextIndex = 1;
    while (refs.has(`T${nextIndex}`)) nextIndex++;
    const newRef = `T${nextIndex}`;
    setEditing({ id: newRef, label: 'New Task ' + nextIndex, priority: 'medium', estimated_hours: 2, dependencies: [] });
  };

  const handleCommitProposal = async () => {
    if (!editableProposal) return;

    setIsCommitting(true);
    setError(null);
    try {
      const result = await proposalsApi.commit(editableProposal);
      clear();
      setIsCommitModalOpen(false);
      // Navigate directly to the newly committed workflow
      navigate(`/workflows/${result.workflow_id}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to commit workflow proposal to the database.');
      setIsCommitModalOpen(false);
    } finally {
      setIsCommitting(false);
    }
  };

  // Convert proposed tasks to graph nodes for DAG visualization
  const graphNodes: GraphNode[] = React.useMemo(() => {
    if (!editableProposal) return [];
    return editableProposal.tasks.map((task) => ({
      id: task.ref,
      label: task.title,
      description: task.description,
      done_when: task.done_when,
      priority: task.priority,
      estimated_hours: task.estimated_hours,
      dependencies: task.depends_on,
    }));
  }, [editableProposal]);

  const chat = (
      <PlanningChat
        reviewing={!!editableProposal}
        context={JSON.stringify({
          goal, answers, calendar: editableProposal?.schedule_settings ?? calendar, experienceLevel, additionalContext,
          title: editableProposal?.title,
          overview: editableProposal?.description,
          tasks: editableProposal?.tasks.map(({ description, ...task }) => ({ ...task, description: description?.slice(0, 250) })),
        }).slice(0, 32000)}
      />
  );
  const existing = editing && graphNodes.some(node => node.id === editing.id);
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '2rem' }}>
      <header>
        <h1>{editableProposal?.title || 'Plan a workflow'}</h1>
        <p>{editableProposal ? 'Unsaved draft' : 'Tell us the outcome you want. We’ll map the steps, show what can happen together, and estimate the work.'}</p>
        <div className="plan-options">
          {warning ? <p role="alert">{warning}</p> : <small>Draft changes autosave in this browser.</small>}
          <Button variant="outline" size="sm" disabled={!canUndo || isGenerating || isCommitting}
            onClick={() => { undo(); setError(null); }}>Undo</Button>
        </div>
      </header>

      <ErrorAlert message={error || ''} onDismiss={() => setError(null)} />

      {editableProposal && (
        <div className="plan">
          <ScheduleTimeline nodes={graphNodes} plan={generationResponse}
            onEdit={id => setEditing(graphNodes.find(node => node.id === id) ?? null)}
            onAdjust={(settings, apply) => preview({ ...editableProposal, schedule_settings: settings }, apply)}>
            <div className="plan-actions">
              <Button variant="outline" onClick={() => {
                if (!window.confirm('Discard this unsaved draft and return to your brief?')) return;
                edit({ generationResponse: null });
                setError(null);
              }}>
                Start over
              </Button>
              <Button variant="secondary" leftIcon={<Plus size={16} />} onClick={handleAddTask}
                disabled={graphNodes.length >= MAX_PROPOSAL_TASKS}>Add Task</Button>
              <Button disabled={!editableProposal.title.trim()} onClick={() => setIsCommitModalOpen(true)}>Save workflow</Button>
            </div>
          </ScheduleTimeline>
          <details>
            <summary>Edit project details</summary>
            <Input label="Workflow title" value={editableProposal.title} maxLength={200}
              onChange={e => setEditableProposal({ ...editableProposal, title: e.target.value })} />
            <Textarea label="Description" maxLength={1000} value={editableProposal.description ?? ''}
              onChange={e => setEditableProposal({ ...editableProposal, description: e.target.value })} />
          </details>
          {editing && <TaskEditor node={editing} nodes={graphNodes} onClose={() => setEditing(null)}
            onSave={async (fields, depends_on) => {
              const updated = { ...fields, ref: String(editing.id), depends_on };
              const tasks = existing ? editableProposal.tasks.map(task => task.ref === editing.id ? updated : task)
                : [...editableProposal.tasks, updated];
              await preview({ ...editableProposal, tasks }, true);
              setEditing(null);
            }}
            onDelete={existing && graphNodes.length > 1 ? async () => {
              const tasks = editableProposal.tasks.filter(task => task.ref !== editing.id)
                .map(task => ({ ...task, depends_on: task.depends_on.filter(ref => ref !== editing.id) }));
              const settings = editableProposal.schedule_settings;
              await preview({ ...editableProposal, tasks, schedule_settings: settings && {
                ...settings, deferred_tasks: settings.deferred_tasks.filter(ref => ref !== editing.id),
              } }, true);
              setEditing(null);
            } : undefined} />}
        </div>
      )}
      {chat}
      {!editableProposal && (
        <Card style={{ padding: 'clamp(1rem, 4vw, 2rem)' }}>
          <form onSubmit={handleGenerate}>
            <div style={{ marginBottom: '1.5rem' }}>
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  marginBottom: '0.5rem',
                }}
              >
                <label
                  htmlFor="goal-input"
                  style={{
                    fontSize: '0.925rem',
                    fontWeight: 600,
                    color: 'var(--text-primary)',
                  }}
                >
                  What would you like to achieve?
                </label>
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '0.5rem',
                    fontSize: '0.75rem',
                    fontFamily: 'var(--font-mono)',
                  }}
                >
                  {isApproachingLimit && (
                    <span
                      style={{
                        color: '#969696',
                        display: 'flex',
                        alignItems: 'center',
                        gap: '0.25rem',
                        fontWeight: 500,
                      }}
                    >
                      <AlertTriangle size={13} />
                      Approaching character limit
                    </span>
                  )}
                  {isExceeded && (
                    <span
                      style={{
                        color: '#6f6f6f',
                        display: 'flex',
                        alignItems: 'center',
                        gap: '0.25rem',
                        fontWeight: 600,
                      }}
                    >
                      <AlertTriangle size={13} />
                      Character limit exceeded
                    </span>
                  )}
                  <span
                    data-testid="goal-char-counter"
                    style={{
                      color: isExceeded
                        ? '#6f6f6f'
                        : isApproachingLimit
                        ? '#969696'
                        : 'var(--text-tertiary)',
                      fontWeight: isApproachingLimit || isExceeded ? 600 : 400,
                    }}
                  >
                    {goal.length.toLocaleString()} / 5,000
                  </span>
                </div>
              </div>
              <textarea
                id="goal-input"
                rows={5}
                maxLength={MAX_GOAL_LENGTH}
                className="form-textarea"
                style={{
                  fontSize: '0.95rem',
                  lineHeight: 1.5,
                  padding: '1rem',
                  borderColor: isExceeded
                    ? '#6f6f6f'
                    : isApproachingLimit
                    ? '#969696'
                    : undefined,
                  transition: 'border-color var(--transition-fast)',
                }}
                placeholder="For example, launch a portfolio website in two weeks."
                value={goal}
                onChange={(e) => edit({ goal: e.target.value })}
                disabled={isGenerating}
                required
              />
              {isExceeded && (
                <p
                  style={{
                    color: '#6f6f6f',
                    fontSize: '0.75rem',
                    marginTop: '0.375rem',
                    display: 'flex',
                    alignItems: 'center',
                    gap: '0.25rem',
                  }}
                >
                  Goal description exceeds the maximum limit of 5,000 characters. Please shorten your prompt.
                </p>
              )}
            </div>

            {/* Example Prompts */}
            <div style={{ marginBottom: '1.75rem' }}>
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '0.375rem',
                  fontSize: '0.75rem',
                  color: 'var(--text-tertiary)',
                  marginBottom: '0.5rem',
                }}
              >
                <Sparkles size={13} style={{ color: 'var(--accent)' }} />
                <span>Try an example prompt:</span>
              </div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem' }}>
                {EXAMPLE_PROMPTS.map((promptText, idx) => (
                  <button
                    key={idx}
                    type="button"
                    onClick={() => edit({ goal: promptText })}
                    disabled={isGenerating}
                    style={{
                      background: 'var(--bg-tertiary)',
                      border: '1px solid var(--border-subtle)',
                      borderRadius: 'var(--radius-md)',
                      color: 'var(--text-secondary)',
                      fontSize: '0.75rem',
                      padding: '0.35rem 0.75rem',
                      cursor: 'pointer',
                      textAlign: 'left',
                      transition: 'all var(--transition-fast)',
                    }}
                    onMouseEnter={(e) => {
                      e.currentTarget.style.borderColor = 'var(--primary)';
                      e.currentTarget.style.color = 'var(--text-primary)';
                    }}
                    onMouseLeave={(e) => {
                      e.currentTarget.style.borderColor = 'var(--border-subtle)';
                      e.currentTarget.style.color = 'var(--text-secondary)';
                    }}
                  >
                    {['Portfolio website', 'Product launch', 'Database migration'][idx]}
                  </button>
                ))}
              </div>
            </div>

            <section aria-label="Project details">
              <h3>Project details</h3>
              <CalendarFields value={calendar} change={calendar => edit({ calendar })} disabled={isGenerating} />

              <div className="form-group">
                <label htmlFor="experience-level" className="form-label">Experience level</label>
                <select id="experience-level"
                  value={experienceLevel}
                  onChange={(e) => edit({ experienceLevel: e.target.value as typeof experienceLevel })}
                  className="form-select"
                  disabled={isGenerating}
                >
                  <option value="beginner">Beginner (Detailed, smaller steps)</option>
                  <option value="intermediate">Intermediate (Standard scope)</option>
                  <option value="advanced">Advanced (High-level execution)</option>
                </select>
                <p className="form-hint">Beginners get smaller steps.</p>
              </div>
            <div style={{ marginBottom: '1.75rem' }}>
              <Textarea
                rows={3}
                label="People, budget and constraints"
                placeholder="For example, I have one volunteer and a ₹2,000 budget. The lab must be booked before registration opens."
                maxLength={2000}
                value={additionalContext}
                onChange={(e) => edit({ additionalContext: e.target.value })}
                disabled={isGenerating}
              />
            </div>

              {goal.trim().length >= 3 && missing.length > 0 && (
                <div role="group" aria-label="Clarifying questions">
                  <h3>Fine-tune your plan</h3>
                  <p>Answer what you know or skip these questions.</p>
                  {missing.map(({ key, label, hint }) =>
                    <Input key={key} label={label} placeholder={hint} maxLength={250}
                      disabled={isGenerating} value={answers[key] ?? ''}
                      onChange={e => edit({ answers: { ...answers, [key]: e.target.value } })} />)}
                </div>
              )}
            </section>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '1rem' }}>
              <div style={{ fontSize: '0.8125rem', color: 'var(--text-tertiary)' }}>
                {isGenerating && (
                  <span role="status" style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', color: '#a8a8a8' }}>
                    <Sparkles size={16} className="animate-spin" />
                    Creating tasks and estimating how long they’ll take…
                  </span>
                )}
              </div>

              <Button
                type="submit"
                variant="primary"
                size="lg"
                isLoading={isGenerating}
                disabled={isGenerating || isExceeded}
                rightIcon={<ArrowRight size={18} />}
              >
                Generate Workflow Plan
              </Button>
            </div>
          </form>
        </Card>
      )}

      <Modal
        isOpen={isCommitModalOpen}
        onClose={() => !isCommitting && setIsCommitModalOpen(false)}
        title="Save this workflow?"
        maxWidth="500px"
        footer={
          <>
            <Button
              variant="outline"
              onClick={() => setIsCommitModalOpen(false)}
              disabled={isCommitting}
            >
              Cancel
            </Button>
            <Button
              variant="primary"
              onClick={handleCommitProposal}
              isLoading={isCommitting}
              leftIcon={<CheckCircle size={16} />}
            >
              Confirm and save
            </Button>
          </>
        }
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem', fontSize: '0.875rem' }}>
          <p>
            This plan will appear on your dashboard.
          </p>

          <div
            style={{
              padding: '1rem',
              backgroundColor: 'var(--bg-tertiary)',
              borderRadius: 'var(--radius-md)',
              border: '1px solid var(--border-subtle)',
            }}
          >
            <h4 style={{ marginBottom: '0.5rem', color: 'var(--text-primary)' }}>
              {editableProposal?.title}
            </h4>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.35rem', color: 'var(--text-secondary)' }}>
              <div>• Tasks to create: <strong>{editableProposal?.tasks.length} tasks</strong></div>
              <div>
                • Dependencies:{' '}
                <strong>
                  {editableProposal?.tasks.reduce((acc, t) => acc + t.depends_on.length, 0)} task links
                </strong>
              </div>
            </div>
          </div>


        </div>
      </Modal>
    </div>
  );
}
