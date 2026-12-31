import React from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import { Loader } from '../common/Loader';

export const ProtectedRoute: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { isAuthenticated, isLoading, sessionError, refreshUser, logout } = useAuth();
  const location = useLocation();

  if (isLoading) {
    return <Loader fullPage message="Authenticating session..." />;
  }

  if (sessionError) return <section className="card narrow">
    <p role="alert">We couldn’t check your session. The server may still be starting.</p>
    <button className="btn btn-primary" onClick={refreshUser}>Retry</button>
    <button className="btn btn-ghost" onClick={logout}>Sign out</button>
  </section>;

  if (!isAuthenticated) {
    return <Navigate to="/login" state={{ from: location }} replace />;
  }

  return <>{children}</>;
};
