import { SlowNotice } from '../components/common/SlowNotice';
import { warmAuthService } from '../api/auth';
import React, { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Lock, Mail, Sparkles, UserPlus } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { Input } from '../components/common/Input';
import { Button } from '../components/common/Button';
import { ErrorAlert } from '../components/common/ErrorAlert';

export const RegisterPage: React.FC = () => {
  const { register } = useAuth();
  const navigate = useNavigate();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!email.trim() || !password) {
      setError('Please fill in all required fields.');
      return;
    }

    if (password.length < 8) {
      setError('Password must be at least 8 characters long.');
      return;
    }

    if (password !== confirmPassword) {
      setError('Passwords do not match. Please re-enter.');
      return;
    }

    setIsLoading(true);
    try {
      await register({ email: email.trim(), password });
      navigate('/dashboard');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Registration failed. Please try again.');
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div
      style={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        minHeight: '75vh',
        padding: '1rem',
      }}
    >
      <div
        className="card animate-fade-in"
        style={{
          width: '100%',
          maxWidth: '440px',
          padding: 'clamp(1rem, 4vw, 2.25rem)',
          backgroundColor: 'var(--bg-glass)',
          boxShadow: 'var(--shadow-lg), 0 0 50px rgba(129, 129, 129, 0.1)',
        }}
      >
        <div style={{ textAlign: 'center', marginBottom: '2rem' }}>
          <div
            style={{
              width: '48px',
              height: '48px',
              borderRadius: 'var(--radius-lg)',
              background: 'linear-gradient(135deg, var(--primary) 0%, var(--accent) 100%)',
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              boxShadow: '0 0 20px var(--primary-glow)',
              marginBottom: '1rem',
            }}
          >
            <Sparkles size={24} color="var(--text-inverse)" />
          </div>
          <h2 style={{ fontSize: '1.5rem', marginBottom: '0.375rem' }}>Create your Account</h2>
          <p style={{ fontSize: '0.875rem' }}>Start generating executable workflows from messy prompts</p>
        </div>

        <ErrorAlert message={error || ''} onDismiss={() => setError(null)} />

        <form onFocusCapture={warmAuthService} onSubmit={handleSubmit}>
          <Input
            label="Email Address"
            type="email"
            id="register-email"
            placeholder="you@company.com"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            leftIcon={<Mail size={16} />}
            autoComplete="email"
            required
          />

          <Input
            label="Password"
            type="password"
            id="register-password"
            placeholder="At least 8 characters"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            leftIcon={<Lock size={16} />}
            hint="Must be at least 8 characters long."
            autoComplete="new-password"
            required
          />

          <Input
            label="Confirm Password"
            type="password"
            id="register-confirm-password"
            placeholder="Repeat your password"
            value={confirmPassword}
            onChange={(e) => setConfirmPassword(e.target.value)}
            leftIcon={<Lock size={16} />}
            autoComplete="new-password"
            required
          />

          <Button
            type="submit"
            variant="primary"
            isLoading={isLoading}
            rightIcon={<UserPlus size={16} />}
            style={{ width: '100%', marginTop: '0.75rem' }}
          >
            Create Account
          </Button>
          {isLoading && <SlowNotice />}
        </form>

        <div
          style={{
            marginTop: '1.75rem',
            paddingTop: '1.25rem',
            borderTop: '1px solid var(--border-subtle)',
            textAlign: 'center',
            fontSize: '0.8125rem',
            color: 'var(--text-tertiary)',
          }}
        >
          Already have an account?{' '}
          <Link to="/login" style={{ fontWeight: 600, color: 'var(--primary)' }}>
            Sign in instead
          </Link>
        </div>
      </div>
    </div>
  );
};
