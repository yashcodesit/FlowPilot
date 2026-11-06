import React from 'react';
import { Link } from 'react-router-dom';
import { Compass, Home } from 'lucide-react';
import { Button } from '../components/common/Button';

export const NotFoundPage: React.FC = () => {
  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        minHeight: '60vh',
        textAlign: 'center',
        padding: '2rem',
      }}
    >
      <Compass size={64} style={{ color: 'var(--primary)', marginBottom: '1.25rem', opacity: 0.8 }} />
      <h1 style={{ fontSize: '3rem', marginBottom: '0.5rem' }}>404</h1>
      <h2 style={{ fontSize: '1.5rem', marginBottom: '0.75rem' }}>Page Not Found</h2>
      <p style={{ maxWidth: '440px', marginBottom: '1.5rem' }}>
        The page you are looking for does not exist or may have been moved.
      </p>
      <Link to="/dashboard">
        <Button variant="primary" leftIcon={<Home size={16} />}>
          Return to Dashboard
        </Button>
      </Link>
    </div>
  );
};
