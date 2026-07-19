import type { KidrReportItem, KidrReportListItem, KidrSection } from '@akademiq/shared';
import { AnimatePresence, motion } from 'framer-motion';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../../lib/api';
import { Modal } from '../../components/ui/Modal';

const SECTION_CHUNK = 6;

/**
 * Other universities' latest KIDR reports (project.md §7.3).
 * - Toolbar'daki "Raporları Listele" ile açılır (controlled).
 * - Sol kenardan sürükleyerek yeniden boyutlandırılır.
 * - Sabit modda, editörde tıklanan satırın bölümü 1-13 (seçilebilir)
 *   üniversitenin raporundan yan yana gösterilir.
 * - Rapor detayları chunk'lı ön-yüklenir: görünen pencere ± 3 üniversite.
 * - Tıklanan rapor A4 oranı korunarak tam boy modalda açılır; bölümler
 *   kaydırıldıkça parça parça render edilir (topluca asla).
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
  const [pinned, setPinned] = useState(false);
  const [matchCount, setMatchCount] = useState(3);
  const [width, setWidth] = useState(340);
  const [reports, setReports] = useState<KidrReportListItem[]>([]);
  const [fullReport, setFullReport] = useState<KidrReportItem | null>(null);
  const [visibleSections, setVisibleSections] = useState(SECTION_CHUNK);
  const [sectionCode, setSectionCode] = useState<string | null>(null);
  const [matched, setMatched] = useState<Array<{ name: string; year: number; section: KidrSection }>>([]);
  const detailCache = useRef(new Map<string, KidrReportItem>());
  const sentinelRef = useRef<HTMLDivElement>(null);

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

  /** Pencere ± 3 raporu arka planda ısıt (gecikme hissettirmesin). */
  const prefetchAround = useCallback(
    (centerIndex: number, windowSize: number) => {
      const start = Math.max(0, centerIndex - 3);
      const end = Math.min(reports.length, centerIndex + windowSize + 3);
      for (let i = start; i < end; i++) {
        void fetchDetail(reports[i].id);
      }
    },
    [reports, fetchDetail],
  );

  useEffect(() => {
    if (!open) return;
    api<KidrReportListItem[]>('/kidr/reports')
      .then(setReports)
      .catch(() => setReports([]));
  }, [open]);

  useEffect(() => {
    if (reports.length > 0) prefetchAround(0, matchCount);
  }, [reports, matchCount, prefetchAround]);

  // Sabit moddayken editördeki bölümü izle.
  useEffect(() => {
    if (!pinned || !open) return;
    const interval = setInterval(() => {
      const code = getCurrentSection();
      setSectionCode((prev) => (prev === code ? prev : code));
    }, 800);
    return () => clearInterval(interval);
  }, [pinned, open, getCurrentSection]);

  // Eşleşen bölümleri (matchCount kadar üniversite) yükle.
  useEffect(() => {
    if (!pinned || !sectionCode) {
      setMatched([]);
      return;
    }
    let cancelled = false;
    (async () => {
      const results: Array<{ name: string; year: number; section: KidrSection }> = [];
      for (let i = 0; i < reports.length && results.length < matchCount; i++) {
        const detail = await fetchDetail(reports[i].id);
        if (cancelled) return;
        if (!detail) continue;
        const section = detail.sections.find(
          (s) => s.code === sectionCode || s.code.startsWith(`${sectionCode}.`),
        );
        if (section) {
          results.push({ name: detail.universityName, year: detail.year, section });
        }
      }
      if (!cancelled) setMatched(results);
    })();
    return () => {
      cancelled = true;
    };
  }, [pinned, sectionCode, reports, matchCount, fetchDetail]);

  // Tam boy modalda kaydırdıkça bölümleri parça parça aç.
  useEffect(() => {
    if (!fullReport || !sentinelRef.current) return;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) {
        setVisibleSections((v) => v + SECTION_CHUNK);
      }
    });
    observer.observe(sentinelRef.current);
    return () => observer.disconnect();
  }, [fullReport, visibleSections]);

  async function openFull(id: string, index: number) {
    prefetchAround(index, 1);
    const detail = await fetchDetail(id);
    if (detail) {
      setVisibleSections(SECTION_CHUNK);
      setFullReport(detail);
    }
  }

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
                  <select
                    className="rounded-md border border-border bg-surface px-1.5 py-1 text-[10px]"
                    value={matchCount}
                    onChange={(e) => setMatchCount(Number(e.target.value))}
                    title="Sabit modda kaç üniversitenin bölümü gösterilsin?"
                  >
                    {Array.from({ length: 13 }, (_, i) => i + 1).map((n) => (
                      <option key={n} value={n}>
                        {n} üni
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    className={`rounded-md px-2 py-1 text-[10px] transition ${
                      pinned
                        ? 'bg-primary-soft font-semibold text-primary'
                        : 'text-text-muted hover:bg-surface-2'
                    }`}
                    onClick={() => setPinned((p) => !p)}
                    title="Sabitle: editörde tıklanan satırın bölümünü diğer üniversitelerden göster"
                  >
                    📌
                  </button>
                  <button
                    type="button"
                    className="rounded-md px-2 py-1 text-[10px] text-text-muted transition hover:bg-surface-2 hover:text-text"
                    onClick={onClose}
                    aria-label="Paneli kapat"
                  >
                    ✕
                  </button>
                </div>
              </div>

              <div className="min-h-0 flex-1 overflow-y-auto p-3">
                {pinned ? (
                  sectionCode ? (
                    matched.length > 0 ? (
                      <div className="space-y-3">
                        <div className="text-[10px] font-semibold uppercase tracking-wide text-text-muted">
                          Bölüm {sectionCode} — {matched.length} üniversitede
                        </div>
                        {matched.map((m, i) => (
                          <div key={i} className="rounded-lg border border-border p-2.5">
                            <div className="text-[10px] font-semibold text-primary">
                              {m.name} · {m.year}
                            </div>
                            <div className="mt-1 text-[10px] font-medium">{m.section.title}</div>
                            <p className="mt-1 max-h-48 overflow-y-auto whitespace-pre-wrap text-[10px] leading-relaxed text-text-muted">
                              {m.section.text.slice(0, 2500)}
                            </p>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <p className="text-xs text-text-muted">
                        Bölüm {sectionCode} için yüklü raporlarda eşleşme bulunamadı.
                      </p>
                    )
                  ) : (
                    <p className="text-xs text-text-muted">
                      Editörde bir bölüme tıklayın; o bölümün diğer üniversitelerdeki
                      karşılığı burada yan yana görünür.
                    </p>
                  )
                ) : reports.length === 0 ? (
                  <p className="text-xs leading-relaxed text-text-muted">
                    Henüz rapor toplanmadı. Raporlar YÖKAK sitesinden zamanlanmış görevle
                    otomatik indirilir; her üniversitenin yalnızca en güncel raporu tutulur.
                  </p>
                ) : (
                  <ul className="space-y-1.5">
                    {reports.map((r, index) => (
                      <li key={r.id}>
                        <button
                          type="button"
                          className="w-full rounded-lg border border-border px-3 py-2 text-left transition hover:border-primary/60 hover:bg-surface-2"
                          onClick={() => openFull(r.id, index)}
                        >
                          <div className="truncate text-xs font-medium">{r.universityName}</div>
                          <div className="mt-0.5 text-[10px] text-text-muted">
                            {r.year} · {r.sectionCount} bölüm
                          </div>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          </motion.aside>
        ) : null}
      </AnimatePresence>

      {/* Tam boy okuma modalı — A4 oranı korunur, kaydırılabilir */}
      <Modal
        open={fullReport !== null}
        onClose={() => setFullReport(null)}
        title={fullReport ? `${fullReport.universityName} — KİDR ${fullReport.year}` : ''}
        wide
      >
        {fullReport ? (
          <div className="flex justify-center">
            <div
              className="max-h-[80vh] overflow-y-auto rounded-lg border border-border bg-surface-2/40 px-6 py-5"
              style={a4Style}
            >
              {fullReport.sections.slice(0, visibleSections).map((s, i) => (
                <section key={i} className="mb-5">
                  <h3 className="text-sm font-semibold text-primary">
                    {s.code === 'RAW' ? s.title : `${s.code} ${s.title}`}
                  </h3>
                  <p className="mt-1.5 whitespace-pre-wrap text-xs leading-relaxed">{s.text}</p>
                </section>
              ))}
              {visibleSections < fullReport.sections.length ? (
                <div ref={sentinelRef} className="py-3 text-center text-[10px] text-text-muted">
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
