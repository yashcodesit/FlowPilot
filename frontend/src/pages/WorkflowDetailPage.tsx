import { TaskEditor } from '../components/workflow/TaskEditor';
import React, { useEffect, useState, useCallback, useMemo, useRef } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { ArrowLeft, Plus, GitBranch } from 'lucide-react';
import { workflowsApi } from '../api/workflows';
import { tasksApi } from '../api/tasks';
import { schedulingApi } from '../api/scheduling';
import { Workflow } from '../types/workflow';
import { Task, TaskPriority, TaskStatus } from '../types/task';
import { WorkflowScheduleResponse } from '../types/schedule';
import { Button } from '../components/common/Button';
import { Badge } from '../components/common/Badge';
import { Modal } from '../components/common/Modal';
import { Input } from '../components/common/Input';
import { Textarea } from '../components/common/Textarea';
import { Loader } from '../components/common/Loader';
import { ErrorAlert } from '../components/common/ErrorAlert';
import type { GraphNode } from '../components/workflow/DependencyGraph';
import { ScheduleTimeline } from '../components/workflow/ScheduleTimeline';

export const WorkflowDetailPage: React.FC = () => {
  const { workflowId } = useParams<{ workflowId: string }>();
  return <WorkflowDetail key={workflowId} numericWorkflowId={Number(workflowId)} />;
};

const WorkflowDetail = ({ numericWorkflowId }: { numericWorkflowId: number }) => {
  const navigate = useNavigate();
  const route = useRef<AbortController | null>(null);

  const [workflow, setWorkflow] = useState<Workflow | null>(null);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [scheduleData, setScheduleData] = useState<WorkflowScheduleResponse | null>(null);
  const [changes, setChanges] = useState<string[]>([]);
  const scheduleVersion = useRef(0);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<GraphNode | null>(null);

  // New Task Modal State
  const [isTaskModalOpen, setIsTaskModalOpen] = useState<boolean>(false);
  const [newTaskTitle, setNewTaskTitle] = useState('');
  const [newTaskDesc, setNewTaskDesc] = useState('');
  const [newTaskPriority, setNewTaskPriority] = useState<TaskPriority>('medium');
  const [newTaskHours, setNewTaskHours] = useState<number | ''>(2);
  const [isCreatingTask, setIsCreatingTask] = useState<boolean>(false);

  // New Dependency Modal State
  const [isDepModalOpen, setIsDepModalOpen] = useState<boolean>(false);
  const [depTaskId, setDepTaskId] = useState<number | ''>('');
  const [prereqTaskId, setPrereqTaskId] = useState<number | ''>('');
  const [isAddingDep, setIsAddingDep] = useState<boolean>(false);

  const fetchWorkflowData = useCallback(async (signal: AbortSignal) => {
    scheduleVersion.current++;
    setChanges([]);
    if (signal.aborted) return;
    if (isNaN(numericWorkflowId)) {
      setError('Invalid workflow ID.');
      setIsLoading(false);
      return;
    }

    setIsLoading(true);
    setError(null);
    try {
      const [wf, taskList] = await Promise.all([
        workflowsApi.getById(numericWorkflowId, signal),
        tasksApi.withDependencies(numericWorkflowId, signal),
      ]);
      if (signal.aborted) return;
      setWorkflow(wf);
      setTasks(taskList);
      const schedule = taskList.every(task => task.status === 'completed' || task.estimated_hours != null)
        ? await schedulingApi.getSchedule(numericWorkflowId, signal).catch(() => null)
        : null;
      if (!signal.aborted) setScheduleData(schedule);
    } catch (err) {
      if (!signal.aborted) setError(err instanceof Error ? err.message : 'Failed to load workflow details.');
    } finally {
      if (!signal.aborted) setIsLoading(false);
    }
  }, [numericWorkflowId]);

  useEffect(() => {
    const controller = new AbortController();
    route.current = controller;
    void fetchWorkflowData(controller.signal);
    return () => controller.abort();
  }, [fetchWorkflowData]);

  // Update Task Status
  const handleStatusChange = async (taskId: number, newStatus: TaskStatus) => {
    // Optimistic UI update
    const previousStatus = tasks.find(task => task.id === taskId)?.status;
    setTasks((current) =>
      current.map((t) => (t.id === taskId ? { ...t, status: newStatus } : t))
    );

    try {
      await tasksApi.updateStatus(numericWorkflowId, taskId, newStatus, route.current!.signal);
    } catch (err) {
      // Rollback to authoritative state
      if (previousStatus) setTasks(current => current.map(task =>
        task.id === taskId ? { ...task, status: previousStatus } : task
      ));
      throw err;
    }
    const signal = route.current!.signal;
    const version = ++scheduleVersion.current;
    if (tasks.some(t => t.estimated_hours == null && (t.id === taskId ? newStatus : t.status) !== 'completed')) {
      setScheduleData(null);
      setChanges([]);
      return;
    }
    const next = await schedulingApi.getSchedule(numericWorkflowId, signal).catch(() => null);
    if (signal.aborted || version !== scheduleVersion.current) return;
    setScheduleData(next);
    if (!next) {
      setChanges([]);
      setError('Status saved. Could not refresh the schedule. Retry to see new dates.');
      return;
    }
    const describe = (plan: WorkflowScheduleResponse | null, id: number) => {
      if (plan?.paused_task_ids?.includes(id)) return 'Paused';
      const row = plan?.schedule.find(item => item.task_id === id);
      if (!row) return 'Off timeline';
      return row.start_date === row.finish_date ? row.finish_date : row.start_date + ' – ' + row.finish_date;
    };
    const moved = tasks.flatMap(task => {
      const before = describe(scheduleData, task.id);
      const after = task.id === taskId && newStatus === 'completed' ? 'Done' : describe(next, task.id);
      return before === after ? [] : [task.title + ' · ' + before + ' → ' + after];
    });
    setChanges(moved.length ? moved : ['No task dates changed.']);
  };

  // Create Task manually
  const handleCreateTask = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTaskTitle.trim()) return;

    setIsCreatingTask(true);
    setError(null);
    try {
      await tasksApi.create(numericWorkflowId, {
        title: newTaskTitle.trim(),
        description: newTaskDesc.trim() || null,
        priority: newTaskPriority,
        estimated_hours: newTaskHours ? Number(newTaskHours) : null,
      }, route.current!.signal);

      setIsTaskModalOpen(false);
      setNewTaskTitle('');
      setNewTaskDesc('');
      setNewTaskPriority('medium');
      setNewTaskHours(2);
      await fetchWorkflowData(route.current!.signal);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create task.');
    } finally {
      setIsCreatingTask(false);
    }
  };

  // Add Dependency manually
  const handleAddDependency = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!depTaskId || !prereqTaskId) return;

    if (depTaskId === prereqTaskId) {
      setError('A task cannot depend on itself.');
      return;
    }

    setIsAddingDep(true);
    setError(null);
    try {
      await tasksApi.addDependency(numericWorkflowId, Number(depTaskId), Number(prereqTaskId), route.current!.signal);
      setIsDepModalOpen(false);
      setDepTaskId('');
      setPrereqTaskId('');
      await fetchWorkflowData(route.current!.signal);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to add dependency relation.');
    } finally {
      setIsAddingDep(false);
    }
  };

  // Transform tasks into GraphNode objects
  const graphNodes: GraphNode[] = useMemo(() => {
    return tasks.map((t) => ({
      id: t.id,
      label: t.title,
      description: t.description,
      done_when: t.done_when,
      priority: t.priority,
      status: t.status,
      estimated_hours: t.estimated_hours,
      dependencies: t.depends_on || [],
    }));
  }, [tasks]);

  if (isLoading) {
    return <Loader fullPage message="Loading workflow details..." />;
  }

  if (!workflow) {
    return (
      <div style={{ textAlign: 'center', padding: '3rem' }}>
        <ErrorAlert message={error || 'Workflow not found or access denied.'} />
        <Button variant="secondary" onClick={() => navigate('/dashboard')} leftIcon={<ArrowLeft size={16} />}>
          Back to Dashboard
        </Button>
      </div>
    );
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '1.75rem' }}>
      {/* Top Navigation & Workflow Header */}
      <div>
        <button
          onClick={() => navigate('/dashboard')}
          className="btn btn-ghost btn-sm"
          style={{ marginBottom: '0.75rem', paddingLeft: 0 }}
        >
          <ArrowLeft size={16} /> Back to Dashboard
        </button>

        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'flex-start',
            justifyContent: 'space-between',
            gap: '1rem',
          }}
        >
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.625rem', marginBottom: '0.375rem' }}>
              <span
                style={{
                  fontFamily: 'var(--font-mono)',
                  fontSize: '0.8125rem',
                  color: 'var(--text-tertiary)',
                  backgroundColor: 'var(--bg-tertiary)',
                  padding: '0.15rem 0.5rem',
                  borderRadius: 'var(--radius-sm)',
                }}
              >
                WORKFLOW #{workflow.id}
              </span>
              <Badge type="status" value={workflow.status} />
            </div>
            <h2>{workflow.title}</h2>
            {workflow.description && <details>
              <summary>Project details</summary>
              <p>{workflow.description}</p>
            </details>}
          </div>

          <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
            <Button
              variant="outline"
              size="sm"
              onClick={() => setIsDepModalOpen(true)}
              leftIcon={<GitBranch size={15} />}
              disabled={tasks.length < 2}
            >
              Add Dependency
            </Button>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => setIsTaskModalOpen(true)}
              leftIcon={<Plus size={15} />}
            >
              Add Task
            </Button>
          </div>
        </div>
      </div>

      <ErrorAlert message={error || ''} onDismiss={() => setError(null)} />

      {changes.length > 0 && <div className="card" role="status">
        <strong>Schedule updated</strong>
        {changes.map((change, i) => <p key={i}>{change}</p>)}
        <Button size="sm" variant="outline" onClick={() => setChanges([])}>Dismiss</Button>
      </div>}
      <ScheduleTimeline nodes={graphNodes} plan={scheduleData}
        onEdit={id => setEditing(graphNodes.find(node => node.id === id) ?? null)}
        onRetry={() => fetchWorkflowData(route.current!.signal)}
        onStatus={handleStatusChange}
        onAdjust={async (settings, apply) => {
          const result = await schedulingApi.adjust(numericWorkflowId, settings, apply, route.current!.signal);
          if (apply) {
            scheduleVersion.current++;
            setChanges([]);
            setScheduleData(result);
          }
          return result;
        }} />
      {editing && <TaskEditor node={editing} nodes={graphNodes} onClose={() => setEditing(null)}
        onSave={async fields => {
          await tasksApi.update(numericWorkflowId, Number(editing.id), fields, route.current!.signal);
          setEditing(null);
          await fetchWorkflowData(route.current!.signal);
        }}
        onDelete={async () => {
          await tasksApi.delete(numericWorkflowId, Number(editing.id), route.current!.signal);
          setEditing(null);
          await fetchWorkflowData(route.current!.signal);
        }} />}

      {/* Modal: Create Task Manually */}
      <Modal
        isOpen={isTaskModalOpen}
        onClose={() => setIsTaskModalOpen(false)}
        title="Add Task to Workflow"
        footer={
          <>
            <Button variant="outline" onClick={() => setIsTaskModalOpen(false)}>
              Cancel
            </Button>
            <Button
              variant="primary"
              type="submit"
              form="create-task-form"
              isLoading={isCreatingTask}
              leftIcon={<Plus size={16} />}
            >
              Create Task
            </Button>
          </>
        }
      >
        <form id="create-task-form" onSubmit={handleCreateTask} style={{ display: 'flex', flexDirection: 'column', gap: '0.875rem' }}>
          <Input
            label="Task Title"
            value={newTaskTitle}
            onChange={(e) => setNewTaskTitle(e.target.value)}
            placeholder="e.g. Conduct usability testing"
            required
          />

          <Textarea
            label="Task Description"
            rows={2}
            value={newTaskDesc}
            onChange={(e) => setNewTaskDesc(e.target.value)}
            placeholder="Deliverables and completion criteria..."
          />

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 10rem), 1fr))', gap: '0.75rem' }}>
            <div className="form-group">
              <label className="form-label">Priority</label>
              <select
                className="form-select"
                value={newTaskPriority}
                onChange={(e) => setNewTaskPriority(e.target.value as TaskPriority)}
              >
                <option value="low">Low</option>
                <option value="medium">Medium</option>
                <option value="high">High</option>
                <option value="urgent">Urgent</option>
              </select>
            </div>

            <Input
              label="Estimated Duration (Hours)"
              type="number"
              min={0.1}
              max={10000}
              step="any"
              value={newTaskHours}
              onChange={(e) => setNewTaskHours(e.target.value === '' ? '' : Number(e.target.value))}
            />
          </div>
        </form>
      </Modal>

      {/* Modal: Add Dependency Manually */}
      <Modal
        isOpen={isDepModalOpen}
        onClose={() => setIsDepModalOpen(false)}
        title="Create Task Dependency"
        footer={
          <>
            <Button variant="outline" onClick={() => setIsDepModalOpen(false)}>
              Cancel
            </Button>
            <Button
              variant="primary"
              type="submit"
              form="add-dependency-form"
              isLoading={isAddingDep}
              leftIcon={<GitBranch size={16} />}
            >
              Add Dependency
            </Button>
          </>
        }
      >
        <form id="add-dependency-form" onSubmit={handleAddDependency} style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
          <p style={{ fontSize: '0.8125rem', color: 'var(--text-secondary)' }}>
            Specify which task must complete before another task can begin. NetworkX validates DAG acyclicity on the server.
          </p>

          <div className="form-group">
            <label className="form-label">Dependent Task (Cannot start until prerequisite completes)</label>
            <select
              className="form-select"
              value={depTaskId}
              onChange={(e) => setDepTaskId(e.target.value === '' ? '' : Number(e.target.value))}
              required
            >
              <option value="">Select dependent task...</option>
              {tasks.map((t) => (
                <option key={t.id} value={t.id}>
                  #{t.id}: {t.title}
                </option>
              ))}
            </select>
          </div>

          <div className="form-group">
            <label className="form-label">Prerequisite Task (Must finish first)</label>
            <select
              className="form-select"
              value={prereqTaskId}
              onChange={(e) => setPrereqTaskId(e.target.value === '' ? '' : Number(e.target.value))}
              required
            >
              <option value="">Select prerequisite task...</option>
              {tasks
                .filter((t) => t.id !== depTaskId)
                .map((t) => (
                  <option key={t.id} value={t.id}>
                    #{t.id}: {t.title}
                  </option>
                ))}
            </select>
          </div>
        </form>
      </Modal>
    </div>
  );
};
