import React from 'react';
import { TaskPriority, TaskStatus } from '../../types/task';

interface BadgeProps {
  type: 'status' | 'priority';
  value: TaskStatus | TaskPriority | string;
  className?: string;
  style?: React.CSSProperties;
}

export const Badge: React.FC<BadgeProps> = ({ type, value, className = '', style }) => {
  const normalized = value.toLowerCase().replace('-', '_');
  const badgeClass = type === 'status' ? `badge-${normalized}` : `badge-${normalized}`;

  const formatText = (text: string) => {
    return text.replace(/_/g, ' ');
  };

  return (
    <span className={`badge ${badgeClass} ${className}`} style={style}>
      {formatText(value)}
    </span>
  );
};
