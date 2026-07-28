import {
  CHART_MODE_LABELS_TR,
  CHART_MODES,
  type ChartMode,
  type DashboardCardItem,
  type QueryResult,
} from '@akademiq/shared';
import type { EChartsOption } from 'echarts';
import { useEffect, useMemo, useState } from 'react';
import { useCompareFilter } from '../../lib/compare';
import { runQuery } from '../../lib/dashboard';
import { applyYearFilter, usePageFilter } from '../../lib/pageFilter';
import { CloseIcon, SearchIcon } from '../ui/icons';
import { EChart } from './EChart';

function formatNumber(value: unknown): string {
  const n = Number(value);
  if (!Number.isFinite(n)) return String(value ?? '—');
  return n.toLocaleString('tr-TR', { maximumFractionDigits: 2 });
}

/** Elegant in-card message for missing/broken data bindings (project.md §11). */
function BrokenBinding({ message }: { message?: string }) {
  return (
    <div className="flex h-full min-h-24 flex-col items-center justify-center gap-1.5 p-4 text-center">
      <span className="text-lg">⚠</span>
      <span className="text-xs font-medium">Veri kaynağı bulunamadı</span>
      <span className="text-[10px] leading-relaxed text-text-muted">
        {message ?? 'Bağlı tablo veya kolon değişmiş olabilir. Şablon düzenleyiciden yeniden bağlayın.'}
      </span>
    </div>
  );
}

function useCardData(card: DashboardCardItem): {
  data: QueryResult | null;
  error: string | null;
  loading: boolean;
} {
  const [data, setData] = useState<QueryResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(Boolean(card.queryDef));

  // Veri sayfalarındaki yıl seçimi sorguya WHERE olarak iner (varsa).
  const pageFilter = usePageFilter();
  const def = useMemo(
    () => applyYearFilter(card.queryDef, pageFilter),
    [card.queryDef, pageFilter],
  );
  // Sorgu nesnesi her render'da yeniden üretildiği için kimlik değil içerik
  // izlenir; aksi halde effect sonsuz döngüye girerdi.
  const defKey = def ? JSON.stringify(def) : '';

  useEffect(() => {
    if (!def) {
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    runQuery(def)
      .then((r) => !cancelled && (setData(r), setError(null)))
      .catch((e) => !cancelled && setError(e instanceof Error ? e.message : 'Sorgu hatası'))
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [defKey]);

  return { data, error, loading };
}

/** Kartın kırılım (gruplama) kolonu — grafik tıklamasıyla filtre üretir. */
function groupColumnOf(card: DashboardCardItem): string | null {
  return card.queryDef?.groupBy?.[0] ?? card.queryDef?.select[0]?.column ?? null;
}

function CardFrame({
  title,
  children,
  toolbar,
  subtitle,
  banner,
}: {
  title: string;
  children: React.ReactNode;
  toolbar?: React.ReactNode;
  /** Başlığın altındaki küçük ipucu satırı. */
  subtitle?: React.ReactNode;
  /** Başlık ile içerik arasındaki şerit (aktif filtre çipleri vb.). */
  banner?: React.ReactNode;
}) {
  return (
    <div className="flex h-full flex-col overflow-hidden rounded-xl border border-border bg-surface">
      {title || toolbar ? (
        <div className="flex items-center justify-between gap-2 border-b border-border px-3.5 py-2">
          <div className="min-w-0">
            <h3 className="truncate text-xs font-semibold">{title}</h3>
            {subtitle}
          </div>
          {toolbar}
        </div>
      ) : null}
      {banner}
      <div className="min-h-0 flex-1">{children}</div>
    </div>
  );
}

function Skeleton() {
  return <div className="h-full w-full animate-pulse bg-surface-2/60" />;
}

// ----- KPI -----

function KpiCard({ card }: { card: DashboardCardItem }) {
  const { data, error, loading } = useCardData(card);
  const value = data?.rows[0]?.[data.columns[data.columns.length - 1]];
  return (
    <CardFrame title={card.title}>
      {loading ? (
        <Skeleton />
      ) : error ? (
        <BrokenBinding message={error} />
      ) : (
        <div className="flex h-full flex-col items-center justify-center p-4">
          <span className="text-3xl font-semibold tracking-tight">{formatNumber(value)}</span>
          {typeof card.options?.subtitle === 'string' && card.options.subtitle ? (
            <span className="mt-1 text-[11px] text-text-muted">{card.options.subtitle}</span>
          ) : null}
        </div>
      )}
    </CardFrame>
  );
}

// ----- Chart (with per-viewer mode switcher, project.md §11) -----

/** Seçim dışı kalan noktalar soluklaşır; seçilenler rengini korur (§ filtre UX). */
const MUTED_ITEM_STYLE = { color: '#94a3b8', opacity: 0.28 };

function seriesData(
  labels: string[],
  values: number[],
  selected: string[],
): Array<number | { value: number; itemStyle: typeof MUTED_ITEM_STYLE }> {
  if (selected.length === 0) return values;
  return values.map((value, i) =>
    selected.includes(labels[i]) ? value : { value, itemStyle: MUTED_ITEM_STYLE },
  );
}

function buildChartOption(
  data: QueryResult,
  mode: ChartMode,
  selected: string[] = [],
): EChartsOption {
  const [labelCol, ...seriesCols] = data.columns;
  // Etiketler kırpılır: grafik tıklamasından doğan filtre, tablo hücresiyle
  // birebir eşleşmeli (kaynak veride baştaki/sondaki boşluklar olabiliyor).
  const labels = data.rows.map((r) => String(r[labelCol] ?? '').trim());

  if (mode === 'pie') {
    const valueCol = seriesCols[0] ?? labelCol;
    return {
      tooltip: { trigger: 'item' },
      legend: { type: 'scroll', bottom: 0, textStyle: { fontSize: 10 } },
      series: [
        {
          type: 'pie',
          radius: ['35%', '65%'],
          data: data.rows.map((r) => {
            const name = String(r[labelCol] ?? '').trim();
            const muted = selected.length > 0 && !selected.includes(name);
            return {
              name,
              value: Number(r[valueCol] ?? 0),
              ...(muted ? { itemStyle: MUTED_ITEM_STYLE } : {}),
            };
          }),
          label: { fontSize: 10 },
        },
      ],
    };
  }

  return {
    tooltip: { trigger: mode === 'scatter' ? 'item' : 'axis' },
    legend:
      seriesCols.length > 1
        ? { type: 'scroll', bottom: 0, textStyle: { fontSize: 10 } }
        : undefined,
    grid: { left: 44, right: 16, top: 20, bottom: seriesCols.length > 1 ? 40 : 28 },
    xAxis: { type: 'category', data: labels, axisLabel: { fontSize: 10 } },
    yAxis: { type: 'value', axisLabel: { fontSize: 10 } },
    series: seriesCols.map((col) => ({
      name: col,
      type: mode === 'scatter' ? 'scatter' : mode === 'bar' ? 'bar' : 'line',
      areaStyle: mode === 'area' ? {} : undefined,
      smooth: mode === 'line' || mode === 'area',
      data: seriesData(
        labels,
        data.rows.map((r) => Number(r[col] ?? 0)),
        selected,
      ),
    })),
  };
}

function ChartModeSwitcher({
  mode,
  onChange,
}: {
  mode: ChartMode;
  onChange: (m: ChartMode) => void;
}) {
  return (
    <div className="flex shrink-0 gap-0.5">
      {CHART_MODES.map((m) => (
        <button
          key={m}
          type="button"
          title={CHART_MODE_LABELS_TR[m]}
          onClick={() => onChange(m)}
          className={`rounded px-1.5 py-0.5 text-[10px] transition ${
            mode === m
              ? 'bg-primary-soft font-semibold text-primary'
              : 'text-text-muted hover:bg-surface-2'
          }`}
        >
          {{ bar: '▌', line: '⟋', area: '◪', pie: '◔', scatter: '∴' }[m]}
        </button>
      ))}
    </div>
  );
}

function ChartCard({ card }: { card: DashboardCardItem }) {
  const { data, error, loading } = useCardData(card);
  const defaultMode = (card.options?.mode as ChartMode) ?? 'bar';
  // Local per-viewer mode; never mutates the template default (project.md §11).
  const [mode, setMode] = useState<ChartMode>(defaultMode);

  // Grafikten tabloya filtreleme: bir çubuğa/dilime tıklamak o kategoriyi
  // sayfa filtresine ekler. Yıl kırılımlı grafikler hariç — yılın kendi
  // kutucukları var, ikisi çakışmasın.
  const pageFilter = usePageFilter();
  const table = card.queryDef?.table ?? '';
  const groupColumn = groupColumnOf(card);
  const selectable = Boolean(
    pageFilter && table && groupColumn && pageFilter.yearColumns[table] !== groupColumn,
  );
  const selected = useMemo(
    () =>
      selectable && pageFilter
        ? pageFilter.selections
            .filter((s) => s.table === table && s.column === groupColumn)
            .map((s) => s.value)
        : [],
    [selectable, pageFilter, table, groupColumn],
  );

  const option = useMemo(
    () => (data ? buildChartOption(data, mode, selected) : null),
    [data, mode, selected],
  );

  return (
    <CardFrame
      title={card.title}
      toolbar={<ChartModeSwitcher mode={mode} onChange={setMode} />}
      subtitle={
        selectable ? (
          <span className="text-[10px] text-text-muted">
            Tabloyu filtrelemek için bir {mode === 'pie' ? 'dilime' : 'sütuna'} tıklayın
          </span>
        ) : undefined
      }
    >
      {loading ? (
        <Skeleton />
      ) : error ? (
        <BrokenBinding message={error} />
      ) : option ? (
        <EChart
          option={option}
          onItemClick={
            selectable && groupColumn
              ? (label) =>
                  pageFilter!.toggleSelection({
                    table,
                    column: groupColumn,
                    value: label.trim(),
                  })
              : undefined
          }
        />
      ) : (
        <BrokenBinding message="Bu kart henüz bir veri kaynağına bağlanmadı." />
      )}
    </CardFrame>
  );
}

// ----- Table (column resize for everyone; order persists for editors) -----

function TableCard({ card }: { card: DashboardCardItem }) {
  const { data, error, loading } = useCardData(card);
  const [columnOrder, setColumnOrder] = useState<string[] | null>(null);
  const [widths, setWidths] = useState<Record<string, number>>({});
  const [dragCol, setDragCol] = useState<string | null>(null);
  const [search, setSearch] = useState('');

  const columns = useMemo(() => {
    if (!data) return [];
    if (!columnOrder) return data.columns;
    const known = columnOrder.filter((c) => data.columns.includes(c));
    return [...known, ...data.columns.filter((c) => !known.includes(c))];
  }, [data, columnOrder]);

  // Grafiklerden gelen seçimler: aynı tabloya ait ve bu tabloda GÖRÜNEN
  // kolonlara uygulanabilenler. Birden fazla seçim VEYA (OR) mantığıyla
  // birleşir — biri bile tutan satır kalır.
  const pageFilter = usePageFilter();
  const table = card.queryDef?.table ?? '';
  const activeFilters = useMemo(
    () =>
      (pageFilter?.selections ?? []).filter(
        (s) => s.table === table && data?.columns.includes(s.column),
      ),
    [pageFilter, table, data],
  );

  const rows = useMemo(() => {
    let out = data?.rows ?? [];
    if (activeFilters.length > 0) {
      out = out.filter((row) =>
        activeFilters.some((f) => String(row[f.column] ?? '').trim() === f.value),
      );
    }
    const query = search.trim().toLocaleLowerCase('tr');
    if (query) {
      // "İçeren" araması: görünen tüm kolonlarda geçen metni arar.
      out = out.filter((row) =>
        columns.some((c) => String(row[c] ?? '').toLocaleLowerCase('tr').includes(query)),
      );
    }
    return out;
  }, [data, activeFilters, search, columns]);

  const searchBox = (
    <label className="flex shrink-0 items-center gap-1 rounded-md border border-border px-1.5 py-1 focus-within:border-primary/60">
      <SearchIcon size={11} className="shrink-0 text-text-muted" />
      <input
        className="w-20 bg-transparent text-[10px] outline-none placeholder:text-text-muted sm:w-28"
        placeholder="Ara…"
        value={search}
        onChange={(e) => setSearch(e.target.value)}
        aria-label="Tabloda ara"
      />
      {search ? (
        <button
          type="button"
          className="shrink-0 text-text-muted transition hover:text-text"
          onClick={() => setSearch('')}
          aria-label="Aramayı temizle"
        >
          <CloseIcon size={10} />
        </button>
      ) : null}
    </label>
  );

  const filterBanner =
    activeFilters.length > 0 ? (
      <div className="flex flex-wrap items-center gap-1 border-b border-border bg-surface-2/60 px-3 py-1.5">
        <span className="text-[10px] text-text-muted">Filtre:</span>
        {activeFilters.map((f) => (
          <button
            key={`${f.column}:${f.value}`}
            type="button"
            className="flex items-center gap-1 rounded-full bg-primary-soft px-2 py-0.5 text-[10px] font-medium text-primary transition hover:bg-primary/20"
            onClick={() => pageFilter?.removeSelection(f)}
            title="Bu filtreyi kaldır"
          >
            {f.value}
            <CloseIcon size={9} />
          </button>
        ))}
        <span className="text-[10px] text-text-muted">
          · {rows.length} / {data?.rows.length ?? 0} satır
        </span>
      </div>
    ) : null;

  function startResize(column: string, startX: number) {
    const startWidth = widths[column] ?? 140;
    function onMove(e: PointerEvent) {
      setWidths((w) => ({ ...w, [column]: Math.max(60, startWidth + e.clientX - startX) }));
    }
    function onUp() {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    }
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  }

  return (
    <CardFrame title={card.title} toolbar={data ? searchBox : undefined} banner={filterBanner}>
      {loading ? (
        <Skeleton />
      ) : error ? (
        <BrokenBinding message={error} />
      ) : data ? (
        <div className="h-full overflow-auto">
          <table className="w-full text-xs" style={{ tableLayout: 'fixed' }}>
            <thead className="sticky top-0 bg-surface-2">
              <tr>
                {columns.map((c) => (
                  <th
                    key={c}
                    draggable
                    onDragStart={() => setDragCol(c)}
                    onDragOver={(e) => e.preventDefault()}
                    onDrop={() => {
                      if (!dragCol || dragCol === c) return;
                      const next = [...columns];
                      const from = next.indexOf(dragCol);
                      const to = next.indexOf(c);
                      next.splice(from, 1);
                      next.splice(to, 0, dragCol);
                      setColumnOrder(next);
                      setDragCol(null);
                    }}
                    className="relative cursor-grab select-none border-b border-border px-3 py-2 text-left font-medium text-text-muted"
                    style={{ width: widths[c] ?? 140 }}
                  >
                    <span className="block truncate">{c}</span>
                    <span
                      className="absolute inset-y-0 right-0 w-1.5 cursor-col-resize hover:bg-primary/40"
                      onPointerDown={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        startResize(c, e.clientX);
                      }}
                    />
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row, i) => (
                <tr key={i} className="border-b border-border/60 last:border-0">
                  {columns.map((c) => (
                    <td key={c} className="truncate px-3 py-1.5" style={{ width: widths[c] ?? 140 }}>
                      {String(row[c] ?? '')}
                    </td>
                  ))}
                </tr>
              ))}
              {rows.length === 0 ? (
                <tr>
                  <td
                    colSpan={Math.max(1, columns.length)}
                    className="px-3 py-6 text-center text-[11px] text-text-muted"
                  >
                    Filtre veya aramaya uyan kayıt yok.
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
      ) : (
        <BrokenBinding message="Bu kart henüz bir veri kaynağına bağlanmadı." />
      )}
    </CardFrame>
  );
}

// ----- Compare cards (locked Karşılaştır category, project.md §12) -----

/** Shared shape: first select = year-like label, last select = value. */
function CompareKpiCard({ card }: { card: DashboardCardItem }) {
  const { data, error, loading } = useCardData(card);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  // Karşılaştırma sayfasındaki global yıl seçimi kart içi seçimin önüne geçer.
  const filter = useCompareFilter();

  const labelCol = data?.columns[0];
  const valueCol = data?.columns[data.columns.length - 1];
  const years = useMemo(
    () => (data && labelCol ? data.rows.map((r) => String(r[labelCol] ?? '')).sort() : []),
    [data, labelCol],
  );
  // Live option list — new DB values appear automatically (project.md §11).
  useEffect(() => {
    if (years.length > 0 && selected.size === 0) {
      setSelected(new Set(years.slice(-2)));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [years]);

  const effectiveSelected = filter
    ? new Set(filter.selectedYears.filter((y) => years.includes(y)))
    : selected;

  return (
    <CardFrame title={card.title}>
      {loading ? (
        <Skeleton />
      ) : error ? (
        <BrokenBinding message={error} />
      ) : data && labelCol && valueCol ? (
        <div className="flex h-full flex-col p-3">
          <div className={`flex flex-wrap gap-1.5 ${filter ? 'hidden' : ''}`}>
            {years.map((y) => (
              <label
                key={y}
                className={`flex cursor-pointer items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] transition ${
                  selected.has(y)
                    ? 'border-primary bg-primary-soft text-primary'
                    : 'border-border text-text-muted'
                }`}
              >
                <input
                  type="checkbox"
                  className="hidden"
                  checked={selected.has(y)}
                  onChange={() =>
                    setSelected((s) => {
                      const next = new Set(s);
                      if (next.has(y)) next.delete(y);
                      else next.add(y);
                      return next;
                    })
                  }
                />
                {y}
              </label>
            ))}
          </div>
          <div className="mt-2 grid flex-1 auto-rows-fr grid-cols-2 gap-2 overflow-y-auto sm:grid-cols-3">
            {data.rows
              .filter((r) => effectiveSelected.has(String(r[labelCol] ?? '')))
              .map((r, i) => (
                <div
                  key={i}
                  className="flex flex-col items-center justify-center rounded-lg bg-surface-2 p-2"
                >
                  <span className="text-[10px] text-text-muted">{String(r[labelCol])}</span>
                  <span className="text-lg font-semibold">{formatNumber(r[valueCol])}</span>
                </div>
              ))}
          </div>
        </div>
      ) : (
        <BrokenBinding message="Bu kart henüz bir veri kaynağına bağlanmadı." />
      )}
    </CardFrame>
  );
}

/** Rows = category column, columns = two selected years + delta. */
function CompareDeltaCard({ card }: { card: DashboardCardItem }) {
  const { data, error, loading } = useCardData(card);
  const [yearA, setYearA] = useState('');
  const [yearB, setYearB] = useState('');
  const filter = useCompareFilter();

  const yearCol = data?.columns[0];
  const catCol = data?.columns[1];
  const valueCol = data?.columns[data.columns.length - 1];

  const years = useMemo(() => {
    if (!data || !yearCol) return [];
    const all = [...new Set(data.rows.map((r) => String(r[yearCol] ?? '')))].sort();
    // Global yıl seçimi varsa yalnızca seçilen yıllar karşılaştırılabilir.
    return filter ? all.filter((y) => filter.selectedYears.includes(y)) : all;
  }, [data, yearCol, filter]);

  useEffect(() => {
    const validA = yearA !== '' && years.includes(yearA);
    const validB = yearB !== '' && years.includes(yearB);
    if (years.length >= 2 && (!validA || !validB)) {
      setYearA(years[years.length - 2]);
      setYearB(years[years.length - 1]);
    } else if (years.length === 1 && !validB) {
      setYearA('');
      setYearB(years[0]);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [years]);

  const tableRows = useMemo(() => {
    if (!data || !yearCol || !catCol || !valueCol) return [];
    const byCat = new Map<string, { a: number | null; b: number | null }>();
    for (const r of data.rows) {
      const year = String(r[yearCol] ?? '');
      const cat = String(r[catCol] ?? '');
      const value = Number(r[valueCol] ?? 0);
      const entry = byCat.get(cat) ?? { a: null, b: null };
      if (year === yearA) entry.a = value;
      if (year === yearB) entry.b = value;
      byCat.set(cat, entry);
    }
    return [...byCat.entries()].map(([cat, { a, b }]) => ({
      cat,
      a,
      b,
      delta: a !== null && b !== null ? b - a : null,
    }));
  }, [data, yearCol, catCol, valueCol, yearA, yearB]);

  return (
    <CardFrame title={card.title}>
      {loading ? (
        <Skeleton />
      ) : error ? (
        <BrokenBinding message={error} />
      ) : data && yearCol && catCol && valueCol ? (
        <div className="flex h-full flex-col">
          <div className="flex gap-2 border-b border-border px-3 py-2">
            {[
              { value: yearA, set: setYearA, label: 'Baz yıl' },
              { value: yearB, set: setYearB, label: 'Karşılaştırılan' },
            ].map((sel, i) => (
              <select
                key={i}
                className="rounded-md border border-border bg-surface px-2 py-1 text-[10px]"
                value={sel.value}
                onChange={(e) => sel.set(e.target.value)}
                aria-label={sel.label}
              >
                <option value="">{sel.label}</option>
                {years.map((y) => (
                  <option key={y} value={y}>
                    {y}
                  </option>
                ))}
              </select>
            ))}
          </div>
          <div className="min-h-0 flex-1 overflow-auto">
            <table className="w-full text-xs">
              <thead className="sticky top-0 bg-surface-2">
                <tr className="text-left text-text-muted">
                  <th className="px-3 py-2 font-medium">{catCol}</th>
                  <th className="px-3 py-2 text-right font-medium">{yearA || '—'}</th>
                  <th className="px-3 py-2 text-right font-medium">{yearB || '—'}</th>
                  <th className="px-3 py-2 text-right font-medium">Δ</th>
                </tr>
              </thead>
              <tbody>
                {tableRows.map((r) => (
                  <tr key={r.cat} className="border-b border-border/60 last:border-0">
                    <td className="truncate px-3 py-1.5">{r.cat}</td>
                    <td className="px-3 py-1.5 text-right">{r.a !== null ? formatNumber(r.a) : '—'}</td>
                    <td className="px-3 py-1.5 text-right">{r.b !== null ? formatNumber(r.b) : '—'}</td>
                    <td
                      className={`px-3 py-1.5 text-right font-medium ${
                        r.delta === null ? '' : r.delta >= 0 ? 'text-success' : 'text-danger'
                      }`}
                    >
                      {r.delta !== null ? `${r.delta >= 0 ? '+' : ''}${formatNumber(r.delta)}` : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        <BrokenBinding message="Yıl, kategori ve değer kolonları bağlanmalı." />
      )}
    </CardFrame>
  );
}

function CompareTrendCard({ card }: { card: DashboardCardItem }) {
  const { data, error, loading } = useCardData(card);
  const filter = useCompareFilter();
  const option = useMemo<EChartsOption | null>(() => {
    if (!data) return null;
    // Global yıl seçimi trend serisini de daraltır.
    const yearCol = data.columns[0];
    const filtered = filter
      ? { ...data, rows: data.rows.filter((r) => filter.selectedYears.includes(String(r[yearCol] ?? ''))) }
      : data;
    return buildChartOption(filtered, 'line');
  }, [data, filter]);
  return (
    <CardFrame title={card.title}>
      {loading ? (
        <Skeleton />
      ) : error ? (
        <BrokenBinding message={error} />
      ) : option ? (
        <EChart option={option} />
      ) : (
        <BrokenBinding message="Bu kart henüz bir veri kaynağına bağlanmadı." />
      )}
    </CardFrame>
  );
}

// ----- Home cards -----

function HomeWelcomeCard({ card }: { card: DashboardCardItem }) {
  return (
    <div className="flex h-full flex-col justify-center rounded-xl border border-border bg-gradient-to-br from-primary-soft to-surface p-5">
      <h3 className="text-base font-semibold">{card.title || 'Hoş geldiniz'}</h3>
      {typeof card.options?.text === 'string' ? (
        <p className="mt-1.5 text-xs leading-relaxed text-text-muted">{card.options.text}</p>
      ) : null}
    </div>
  );
}

export function CardRenderer({ card }: { card: DashboardCardItem }) {
  switch (card.type) {
    case 'KPI':
    case 'HOME_HIGHLIGHT':
      return <KpiCard card={card} />;
    case 'CHART':
      return <ChartCard card={card} />;
    case 'TABLE':
      return <TableCard card={card} />;
    case 'COMPARE_KPI':
      return <CompareKpiCard card={card} />;
    case 'COMPARE_DELTA':
      return <CompareDeltaCard card={card} />;
    case 'COMPARE_TREND':
      return <CompareTrendCard card={card} />;
    case 'HOME_WELCOME':
      return <HomeWelcomeCard card={card} />;
    default:
      return <BrokenBinding message={`Bilinmeyen kart türü: ${card.type}`} />;
  }
}
