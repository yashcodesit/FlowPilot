import React from 'react';
import { Navbar } from './Navbar';
import { SiteFooter } from './SiteFooter';

export const AppLayout: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <div className="app-shell">
    <Navbar />
    <main className="app-main">{children}</main>
    <SiteFooter />
  </div>
);
