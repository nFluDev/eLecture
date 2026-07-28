import type { KidrReportItem, KidrReportListItem, KidrSection } from '@akademiq/shared';
import { AnimatePresence, motion } from 'framer-motion';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../../lib/api';
import { Modal } from '../../components/ui/Modal';
import { CloseIcon, ExpandIcon, SearchIcon } from '../../components/ui/icons';

const SECTION_CHUNK = 6;
const WHITELIST_KEY = 'akademiq-kidr-whitelist';

/** Aynı anda gösterilen üniversite sayısına göre blok yüksekliği. */
const BLOCK_HEIGHT: Record<number, string> = {
  1: '64vh',
  2: '34vh',
  3: '22vh',
  4: '16vh',
  5: '13vh',
};

interface ScrapeProgress {
  running: boolean;
  phase: 'idle' | 'listing' | 'downloading' | 'done' | 'failed';
  current: number;
  total: number;
  imported: number;
  lastError: string | null;
  finishedAt: string | null;
}

function readWhitelist(): string[] {
  try {
    const raw = JSON.parse(localStorage.getItem(WHITELIST_KEY) ?? '[]');
    return Array.isArray(raw) ? raw.filter((v): v is string => typeof v === 'string') : [];
  } catch {
    return [];
  }
}

/**
 * Other universities' latest KIDR reports (project.md §7.3).
 * - Toolbar'daki "Raporları Listele" ile açılır (controlled).
 * - İki mod: "Liste" (tüm raporlar) ve "Bölüm Eşleştir" (editörde tıklanan
 *   bölümün diğer üniversitelerdeki karşılığı yan yana).
 * - Bölüm Eşleştir modunda aynı anda 1-5 üniversite gösterilir; aşağı
 *   kaydırdıkça sonraki grup belleğe alınır, tüm üniversiteler gezilebilir.
 * - Her blok tıklanınca tam rapor, ilgili başlığa konumlanmış olarak açılır.
 * - Beyaz liste: yalnızca seçilen üniversiteler listelenir.
 */
export function ReportsPanel({
  open,
  onClose,
  getCurrentSection,
}: {
  open: boolean;
  onClose: () => void;
  getCurrentSection: () => string | null;
}) {
  const [mode, setMode] = useState<'list' | 'match'>('list');
  const [chunkSize, setChunkSize] = useState(3);
  const [visibleCount, setVisibleCount] = useState(3);
  const [width, setWidth] = useState(380);
  const [reports, setReports] = useState<KidrReportListItem[]>([]);
  const [whitelist, setWhitelist] = useState<string[]>(readWhitelist);
  const [whitelistOpen, setWhitelistOpen] = useState(false);
  const [whitelistQuery, setWhitelistQuery] = useState('');
  const [fullReport, setFullReport] = useState<KidrReportItem | null>(null);
  const [focusCode, setFocusCode] = useState<string | null>(null);
  const [visibleSections, setVisibleSections] = useState(SECTION_CHUNK);
  const [sectionCode, setSectionCode] = useState<string | null>(null);
  const [matched, setMatched] = useState<
    Array<{ id: string; name: string; year: number; section: KidrSection }>
  >([]);
  const [loadingMore, setLoadingMore] = useState(false);
  const [scrape, setScrape] = useState<ScrapeProgress | null>(null);
  const detailCache = useRef(new Map<string, KidrReportItem>());
  const modalSentinelRef = useRef<HTMLDivElement>(null);
  const listSentinelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    localStorage.setItem(WHITELIST_KEY, JSON.stringify(whitelist));
  }, [whitelist]);

  /** Beyaz liste boşsa tüm raporlar; doluysa yalnızca seçilenler. */
  const activeReports = useMemo(
    () => (whitelist.length > 0 ? reports.filter((r) => whitelist.includes(r.id)) : reports),
    [reports, whitelist],
  );

  // Tarama sürerken 2 sn'de bir ilerlemeyi çek; bitince listeyi tazele.
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    const poll = () =>
      api<ScrapeProgress>('/kidr/reports/scrape/status')
        .then((p) => {
          if (cancelled) return;
          setScrape((prev) => {
            if (prev?.running && !p.running) {
              api<KidrReportListItem[]>('/kidr/reports').then(setReports).catch(() => undefined);
            }
            return p;
          });
        })
        .catch(() => undefined);
    poll();
    const interval = setInterval(poll, 2000);
    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, [open]);

  async function startScrape() {
    await api('/kidr/reports/scrape', { method: 'POST' }).catch(() => undefined);
    setScrape((p) => ({
      running: true,
      phase: 'listing',
      current: 0,
      total: 0,
      imported: 0,
      lastError: null,
      finishedAt: null,
      ...(p?.running ? p : {}),
    }));
  }

  const fetchDetail = useCallback(async (id: string): Promise<KidrReportItem | null> => {
    const cached = detailCache.current.get(id);
    if (cached) return cached;
    try {
      const detail = await api<KidrReportItem>(`/kidr/reports/${id}`);
      detailCache.current.set(id, detail);
      return detail;
    } catch {
      return null;
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    api<KidrReportListItem[]>('/kidr/reports')
      .then(setReports)
      .catch(() => setReports([]));
  }, [open]);

  // Eşleştirme modundayken editördeki bölümü izle. Callback ref üzerinden
  // okunur: editörde her tuş vuruşunda yeni bir fonksiyon geldiği için
  // bağımlılığa konsaydı interval sürekli sıfırlanıp hiç tetiklenmezdi.
  const sectionGetterRef = useRef(getCurrentSection);
  sectionGetterRef.current = getCurrentSection;

  useEffect(() => {
    if (mode !== 'match' || !open) return;
    const interval = setInterval(() => {
      const code = sectionGetterRef.current();
      setSectionCode((prev) => (prev === code ? prev : code));
    }, 800);
    return () => clearInterval(interval);
  }, [mode, open]);

  // Bölüm/mod/liste değişince pencereyi başa sar.
  useEffect(() => {
    setVisibleCount(chunkSize);
  }, [chunkSize, sectionCode, mode, whitelist]);

  // Görünen pencere kadar üniversitenin ilgili bölümünü yükle.
  useEffect(() => {
    if (mode !== 'match' || !sectionCode) {
      setMatched([]);
      return;
    }
    let cancelled = false;
    setLoadingMore(true);
    (async () => {
      const results: Array<{ id: string; name: string; year: number; section: KidrSection }> = [];
      for (let i = 0; i < activeReports.length && results.length < visibleCount; i++) {
        const detail = await fetchDetail(activeReports[i].id);
        if (cancelled) return;
        if (!detail) continue;
        // Tam/alt eşleşme yoksa ana harf bölümüne (A.1 → A) geri düş.
        const section =
          detail.sections.find(
            (s) => s.code === sectionCode || s.code.startsWith(`${sectionCode}.`),
          ) ?? detail.sections.find((s) => s.code === sectionCode[0]);
        if (section) {
          results.push({
            id: detail.id,
            name: detail.universityName,
            year: detail.year,
            section,
          });
        }
      }
      if (!cancelled) {
        setMatched(results);
        setLoadingMore(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [mode, sectionCode, activeReports, visibleCount, fetchDetail]);

  // Panelde aşağı inildikçe sonraki grubu belleğe al (chunk'lı sonsuz liste).
  useEffect(() => {
    const node = listSentinelRef.current;
    if (!node || mode !== 'match') return;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) {
        setVisibleCount((v) => (v >= activeReports.length ? v : v + chunkSize));
      }
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, [mode, chunkSize, activeReports.length, matched.length]);

  // Tam boy modalda kaydırdıkça bölümleri parça parça aç.
  useEffect(() => {
    const node = modalSentinelRef.current;
    if (!fullReport || !node) return;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) {
        setVisibleSections((v) => v + SECTION_CHUNK);
      }
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, [fullReport, visibleSections]);

  // Odaklı açılışta ilgili başlığa konumlan.
  useEffect(() => {
    if (!fullReport || !focusCode) return;
    const el = document.getElementById(`kidr-section-${focusCode}`);
    if (el) el.scrollIntoView({ block: 'start' });
  }, [fullReport, focusCode, visibleSections]);

  /** Tam raporu açar; kod verilirse o bölüm render edilip görünüme kaydırılır. */
  const openFull = useCallback(
    async (id: string, code?: string) => {
      const detail = await fetchDetail(id);
      if (!detail) return;
      const index = code
        ? detail.sections.findIndex((s) => s.code === code || s.code.startsWith(`${code}.`))
        : -1;
      setVisibleSections(
        index >= 0 ? Math.max(SECTION_CHUNK, index + 1 + SECTION_CHUNK) : SECTION_CHUNK,
      );
      setFocusCode(index >= 0 ? detail.sections[index].code : null);
      setFullReport(detail);
    },
    [fetchDetail],
  );

  function startResize(e: React.PointerEvent) {
    e.preventDefault();
    const startX = e.clientX;
    const startWidth = width;
    function onMove(ev: PointerEvent) {
      setWidth(Math.min(680, Math.max(260, startWidth + (startX - ev.clientX))));
    }
    function onUp() {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    }
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  }

  // A4 oranı (1:1.414): dikey raporu yana gereksiz genişletmeden maksimize et.
  const a4Style = useMemo(
    () => ({ width: 'min(92vw, calc(88vh * 0.707))', maxWidth: '820px' }),
    [],
  );

  const whitelistMatches = useMemo(() => {
    const q = whitelistQuery.trim().toLocaleLowerCase('tr');
    return q ? reports.filter((r) => r.universityName.toLocaleLowerCase('tr').includes(q)) : reports;
  }, [reports, whitelistQuery]);

  return (
    <>
      <AnimatePresence>
        {open ? (
          <motion.aside
            initial={{ width: 0, opacity: 0 }}
            animate={{ width, opacity: 1 }}
            exit={{ width: 0, opacity: 0 }}
            transition={{ duration: 0.18 }}
            className="relative hidden shrink-0 overflow-hidden border-l border-border bg-surface lg:block"
            style={{ width }}
          >
            {/* Sol kenar: yeniden boyutlandırma tutamacı */}
            <div
              className="absolute inset-y-0 left-0 z-10 w-1.5 cursor-ew-resize transition hover:bg-primary/40"
              onPointerDown={startResize}
              title="Genişliği sürükleyerek ayarlayın"
            />
            <div className="flex h-full flex-col pl-1.5">
              <div className="flex items-center justify-between gap-1 border-b border-border px-3 py-2">
                <h3 className="min-w-0 truncate text-xs font-semibold">Üniversite Raporları</h3>
                <div className="flex shrink-0 items-center gap-1">
                  <button
                    type="button"
                    className="rounded-md border border-border px-2 py-1 text-[10px] text-text-muted transition hover:border-primary/60 hover:text-text"
                    onClick={() => setWhitelistOpen(true)}
                    title="Yalnızca seçtiğiniz üniversiteler listelensin"
                  >
                    Üniversiteler
                    {whitelist.length > 0 ? (
                      <span className="ml-1 rounded-full bg-primary-soft px-1.5 font-semibold text-primary">
                        {whitelist.length}
                      </span>
                    ) : null}
                  </button>
                  <button
                    type="button"
                    className="rounded-md px-2 py-1 text-[10px] text-text-muted transition hover:bg-surface-2 hover:text-text"
                    onClick={onClose}
                    aria-label="Paneli kapat"
                  >
                    <CloseIcon size={12} />
                  </button>
                </div>
              </div>

              {/* Mod seçimi: ne yaptığı adıyla belli olan iki sekme */}
              <div className="border-b border-border px-3 py-2">
                <div className="flex rounded-lg border border-border p-0.5">
                  {(
                    [
                      { key: 'list', label: 'Tüm Raporlar' },
                      { key: 'match', label: 'Bölüm Eşleştir' },
                    ] as const
                  ).map((tab) => (
                    <button
                      key={tab.key}
                      type="button"
                      className={`flex-1 rounded-md px-2 py-1 text-[10px] font-medium transition ${
                        mode === tab.key
                          ? 'bg-primary-soft text-primary'
                          : 'text-text-muted hover:text-text'
                      }`}
                      onClick={() => setMode(tab.key)}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>
                {mode === 'match' ? (
                  <div className="mt-2 flex items-center justify-between gap-2">
                    <span className="text-[10px] leading-tight text-text-muted">
                      Editörde bir bölüme tıklayın; aynı bölüm diğer üniversitelerden gelir.
                    </span>
                    <select
                      className="shrink-0 rounded-md border border-border bg-surface px-1.5 py-1 text-[10px]"
                      value={chunkSize}
                      onChange={(e) => setChunkSize(Number(e.target.value))}
                      title="Aynı anda kaç üniversite gösterilsin? (aşağı kaydırdıkça devamı gelir)"
                    >
                      {[1, 2, 3, 4, 5].map((n) => (
                        <option key={n} value={n}>
                          {n}&apos;li
                        </option>
                      ))}
                    </select>
                  </div>
                ) : null}
              </div>

              <div className="min-h-0 flex-1 overflow-y-auto p-3">
                {mode === 'match' ? (
                  sectionCode ? (
                    matched.length > 0 ? (
                      <div className="space-y-3">
                        <div className="text-[10px] font-semibold uppercase tracking-wide text-text-muted">
                          Bölüm {sectionCode} · {matched.length}/{activeReports.length} üniversite
                        </div>
                        {matched.map((m) => (
                          <button
                            key={m.id}
                            type="button"
                            onClick={() => openFull(m.id, m.section.code)}
                            className="group w-full rounded-lg border border-border p-2.5 text-left transition hover:border-primary/60 hover:bg-surface-2"
                            title="Tam raporu bu bölümden aç"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="truncate text-[10px] font-semibold text-primary">
                                {m.name} · {m.year}
                              </span>
                              <ExpandIcon
                                size={11}
                                className="shrink-0 text-text-muted transition group-hover:text-primary"
                              />
                            </div>
                            <div className="mt-1 text-[10px] font-medium">{m.section.title}</div>
                            <p
                              className="mt-1 overflow-y-auto whitespace-pre-wrap text-[10px] leading-relaxed text-text-muted"
                              style={{ maxHeight: BLOCK_HEIGHT[chunkSize] }}
                            >
                              {m.section.text}
                            </p>
                          </button>
                        ))}
                        {visibleCount < activeReports.length ? (
                          <div
                            ref={listSentinelRef}
                            className="py-3 text-center text-[10px] text-text-muted"
                          >
                            {loadingMore ? 'Sonraki üniversiteler yükleniyor…' : 'Devamı için kaydırın'}
                          </div>
                        ) : (
                          <p className="py-2 text-center text-[10px] text-text-muted">
                            Tüm üniversiteler gösterildi.
                          </p>
                        )}
                      </div>
                    ) : loadingMore ? (
                      <p className="text-xs text-text-muted">Yükleniyor…</p>
                    ) : (
                      <p className="text-xs text-text-muted">
                        Bölüm {sectionCode} için yüklü raporlarda eşleşme bulunamadı.
                      </p>
                    )
                  ) : (
                    <p className="text-xs leading-relaxed text-text-muted">
                      Editörde bir bölüm başlığına tıklayın; o bölümün diğer üniversitelerdeki
                      karşılığı burada listelenir.
                    </p>
                  )
                ) : reports.length === 0 ? (
                  <div className="space-y-3">
                    {scrape?.running ? (
                      <div className="rounded-lg border border-border p-3">
                        <div className="flex items-center justify-between text-[10px]">
                          <span className="font-medium">
                            {scrape.phase === 'listing'
                              ? 'YÖKAK sayfası taranıyor…'
                              : 'Raporlar indiriliyor…'}
                          </span>
                          {scrape.total > 0 ? (
                            <span className="text-text-muted">
                              {scrape.current}/{scrape.total} · {scrape.imported} içe aktarıldı
                            </span>
                          ) : null}
                        </div>
                        <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-surface-2">
                          <div
                            className={`h-full rounded-full bg-primary transition-all duration-700 ${
                              scrape.total === 0 ? 'w-1/4 animate-pulse' : ''
                            }`}
                            style={
                              scrape.total > 0
                                ? { width: `${Math.round((scrape.current / scrape.total) * 100)}%` }
                                : undefined
                            }
                          />
                        </div>
                      </div>
                    ) : (
                      <>
                        <p className="text-xs leading-relaxed text-text-muted">
                          Henüz rapor toplanmadı. Raporlar YÖKAK sitesinden her gece otomatik
                          indirilir; her üniversitenin yalnızca en güncel raporu tutulur.
                          Beklemek istemiyorsanız şimdi başlatın:
                        </p>
                        <button type="button" className="btn-primary !py-2 text-xs" onClick={startScrape}>
                          ⟳ Raporları Şimdi Topla
                        </button>
                        {scrape?.phase === 'failed' && scrape.lastError ? (
                          <p className="text-[10px] text-danger">
                            Son tarama başarısız: {scrape.lastError}
                          </p>
                        ) : scrape?.phase === 'done' && scrape.imported === 0 ? (
                          <p className="text-[10px] leading-relaxed text-text-muted">
                            Son tarama rapor bulamadı — YÖKAK sayfa yapısı değişmiş olabilir.
                          </p>
                        ) : null}
                      </>
                    )}
                  </div>
                ) : (
                  <ul className="space-y-1.5">
                    {activeReports.map((r) => (
                      <li key={r.id}>
                        <button
                          type="button"
                          className="w-full rounded-lg border border-border px-3 py-2 text-left transition hover:border-primary/60 hover:bg-surface-2"
                          onClick={() => openFull(r.id)}
                        >
                          <div className="truncate text-xs font-medium">{r.universityName}</div>
                          <div className="mt-0.5 text-[10px] text-text-muted">
                            {r.year} · {r.sectionCount} bölüm
                          </div>
                        </button>
                      </li>
                    ))}
                    {activeReports.length === 0 ? (
                      <li className="rounded-lg border border-dashed border-border p-3 text-[10px] leading-relaxed text-text-muted">
                        Beyaz listenizdeki üniversitelerin raporu henüz yok.
                        &quot;Üniversiteler&quot; ile listeyi düzenleyebilirsiniz.
                      </li>
                    ) : null}
                  </ul>
                )}
              </div>
            </div>
          </motion.aside>
        ) : null}
      </AnimatePresence>

      {/* Beyaz liste yönetimi */}
      <Modal
        open={whitelistOpen}
        onClose={() => setWhitelistOpen(false)}
        title="Gösterilecek Üniversiteler"
        noScroll
      >
        <div className="flex h-[60vh] flex-col">
          <p className="text-xs leading-relaxed text-text-muted">
            Seçim yapmazsanız tüm üniversiteler listelenir. Seçtiğinizde yalnızca işaretlediğiniz
            üniversiteler hem listede hem bölüm eşleştirmede görünür.
          </p>
          <label className="mt-3 flex items-center gap-2 rounded-lg border border-border px-2.5 py-2 focus-within:border-primary/60">
            <SearchIcon size={13} className="shrink-0 text-text-muted" />
            <input
              className="w-full bg-transparent text-xs outline-none placeholder:text-text-muted"
              placeholder="Üniversite ara…"
              value={whitelistQuery}
              onChange={(e) => setWhitelistQuery(e.target.value)}
            />
          </label>
          <div className="mt-2 flex items-center justify-between text-[11px]">
            <span className="text-text-muted">
              {whitelist.length > 0 ? `${whitelist.length} üniversite seçili` : 'Tümü gösteriliyor'}
            </span>
            <div className="flex gap-2">
              <button
                type="button"
                className="text-primary transition hover:underline"
                onClick={() => setWhitelist(whitelistMatches.map((r) => r.id))}
              >
                Görünenleri seç
              </button>
              <button
                type="button"
                className="text-text-muted transition hover:text-danger hover:underline"
                onClick={() => setWhitelist([])}
              >
                Temizle
              </button>
            </div>
          </div>
          <ul className="mt-2 min-h-0 flex-1 space-y-1 overflow-y-auto rounded-lg border border-border p-2">
            {whitelistMatches.map((r) => {
              const checked = whitelist.includes(r.id);
              return (
                <li key={r.id}>
                  <label className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-xs transition hover:bg-surface-2">
                    <input
                      type="checkbox"
                      className="h-3.5 w-3.5 shrink-0 cursor-pointer accent-primary"
                      checked={checked}
                      onChange={() =>
                        setWhitelist((prev) =>
                          checked ? prev.filter((id) => id !== r.id) : [...prev, r.id],
                        )
                      }
                    />
                    <span className="min-w-0 flex-1 truncate">{r.universityName}</span>
                    <span className="shrink-0 text-[10px] text-text-muted">{r.year}</span>
                  </label>
                </li>
              );
            })}
            {whitelistMatches.length === 0 ? (
              <li className="p-3 text-center text-[11px] text-text-muted">Eşleşen üniversite yok.</li>
            ) : null}
          </ul>
        </div>
      </Modal>

      {/* Tam boy okuma modalı — A4 oranı korunur, tek scrollbar */}
      <Modal
        open={fullReport !== null}
        onClose={() => {
          setFullReport(null);
          setFocusCode(null);
        }}
        title={fullReport ? `${fullReport.universityName} — KİDR ${fullReport.year}` : ''}
        wide
        noScroll
      >
        {fullReport ? (
          <div className="flex h-full justify-center">
            <div
              className="h-full overflow-y-auto rounded-lg border border-border bg-surface-2/40 px-6 py-5"
              style={a4Style}
            >
              {fullReport.sections.slice(0, visibleSections).map((s, i) => (
                <section
                  key={i}
                  id={`kidr-section-${s.code}`}
                  className={`mb-5 scroll-mt-2 ${
                    focusCode === s.code ? 'rounded-md bg-primary-soft/40 px-3 py-2' : ''
                  }`}
                >
                  <h3 className="text-sm font-semibold text-primary">
                    {s.code === 'RAW' ? s.title : `${s.code} ${s.title}`}
                  </h3>
                  <p className="mt-1.5 whitespace-pre-wrap text-xs leading-relaxed">{s.text}</p>
                </section>
              ))}
              {visibleSections < fullReport.sections.length ? (
                <div ref={modalSentinelRef} className="py-3 text-center text-[10px] text-text-muted">
                  Devamı yükleniyor…
                </div>
              ) : null}
            </div>
          </div>
        ) : null}
      </Modal>
    </>
  );
}
