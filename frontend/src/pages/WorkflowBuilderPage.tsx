import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Sparkles,
  ArrowRight,
  Plus,
  Trash2,
  Clock,
  CheckCircle,
  AlertTriangle,
  RotateCcw,
  Edit3,
  Calendar,
  Layers,
  HelpCircle,
} from 'lucide-react';
import { generationApi } from '../api/generation';
import { proposalsApi } from '../api/proposals';
import {
  GeneratedTaskProposal,
  WorkflowGenerateRequest,
  WorkflowGenerationResponse,
  WorkflowProposal,
} from '../types/proposal';
import { TaskPriority } from '../types/task';
import { Button } from '../components/common/Button';
import { Card } from '../components/common/Card';
import { Input } from '../components/common/Input';
import { Textarea } from '../components/common/Textarea';
import { Badge } from '../components/common/Badge';
import { Modal } from '../components/common/Modal';
import { ErrorAlert } from '../components/common/ErrorAlert';
import { DependencyGraph, GraphNode } from '../components/workflow/DependencyGraph';
import { ScheduleTimeline } from '../components/workflow/ScheduleTimeline';

const EXAMPLE_PROMPTS = [
  'Build and deploy a responsive portfolio website with Next.js, contact form, SEO optimization, and Vercel hosting.',
  'Organize a two-week product launch: market research, landing page development, QA, marketing preparation, and launch coordination.',
  'Migrate legacy MySQL database to PostgreSQL with zero-downtime replication, schema migration, and data verification.',
];

const MAX_PROPOSAL_TASKS = 30;
const MAX_GOAL_LENGTH = 5000;
const GOAL_WARNING_THRESHOLD = 4500;

export const WorkflowBuilderPage: React.FC = () => {
  const navigate = useNavigate();

  // Form State
  const [goal, setGoal] = useState('');
  const [deadlineDays, setDeadlineDays] = useState<number | ''>('');
  const [hoursPerDay, setHoursPerDay] = useState<number | ''>(4);
  const [experienceLevel, setExperienceLevel] = useState<'beginner' | 'intermediate' | 'advanced'>('intermediate');
  const [additionalContext, setAdditionalContext] = useState('');

  // Generation & Review State
  const [isGenerating, setIsGenerating] = useState(false);
  const [generationResponse, setGenerationResponse] = useState<WorkflowGenerationResponse | null>(null);
  const [editableProposal, setEditableProposal] = useState<WorkflowProposal | null>(null);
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
      deadline_days: deadlineDays ? Number(deadlineDays) : null,
      hours_per_day: hoursPerDay ? Number(hoursPerDay) : null,
      experience_level: experienceLevel,
      additional_context: additionalContext.trim() || null,
    };

    try {
      const response = await generationApi.generate(payload);
      setGenerationResponse(response);
      setEditableProposal(response.proposal);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'AI generation failed. Please try again or refine your prompt.');
    } finally {
      setIsGenerating(false);
    }
  };

  // Editing Proposed Tasks
  const handleUpdateTask = (index: number, updatedFields: Partial<GeneratedTaskProposal>) => {
    if (!editableProposal) return;
    const newTasks = [...editableProposal.tasks];
    newTasks[index] = { ...newTasks[index], ...updatedFields };
    setEditableProposal({ ...editableProposal, tasks: newTasks });
  };

  const handleAddTask = () => {
    if (!editableProposal || editableProposal.tasks.length >= MAX_PROPOSAL_TASKS) return;
    const refs = new Set(editableProposal.tasks.map((task) => task.ref));
    let nextIndex = 1;
    while (refs.has(`T${nextIndex}`)) nextIndex++;
    const newRef = `T${nextIndex}`;
    const newTask: GeneratedTaskProposal = {
      ref: newRef,
      title: `New Task ${nextIndex}`,
      description: '',
      priority: 'medium',
      estimated_hours: 2.0,
      depends_on: [],
    };
    setEditableProposal({ ...editableProposal, tasks: [...editableProposal.tasks, newTask] });
  };

  const handleDeleteTask = (index: number) => {
    if (!editableProposal || editableProposal.tasks.length <= 1) {
      setError('A workflow must contain at least one task.');
      return;
    }
    const taskToDelete = editableProposal.tasks[index];
    // Remove task and clean up dependencies on this task
    const newTasks = editableProposal.tasks
      .filter((_, idx) => idx !== index)
      .map((t) => ({
        ...t,
        depends_on: t.depends_on.filter((dep) => dep !== taskToDelete.ref),
      }));
    setEditableProposal({ ...editableProposal, tasks: newTasks });
  };

  const handleToggleDependency = (taskIndex: number, prereqRef: string) => {
    if (!editableProposal) return;
    const targetTask = editableProposal.tasks[taskIndex];
    if (targetTask.ref === prereqRef) return; // Self dependency prevented

    const hasDep = targetTask.depends_on.includes(prereqRef);
    const newDeps = hasDep
      ? targetTask.depends_on.filter((d) => d !== prereqRef)
      : [...targetTask.depends_on, prereqRef];

    handleUpdateTask(taskIndex, { depends_on: newDeps });
  };

  // Commit Approved Proposal to Database
  const handleCommitProposal = async () => {
    if (!editableProposal) return;

    setIsCommitting(true);
    setError(null);
    try {
      const result = await proposalsApi.commit(editableProposal);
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
      priority: task.priority,
      estimated_hours: task.estimated_hours,
      dependencies: task.depends_on,
    }));
  }, [editableProposal]);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '2rem' }}>
      {/* Page Header */}
      <div>
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '0.25rem' }}>
          <span
            style={{
              fontFamily: 'var(--font-mono)',
              fontSize: '0.75rem',
              color: 'var(--primary)',
              backgroundColor: 'var(--primary-glow)',
              padding: '0.15rem 0.5rem',
              borderRadius: 'var(--radius-sm)',
            }}
          >
            AI ORCHESTRATION ENGINE
          </span>
        </div>
        <h2>AI Workflow Builder</h2>
        <p>
          Input your messy project brief or goals. FlowPilot's AI generates an actionable DAG workflow with prerequisite ordering and time estimates for your review.
        </p>
      </div>

      <ErrorAlert message={error || ''} onDismiss={() => setError(null)} />

      {/* Step 1: Prompt Input Form (Only if no proposal is currently active or user wants to re-prompt) */}
      {!editableProposal ? (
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
                placeholder="e.g. Build an end-to-end e-commerce store with Stripe payments, Next.js frontend, product catalog, user auth, and production deployment..."
                value={goal}
                onChange={(e) => setGoal(e.target.value)}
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
                    onClick={() => setGoal(promptText)}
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
                    {promptText.substring(0, 55)}...
                  </button>
                ))}
              </div>
            </div>

            {/* Planning Constraints */}
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 200px), 1fr))',
                gap: '1rem',
                paddingTop: '1.25rem',
                borderTop: '1px solid var(--border-subtle)',
                marginBottom: '1.5rem',
              }}
            >
              <Input
                label="Target Deadline (Calendar Days)"
                type="number"
                min={1}
                max={365}
                placeholder="e.g. 14"
                value={deadlineDays}
                onChange={(e) => setDeadlineDays(e.target.value === '' ? '' : Number(e.target.value))}
                disabled={isGenerating}
                hint="Optional deadline in days"
              />

              <Input
                label="Available Effort (Hours / Day)"
                type="number"
                min={1}
                max={24}
                step={0.5}
                placeholder="e.g. 4.0"
                value={hoursPerDay}
                onChange={(e) => setHoursPerDay(e.target.value === '' ? '' : Number(e.target.value))}
                disabled={isGenerating}
                hint="Used for schedule feasibility"
              />

              <div className="form-group">
                <label className="form-label">Familiarity Level</label>
                <select
                  value={experienceLevel}
                  onChange={(e) => setExperienceLevel(e.target.value as any)}
                  className="form-select"
                  disabled={isGenerating}
                >
                  <option value="beginner">Beginner (Detailed, smaller steps)</option>
                  <option value="intermediate">Intermediate (Standard scope)</option>
                  <option value="advanced">Advanced (High-level execution)</option>
                </select>
                <p className="form-hint">Adjusts task decomposition depth</p>
              </div>
            </div>

            {/* Optional Additional Context */}
            <div style={{ marginBottom: '1.75rem' }}>
              <Input
                label="Additional Constraints / Preferences (Optional)"
                placeholder="e.g. Exclude legacy systems; prioritize mobile responsiveness; use PostgreSQL..."
                value={additionalContext}
                onChange={(e) => setAdditionalContext(e.target.value)}
                disabled={isGenerating}
              />
            </div>

            {/* Submit Action */}
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '1rem' }}>
              <div style={{ fontSize: '0.8125rem', color: 'var(--text-tertiary)' }}>
                {isGenerating && (
                  <span style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', color: '#a8a8a8' }}>
                    <Sparkles size={16} className="animate-spin" />
                    AI is planning tasks and computing topological schedule (5-15s)...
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
      ) : (
        /* Step 2: Human Review, Editing, and Approval Stage */
        <div style={{ display: 'flex', flexDirection: 'column', gap: '1.75rem' }} className="animate-fade-in">
          {/* Header Action Bar */}
          <div
            className="card"
            style={{
              padding: '1.25rem 1.5rem',
              display: 'flex',
              flexWrap: 'wrap',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: '1rem',
              backgroundColor: 'var(--bg-glass)',
              borderColor: 'var(--border-medium)',
            }}
          >
            <div>
              <span
                style={{
                  fontFamily: 'var(--font-mono)',
                  fontSize: '0.75rem',
                  color: '#969696',
                  backgroundColor: 'rgba(150, 150, 150, 0.12)',
                  padding: '0.15rem 0.5rem',
                  borderRadius: 'var(--radius-sm)',
                  fontWeight: 600,
                }}
              >
                DRAFT PROPOSAL — REVIEW & EDIT
              </span>
              <p style={{ fontSize: '0.8125rem', color: 'var(--text-secondary)', marginTop: '0.25rem' }}>
                This workflow is generated for review and has NOT been saved to the database yet. Edit tasks, durations, or dependencies before approving.
              </p>
            </div>

            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.75rem' }}>
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  setEditableProposal(null);
                  setGenerationResponse(null);
                }}
                leftIcon={<RotateCcw size={15} />}
              >
                Discard & Start Over
              </Button>

              <Button
                variant="primary"
                size="sm"
                onClick={() => setIsCommitModalOpen(true)}
                leftIcon={<CheckCircle size={16} />}
                disabled={isCommitting}
              >
                Approve & Commit Workflow
              </Button>
            </div>
          </div>

          {/* Workflow Title & Overview Editing */}
          <Card>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
              <Input
                label="Workflow Title"
                value={editableProposal.title}
                onChange={(e) => setEditableProposal({ ...editableProposal, title: e.target.value })}
                required
              />
              <Textarea
                label="Workflow Description"
                rows={2}
                value={editableProposal.description || ''}
                onChange={(e) =>
                  setEditableProposal({ ...editableProposal, description: e.target.value || null })
                }
              />
            </div>
          </Card>

          {/* Interactive DAG Visualizer */}
          <div>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '0.75rem' }}>
              <h4>Live Dependency Graph</h4>
              <span style={{ fontSize: '0.75rem', color: 'var(--text-tertiary)' }}>
                Drag canvas to pan • Scroll to zoom
              </span>
            </div>
            <DependencyGraph nodes={graphNodes} />
          </div>

          {/* Schedule Timeline Preview */}
          {generationResponse?.proposal === editableProposal ? (
            <div>
              <h4 style={{ marginBottom: '0.75rem' }}>Estimated Earliest-Start Schedule</h4>
              <ScheduleTimeline
                schedule={generationResponse.schedule}
                totalDurationHours={generationResponse.total_duration_hours}
                deadlineWarning={generationResponse.deadline_warning}
              />
            </div>
          ) : (
            <p>The schedule will be recalculated when you save your edits.</p>
          )}

          {/* Editable Task List */}
          <div>
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                marginBottom: '1rem',
              }}
            >
              <h4>Proposed Tasks ({editableProposal.tasks.length})</h4>
              <Button variant="secondary" size="sm" onClick={handleAddTask} disabled={editableProposal.tasks.length >= MAX_PROPOSAL_TASKS} leftIcon={<Plus size={15} />}>
                Add Task
              </Button>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
              {editableProposal.tasks.map((task, index) => (
                <Card
                  key={task.ref}
                  style={{
                    padding: '1.25rem',
                    border: '1px solid var(--border-medium)',
                  }}
                >
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'flex-start',
                      justifyContent: 'space-between',
                      gap: '1rem',
                      marginBottom: '0.875rem',
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flex: 1 }}>
                      <span
                        style={{
                          fontFamily: 'var(--font-mono)',
                          fontSize: '0.8125rem',
                          fontWeight: 700,
                          color: '#a8a8a8',
                          backgroundColor: 'var(--bg-tertiary)',
                          padding: '0.2rem 0.5rem',
                          borderRadius: 'var(--radius-sm)',
                        }}
                      >
                        {task.ref}
                      </span>
                      <input
                        className="form-input"
                        style={{ fontWeight: 600, fontSize: '0.95rem' }}
                        value={task.title}
                        onChange={(e) => handleUpdateTask(index, { title: e.target.value })}
                        placeholder="Task title"
                      />
                    </div>

                    <button
                      type="button"
                      onClick={() => handleDeleteTask(index)}
                      className="btn btn-ghost btn-sm"
                      style={{ color: '#939393' }}
                      title="Delete task"
                    >
                      <Trash2 size={16} />
                    </button>
                  </div>

                  <div style={{ marginBottom: '0.875rem' }}>
                    <textarea
                      rows={2}
                      className="form-textarea"
                      style={{ fontSize: '0.8125rem' }}
                      value={task.description || ''}
                      onChange={(e) => handleUpdateTask(index, { description: e.target.value || null })}
                      placeholder="Task description and deliverables..."
                    />
                  </div>

                  <div
                    style={{
                      display: 'grid',
                      gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 160px), 1fr))',
                      gap: '0.75rem',
                      alignItems: 'center',
                    }}
                  >
                    <div>
                      <label style={{ fontSize: '0.75rem', color: 'var(--text-tertiary)', display: 'block', marginBottom: '0.25rem' }}>
                        Priority
                      </label>
                      <select
                        value={task.priority}
                        onChange={(e) => handleUpdateTask(index, { priority: e.target.value as TaskPriority })}
                        className="form-select"
                        style={{ fontSize: '0.8125rem', padding: '0.35rem 0.6rem' }}
                      >
                        <option value="low">Low</option>
                        <option value="medium">Medium</option>
                        <option value="high">High</option>
                        <option value="urgent">Urgent</option>
                      </select>
                    </div>

                    <div>
                      <label style={{ fontSize: '0.75rem', color: 'var(--text-tertiary)', display: 'block', marginBottom: '0.25rem' }}>
                        Estimated Duration (Hours)
                      </label>
                      <input
                        type="number"
                        min={0.1}
                        max={1000}
                        step={0.5}
                        className="form-input"
                        style={{ fontSize: '0.8125rem', padding: '0.35rem 0.6rem' }}
                        value={task.estimated_hours}
                        onChange={(e) =>
                          handleUpdateTask(index, { estimated_hours: Math.max(0.1, parseFloat(e.target.value) || 1) })
                        }
                      />
                    </div>

                    {/* Prerequisite Dependencies Multi-Select */}
                    <div style={{ gridColumn: '1 / -1' }}>
                      <label style={{ fontSize: '0.75rem', color: 'var(--text-tertiary)', display: 'block', marginBottom: '0.25rem' }}>
                        Prerequisite Dependencies (Must finish before {task.ref}):
                      </label>
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.375rem' }}>
                        {editableProposal.tasks
                          .filter((other) => other.ref !== task.ref)
                          .map((other) => {
                            const isSelected = task.depends_on.includes(other.ref);
                            return (
                              <button
                                key={other.ref}
                                type="button"
                                onClick={() => handleToggleDependency(index, other.ref)}
                                style={{
                                  fontSize: '0.75rem',
                                  padding: '0.2rem 0.5rem',
                                  borderRadius: 'var(--radius-sm)',
                                  border: `1px solid ${isSelected ? 'var(--primary)' : 'var(--border-subtle)'}`,
                                  backgroundColor: isSelected ? 'var(--primary-glow)' : 'var(--bg-tertiary)',
                                  color: isSelected ? 'white' : 'var(--text-secondary)',
                                  cursor: 'pointer',
                                  transition: 'all var(--transition-fast)',
                                }}
                              >
                                {isSelected ? '✓ ' : '+ '}
                                {other.ref}: {other.title.substring(0, 18)}
                              </button>
                            );
                          })}
                        {editableProposal.tasks.length === 1 && (
                          <span style={{ fontSize: '0.75rem', color: 'var(--text-tertiary)' }}>
                            No other tasks available to depend on.
                          </span>
                        )}
                      </div>
                    </div>
                  </div>
                </Card>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Confirmation Modal Before Atomic Commit */}
      <Modal
        isOpen={isCommitModalOpen}
        onClose={() => !isCommitting && setIsCommitModalOpen(false)}
        title="Approve and Commit Workflow"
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
              Confirm & Save Workflow
            </Button>
          </>
        }
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem', fontSize: '0.875rem' }}>
          <p>
            You are about to persist this AI-generated workflow to the database.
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
                • Total dependencies:{' '}
                <strong>
                  {editableProposal?.tasks.reduce((acc, t) => acc + t.depends_on.length, 0)} dependency relations
                </strong>
              </div>
              <div>• Execution mode: Atomic single-transaction persistence</div>
            </div>
          </div>

          <p style={{ color: 'var(--text-tertiary)', fontSize: '0.8125rem' }}>
            Ownership will be linked to your authenticated profile. All tasks and relations are saved atomically.
          </p>
        </div>
      </Modal>
    </div>
  );
};
