import { GRID_ROW_HEIGHT, type DashboardCardItem } from '@akademiq/shared';
import { useEffect, useMemo, useState } from 'react';
import { Navigate } from 'react-router';
import { CardRenderer } from '../components/cards/CardRenderer';
import {
  COMPARE_GROUP_COLORS,
  CompareFilterContext,
  humanizeIdent,
} from '../lib/compare';
import { fetchDistinct, useDashboard } from '../lib/dashboard';
import { useUniversity } from '../lib/university';

/** Karşılaştırma kartları bağlı oldukları tabloya göre kategori oluşturur. */
interface CompareGroup {
  table: string;
  label: string;
  color: string;
  cards: DashboardCardItem[];
}

function buildGroups(cards: DashboardCardItem[]): CompareGroup[] {
  const byTable = new Map<string, DashboardCardItem[]>();
  for (const card of cards) {
    const table = card.queryDef?.table ?? '__other__';
    const list = byTable.get(table) ?? [];
    list.push(card);
    byTable.set(table, list);
  }
  return [...byTable.entries()].map(([table, groupCards], i) => ({
    table,
    label: table === '__other__' ? 'Diğer' : humanizeIdent(table),
    color: COMPARE_GROUP_COLORS[i % COMPARE_GROUP_COLORS.length],
    cards: groupCards,
  }));
}

/** Akademiq tarzı renkli checkbox çipi. */
function CheckChip({
  label,
  color,
  checked,
  onToggle,
}: {
  label: string;
  color: string;
  checked: boolean;
  onToggle: () => void;
}) {
  return (
    <label
      className="flex cursor-pointer select-none items-center gap-1.5 rounded-md border border-border px-2.5 py-1 text-xs font-medium transition"
      style={
        checked
          ? { background: `${color}18`, borderColor: `${color}55`, color }
          : undefined
      }
    >
      <input
        type="checkbox"
        className="h-3 w-3 cursor-pointer"
        style={{ accentColor: color }}
        checked={checked}
        onChange={onToggle}
      />
      <span className={checked ? '' : 'text-text-muted'}>{label}</span>
    </label>
  );
}

function FilterPanel({
  title,
  summary,
  children,
}: {
  title: string;
  summary: string;
  children: React.ReactNode;
}) {
  const [open, setOpen] = useState(true);
  return (
    <div className="rounded-xl border border-border bg-surface p-3.5">
      <button
        type="button"
        className="flex w-full items-center justify-between"
        onClick={() => setOpen((o) => !o)}
      >
        <span className="text-xs font-semibold">{title}</span>
        <span className="text-[11px] text-text-muted">
          {summary} {open ? '▲' : '▼'}
        </span>
      </button>
      {open ? <div className="mt-3">{children}</div> : null}
    </div>
  );
}

/**
 * Comparison screen (project.md §12): the published template's locked
 * "Karşılaştır" category, filtered by the akademiq-style year and category
 * checkbox bars. Year options always come from live DISTINCT queries — never
 * hand-typed lists.
 */
export function ComparisonPage() {
  const { canViewData } = useUniversity();
  const { template, loading } = useDashboard();

  const category = template?.categories.find((c) => c.kind === 'COMPARE');
  const groups = useMemo(() => buildGroups(category?.cards ?? []), [category]);

  const [allYears, setAllYears] = useState<string[]>([]);
  const [selectedYears, setSelectedYears] = useState<string[] | null>(null);
  const [selectedTables, setSelectedTables] = useState<string[] | null>(null);

  // Canlı yıl listesi: her karşılaştırma tablosunun yıl kolonundan DISTINCT.
  useEffect(() => {
    let cancelled = false;
    const sources = groups
      .filter((g) => g.table !== '__other__')
      .map((g) => {
        const def = g.cards.find((c) => c.queryDef)?.queryDef;
        return def ? { table: def.table, column: def.select[0]?.column } : null;
      })
      .filter((s): s is { table: string; column: string } => Boolean(s?.column));
    if (sources.length === 0) {
      setAllYears([]);
      return;
    }
    Promise.all(
      sources.map((s) => fetchDistinct(s.table, s.column).catch(() => [] as string[])),
    ).then((lists) => {
      if (cancelled) return;
      const union = [...new Set(lists.flat())].filter((v) => v.trim() !== '').sort();
      setAllYears(union);
    });
    return () => {
      cancelled = true;
    };
  }, [groups]);

  const activeYears = selectedYears ?? allYears;
  const activeTables = selectedTables ?? groups.map((g) => g.table);
  const visibleGroups = groups.filter((g) => activeTables.includes(g.table));

  function toggleYear(y: string) {
    const cur = selectedYears ?? allYears;
    if (cur.includes(y)) {
      if (cur.length === 1) return; // en az bir yıl seçili kalır
      setSelectedYears(cur.filter((x) => x !== y));
    } else {
      setSelectedYears([...cur, y].sort());
    }
  }

  function toggleAllYears() {
    const cur = selectedYears ?? allYears;
    setSelectedYears(cur.length === allYears.length ? allYears.slice(-1) : [...allYears]);
  }

  function toggleTable(table: string) {
    const cur = selectedTables ?? groups.map((g) => g.table);
    if (cur.includes(table)) {
      if (cur.length === 1) return;
      setSelectedTables(cur.filter((x) => x !== table));
    } else {
      setSelectedTables([...cur, table]);
    }
  }

  function toggleAllTables() {
    const all = groups.map((g) => g.table);
    const cur = selectedTables ?? all;
    setSelectedTables(cur.length === all.length ? all.slice(0, 1) : all);
  }

  if (!canViewData) return <Navigate to="/" replace />;

  return (
    <div className="mx-auto max-w-6xl px-4 py-8 sm:px-6">
      <h1 className="text-xl font-semibold tracking-tight">Karşılaştırma</h1>
      <p className="mt-1 text-sm text-text-muted">
        Yılları ve veri kategorilerini seçin; tüm kartlar seçiminize göre güncellenir.
      </p>

      {loading ? (
        <div className="mt-6 h-64 animate-pulse rounded-xl bg-surface-2" />
      ) : category && groups.length > 0 ? (
        <>
          {/* Yıl + kategori seçim panelleri (akademiq deseni) */}
          <div className="mt-6 grid grid-cols-1 gap-3 lg:grid-cols-2">
            <FilterPanel
              title="Yıl Seçimi"
              summary={`${activeYears.length}/${allYears.length} seçili`}
            >
              {allYears.length === 0 ? (
                <p className="text-xs text-text-muted">
                  Yıl bilgisi bulunamadı. Import sırasında &quot;Veri yılı&quot; seçerseniz
                  yıllar burada listelenir.
                </p>
              ) : (
                <div className="space-y-2">
                  <label className="flex w-fit cursor-pointer select-none items-center gap-2 border-b border-border/60 pb-2 text-xs text-text-muted">
                    <input
                      type="checkbox"
                      className="h-3.5 w-3.5 cursor-pointer accent-primary"
                      checked={activeYears.length === allYears.length}
                      onChange={toggleAllYears}
                    />
                    Tümünü Seç / Kaldır
                  </label>
                  <div className="flex flex-wrap gap-2">
                    {allYears.map((y, i) => (
                      <CheckChip
                        key={y}
                        label={y}
                        color={COMPARE_GROUP_COLORS[i % COMPARE_GROUP_COLORS.length]}
                        checked={activeYears.includes(y)}
                        onToggle={() => toggleYear(y)}
                      />
                    ))}
                  </div>
                </div>
              )}
            </FilterPanel>

            <FilterPanel
              title="Kategori Seçimi"
              summary={`${activeTables.length}/${groups.length} seçili`}
            >
              <div className="space-y-2">
                <label className="flex w-fit cursor-pointer select-none items-center gap-2 border-b border-border/60 pb-2 text-xs text-text-muted">
                  <input
                    type="checkbox"
                    className="h-3.5 w-3.5 cursor-pointer accent-primary"
                    checked={activeTables.length === groups.length}
                    onChange={toggleAllTables}
                  />
                  Tümünü Seç / Kaldır
                </label>
                <div className="flex flex-wrap gap-2">
                  {groups.map((g) => (
                    <CheckChip
                      key={g.table}
                      label={g.label}
                      color={g.color}
                      checked={activeTables.includes(g.table)}
                      onToggle={() => toggleTable(g.table)}
                    />
                  ))}
                </div>
              </div>
            </FilterPanel>
          </div>

          {/* Kart bölümleri: kategori başına başlık + grafik ızgarası */}
          <CompareFilterContext.Provider value={{ selectedYears: activeYears }}>
            <div className="mt-6 space-y-8">
              {visibleGroups.map((g) => (
                <section key={g.table}>
                  <div className="mb-3 flex items-center gap-2">
                    <span
                      className="h-2.5 w-2.5 shrink-0 rounded-full"
                      style={{ background: g.color }}
                    />
                    <h2
                      className="text-xs font-semibold uppercase tracking-wider"
                      style={{ color: g.color }}
                    >
                      {g.label}
                    </h2>
                    <span className="text-[10px] text-text-muted">
                      {g.cards.length} kart
                    </span>
                  </div>
                  <div className="grid grid-cols-1 gap-3 xl:grid-cols-2">
                    {g.cards.map((card) => (
                      <div
                        key={card.id}
                        className={card.layout.w > 24 ? 'xl:col-span-2' : ''}
                        style={{
                          height: Math.max(card.layout.h, 8) * GRID_ROW_HEIGHT,
                        }}
                      >
                        <CardRenderer card={card} />
                      </div>
                    ))}
                  </div>
                </section>
              ))}
            </div>
          </CompareFilterContext.Provider>
        </>
      ) : (
        <div className="mt-6 rounded-xl border border-border bg-surface p-8 text-center text-sm text-text-muted">
          Yayınlanmış bir şablon bulunamadı ya da Karşılaştır kategorisi boş. Yönetim →
          Şablonlar bölümünden &quot;Varsayılanı Yenile&quot; ile veritabanınızdan otomatik
          şablon üretebilirsiniz.
        </div>
      )}
    </div>
  );
}
