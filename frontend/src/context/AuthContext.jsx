import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { authApi, onAuthLost, tokenStore } from '../lib/api.js';

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [initializing, setInitializing] = useState(true);

  // On first load, try to restore the session from stored tokens.
  useEffect(() => {
    let active = true;

    async function restore() {
      if (!tokenStore.getAccess() && !tokenStore.getRefresh()) {
        if (active) setInitializing(false);
        return;
      }
      try {
        const me = await authApi.me();
        if (active) setUser(me);
      } catch {
        tokenStore.clear();
        if (active) setUser(null);
      } finally {
        if (active) setInitializing(false);
      }
    }

    restore();
    return () => {
      active = false;
    };
  }, []);

  // The API client fires this when refreshing the token fails mid-session.
  useEffect(
    () =>
      onAuthLost(() => {
        tokenStore.clear();
        setUser(null);
      }),
    [],
  );

  const login = useCallback(async ({ identifier, password }) => {
    const data = await authApi.login({ identifier, password });
    tokenStore.set({ access: data.access, refresh: data.refresh });
    setUser(data.user);
    return data.user;
  }, []);

  const register = useCallback(async (payload) => {
    const data = await authApi.register(payload);
    tokenStore.set({ access: data.access, refresh: data.refresh });
    setUser(data.user);
    return data.user;
  }, []);

  const logout = useCallback(async () => {
    const refresh = tokenStore.getRefresh();
    try {
      if (refresh) await authApi.logout(refresh);
    } catch {
      // The token may already be expired or blacklisted; local sign-out still succeeds.
    }
    tokenStore.clear();
    setUser(null);
  }, []);

  const updateProfile = useCallback(async (patch) => {
    const updated = await authApi.updateMe(patch);
    setUser(updated);
    return updated;
  }, []);

  const value = useMemo(
    () => ({ user, initializing, login, register, logout, updateProfile }),
    [user, initializing, login, register, logout, updateProfile],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useAuth must be used inside <AuthProvider>.');
  return context;
}

export default AuthContext;
