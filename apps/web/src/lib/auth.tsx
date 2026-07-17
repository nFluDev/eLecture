import type { AuthTokensResponse, CurrentUser, LoginRequest } from '@akademiq/shared';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { api, setAccessToken, tryRefresh } from './api';

interface AuthContextValue {
  user: CurrentUser | null;
  initializing: boolean;
  login: (payload: LoginRequest) => Promise<void>;
  logout: () => Promise<void>;
  refreshUser: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<CurrentUser | null>(null);
  const [initializing, setInitializing] = useState(true);

  // Bootstrap: refresh cookie → access token → current user.
  useEffect(() => {
    (async () => {
      if (await tryRefresh()) {
        try {
          setUser(await api<CurrentUser>('/auth/me'));
        } catch {
          setUser(null);
        }
      }
      setInitializing(false);
    })();
  }, []);

  const login = useCallback(async (payload: LoginRequest) => {
    const data = await api<AuthTokensResponse>('/auth/login', {
      method: 'POST',
      body: payload,
    });
    setAccessToken(data.accessToken);
    setUser(data.user);
  }, []);

  const logout = useCallback(async () => {
    try {
      await api('/auth/logout', { method: 'POST' });
    } finally {
      setAccessToken(null);
      setUser(null);
    }
  }, []);

  const refreshUser = useCallback(async () => {
    setUser(await api<CurrentUser>('/auth/me'));
  }, []);

  const value = useMemo(
    () => ({ user, initializing, login, logout, refreshUser }),
    [user, initializing, login, logout, refreshUser],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
