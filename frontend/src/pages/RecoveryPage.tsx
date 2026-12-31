import { useEffect, useState, type FormEvent } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { authApi } from '../api/auth';
import { useAuth } from '../context/AuthContext';
import { Button } from '../components/common/Button';
import { Input } from '../components/common/Input';
import { SlowNotice } from '../components/common/SlowNotice';

export function RecoveryPage({ reset = false }: { reset?: boolean }) {
  const { logout } = useAuth();
  const { hash } = useLocation();
  const [token] = useState(() => hash.slice(1));
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    if (reset && hash) window.history.replaceState(window.history.state, '', window.location.pathname);
  }, [hash, reset]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const password = String(data.get('password'));
    if (reset && password !== data.get('confirm')) {
      setError('Passwords do not match.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      if (reset) {
        await authApi.resetPassword(token, password);
        logout();
      } else {
        await authApi.requestReset(String(data.get('email')).trim());
      }
      setDone(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Please try again.');
    } finally { setBusy(false); }
  }

  return <section className="card narrow">
    <h1>{reset ? 'Choose a new password' : 'Reset your password'}</h1>
    {done ? <p role="status">{reset ? 'Password changed. Sign in with your new password.' :
      'If this email belongs to an active account, look for a link that expires in 15 minutes.'}</p>
    : reset && !/^[A-Za-z0-9_-]{43}$/.test(token) ? <p role="alert">This reset link is incomplete.</p>
    : <form onSubmit={submit}>
      {reset ? <>
        <Input label="New password" type="password" autoComplete="new-password" name="password"
          required minLength={8} maxLength={128} hint="8 to 128 characters" />
        <Input label="Confirm password" type="password" autoComplete="new-password" name="confirm" required />
      </> : <Input label="Email address" type="email" name="email" autoComplete="email" required />}
      {error && <p role="alert">{error}</p>}
      <Button type="submit" isLoading={busy}>{reset ? 'Change password' : 'Send reset link'}</Button>
      {busy && <SlowNotice />}
    </form>}
    {reset && !done && <Link to="/forgot-password">Request a new link</Link>}
    <Link to="/login">Back to sign in</Link>
  </section>;
}
