import React from 'react';
import { Navbar } from './Navbar';
import { SiteFooter } from './SiteFooter';
import { useAuth } from '../../context/AuthContext';

export const AppLayout: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <div className="app-shell">
    <a className="skip-link" href="#main">Skip to content</a>
    <Navbar />
    <main id="main" tabIndex={-1} className="app-main">{children}</main>
    <SiteFooter signedIn={useAuth().isAuthenticated} />
  </div>
);
