import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { expect, it, vi } from 'vitest';
import { authApi } from '../api/auth';
import { AccountSettings } from '../components/layout/AccountSettings';

const logout = vi.hoisted(() => vi.fn());
vi.mock('../context/AuthContext', () => ({
  useAuth: () => ({ user: { id: 12, email: 'test@example.com' }, logout }),
}));

function Location() {
  return <span>{useLocation().pathname}</span>;
}

it('cancels safely, handles a rejected password and logs out only after successful deletion', async () => {
  const key = 'flowpilot:draft:v1:12';
  localStorage.setItem(key, 'draft');
  const remove = vi.spyOn(authApi, 'deleteAccount')
    .mockRejectedValueOnce(new Error('Incorrect password'))
    .mockResolvedValueOnce(undefined);
  render(<MemoryRouter initialEntries={['/dashboard']}><AccountSettings /><Location /></MemoryRouter>);
  fireEvent.click(screen.getByText('Account'));
  fireEvent.click(screen.getByText('Cancel'));
  expect(remove).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText('Account'));
  const password = screen.getByLabelText('Current password');
  fireEvent.change(password, { target: { value: 'wrong' } });
  fireEvent.click(screen.getByText('Permanently delete account'));
  expect(await screen.findByRole('alert')).toHaveTextContent('Incorrect password');
  expect(logout).not.toHaveBeenCalled();
  expect(localStorage.getItem(key)).toBe('draft');
  fireEvent.change(password, { target: { value: 'correct' } });
  fireEvent.click(screen.getByText('Permanently delete account'));
  expect(await screen.findByText('/')).toBeInTheDocument();
  expect(remove).toHaveBeenLastCalledWith('correct');
  expect(logout).toHaveBeenCalledOnce();
  expect(localStorage.getItem(key)).toBeNull();
});
