import type { MembershipRole, MembershipSummary } from '@akademiq/shared';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { setActiveUniversityId } from './api';
import { useAuth } from './auth';

const STORAGE_KEY = 'akademiq-active-university';

interface UniversityContextValue {
  memberships: MembershipSummary[];
  active: MembershipSummary | null;
  /** Whether the switcher is locked (single membership, project.md §3.3). */
  locked: boolean;
  role: MembershipRole | null;
  /** Management rights: import, builder, members (admin + editor). */
  canSeeData: boolean;
  /** Viewing rights for published dashboards/comparison (+ member). */
  canViewData: boolean;
  switchTo: (universityId: string) => void;
}

const Ctx = createContext<UniversityContextValue | null>(null);

export function useUniversity(): UniversityContextValue {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error('useUniversity must be used within UniversityProvider');
  return ctx;
}

export function UniversityProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const memberships = useMemo(() => user?.memberships ?? [], [user]);
  const [activeId, setActiveId] = useState<string | null>(() =>
    localStorage.getItem(STORAGE_KEY),
  );

  // Resolve the effective active membership; fall back to the first one.
  const active = useMemo(() => {
    if (memberships.length === 0) return null;
    return memberships.find((m) => m.universityId === activeId) ?? memberships[0];
  }, [memberships, activeId]);

  // KRİTİK: header render SIRASINDA (senkron) set edilir. useEffect'e bırakınca
  // React child effect'leri önce çalıştırdığından, F5 sonrası kart/şablon
  // istekleri x-university-id olmadan gidiyor ve "Üniversite bağlamı eksik"
  // hatası dönüyordu (idempotent atama olduğu için render'da güvenlidir).
  if (active) setActiveUniversityId(active.universityId);

  useEffect(() => {
    setActiveUniversityId(active?.universityId ?? null);
    if (active) localStorage.setItem(STORAGE_KEY, active.universityId);
  }, [active]);

  const switchTo = useCallback((universityId: string) => {
    setActiveId(universityId);
  }, []);

  const value = useMemo<UniversityContextValue>(
    () => ({
      memberships,
      active,
      locked: memberships.length <= 1,
      role: active?.role ?? null,
      canSeeData: active?.role === 'ADMIN' || active?.role === 'EDITOR',
      canViewData:
        active?.role === 'ADMIN' || active?.role === 'EDITOR' || active?.role === 'MEMBER',
      switchTo,
    }),
    [memberships, active, switchTo],
  );

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
