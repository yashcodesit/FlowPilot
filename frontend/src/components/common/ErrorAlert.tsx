import React from 'react';
import { AlertCircle, X } from 'lucide-react';

interface ErrorAlertProps {
  message: string;
  onDismiss?: () => void;
  className?: string;
}

export const ErrorAlert: React.FC<ErrorAlertProps> = ({ message, onDismiss, className = '' }) => {
  if (!message) return null;

  return (
    <div
      className={`animate-fade-in ${className}`}
      style={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        padding: '0.875rem 1rem',
        backgroundColor: 'rgba(111, 111, 111, 0.12)',
        border: '1px solid rgba(111, 111, 111, 0.3)',
        borderRadius: 'var(--radius-md)',
        color: '#bbbbbb',
        fontSize: '0.875rem',
        marginBottom: '1rem',
      }}
      role="alert"
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: '0.625rem' }}>
        <AlertCircle size={18} style={{ color: '#6f6f6f', flexShrink: 0 }} />
        <span>{message}</span>
      </div>
      {onDismiss && (
        <button
          onClick={onDismiss}
          style={{
            background: 'transparent',
            border: 'none',
            color: '#bbbbbb',
            cursor: 'pointer',
            padding: '0.2rem',
            display: 'flex',
          }}
          aria-label="Dismiss error"
        >
          <X size={16} />
        </button>
      )}
    </div>
  );
};
