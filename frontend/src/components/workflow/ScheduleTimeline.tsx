import React from 'react';
import { Clock, Calendar, CheckCircle2 } from 'lucide-react';
import { WorkflowScheduleItem } from '../../types/schedule';
import { ScheduledTaskItem } from '../../types/proposal';

interface ScheduleTimelineProps {
  schedule: Array<WorkflowScheduleItem | ScheduledTaskItem>;
  totalDurationHours: number;
  deadlineWarning?: string | null;
}

export const ScheduleTimeline: React.FC<ScheduleTimelineProps> = ({
  schedule,
  totalDurationHours,
  deadlineWarning,
}) => {
  if (!schedule || !schedule.length) {
    return (
      <div
        className="card"
        style={{
          padding: '2rem',
          textAlign: 'center',
          color: 'var(--text-tertiary)',
        }}
      >
        No schedule timeline generated yet.
      </div>
    );
  }

  const maxHour = Math.max(totalDurationHours, 1);

  return (
    <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
      {/* Schedule Summary Banner */}
      <div
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '1rem',
          paddingBottom: '1rem',
          borderBottom: '1px solid var(--border-subtle)',
        }}
      >
        <div>
          <h4 style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '0.25rem' }}>
            <Calendar size={18} style={{ color: 'var(--primary)' }} />
            Earliest finish time
          </h4>
          <p style={{ fontSize: '0.8125rem' }}>
            Each task starts as soon as its prerequisites finish. Overlapping tasks can shorten the time needed to finish the plan.
          </p>
        </div>

        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: '0.625rem',
            padding: '0.5rem 1rem',
            backgroundColor: 'var(--bg-tertiary)',
            borderRadius: 'var(--radius-md)',
            border: '1px solid var(--border-medium)',
          }}
        >
          <Clock size={16} style={{ color: '#a8a8a8' }} />
          <span style={{ fontSize: '0.875rem', fontWeight: 600 }}>
            Total Elapsed Time:{' '}
            <span style={{ color: '#a8a8a8', fontFamily: 'var(--font-mono)' }}>
              {totalDurationHours.toFixed(1)} hrs
            </span>
          </span>
        </div>
      </div>

      {/* Deadline Feasibility Warning */}
      {deadlineWarning && (
        <div
          style={{
            padding: '0.75rem 1rem',
            backgroundColor: 'rgba(150, 150, 150, 0.12)',
            border: '1px solid rgba(150, 150, 150, 0.3)',
            borderRadius: 'var(--radius-md)',
            color: '#c2c2c2',
            fontSize: '0.8125rem',
            lineHeight: 1.4,
          }}
        >
          {deadlineWarning}
        </div>
      )}

      {/* Timeline Gantt-Style Bar Graph */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: '0.875rem' }}>
        {schedule.map((item, idx) => {
          const taskRef = 'task_ref' in item ? item.task_ref : `T#${item.task_id}`;
          const leftPercent = (item.earliest_start_hour / maxHour) * 100;
          const widthPercent = Math.max(
            ((item.earliest_finish_hour - item.earliest_start_hour) / maxHour) * 100,
            2.5
          );

          return (
            <div
              key={`schedule-item-${idx}`}
              style={{
                display: 'flex',
                flexDirection: 'column',
                gap: '0.25rem',
              }}
            >
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  fontSize: '0.8125rem',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                  <span
                    style={{
                      fontFamily: 'var(--font-mono)',
                      fontSize: '0.75rem',
                      color: 'var(--text-tertiary)',
                      backgroundColor: 'var(--bg-tertiary)',
                      padding: '0.1rem 0.4rem',
                      borderRadius: 'var(--radius-sm)',
                    }}
                  >
                    {taskRef}
                  </span>
                  <span style={{ fontWeight: 500, color: 'var(--text-primary)' }}>
                    {item.title}
                  </span>
                </div>
                <div style={{ color: 'var(--text-tertiary)', fontSize: '0.75rem', fontFamily: 'var(--font-mono)' }}>
                  {item.earliest_start_hour.toFixed(1)}h → {item.earliest_finish_hour.toFixed(1)}h ({item.estimated_hours}h)
                </div>
              </div>

              {/* Progress Bar Container */}
              <div
                style={{
                  position: 'relative',
                  height: '14px',
                  backgroundColor: 'var(--bg-tertiary)',
                  borderRadius: 'var(--radius-sm)',
                  overflow: 'hidden',
                }}
              >
                <div
                  style={{
                    position: 'absolute',
                    left: `${leftPercent}%`,
                    width: `${widthPercent}%`,
                    height: '100%',
                    background: 'linear-gradient(90deg, #818181 0%, #a8a8a8 100%)',
                    borderRadius: 'var(--radius-sm)',
                    boxShadow: '0 0 8px rgba(129, 129, 129, 0.4)',
                  }}
                  title={`Start: ${item.earliest_start_hour}h | Finish: ${item.earliest_finish_hour}h`}
                />
              </div>
            </div>
          );
        })}
      </div>

      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: '0.5rem',
          fontSize: '0.75rem',
          color: 'var(--text-tertiary)',
          paddingTop: '0.5rem',
        }}
      >
        <CheckCircle2 size={14} style={{ color: 'var(--status-completed)' }} />
        <span>If you work alone, allow time for every task, including those shown side by side.</span>
      </div>
    </div>
  );
};
