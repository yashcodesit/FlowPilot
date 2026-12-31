import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { authApi } from '../../api/auth';
import { useAuth } from '../../context/AuthContext';
import { Button } from '../common/Button';
import { Input } from '../common/Input';
import { Modal } from '../common/Modal';

export function AccountSettings() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  function close() {
    if (busy) return;
    setOpen(false);
    setError('');
  }

  async function removeAccount(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const password = new FormData(event.currentTarget).get('password');
    if (typeof password !== 'string' || !password) return;
    setBusy(true);
    setError('');
    try {
      await authApi.deleteAccount(password);
      try { localStorage.removeItem('flowpilot:draft:v1:' + user?.id); }
      catch { /* Browser storage is unavailable. The server deletion succeeded. */ }
      logout();
      navigate('/', { replace: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not delete your account.');
      setBusy(false);
    }
  }

  return (
    <>
      <Button variant="ghost" size="sm" onClick={() => setOpen(true)}>Account</Button>
      <Modal isOpen={open} onClose={close} title="Account settings" maxWidth="460px">
        <p>{user?.email}</p>
        <form onSubmit={removeAccount}>
          <h4 style={{ marginTop: '1.5rem' }}>Delete account</h4>
          <p style={{ marginBottom: '1rem' }}>
            This permanently deletes your account, workflows, tasks, and dependencies. You cannot undo this.
          </p>
          <Input label="Current password" name="password" type="password" autoComplete="current-password" required disabled={busy} />
          {error && <p role="alert">{error}</p>}
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', justifyContent: 'flex-end' }}>
            <Button type="button" variant="outline" onClick={close} disabled={busy}>Cancel</Button>
            <Button type="submit" variant="danger" isLoading={busy}>Permanently delete account</Button>
          </div>
        </form>
      </Modal>
    </>
  );
}
