import { AccountSettings } from './AccountSettings';
import { Link, NavLink } from 'react-router-dom';
import { Sparkles, LayoutDashboard, PlusCircle, LogOut } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { Button } from '../common/Button';

export function Navbar() {
  const { user, logout, isAuthenticated } = useAuth();
  return (
    <header className="app-header">
      <div className="app-nav">
        <Link to={isAuthenticated ? '/dashboard' : '/'} className="site-brand"><Sparkles size={20} /> FlowPilot</Link>
        {isAuthenticated && (
          <nav aria-label="Workspace" className="workspace-nav">
            <NavLink to="/dashboard"><LayoutDashboard size={16} /> Dashboard</NavLink>
            <NavLink to="/builder"><PlusCircle size={16} /> AI Builder</NavLink>
          </nav>
        )}
        <div className="account-nav">
          {isAuthenticated ? (
            <>
              <span className="account-email" title={user?.email}>{user?.email}</span>
              <AccountSettings />
              <Button variant="ghost" size="sm" onClick={logout} leftIcon={<LogOut size={16} />}>Logout</Button>
            </>
          ) : (
            <>
              <Link to="/login" className="btn btn-ghost btn-sm">Sign in</Link>
              <Link to="/register" className="btn btn-primary btn-sm">Get Started</Link>
            </>
          )}
        </div>
      </div>
    </header>
  );
}
