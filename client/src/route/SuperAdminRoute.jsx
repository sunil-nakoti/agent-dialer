// src/route/SuperAdminRoute.jsx
// Renders child routes only if the JWT role === 'superadmin'.
// Any other user is redirected to /auth-login.
import React from 'react';
import { Navigate, Outlet } from 'react-router-dom';

const SuperAdminRoute = () => {
  const token = localStorage.getItem('token');
  const user  = (() => {
    try { return JSON.parse(localStorage.getItem('user') || '{}'); }
    catch { return {}; }
  })();

  if (!token || user?.role !== 'superadmin') {
    return <Navigate to="/auth-login" replace />;
  }

  return <Outlet />;
};

export default SuperAdminRoute;
