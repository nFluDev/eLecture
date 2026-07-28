import type { KidrReportItem, KidrReportListItem, KidrSection } from '@akademiq/shared';
import { AnimatePresence, motion } from 'framer-motion';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../../lib/api';
import { Modal } from '../../components/ui/Modal';
import {
  ChevronsLeftIcon,
  ChevronsRightIcon,
  CloseIcon,
  ExpandIcon,
  SearchIcon,
} from '../../components/ui/icons';

const SECTION_CHUNK = 6;
const WHITELIST_KEY = 'akademiq-kidr-whitelist';

interface ScrapeProgress {
  running: boolean;
  phase: 'idle' | 'listing' | 'downloading' | 'done' | 'failed';
  current: number;
  total: number;
  imported: number;
  lastError: string | null;
  finishedAt: string | null;
}

interface MatchBlock {
  id: string;
  name: string;
  year: number;
  section: KidrSection | null;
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
 * - İki mod: "Tüm Raporlar" (liste) ve "Bölüm Eşleştir" (editörde tıklanan
 *   bölümün diğer üniversitelerdeki karşılığı).
 * - Bölüm Eşleştir SAYFA SAYFA çalışır: seçilen 1-5 üniversite paneli tam
 *   doldurur; tekerlek sayfayı çevirir (kaydırmaz). Böylece panel hiç
 *   uzamaz, ortadaki editör de asla kaymaz.
 * - Bir bloğa tıklamak tam raporu ilgili başlığa konumlanmış olarak açar.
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
  const [perPage, setPerPage] = useState(3);
  const [page, setPage] = useState(0);
  const [width, setWidth] = useState(380);
  const [reports, setReports] = useState<KidrReportListItem[]>([]);
  const [whitelist, setWhitelist] = useState<string[]>(readWhitelist);
  const [whitelistOpen, setWhitelistOpen] = useState(false);
  const [whitelistQuery, setWhitelistQuery] = useState('');
  const [fullReport, setFullReport] = useState<KidrReportItem | null>(null);
  const [focusCode, setFocusCode] = useState<string | null>(null);
  const [visibleSections, setVisibleSections] = useState(SECTION_CHUNK);
  const [sectionCode, setSectionCode] = useState<string | null>(null);
  const [blocks, setBlocks] = useState<MatchBlock[]>([]);
  const [loadingPage, setLoadingPage] = useState(false);
  const [scrape, setScrape] = useState<ScrapeProgress | null>(null);
  const detailCache = useRef(new Map<string, KidrReportItem>());
  const modalSentinelRef = useRef<HTMLDivElement>(null);
  const pagerRef = useRef<HTMLDivElement>(null);
  /** Blokta tıklama mı sürükleme mi olduğunu ayırt etmek için basma noktası. */
  const pressRef = useRef<{ x: number; y: number } | null>(null);

  useEffect(() => {
    localStorage.setItem(WHITELIST_KEY, JSON.stringify(whitelist));
  }, [whitelist]);

  /** Beyaz liste boşsa tüm raporlar; doluysa yalnızca seçilenler. */
  const activeReports = useMemo(
    () => (whitelist.length > 0 ? reports.filter((r) => whitelist.includes(r.id)) : reports),
    [reports, whitelist],
  );

  const pageCount = Math.max(1, Math.ceil(activeReports.length / perPage));
  const pageReports = useMemo(
    () => activeReports.slice(page * perPage, page * perPage + perPage),
    [activeReports, page, perPage],
  );
  const pageKey = pageReports.map((r) => r.id).join(',');

  // Tekerlek işleyicisi sayfa sayısını ref'ten okur: her sayıda yeniden
  // bağlanmak yerine güncel değeri görür.
  const pageCountRef = useRef(pageCount);
  pageCountRef.current = pageCount;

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

  // Bölüm/mod/sayfa boyutu/liste değişince ilk sayfaya dön.
  useEffect(() => {
    setPage(0);
  }, [perPage, sectionCode, mode, whitelist]);

  /** Bir rapordan istenen bölümü çıkarır (yoksa ana harf bölümüne düşer). */
  const sectionOf = useCallback((detail: KidrReportItem, code: string): KidrSection | null => {
    return (
      detail.sections.find((s) => s.code === code || s.code.startsWith(`${code}.`)) ??
      detail.sections.find((s) => s.code === code[0]) ??
      null
    );
  }, []);

  // Yalnızca GÖRÜNEN sayfanın raporlarını yükle; sonraki sayfayı ısıt.
  useEffect(() => {
    if (mode !== 'match' || !sectionCode || pageReports.length === 0) {
      setBlocks([]);
      return;
    }
    let cancelled = false;
    setLoadingPage(true);
    (async () => {
      const out: MatchBlock[] = [];
      for (const r of pageReports) {
        const detail = await fetchDetail(r.id);
        if (cancelled) return;
        out.push({
          id: r.id,
          name: r.universityName,
          year: r.year,
          section: detail ? sectionOf(detail, sectionCode) : null,
        });
      }
      if (cancelled) return;
      setBlocks(out);
      setLoadingPage(false);
      // Sonraki sayfa arka planda hazırlansın (çevirme anında olsun).
      for (const r of activeReports.slice((page + 1) * perPage, (page + 2) * perPage)) {
        void fetchDetail(r.id);
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, sectionCode, pageKey, fetchDetail, sectionOf]);

  /**
   * Tekerlek önce imlecin altındaki bölüm metnini kaydırır; metin o yönde
   * sınıra dayandığında (ya da hiç kaymıyorsa) panelin SAYFASINI çevirir.
   * Sayfa çevirme dalında olay tüketildiği için ortadaki editör hiçbir
   * koşulda kaymaz; metin kaydırma dalında da overscroll-contain zincirlemeyi
   * keser.
   */
  useEffect(() => {
    const node = pagerRef.current;
    if (!node || mode !== 'match') return;
    let unlockAt = 0;
    function onWheel(e: WheelEvent) {
      const target = e.target instanceof Element ? e.target : null;
      const scroller = target?.closest('[data-section-scroll]') as HTMLElement | null;
      if (scroller) {
        const canScroll = scroller.scrollHeight > scroller.clientHeight + 1;
        const atTop = scroller.scrollTop <= 0;
        const atBottom =
          scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 1;
        if (canScroll && ((e.deltaY > 0 && !atBottom) || (e.deltaY < 0 && !atTop))) {
          return; // metnin kendi kaydırması sürsün
        }
      }
      e.preventDefault();
      if (Math.abs(e.deltaY) < 4) return;
      const now = Date.now();
      if (now < unlockAt) return;
      unlockAt = now + 240; // tek jest = tek sayfa
      setPage((p) => {
        const next = e.deltaY > 0 ? p + 1 : p - 1;
        return Math.min(Math.max(next, 0), pageCountRef.current - 1);
      });
    }
    node.addEventListener('wheel', onWheel, { passive: false });
    return () => node.removeEventListener('wheel', onWheel);
  }, [mode]);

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
            className="relative hidden h-full shrink-0 overflow-hidden border-l border-border bg-surface lg:block"
            style={{ width }}
          >
            {/* Sol kenar: yeniden boyutlandırma tutamacı */}
            <div
              className="absolute inset-y-0 left-0 z-10 w-1.5 cursor-ew-resize transition hover:bg-primary/40"
              onPointerDown={startResize}
              title="Genişliği sürükleyerek ayarlayın"
            />
            <div className="flex h-full flex-col overflow-hidden pl-1.5">
              <div className="flex shrink-0 items-center justify-between gap-1 border-b border-border px-3 py-2">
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
              <div className="shrink-0 border-b border-border px-3 py-2">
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
                  <div className="mt-2 flex items-center gap-1.5">
                    <select
                      className="shrink-0 rounded-md border border-border bg-surface px-1.5 py-1 text-[10px]"
                      value={perPage}
                      onChange={(e) => setPerPage(Number(e.target.value))}
                      title="Panelde aynı anda kaç üniversite gösterilsin?"
                    >
                      {[1, 2, 3, 4, 5].map((n) => (
                        <option key={n} value={n}>
                          {n}&apos;li görünüm
                        </option>
                      ))}
                    </select>
                    <div className="ml-auto flex shrink-0 items-center gap-1">
                      <button
                        type="button"
                        className="rounded-md border border-border p-1 text-text-muted transition enabled:hover:border-primary/60 enabled:hover:text-text disabled:opacity-40"
                        onClick={() => setPage((p) => Math.max(0, p - 1))}
                        disabled={page === 0}
                        aria-label="Önceki üniversiteler"
                      >
                        <ChevronsLeftIcon size={11} />
                      </button>
                      <span className="tabular-nums text-[10px] text-text-muted">
                        {page + 1}/{pageCount}
                      </span>
                      <button
                        type="button"
                        className="rounded-md border border-border p-1 text-text-muted transition enabled:hover:border-primary/60 enabled:hover:text-text disabled:opacity-40"
                        onClick={() => setPage((p) => Math.min(pageCount - 1, p + 1))}
                        disabled={page >= pageCount - 1}
                        aria-label="Sonraki üniversiteler"
                      >
                        <ChevronsRightIcon size={11} />
                      </button>
                    </div>
                  </div>
                ) : null}
              </div>

              {/* İçerik alanı — paneli tam doldurur, dışarı taşmaz */}
              {mode === 'match' ? (
                <div ref={pagerRef} className="flex min-h-0 flex-1 flex-col gap-2 overflow-hidden p-3">
                  {!sectionCode ? (
                    <p className="text-xs leading-relaxed text-text-muted">
                      Editörde bir bölüm başlığına tıklayın; o bölümün diğer üniversitelerdeki
                      karşılığı burada gösterilir. Metin blok içinde kaydırılır; sona
                      gelindiğinde tekerlek sonraki üniversitelere geçer.
                    </p>
                  ) : activeReports.length === 0 ? (
                    <p className="text-xs text-text-muted">
                      Listelenecek rapor yok. &quot;Üniversiteler&quot; ile beyaz listeyi
                      düzenleyebilirsiniz.
                    </p>
                  ) : (
                    <>
                      <div className="shrink-0 text-[10px] font-semibold uppercase tracking-wide text-text-muted">
                        Bölüm {sectionCode} · {activeReports.length} üniversite
                      </div>
                      {/* Bloklar kalan alanı eşit böler: ne taşar ne boşluk kalır */}
                      {(loadingPage && blocks.length === 0
                        ? pageReports.map((r) => ({
                            id: r.id,
                            name: r.universityName,
                            year: r.year,
                            section: null,
                          }))
                        : blocks
                      ).map((b) => (
                        <div
                          key={b.id}
                          role="button"
                          tabIndex={0}
                          onPointerDown={(e) => {
                            pressRef.current = { x: e.clientX, y: e.clientY };
                          }}
                          onClick={(e) => {
                            // Metin seçme / kaydırma çubuğu sürükleme yanlışlıkla
                            // modalı açmasın: imleç kaydıysa tıklama sayılmaz.
                            const start = pressRef.current;
                            pressRef.current = null;
                            if (
                              start &&
                              (Math.abs(e.clientX - start.x) > 4 ||
                                Math.abs(e.clientY - start.y) > 4)
                            ) {
                              return;
                            }
                            openFull(b.id, b.section?.code);
                          }}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault();
                              openFull(b.id, b.section?.code);
                            }
                          }}
                          className="group flex min-h-0 flex-1 cursor-pointer flex-col overflow-hidden rounded-lg border border-border p-2.5 text-left transition hover:border-primary/60 hover:bg-surface-2"
                          title="Tam raporu bu bölümden aç"
                        >
                          <div className="flex shrink-0 items-center justify-between gap-2">
                            <span className="truncate text-[10px] font-semibold text-primary">
                              {b.name} · {b.year}
                            </span>
                            <ExpandIcon
                              size={11}
                              className="shrink-0 text-text-muted transition group-hover:text-primary"
                            />
                          </div>
                          {b.section ? (
                            <>
                              <div className="mt-1 shrink-0 truncate text-[10px] font-medium">
                                {b.section.title}
                              </div>
                              {/* Metin blok içinde kendi başına kaydırılabilir;
                                  sınıra gelince tekerlek sayfayı çevirir. */}
                              <p
                                data-section-scroll
                                className="mt-1 min-h-0 flex-1 select-text overflow-y-auto overscroll-contain whitespace-pre-wrap pr-1 text-[10px] leading-relaxed text-text-muted"
                              >
                                {b.section.text}
                              </p>
                            </>
                          ) : (
                            <p className="mt-1 flex min-h-0 flex-1 items-center justify-center text-[10px] text-text-muted">
                              {loadingPage ? 'Yükleniyor…' : 'Bu bölüm raporda bulunamadı.'}
                            </p>
                          )}
                        </div>
                      ))}
                    </>
                  )}
                </div>
              ) : (
                <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-3">
                  {reports.length === 0 ? (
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
                                  ? {
                                      width: `${Math.round((scrape.current / scrape.total) * 100)}%`,
                                    }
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
                          <button
                            type="button"
                            className="btn-primary !py-2 text-xs"
                            onClick={startScrape}
                          >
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
              )}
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
        <div className="flex min-h-0 flex-1 flex-col">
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
          <ul className="mt-2 min-h-0 flex-1 space-y-1 overflow-y-auto overscroll-contain rounded-lg border border-border p-2">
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
          // Satır eksenli kapsayıcı: genişliği a4Style belirler, yüksekliği
          // stretch ile kapsayıcıdan gelir — kaydırma içeride kalır.
          <div className="flex min-h-0 flex-1 justify-center">
            <div
              className="min-h-0 overflow-y-auto overscroll-contain rounded-lg border border-border bg-surface-2/40 px-6 py-5"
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
