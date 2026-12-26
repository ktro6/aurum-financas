import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import type { AuthStatusResponse, AuthUser } from '@shared/types';
import { api } from './api';

interface AuthContextValue {
  loading: boolean;
  needsSetup: boolean;
  user: AuthUser | null;
  refresh: () => Promise<void>;
  setup: (
    input: { name: string; email: string; password: string },
    options?: { deferAuth?: boolean }
  ) => Promise<void>;
  completeSetup: () => void;
  login: (input: { email: string; password: string }) => Promise<void>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [loading, setLoading] = useState(true);
  const [needsSetup, setNeedsSetup] = useState(false);
  const [user, setUser] = useState<AuthUser | null>(null);
  const [pendingSetupUser, setPendingSetupUser] = useState<AuthUser | null>(null);

  const refresh = useCallback(async () => {
    try {
      const status = await api.get<AuthStatusResponse>('/api/auth/status');
      setNeedsSetup(status.needsSetup);
      setUser(status.authenticated ? status.user : null);
    } catch {
      setUser(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const setup = async (
    input: { name: string; email: string; password: string },
    options?: { deferAuth?: boolean }
  ) => {
    const res = await api.post<{ user: AuthUser }>('/api/auth/setup', input);
    if (options?.deferAuth) {
      setPendingSetupUser(res.user);
      return;
    }
    setNeedsSetup(false);
    setUser(res.user);
  };

  const completeSetup = useCallback(() => {
    setNeedsSetup(false);
    setUser((prev) => pendingSetupUser ?? prev);
    setPendingSetupUser(null);
  }, [pendingSetupUser]);

  const login = async (input: { email: string; password: string }) => {
    const res = await api.post<{ user: AuthUser }>('/api/auth/login', input);
    setUser(res.user);
  };

  const logout = async () => {
    try {
      await api.post('/api/auth/logout');
    } finally {
      if (typeof navigator !== 'undefined' && navigator.serviceWorker?.controller) {
        navigator.serviceWorker.controller.postMessage({ type: 'CLEAR_CACHE' });
      }
      if (typeof caches !== 'undefined') {
        void caches.keys().then((keys) => Promise.all(keys.map((k) => caches.delete(k)))).catch(() => {});
      }
      setUser(null);
    }
  };

  return (
    <AuthContext.Provider
      value={{
        loading,
        needsSetup,
        user,
        refresh,
        setup,
        completeSetup,
        login,
        logout,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth deve ser usado dentro de AuthProvider');
  return ctx;
}
