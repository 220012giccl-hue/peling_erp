import React from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { getHomeRoute } from '../utils/routing';

// roles: legacy users.role check (older pages). perm: right code or list (any of them).
const PrivateRoute = ({ children, roles, perm }) => {
  const { token, user, loading, canAny } = useAuth();
  const location = useLocation();

  if (loading) return <div>Loading...</div>;
  if (!token) return <Navigate to="/login" />;
  const allowed = (!roles || user?.isOwner || roles.includes(user?.role))
    && (!perm || canAny(Array.isArray(perm) ? perm : [perm]));
  if (!allowed) {
    const home = getHomeRoute(canAny);
    return <Navigate to={home === location.pathname ? '/welcome' : home} replace />;
  }

  return children;
};

export default PrivateRoute;
