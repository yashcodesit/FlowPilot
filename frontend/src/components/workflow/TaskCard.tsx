import React, { useState } from 'react';
import { Clock, AlertCircle, ArrowRight, Trash2 } from 'lucide-react';
import { Task, TaskStatus } from '../../types/task';
import { Badge } from '../common/Badge';

interface TaskCardProps {
  task: Task;
  onStatusChange?: (taskId: number, newStatus: TaskStatus) => Promise<void>;
  onDelete?: (taskId: number) => Promise<void>;
  allTasksMap?: Map<number, Task>;
}

export const TaskCard: React.FC<TaskCardProps> = ({
  task,
  onStatusChange,
  onDelete,
  allTasksMap,
}) => {
  const [isUpdating, setIsUpdating] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleStatusSelect = async (e: React.ChangeEvent<HTMLSelectElement>) => {
    const newStatus = e.target.value as TaskStatus;
    if (newStatus === task.status || !onStatusChange) return;

    setIsUpdating(true);
    setError(null);
    try {
      await onStatusChange(task.id, newStatus);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update task status');
    } finally {
      setIsUpdating(false);
    }
  };

  const handleDeleteClick = () => {
    setConfirmDelete(true);
  };

  const handleDeleteConfirm = async () => {
    if (!onDelete) return;
    setIsDeleting(true);
    setError(null);
    try {
      await onDelete(task.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete task');
      setIsDeleting(false);
      setConfirmDelete(false);
    }
  };

  const handleDeleteCancel = () => {
    setConfirmDelete(false);
  };

  return (
    <div
      className="card card-hover"
      style={{
        display: 'flex',
        flexDirection: 'column',
        gap: '0.875rem',
        padding: '1.25rem',
      }}
    >
      {/* Header: ID, Badges, Status Select */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '0.5rem',
          flexWrap: 'wrap',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
          <span
            style={{
              fontFamily: 'var(--font-mono)',
              fontSize: '0.75rem',
              color: 'var(--text-tertiary)',
              backgroundColor: 'var(--bg-tertiary)',
              padding: '0.15rem 0.5rem',
              borderRadius: 'var(--radius-sm)',
            }}
          >
            #{task.id}
          </span>
          <Badge type="priority" value={task.priority} />
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
          {/* Status Dropdown */}
          <select
            value={task.status}
            onChange={handleStatusSelect}
            disabled={isUpdating || !onStatusChange}
            className="form-select"
            style={{
              padding: '0.25rem 0.5rem',
              fontSize: '0.75rem',
              fontWeight: 600,
              borderRadius: 'var(--radius-full)',
              width: 'auto',
              cursor: onStatusChange ? 'pointer' : 'default',
            }}
          >
            <option value="pending">Pending</option>
            <option value="in_progress">In Progress</option>
            <option value="completed">Completed</option>
            <option value="blocked">Blocked</option>
          </select>

          {/* Delete Button */}
          {onDelete && (
            <button
              onClick={handleDeleteClick}
              disabled={isDeleting}
              title="Delete task"
              style={{
                background: 'transparent',
                border: 'none',
                cursor: 'pointer',
                color: 'var(--text-tertiary)',
                display: 'flex',
                alignItems: 'center',
                padding: '0.25rem',
                borderRadius: 'var(--radius-sm)',
                transition: 'color var(--transition-fast)',
              }}
              onMouseEnter={(e) => ((e.currentTarget as HTMLButtonElement).style.color = '#939393')}
              onMouseLeave={(e) => ((e.currentTarget as HTMLButtonElement).style.color = 'var(--text-tertiary)')}
            >
              <Trash2 size={14} />
            </button>
          )}
        </div>
      </div>

      {/* Inline Delete Confirmation */}
      {confirmDelete && (
        <div
          style={{
            padding: '0.625rem 0.875rem',
            backgroundColor: 'rgba(111, 111, 111, 0.1)',
            border: '1px solid rgba(111, 111, 111, 0.3)',
            borderRadius: 'var(--radius-md)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '0.5rem',
            fontSize: '0.8125rem',
          }}
        >
          <span style={{ color: '#bbbbbb' }}>Delete this task permanently?</span>
          <div style={{ display: 'flex', gap: '0.5rem' }}>
            <button
              onClick={handleDeleteCancel}
              style={{
                background: 'transparent',
                border: '1px solid var(--border-medium)',
                color: 'var(--text-secondary)',
                borderRadius: 'var(--radius-sm)',
                padding: '0.2rem 0.6rem',
                fontSize: '0.75rem',
                cursor: 'pointer',
              }}
            >
              Cancel
            </button>
            <button
              onClick={handleDeleteConfirm}
              disabled={isDeleting}
              style={{
                background: 'rgba(111, 111, 111, 0.2)',
                border: '1px solid rgba(111, 111, 111, 0.4)',
                color: '#939393',
                borderRadius: 'var(--radius-sm)',
                padding: '0.2rem 0.6rem',
                fontSize: '0.75rem',
                cursor: 'pointer',
                fontWeight: 600,
              }}
            >
              {isDeleting ? 'Deleting…' : 'Confirm'}
            </button>
          </div>
        </div>
      )}

      {/* Task Title & Description */}
      <div>
        <h4 style={{ marginBottom: '0.25rem' }}>{task.title}</h4>
        {task.description && (
          <p style={{ fontSize: '0.8125rem', color: 'var(--text-secondary)' }}>
            {task.description}
          </p>
        )}
      </div>

      {/* Error state if status update or delete failed */}
      {error && (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: '0.375rem',
            color: '#939393',
            fontSize: '0.75rem',
          }}
        >
          <AlertCircle size={14} />
          <span>{error}</span>
        </div>
      )}

      {/* Footer: Estimated Duration & Dependencies */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          fontSize: '0.75rem',
          color: 'var(--text-tertiary)',
          paddingTop: '0.625rem',
          borderTop: '1px solid var(--border-subtle)',
          flexWrap: 'wrap',
          gap: '0.5rem',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.375rem' }}>
          <Clock size={13} style={{ color: 'var(--primary)' }} />
          <span>Duration: {task.estimated_hours != null ? `${task.estimated_hours} hrs` : 'Estimate required'}</span>
        </div>

        {task.depends_on && task.depends_on.length > 0 && (
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.375rem' }}>
            <ArrowRight size={13} style={{ color: 'var(--text-tertiary)' }} />
            <span>
              Depends on:{' '}
              {task.depends_on.map((depId) => {
                const depTask = allTasksMap?.get(depId);
                return (
                  <span
                    key={depId}
                    style={{
                      fontFamily: 'var(--font-mono)',
                      color: '#a8a8a8',
                      marginLeft: '0.25rem',
                    }}
                    title={depTask ? depTask.title : undefined}
                  >
                    #{depId}
                  </span>
                );
              })}
            </span>
          </div>
        )}
      </div>
    </div>
  );
};
