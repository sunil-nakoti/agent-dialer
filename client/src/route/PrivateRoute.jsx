// src/PrivateRoute.jsx
import React from 'react';
import { Navigate, Outlet } from 'react-router-dom'; // Import Outlet

const PrivateRoute = () => {
  const isAuthenticated = localStorage.getItem('token');

  if (!isAuthenticated) {
    return <Navigate to="/auth-login" replace />;
  }

  return <Outlet />; // This will render the matched child route element
};

export default PrivateRoute;