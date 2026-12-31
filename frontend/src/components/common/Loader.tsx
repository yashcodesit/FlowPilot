import React from 'react';
import { SlowNotice } from './SlowNotice';
import { Loader2 } from 'lucide-react';

interface LoaderProps {
  message?: string;
  fullPage?: boolean;
  size?: number;
}

export const Loader: React.FC<LoaderProps> = ({
  message = 'Loading...',
  fullPage = false,
  size = 32,
}) => {
  const content = (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        gap: '0.875rem',
        padding: '2rem',
        color: 'var(--text-secondary)',
      }}
    >
      <Loader2 size={size} className="animate-spin" style={{ color: 'var(--primary)' }} />
      <SlowNotice />
      {message && <p style={{ fontSize: '0.875rem', fontWeight: 500 }}>{message}</p>}
    </div>
  );

  if (fullPage) {
    return (
      <div
        style={{
          position: 'fixed',
          top: 0,
          left: 0,
          right: 0,
          bottom: 0,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          backgroundColor: 'var(--bg-primary)',
          zIndex: 999,
        }}
      >
        {content}
      </div>
    );
  }

  return content;
};
