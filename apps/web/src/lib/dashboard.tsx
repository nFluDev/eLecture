import type { DashboardTemplateItem, QueryDef, QueryResult } from '@akademiq/shared';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { api } from './api';
import { useUniversity } from './university';

interface DashboardContextValue {
  template: DashboardTemplateItem | null;
  loading: boolean;
  reload: () => void;
}

const Ctx = createContext<DashboardContextValue | null>(null);

export function useDashboard(): DashboardContextValue {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error('useDashboard must be used within DashboardProvider');
  return ctx;
}

/** Loads the published template for the active university (data roles only). */
export function DashboardProvider({ children }: { children: ReactNode }) {
  const { active, canViewData } = useUniversity();
  const [template, setTemplate] = useState<DashboardTemplateItem | null>(null);
  const [loading, setLoading] = useState(false);

  const reload = useCallback(() => {
    if (!active || !canViewData) {
      setTemplate(null);
      return;
    }
    setLoading(true);
    // Geçici hatada (ör. F5 sonrası oturum tazelenirken) şablonu SIFIRLAMA;
    // kısa bir gecikmeyle bir kez daha dene. Aksi halde sayfa "Yayınlanmış
    // şablon yok" durumuna düşüp kategori değiştirilene dek öyle kalıyordu.
    api<DashboardTemplateItem | null>('/templates/published')
      .then(setTemplate)
      .catch(() => {
        setTimeout(() => {
          api<DashboardTemplateItem | null>('/templates/published')
            .then(setTemplate)
            .catch(() => undefined);
        }, 1200);
      })
      .finally(() => setLoading(false));
  }, [active, canViewData]);

  useEffect(reload, [reload]);

  const value = useMemo(() => ({ template, loading, reload }), [template, loading, reload]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function runQuery(def: QueryDef): Promise<QueryResult> {
  return api<QueryResult>('/data/query', { method: 'POST', body: { def } });
}

export function fetchDistinct(table: string, column: string): Promise<string[]> {
  return api<string[]>(`/data/distinct/${table}/${column}`);
}
