import React, { createContext, useContext, useState, useEffect, useCallback } from 'react';
import { authAPI } from '../api';

const AuthContext = createContext();

const EMPTY_ACCESS = { permissions: [], limits: {}, warehouses: [], canSeeAll: false, rank: 0 };

export const AuthProvider = ({ children }) => {
  const [user, setUser] = useState(() => {
    const saved = localStorage.getItem('user');
    return saved ? JSON.parse(saved) : null;
  });
  const [token, setToken] = useState(localStorage.getItem('token'));
  const [warehouseId, setWarehouseIdState] = useState(localStorage.getItem('erp_warehouse') || '');
  const [access, setAccess] = useState(EMPTY_ACCESS);
  const [loading, setLoading] = useState(true);

  // Rights and limits for the selected warehouse.
  const refreshAccess = useCallback(async (wid) => {
    if (!localStorage.getItem('token')) return;
    try {
      const res = await authAPI.getPermissions(wid || localStorage.getItem('erp_warehouse') || undefined);
      setAccess(res.data);
      // First load: pick a default warehouse.
      if (!localStorage.getItem('erp_warehouse')) {
        const def = res.data.canSeeAll ? 'all' : (res.data.warehouses[0]?.id || '');
        if (def) {
          localStorage.setItem('erp_warehouse', def);
          setWarehouseIdState(def);
          if (def !== 'all') setAccess((await authAPI.getPermissions(def)).data);
        }
      }
    } catch (err) {
      if (err.response?.data?.code !== 'MUST_CHANGE_PASSWORD') setAccess(EMPTY_ACCESS);
    }
  }, []);

  useEffect(() => {
    if (token) {
      localStorage.setItem('token', token);
      if (user) localStorage.setItem('user', JSON.stringify(user));
      if (!user?.mustChangePassword) refreshAccess().finally(() => setLoading(false));
      else setLoading(false);
    } else {
      localStorage.removeItem('token');
      localStorage.removeItem('user');
      setAccess(EMPTY_ACCESS);
      setLoading(false);
    }
  }, [token, user, refreshAccess]);

  const login = async (loginId, password) => {
    const res = await authAPI.login({ login: loginId, password });
    localStorage.setItem('token', res.data.token);
    localStorage.setItem('user', JSON.stringify(res.data.user));
    localStorage.removeItem('erp_warehouse');
    setWarehouseIdState('');
    setLoading(true);
    setToken(res.data.token);
    setUser(res.data.user);
    return res.data;
  };

  const logout = async () => {
    await authAPI.logout();
    localStorage.removeItem('token');
    localStorage.removeItem('user');
    localStorage.removeItem('erp_warehouse');
    setToken(null);
    setUser(null);
  };

  const setWarehouse = async (wid) => {
    localStorage.setItem('erp_warehouse', wid);
    setWarehouseIdState(wid);
    await refreshAccess(wid);
  };

  const updateUser = (u) => {
    localStorage.setItem('user', JSON.stringify(u));
    setUser(u);
  };

  const can = useCallback((code) => !!user?.isOwner || access.permissions.includes(code), [user, access]);
  const canAny = useCallback((codes) => codes.some(c => can(c)), [can]);

  return (
    <AuthContext.Provider value={{
      user, token, login, logout, loading, updateUser,
      access, can, canAny, refreshAccess,
      warehouseId, setWarehouse,
    }}>
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => useContext(AuthContext);
