import {
  CHART_MODE_LABELS_TR,
  CHART_MODES,
  type CardType,
  type ChartMode,
  type DashboardCardItem,
  type DbTableInfo,
  type DbTablePage,
  type QueryAgg,
  type QueryDef,
} from '@akademiq/shared';
import { useEffect, useMemo, useState } from 'react';
import { api } from '../../lib/api';
import { useToast } from '../../lib/toast';
import { CardRenderer } from '../../components/cards/CardRenderer';
import { Modal } from '../../components/ui/Modal';

/** Örnek satırlara bakarak bir kolonun sayısal olup olmadığını kestirir. */
function looksNumeric(rows: Record<string, unknown>[], column: string): boolean {
  const samples = rows.map((r) => r[column]).filter((v) => v !== null && v !== '' && v !== undefined);
  if (samples.length === 0) return false;
  return samples.every((v) => Number.isFinite(Number(String(v).replace(',', '.'))));
}

function FieldHint({ children }: { children: React.ReactNode }) {
  return <p className="mt-1 text-[10px] leading-relaxed text-text-muted">{children}</p>;
}

/** `egitici_egitimi_katilimci_sayisi` → "Egitici Egitimi Katilimci Sayisi" */
function humanize(ident: string): string {
  return ident
    .split('_')
    .filter(Boolean)
    .map((w) => w[0].toUpperCase() + w.slice(1))
    .join(' ');
}

const CATALOG_COLORS = [
  '#2563eb', '#7c3aed', '#059669', '#d97706', '#dc2626',
  '#0e7490', '#be185d', '#4f46e5', '#65a30d', '#c2410c',
];

/**
 * Karşılaştırma kartları için dinamik metrik kataloğu: yıl kolonu olan her
 * tablonun sayısal kolonları, insan diliyle etiketlenmiş seçim çiplerine
 * dönüşür (tablo başına bir renk grubu). Kullanıcı tek tıkla metrik seçer;
 * tablo/kolon/agregasyon bağlaması otomatik kurulur.
 */
interface CatalogMetric {
  /** null → satır sayısı (count) metriği */
  column: string | null;
  label: string;
}

interface CatalogTable {
  table: string;
  label: string;
  color: string;
  yearColumn: string;
  textColumns: string[];
  metrics: CatalogMetric[];
}

async function buildMetricCatalog(tables: DbTableInfo[]): Promise<CatalogTable[]> {
  const catalog: CatalogTable[] = [];
  const results = await Promise.all(
    tables.slice(0, 24).map(async (t) => {
      try {
        const [columns, preview] = await Promise.all([
          api<string[]>(`/university-db/tables/${t.name}/columns`),
          api<DbTablePage>(`/university-db/tables/${t.name}?page=1`),
        ]);
        return { table: t.name, columns, rows: preview.rows };
      } catch {
        return null;
      }
    }),
  );
  for (const entry of results) {
    if (!entry) continue;
    const yearColumn =
      entry.columns.find((c) => c === 'year') ??
      entry.columns.find((c) => /yil|year/.test(c));
    if (!yearColumn) continue; // yılsız tablo karşılaştırılamaz
    const numeric = entry.columns.filter(
      (c) => c !== yearColumn && looksNumeric(entry.rows, c),
    );
    const textColumns = entry.columns.filter(
      (c) => c !== yearColumn && !numeric.includes(c),
    );
    const metrics: CatalogMetric[] = [
      ...numeric.map((c) => ({ column: c as string | null, label: humanize(c) })),
      { column: null, label: 'Kayıt Sayısı' },
    ];
    catalog.push({
      table: entry.table,
      label: humanize(entry.table.replace(/^t_\d+_/, '')),
      color: CATALOG_COLORS[catalog.length % CATALOG_COLORS.length],
      yearColumn,
      textColumns,
      metrics,
    });
  }
  return catalog;
}

const AGG_LABELS: Record<QueryAgg | 'none', string> = {
  none: 'Ham değer',
  sum: 'Toplam',
  avg: 'Ortalama',
  min: 'En küçük',
  max: 'En büyük',
  count: 'Adet',
};

export const CARD_TYPE_LABELS: Record<CardType, string> = {
  KPI: 'Tek Verili Kart (KPI)',
  CHART: 'Grafik Kartı',
  TABLE: 'Tablo Kartı',
  HOME_WELCOME: 'Karşılama Kartı',
  HOME_HIGHLIGHT: 'Öne Çıkan Gösterge',
  COMPARE_KPI: 'Karşılaştırma KPI (yıl seçimli)',
  COMPARE_DELTA: 'Fark (Delta) Tablosu',
  COMPARE_TREND: 'Trend Grafiği',
};

interface SaveInput {
  title: string;
  queryDef: QueryDef | null;
  options: Record<string, unknown>;
}

/**
 * Data binding UI (project.md §11): the editor picks a live table, sees its
 * columns with a sample preview (first 2 rows), and binds card fields to
 * columns. The result is always a safe query definition — never raw SQL.
 */
export function CardConfigModal({
  open,
  onClose,
  onSave,
  cardType,
  initial,
}: {
  open: boolean;
  onClose: () => void;
  onSave: (input: SaveInput) => Promise<void>;
  cardType: CardType;
  initial?: DashboardCardItem | null;
}) {
  const { toast } = useToast();
  const [tables, setTables] = useState<DbTableInfo[]>([]);
  const [table, setTable] = useState(initial?.queryDef?.table ?? '');
  const [columns, setColumns] = useState<string[]>([]);
  const [preview, setPreview] = useState<DbTablePage | null>(null);
  const [title, setTitle] = useState(initial?.title ?? '');
  const [saving, setSaving] = useState(false);

  // Type-specific bindings
  const [valueColumn, setValueColumn] = useState('');
  const [agg, setAgg] = useState<QueryAgg | 'none'>('sum');
  const [labelColumn, setLabelColumn] = useState('');
  const [yearColumn, setYearColumn] = useState('');
  const [categoryColumn, setCategoryColumn] = useState('');
  const [tableColumns, setTableColumns] = useState<string[]>([]);
  const [mode, setMode] = useState<ChartMode>((initial?.options?.mode as ChartMode) ?? 'bar');
  const [text, setText] = useState((initial?.options?.text as string) ?? '');

  // Karşılaştırma kartları: metrik kataloğu (akıllı, tek tık akışı)
  const isCompare = cardType.startsWith('COMPARE');
  const [catalog, setCatalog] = useState<CatalogTable[] | null>(null);
  const [selectedMetric, setSelectedMetric] = useState<string | null>(null);
  const [advancedOpen, setAdvancedOpen] = useState(false);

  const needsTable = cardType !== 'HOME_WELCOME';

  useEffect(() => {
    if (!open || !needsTable) return;
    api<DbTableInfo[]>('/university-db/tables')
      .then((list) => {
        setTables(list);
        // Karşılaştırma türlerinde metrik kataloğunu arka planda kur.
        if (isCompare) {
          buildMetricCatalog(list)
            .then(setCatalog)
            .catch(() => setCatalog([]));
        }
      })
      .catch(() => toast('error', 'Tablolar yüklenemedi. Veritabanı bağlantısını kontrol edin.'));
  }, [open, needsTable, isCompare, toast]);

  /** Metrik çipine tıklama: tüm bağlamayı tek hamlede kurar. */
  function pickMetric(cat: CatalogTable, metric: CatalogMetric) {
    setSelectedMetric(`${cat.table}:${metric.column ?? '__count__'}`);
    setTable(cat.table);
    setYearColumn(cat.yearColumn);
    if (metric.column) {
      setValueColumn(metric.column);
      setAgg('sum');
    } else {
      // Kayıt sayısı: yıl kolonu üzerinden satır say.
      setValueColumn(cat.yearColumn);
      setAgg('count');
    }
    if (cardType === 'COMPARE_DELTA') {
      setCategoryColumn((prev) => prev || cat.textColumns[0] || '');
    }
    setTitle((prev) => (prev.trim() ? prev : `${metric.label} — ${cat.label}`));
  }

  // Restore bindings when editing an existing card.
  useEffect(() => {
    if (!open) return;
    const def = initial?.queryDef;
    if (!def) return;
    setTable(def.table);
    const last = def.select[def.select.length - 1];
    setValueColumn(last?.column ?? '');
    setAgg(last?.agg ?? 'none');
    if (cardType === 'CHART') {
      setLabelColumn(def.select[0]?.column ?? '');
    }
    if (cardType.startsWith('COMPARE')) {
      setYearColumn(def.select[0]?.column ?? '');
      if (cardType === 'COMPARE_DELTA') setCategoryColumn(def.select[1]?.column ?? '');
    }
    if (cardType === 'TABLE') {
      setTableColumns(def.select.map((s) => s.column));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, initial]);

  useEffect(() => {
    if (!table) {
      setColumns([]);
      setPreview(null);
      return;
    }
    api<string[]>(`/university-db/tables/${table}/columns`)
      .then(setColumns)
      .catch(() => setColumns([]));
    api<DbTablePage>(`/university-db/tables/${table}?page=1`)
      .then(setPreview)
      .catch(() => setPreview(null));
  }, [table]);

  // Akıllı varsayılanlar: tablo seçilir seçilmez mantıklı kolonları öner —
  // "aptal birinin bile anlayacağı" akış için kullanıcı çoğu zaman yalnızca
  // tablo seçip Kaydet'e basar.
  useEffect(() => {
    if (initial?.queryDef || columns.length === 0 || !preview) return;
    const rows = preview.rows;
    const yearGuess =
      columns.find((c) => c === 'year') ?? columns.find((c) => /yil|year/.test(c)) ?? '';
    const numericCols = columns.filter((c) => c !== yearGuess && looksNumeric(rows, c));
    const textCols = columns.filter((c) => c !== yearGuess && !looksNumeric(rows, c));

    if (cardType.startsWith('COMPARE') && !yearColumn && yearGuess) setYearColumn(yearGuess);
    if (cardType === 'COMPARE_DELTA' && !categoryColumn && textCols[0]) {
      setCategoryColumn(textCols[0]);
    }
    if (cardType === 'CHART' && !labelColumn && textCols[0]) setLabelColumn(textCols[0]);
    if (cardType !== 'TABLE' && cardType !== 'HOME_WELCOME' && !valueColumn) {
      if (numericCols[0]) setValueColumn(numericCols[0]);
      else if (columns[0]) {
        // Sayısal kolon yoksa satır saymak en anlamlı varsayılan.
        setValueColumn(columns[0]);
        setAgg('count');
      }
    }
    if (cardType === 'TABLE' && tableColumns.length === 0) {
      setTableColumns(columns.slice(0, 8));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [columns, preview]);

  const queryDef = useMemo<QueryDef | null>(() => {
    if (!needsTable || !table) return null;
    const aggOrUndef = agg === 'none' ? undefined : agg;
    const cast = agg !== 'none' && agg !== 'count';
    switch (cardType) {
      case 'KPI':
      case 'HOME_HIGHLIGHT':
        if (!valueColumn) return null;
        return {
          table,
          select: [{ column: valueColumn, agg: aggOrUndef ?? 'count', castNumeric: cast, alias: 'value' }],
        };
      case 'CHART':
        if (!labelColumn || !valueColumn) return null;
        return {
          table,
          select: [
            { column: labelColumn },
            { column: valueColumn, agg: aggOrUndef ?? 'count', castNumeric: cast, alias: 'value' },
          ],
          groupBy: [labelColumn],
          orderBy: [{ column: labelColumn, dir: 'asc' }],
        };
      case 'TABLE':
        if (tableColumns.length === 0) return null;
        return {
          table,
          select: tableColumns.map((c) => ({ column: c })),
          limit: 200,
        };
      case 'COMPARE_KPI':
      case 'COMPARE_TREND':
        if (!yearColumn || !valueColumn) return null;
        return {
          table,
          select: [
            { column: yearColumn, alias: 'year' },
            { column: valueColumn, agg: aggOrUndef ?? 'sum', castNumeric: true, alias: 'value' },
          ],
          groupBy: [yearColumn],
          orderBy: [{ column: yearColumn, dir: 'asc' }],
        };
      case 'COMPARE_DELTA':
        if (!yearColumn || !categoryColumn || !valueColumn) return null;
        return {
          table,
          select: [
            { column: yearColumn, alias: 'year' },
            { column: categoryColumn, alias: 'category' },
            { column: valueColumn, agg: aggOrUndef ?? 'sum', castNumeric: true, alias: 'value' },
          ],
          groupBy: [yearColumn, categoryColumn],
          orderBy: [{ column: yearColumn, dir: 'asc' }],
        };
      default:
        return null;
    }
  }, [needsTable, table, cardType, valueColumn, agg, labelColumn, yearColumn, categoryColumn, tableColumns]);

  async function save() {
    if (needsTable && !queryDef) {
      toast('error', 'Gerekli kolon bağlamalarını tamamlayın.');
      return;
    }
    setSaving(true);
    try {
      const options: Record<string, unknown> = {};
      if (cardType === 'CHART') options.mode = mode;
      if (cardType === 'HOME_WELCOME') options.text = text;
      await onSave({ title, queryDef, options });
      onClose();
    } finally {
      setSaving(false);
    }
  }

  function ColumnSelect({
    label,
    value,
    onChange,
  }: {
    label: string;
    value: string;
    onChange: (v: string) => void;
  }) {
    return (
      <div>
        <label className="mb-1.5 block text-xs font-medium">{label}</label>
        <select className="field" value={value} onChange={(e) => onChange(e.target.value)}>
          <option value="">Kolon seçin…</option>
          {columns.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </select>
      </div>
    );
  }

  return (
    <Modal open={open} onClose={onClose} title={CARD_TYPE_LABELS[cardType]} wide>
      <div className="space-y-4">
        <div>
          <label className="mb-1.5 block text-xs font-medium">Kart başlığı</label>
          <input
            className="field"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Örn. Yıllara Göre Öğrenci Sayısı"
          />
        </div>

        {cardType === 'HOME_WELCOME' ? (
          <div>
            <label className="mb-1.5 block text-xs font-medium">Açıklama metni</label>
            <textarea
              className="field min-h-24"
              value={text}
              onChange={(e) => setText(e.target.value)}
            />
          </div>
        ) : (
          <>
            {/* Karşılaştırma: metrik kataloğu — tek tıkla bağlama (akademiq deseni) */}
            {isCompare ? (
              <div>
                <label className="mb-2 block text-xs font-medium">
                  Karşılaştırılacak metriği seçin
                </label>
                {catalog === null ? (
                  <div className="space-y-2">
                    {[0, 1].map((i) => (
                      <div key={i} className="h-10 animate-pulse rounded-lg bg-surface-2" />
                    ))}
                  </div>
                ) : catalog.length === 0 ? (
                  <p className="rounded-lg border border-border p-3 text-xs leading-relaxed text-text-muted">
                    Yıl bilgisi içeren tablo bulunamadı. Veri İçe Aktarma sekmesinde
                    &quot;Veri yılı&quot; seçerek import yaparsanız tablolar burada
                    karşılaştırılabilir metriklere dönüşür.
                  </p>
                ) : (
                  <div className="max-h-64 space-y-3 overflow-y-auto rounded-lg border border-border p-3">
                    {catalog.map((cat) => (
                      <div key={cat.table}>
                        <div className="mb-1.5 flex items-center gap-2">
                          <span
                            className="h-2 w-2 shrink-0 rounded-full"
                            style={{ background: cat.color }}
                          />
                          <span
                            className="text-[10px] font-semibold uppercase tracking-wider"
                            style={{ color: cat.color }}
                          >
                            {cat.label}
                          </span>
                        </div>
                        <div className="flex flex-wrap gap-1.5 pl-4">
                          {cat.metrics.map((m) => {
                            const key = `${cat.table}:${m.column ?? '__count__'}`;
                            const isSelected = selectedMetric === key;
                            return (
                              <button
                                key={key}
                                type="button"
                                onClick={() => pickMetric(cat, m)}
                                className={`rounded-lg border px-2.5 py-1 text-[11px] transition ${
                                  isSelected
                                    ? 'font-semibold'
                                    : 'border-border text-text-muted hover:border-primary/60 hover:text-text'
                                }`}
                                style={
                                  isSelected
                                    ? {
                                        background: `${cat.color}1f`,
                                        borderColor: `${cat.color}99`,
                                        color: cat.color,
                                      }
                                    : undefined
                                }
                              >
                                {m.label}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
                {cardType === 'COMPARE_DELTA' && selectedMetric && table ? (
                  <div className="mt-3">
                    <label className="mb-1.5 block text-xs font-medium">
                      Satır kırılımı (kategori)
                    </label>
                    <select
                      className="field"
                      value={categoryColumn}
                      onChange={(e) => setCategoryColumn(e.target.value)}
                    >
                      {(catalog?.find((c) => c.table === table)?.textColumns ?? []).map((c) => (
                        <option key={c} value={c}>
                          {humanize(c)}
                        </option>
                      ))}
                    </select>
                    <FieldHint>
                      Delta tablosunun satırları — iki yıl bu kırılımda karşılaştırılır.
                    </FieldHint>
                  </div>
                ) : null}
                <button
                  type="button"
                  className="mt-2 text-[10px] text-text-muted underline-offset-2 hover:text-primary hover:underline"
                  onClick={() => setAdvancedOpen((o) => !o)}
                >
                  {advancedOpen ? 'Gelişmiş ayarları gizle' : 'Gelişmiş ayarlar (tablo/kolon elle seç)'}
                </button>
              </div>
            ) : null}

            <div className={isCompare && !advancedOpen ? 'hidden' : 'space-y-4'}>
            <div>
              <label className="mb-1.5 block text-xs font-medium">Veri tablosu</label>
              <select className="field" value={table} onChange={(e) => setTable(e.target.value)}>
                <option value="">Tablo seçin…</option>
                {tables.map((t) => (
                  <option key={t.name} value={t.name}>
                    {t.name} ({t.rowCount.toLocaleString('tr-TR')} satır)
                  </option>
                ))}
              </select>
            </div>

            {/* Örnek veri önizlemesi — editör neyi bağladığını görür (§11) */}
            {preview && preview.rows.length > 0 ? (
              <div className="overflow-x-auto rounded-lg border border-border">
                <table className="w-full text-[11px]">
                  <thead>
                    <tr className="bg-surface-2 text-left text-text-muted">
                      {preview.columns.map((c) => (
                        <th key={c} className="whitespace-nowrap px-2.5 py-1.5 font-medium">
                          {c}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {preview.rows.slice(0, 2).map((row, i) => (
                      <tr key={i} className="border-t border-border">
                        {preview.columns.map((c) => (
                          <td key={c} className="max-w-40 truncate px-2.5 py-1.5">
                            {String(row[c] ?? '')}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : null}

            {table ? (
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                {cardType === 'CHART' ? (
                  <div>
                    <ColumnSelect label="Etiket kolonu (X ekseni)" value={labelColumn} onChange={setLabelColumn} />
                    <FieldHint>
                      Grafiğin altında yazacak isimler — örn. birim adı, eğitim adı.
                    </FieldHint>
                  </div>
                ) : null}
                {cardType.startsWith('COMPARE') ? (
                  <div>
                    <ColumnSelect label="Yıl kolonu" value={yearColumn} onChange={setYearColumn} />
                    <FieldHint>
                      Karşılaştırma hangi yıl bilgisine göre yapılacak? Import sırasında
                      eklenen <code>year</code> kolonu genellikle doğru seçimdir.
                    </FieldHint>
                  </div>
                ) : null}
                {cardType === 'COMPARE_DELTA' ? (
                  <div>
                    <ColumnSelect label="Kategori kolonu" value={categoryColumn} onChange={setCategoryColumn} />
                    <FieldHint>
                      Tablonun satırları — örn. birim, bölüm veya eğitim adı. Her satır
                      için iki yılın farkı gösterilir.
                    </FieldHint>
                  </div>
                ) : null}
                {cardType !== 'TABLE' ? (
                  <>
                    <div>
                      <ColumnSelect label="Değer kolonu" value={valueColumn} onChange={setValueColumn} />
                      <FieldHint>
                        Hesaplanacak sayının bulunduğu kolon. Sayısal görünen kolonlar
                        otomatik önerilir.
                      </FieldHint>
                    </div>
                    <div>
                      <label className="mb-1.5 block text-xs font-medium">Hesaplama</label>
                      <select
                        className="field"
                        value={agg}
                        onChange={(e) => setAgg(e.target.value as QueryAgg | 'none')}
                      >
                        {Object.entries(AGG_LABELS).map(([k, v]) => (
                          <option key={k} value={k}>
                            {v}
                          </option>
                        ))}
                      </select>
                      <FieldHint>
                        &quot;Toplam&quot; değerleri toplar, &quot;Adet&quot; satır sayar,
                        &quot;Ortalama&quot; ortalamasını alır.
                      </FieldHint>
                    </div>
                  </>
                ) : null}
                {cardType === 'CHART' ? (
                  <div>
                    <label className="mb-1.5 block text-xs font-medium">Varsayılan görünüm</label>
                    <select
                      className="field"
                      value={mode}
                      onChange={(e) => setMode(e.target.value as ChartMode)}
                    >
                      {CHART_MODES.map((m) => (
                        <option key={m} value={m}>
                          {CHART_MODE_LABELS_TR[m]}
                        </option>
                      ))}
                    </select>
                  </div>
                ) : null}
                {cardType === 'TABLE' ? (
                  <div className="sm:col-span-2">
                    <label className="mb-1.5 block text-xs font-medium">Gösterilecek kolonlar</label>
                    <div className="flex flex-wrap gap-1.5">
                      {columns.map((c) => (
                        <label
                          key={c}
                          className={`cursor-pointer rounded-full border px-2.5 py-1 text-[11px] transition ${
                            tableColumns.includes(c)
                              ? 'border-primary bg-primary-soft text-primary'
                              : 'border-border text-text-muted'
                          }`}
                        >
                          <input
                            type="checkbox"
                            className="hidden"
                            checked={tableColumns.includes(c)}
                            onChange={() =>
                              setTableColumns((prev) =>
                                prev.includes(c) ? prev.filter((x) => x !== c) : [...prev, c],
                              )
                            }
                          />
                          {c}
                        </label>
                      ))}
                    </div>
                  </div>
                ) : null}
              </div>
            ) : null}
            </div>
          </>
        )}

        {/* Canlı önizleme: kart, kaydetmeden önce GERÇEK veriyle görünür */}
        {needsTable ? (
          <div>
            <div className="mb-1.5 flex items-center justify-between">
              <span className="text-xs font-medium">Canlı Önizleme</span>
              {queryDef ? (
                <span className="rounded-full bg-success/10 px-2 py-0.5 text-[10px] font-medium text-success">
                  ● canlı veri
                </span>
              ) : null}
            </div>
            {queryDef ? (
              <div className="h-60 overflow-hidden rounded-xl border border-dashed border-border">
                <CardRenderer
                  // key: bağlama değişince önizleme sorgusu yeniden çalışır
                  key={JSON.stringify(queryDef) + mode}
                  card={{
                    id: '__preview__',
                    type: cardType,
                    title: title || 'Önizleme',
                    queryDef,
                    layout: { x: 0, y: 0, w: 12, h: 8 },
                    options: cardType === 'CHART' ? { mode } : {},
                    order: 0,
                  }}
                />
              </div>
            ) : (
              <div className="rounded-xl border border-dashed border-border p-5 text-center text-xs text-text-muted">
                Yukarıdaki alanları tamamlayın; kartın gerçek veriyle önizlemesi burada
                belirecek.
              </div>
            )}
          </div>
        ) : null}

        <div className="flex justify-end gap-2 pt-2">
          <button type="button" className="btn-ghost" onClick={onClose}>
            Vazgeç
          </button>
          <button type="button" className="btn-primary !w-auto" onClick={save} disabled={saving}>
            {saving ? 'Kaydediliyor…' : 'Kartı Kaydet'}
          </button>
        </div>
      </div>
    </Modal>
  );
}
