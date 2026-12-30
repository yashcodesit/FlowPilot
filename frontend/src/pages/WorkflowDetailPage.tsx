import { WorkflowPath } from '../components/workflow/WorkflowPath';
import React, { useEffect, useState, useCallback, useMemo, useRef } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import {
  ArrowLeft,
  Calendar,
  Clock,
  Plus,
  RefreshCw,
  GitBranch,
  CheckCircle2,
  ListTodo,
  AlertCircle,
} from 'lucide-react';
import { workflowsApi } from '../api/workflows';
import { tasksApi } from '../api/tasks';
import { schedulingApi } from '../api/scheduling';
import { Workflow } from '../types/workflow';
import { Task, TaskPriority, TaskStatus } from '../types/task';
import { WorkflowScheduleResponse } from '../types/schedule';
import { Button } from '../components/common/Button';
import { Card } from '../components/common/Card';
import { Badge } from '../components/common/Badge';
import { Modal } from '../components/common/Modal';
import { Input } from '../components/common/Input';
import { Textarea } from '../components/common/Textarea';
import { Loader } from '../components/common/Loader';
import { ErrorAlert } from '../components/common/ErrorAlert';
import { DependencyGraph, GraphNode } from '../components/workflow/DependencyGraph';
import { ScheduleTimeline } from '../components/workflow/ScheduleTimeline';
import { TaskCard } from '../components/workflow/TaskCard';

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
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [isRefreshingSchedule, setIsRefreshingSchedule] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  // Active Tab: 'tasks' | 'graph' | 'schedule'
  const [activeTab, setActiveTab] = useState<'tasks' | 'graph' | 'schedule'>('tasks');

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
      const schedule = taskList.every(task => task.estimated_hours != null)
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

  // Recalculate schedule explicitly
  const handleRefreshSchedule = async () => {
    setIsRefreshingSchedule(true);
    setError(null);
    try {
      const schedule = await schedulingApi.getSchedule(numericWorkflowId, route.current!.signal);
      setScheduleData(schedule);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not recalculate workflow schedule.');
    } finally {
      setIsRefreshingSchedule(false);
    }
  };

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
  };

  // Delete Task
  const handleDeleteTask = async (taskId: number) => {
    await tasksApi.delete(numericWorkflowId, taskId, route.current!.signal);
    // Remove from local state immediately
    setTasks((current) => current.filter((t) => t.id !== taskId));
    // Refresh schedule since task set changed
    try {
      const schedule = await schedulingApi.getSchedule(numericWorkflowId, route.current!.signal);
      setScheduleData(schedule);
    } catch {
      setScheduleData(null);
    }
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

  const allTasksMap = useMemo(() => {
    const map = new Map<number, Task>();
    tasks.forEach((t) => map.set(t.id, t));
    return map;
  }, [tasks]);

  // Transform tasks into GraphNode objects
  const graphNodes: GraphNode[] = useMemo(() => {
    return tasks.map((t) => ({
      id: t.id,
      label: t.title,
      description: t.description,
      priority: t.priority,
      status: t.status,
      estimated_hours: t.estimated_hours,
      dependencies: t.depends_on || [],
    }));
  }, [tasks]);

  // Derived metrics
  const completedCount = tasks.filter((t) => t.status === 'completed').length;
  const progressPercent = tasks.length > 0 ? Math.round((completedCount / tasks.length) * 100) : 0;
  const needsEstimate = tasks.some(task => task.estimated_hours == null);
  const totalHours = tasks.reduce((sum, t) => sum + (t.estimated_hours || 0), 0);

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
            {workflow.description && (
              <p style={{ marginTop: '0.375rem', maxWidth: '750px', fontSize: '0.925rem' }}>
                {workflow.description}
              </p>
            )}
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

      {/* Overview Stats Bar */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 200px), 1fr))',
          gap: '1rem',
        }}
      >
        <Card style={{ padding: '1rem 1.25rem' }}>
          <div style={{ fontSize: '0.75rem', color: 'var(--text-tertiary)', marginBottom: '0.25rem' }}>
            Completion Progress
          </div>
          <div style={{ fontSize: '1.5rem', fontWeight: 700, fontFamily: 'var(--font-display)' }}>
            {progressPercent}%
          </div>
          <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)' }}>
            {completedCount} of {tasks.length} tasks completed
          </div>
          <div
            style={{
              height: '4px',
              backgroundColor: 'var(--bg-tertiary)',
              borderRadius: '2px',
              overflow: 'hidden',
              marginTop: '0.5rem',
            }}
          >
            <div
              style={{
                height: '100%',
                width: `${progressPercent}%`,
                backgroundColor: progressPercent === 100 ? 'var(--status-completed)' : 'var(--primary)',
                transition: 'width 0.3s ease',
              }}
            />
          </div>
        </Card>

        <Card style={{ padding: '1rem 1.25rem' }}>
          <div style={{ fontSize: '0.75rem', color: 'var(--text-tertiary)', marginBottom: '0.25rem' }}>
            Total Work Effort
          </div>
          <div style={{ fontSize: '1.5rem', fontWeight: 700, fontFamily: 'var(--font-display)' }}>
            {needsEstimate ? 'Estimate required' : `${totalHours.toFixed(1)} hrs`}
          </div>
          <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)' }}>
            Cumulative task estimated duration
          </div>
        </Card>

        <Card style={{ padding: '1rem 1.25rem' }}>
          <div style={{ fontSize: '0.75rem', color: 'var(--text-tertiary)', marginBottom: '0.25rem' }}>
            Schedule Critical Path
          </div>
          <div style={{ fontSize: '1.5rem', fontWeight: 700, fontFamily: 'var(--font-display)', color: '#a8a8a8' }}>
            {needsEstimate ? 'Estimate required' : scheduleData ? `${scheduleData.total_duration_hours.toFixed(1)} hrs` : 'N/A'}
          </div>
          <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)' }}>
            Topological earliest-start execution
          </div>
        </Card>

        <Card style={{ padding: '1rem 1.25rem' }}>
          <div style={{ fontSize: '0.75rem', color: 'var(--text-tertiary)', marginBottom: '0.25rem' }}>
            Created Date
          </div>
          <div style={{ fontSize: '1.1rem', fontWeight: 600, marginTop: '0.25rem' }}>
            {new Date(workflow.created_at).toLocaleDateString(undefined, {
              month: 'short',
              day: 'numeric',
              year: 'numeric',
            })}
          </div>
          <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)' }}>
            Saved to your account
          </div>
        </Card>
      </div>

      <WorkflowPath nodes={graphNodes} />

      {/* Views Navigation Tabs */}
      <div
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          borderBottom: '1px solid var(--border-subtle)',
          gap: '0.5rem',
        }}
      >
        <button
          onClick={() => setActiveTab('tasks')}
          className="btn"
          style={{
            background: 'transparent',
            borderBottom: activeTab === 'tasks' ? '2px solid var(--primary)' : '2px solid transparent',
            color: activeTab === 'tasks' ? 'var(--text-primary)' : 'var(--text-secondary)',
            borderRadius: 0,
            padding: '0.75rem 1rem',
          }}
        >
          <ListTodo size={16} />
          <span>Tasks ({tasks.length})</span>
        </button>

        <button
          onClick={() => setActiveTab('graph')}
          className="btn"
          style={{
            background: 'transparent',
            borderBottom: activeTab === 'graph' ? '2px solid var(--primary)' : '2px solid transparent',
            color: activeTab === 'graph' ? 'var(--text-primary)' : 'var(--text-secondary)',
            borderRadius: 0,
            padding: '0.75rem 1rem',
          }}
        >
          <GitBranch size={16} />
          <span>Dependency Graph</span>
        </button>

        <button
          onClick={() => setActiveTab('schedule')}
          className="btn"
          style={{
            background: 'transparent',
            borderBottom: activeTab === 'schedule' ? '2px solid var(--primary)' : '2px solid transparent',
            color: activeTab === 'schedule' ? 'var(--text-primary)' : 'var(--text-secondary)',
            borderRadius: 0,
            padding: '0.75rem 1rem',
          }}
        >
          <Calendar size={16} />
          <span>Schedule & Timeline</span>
        </button>
      </div>

      {/* Tab 1: Tasks List */}
      {activeTab === 'tasks' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
          {tasks.length === 0 ? (
            <Card style={{ textAlign: 'center', padding: '3rem', color: 'var(--text-tertiary)' }}>
              No tasks in this workflow yet. Click "Add Task" to create one.
            </Card>
          ) : (
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fill, minmax(min(100%, 320px), 1fr))',
                gap: '1.25rem',
              }}
            >
              {tasks.map((task) => (
                <TaskCard
                  key={task.id}
                  task={task}
                  onStatusChange={handleStatusChange}
                  onDelete={handleDeleteTask}
                  allTasksMap={allTasksMap}
                />
              ))}
            </div>
          )}
        </div>
      )}

      {/* Tab 2: Interactive Dependency Graph */}
      {activeTab === 'graph' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <p style={{ fontSize: '0.8125rem' }}>
              Prerequisites flow from left to right. Nodes reflect actual database task IDs and real-time execution statuses.
            </p>
          </div>
          <DependencyGraph nodes={graphNodes} />
        </div>
      )}

      {/* Tab 3: Schedule View */}
      {activeTab === 'schedule' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
          <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
            <Button
              variant="outline"
              size="sm"
              onClick={handleRefreshSchedule}
              disabled={needsEstimate}
              isLoading={isRefreshingSchedule}
              leftIcon={<RefreshCw size={14} />}
            >
              Recalculate Schedule
            </Button>
          </div>

          {needsEstimate ? (
            <p>Estimate required. Add hours to each task before calculating the schedule.</p>
          ) : scheduleData ? (
            <ScheduleTimeline
              schedule={scheduleData.schedule}
              totalDurationHours={scheduleData.total_duration_hours}
            />
          ) : (
            <Card style={{ textAlign: 'center', padding: '2.5rem', color: 'var(--text-tertiary)' }}>
              Schedule data unavailable. Add tasks and dependencies to calculate critical path scheduling.
            </Card>
          )}
        </div>
      )}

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
