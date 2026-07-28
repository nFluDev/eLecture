import type { DashboardCardItem, QueryDef } from '@akademiq/shared';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { api, getActiveUniversityId } from './api';
import { fetchDistinct } from './dashboard';

/** Bir grafik diliminden/çubuğundan gelen kırılım seçimi. */
export interface DataSelection {
  table: string;
  column: string;
  value: string;
}

export interface PageFilterValue {
  /** Sayfadaki tabloların yıl kolonu: tablo adı → kolon adı. */
  yearColumns: Record<string, string>;
  allYears: string[];
  /** Etkin yıl seçimi (hiç seçim yapılmamışsa tüm yıllar). */
  activeYears: string[];
  toggleYear: (year: string) => void;
  toggleAllYears: () => void;
  selections: DataSelection[];
  toggleSelection: (selection: DataSelection) => void;
  removeSelection: (selection: DataSelection) => void;
  clearSelections: () => void;
}

const Ctx = createContext<PageFilterValue | null>(null);

/** Sağlayıcı yoksa null döner: builder önizlemesi ve karşılaştırma sayfası etkilenmez. */
export function usePageFilter(): PageFilterValue | null {
  return useContext(Ctx);
}

// Tablo kolonları üniversite başına önbelleklenir (aynı sayfada çok kart var).
const columnsCache = new Map<string, Promise<string[]>>();

function tableColumns(table: string): Promise<string[]> {
  const key = `${getActiveUniversityId() ?? ''}:${table}`;
  let pending = columnsCache.get(key);
  if (!pending) {
    pending = api<string[]>(`/university-db/tables/${table}/columns`).catch(() => [] as string[]);
    columnsCache.set(key, pending);
  }
  return pending;
}

/**
 * Veri yılı kolonunu bulur. Import sırasında eklenen düz `year` kolonu her
 * zaman önceliklidir; "ilk_tesekkul_yili" gibi içerik alanları ancak başka
 * aday yoksa kullanılır.
 */
function findYearColumn(columns: string[]): string | null {
  return (
    columns.find((c) => c === 'year') ??
    columns.find((c) => c === 'yil' || c === 'yili' || c === 'veri_yili') ??
    columns.find((c) => /^(veri_)?(yil|year)i?$/.test(c)) ??
    null
  );
}

/**
 * Veri sayfalarının (ana sayfa + kategori sayfaları) ortak filtre durumu:
 * yıl kutucukları ve grafiklerden gelen kırılım seçimleri. Seçimler aynı
 * tablonun kartlarına uygulanır; birden fazla seçim VEYA (OR) mantığıyla
 * birleşir.
 */
export function PageFilterProvider({
  cards,
  children,
}: {
  cards: DashboardCardItem[];
  children: ReactNode;
}) {
  const tablesKey = useMemo(
    () =>
      [...new Set(cards.map((c) => c.queryDef?.table).filter((t): t is string => Boolean(t)))]
        .sort()
        .join(','),
    [cards],
  );

  const [yearColumns, setYearColumns] = useState<Record<string, string>>({});
  const [allYears, setAllYears] = useState<string[]>([]);
  const [selectedYears, setSelectedYears] = useState<string[] | null>(null);
  const [selections, setSelections] = useState<DataSelection[]>([]);

  useEffect(() => {
    const tables = tablesKey ? tablesKey.split(',') : [];
    if (tables.length === 0) {
      setYearColumns({});
      setAllYears([]);
      return;
    }
    let cancelled = false;
    (async () => {
      const resolved: Record<string, string> = {};
      await Promise.all(
        tables.map(async (table) => {
          const columns = await tableColumns(table);
          const yearColumn = findYearColumn(columns);
          if (yearColumn) resolved[table] = yearColumn;
        }),
      );
      if (cancelled) return;
      setYearColumns(resolved);

      const lists = await Promise.all(
        Object.entries(resolved).map(([table, column]) =>
          fetchDistinct(table, column).catch(() => [] as string[]),
        ),
      );
      if (cancelled) return;
      setAllYears([...new Set(lists.flat())].filter((v) => v.trim() !== '').sort());
    })();
    return () => {
      cancelled = true;
    };
  }, [tablesKey]);

  // Sayfa/şablon değişince eski kırılım seçimleri taşınmasın.
  useEffect(() => {
    setSelections([]);
    setSelectedYears(null);
  }, [tablesKey]);

  const activeYears = selectedYears ?? allYears;

  const toggleYear = useCallback(
    (year: string) => {
      setSelectedYears((prev) => {
        const current = prev ?? allYears;
        if (current.includes(year)) {
          // En az bir yıl seçili kalır; aksi halde kartlar boşalırdı.
          return current.length === 1 ? current : current.filter((y) => y !== year);
        }
        return [...current, year].sort();
      });
    },
    [allYears],
  );

  const toggleAllYears = useCallback(() => {
    setSelectedYears((prev) => {
      const current = prev ?? allYears;
      return current.length === allYears.length ? allYears.slice(-1) : [...allYears];
    });
  }, [allYears]);

  const toggleSelection = useCallback((selection: DataSelection) => {
    setSelections((prev) => {
      const exists = prev.some(
        (s) =>
          s.table === selection.table &&
          s.column === selection.column &&
          s.value === selection.value,
      );
      return exists
        ? prev.filter(
            (s) =>
              !(
                s.table === selection.table &&
                s.column === selection.column &&
                s.value === selection.value
              ),
          )
        : [...prev, selection];
    });
  }, []);

  const removeSelection = useCallback((selection: DataSelection) => {
    setSelections((prev) =>
      prev.filter(
        (s) =>
          !(
            s.table === selection.table &&
            s.column === selection.column &&
            s.value === selection.value
          ),
      ),
    );
  }, []);

  const clearSelections = useCallback(() => setSelections([]), []);

  const value = useMemo<PageFilterValue>(
    () => ({
      yearColumns,
      allYears,
      activeYears,
      toggleYear,
      toggleAllYears,
      selections,
      toggleSelection,
      removeSelection,
      clearSelections,
    }),
    [
      yearColumns,
      allYears,
      activeYears,
      toggleYear,
      toggleAllYears,
      selections,
      toggleSelection,
      removeSelection,
      clearSelections,
    ],
  );

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

/**
 * Yıl seçimini kartın sorgu tanımına ekler. Tüm yıllar seçiliyken sorgu
 * değişmez, böylece gereksiz yeniden çekim olmaz.
 */
export function applyYearFilter(
  def: QueryDef | null,
  filter: PageFilterValue | null,
): QueryDef | null {
  if (!def || !filter) return def;
  const yearColumn = filter.yearColumns[def.table];
  if (!yearColumn) return def;
  const { activeYears, allYears } = filter;
  if (activeYears.length === 0 || activeYears.length === allYears.length) return def;
  return {
    ...def,
    filters: [...(def.filters ?? []), { column: yearColumn, op: 'in', value: activeYears }],
  };
}
