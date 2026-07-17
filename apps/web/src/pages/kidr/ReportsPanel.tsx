import type { KidrReportItem, KidrReportListItem, KidrSection } from '@akademiq/shared';
import { AnimatePresence, motion } from 'framer-motion';
import { useEffect, useRef, useState } from 'react';
import { api } from '../../lib/api';
import { Modal } from '../../components/ui/Modal';

/**
 * Other universities' latest KIDR reports (project.md §7.3): one report per
 * university; expandable full-screen reading or a pinned narrow mode that
 * shows the section matching the editor's current line, side by side.
 * Report contents load lazily — never all at once.
 */
export function ReportsPanel({
  getCurrentSection,
}: {
  getCurrentSection: () => string | null;
}) {
  const [open, setOpen] = useState(false);
  const [pinned, setPinned] = useState(false);
  const [reports, setReports] = useState<KidrReportListItem[]>([]);
  const [fullReport, setFullReport] = useState<KidrReportItem | null>(null);
  const [sectionCode, setSectionCode] = useState<string | null>(null);
  const detailCache = useRef(new Map<string, KidrReportItem>());
  const [matched, setMatched] = useState<Array<{ name: string; section: KidrSection }>>([]);

  useEffect(() => {
    if (!open && !pinned) return;
    api<KidrReportListItem[]>('/kidr/reports')
      .then(setReports)
      .catch(() => setReports([]));
  }, [open, pinned]);

  // Sabit moddayken editördeki bölümü izle (poll — hafif ve yeterli).
  useEffect(() => {
    if (!pinned) return;
    const interval = setInterval(() => {
      const code = getCurrentSection();
      setSectionCode((prev) => (prev === code ? prev : code));
    }, 800);
    return () => clearInterval(interval);
  }, [pinned, getCurrentSection]);

  // Eşleşen bölümleri (yan yana sığan 2-3 üniversite) tembel yükle.
  useEffect(() => {
    if (!pinned || !sectionCode) {
      setMatched([]);
      return;
    }
    let cancelled = false;
    (async () => {
      const results: Array<{ name: string; section: KidrSection }> = [];
      for (const report of reports) {
        if (results.length >= 3) break;
        let detail = detailCache.current.get(report.id);
        if (!detail) {
          try {
            detail = await api<KidrReportItem>(`/kidr/reports/${report.id}`);
            detailCache.current.set(report.id, detail);
          } catch {
            continue;
          }
        }
        const section = detail.sections.find(
          (s) => s.code === sectionCode || s.code.startsWith(`${sectionCode}.`),
        );
        if (section) results.push({ name: detail.universityName, section });
        if (cancelled) return;
      }
      if (!cancelled) setMatched(results);
    })();
    return () => {
      cancelled = true;
    };
  }, [pinned, sectionCode, reports]);

  async function openFull(id: string) {
    let detail = detailCache.current.get(id);
    if (!detail) {
      detail = await api<KidrReportItem>(`/kidr/reports/${id}`);
      detailCache.current.set(id, detail);
    }
    setFullReport(detail);
  }

  return (
    <>
      {/* Panel aç/kapa kulakçığı */}
      <div className="hidden shrink-0 border-l border-border bg-surface lg:block">
        <button
          type="button"
          className="flex h-full w-8 items-center justify-center text-xs text-text-muted transition hover:bg-surface-2"
          onClick={() => setOpen((o) => !o)}
          title="Diğer üniversitelerin raporları"
        >
          <span style={{ writingMode: 'vertical-rl' }}>
            {open ? '⟩ Raporları Gizle' : '⟨ Diğer Raporlar'}
          </span>
        </button>
      </div>

      <AnimatePresence>
        {(open || pinned) && (
          <motion.aside
            initial={{ width: 0, opacity: 0 }}
            animate={{ width: pinned ? 280 : 340, opacity: 1 }}
            exit={{ width: 0, opacity: 0 }}
            transition={{ duration: 0.2 }}
            className="hidden shrink-0 overflow-hidden border-l border-border bg-surface lg:block"
          >
            <div className="flex h-full flex-col">
              <div className="flex items-center justify-between border-b border-border px-3 py-2">
                <h3 className="text-xs font-semibold">Diğer Üniversite Raporları</h3>
                <button
                  type="button"
                  className={`rounded-md px-2 py-1 text-[10px] transition ${
                    pinned ? 'bg-primary-soft font-semibold text-primary' : 'text-text-muted hover:bg-surface-2'
                  }`}
                  onClick={() => setPinned((p) => !p)}
                  title="Sabitle: editördeki satıra karşılık gelen bölümü göster"
                >
                  📌 {pinned ? 'Sabit' : 'Sabitle'}
                </button>
              </div>

              <div className="min-h-0 flex-1 overflow-y-auto p-3">
                {pinned ? (
                  sectionCode ? (
                    matched.length > 0 ? (
                      <div className="space-y-3">
                        <div className="text-[10px] font-semibold uppercase tracking-wide text-text-muted">
                          Bölüm {sectionCode} — diğer kurumlarda
                        </div>
                        {matched.map((m, i) => (
                          <div key={i} className="rounded-lg border border-border p-2.5">
                            <div className="text-[10px] font-semibold text-primary">{m.name}</div>
                            <div className="mt-1 text-[10px] font-medium">{m.section.title}</div>
                            <p className="mt-1 max-h-48 overflow-y-auto whitespace-pre-wrap text-[10px] leading-relaxed text-text-muted">
                              {m.section.text.slice(0, 2500)}
                            </p>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <p className="text-xs text-text-muted">
                        Bu bölüm için diğer raporlarda eşleşme bulunamadı.
                      </p>
                    )
                  ) : (
                    <p className="text-xs text-text-muted">
                      Editörde bir bölüme tıklayın; ilgili bölümün diğer üniversitelerdeki
                      karşılığı burada görünür.
                    </p>
                  )
                ) : reports.length === 0 ? (
                  <p className="text-xs text-text-muted">
                    Henüz içe aktarılmış rapor yok. Raporlar zamanlanmış görevle YÖKAK
                    sitesinden otomatik toplanır; Yönetim panelinden manuel PDF de
                    yükleyebilirsiniz.
                  </p>
                ) : (
                  <ul className="space-y-1.5">
                    {reports.map((r) => (
                      <li key={r.id}>
                        <button
                          type="button"
                          className="w-full rounded-lg border border-border px-3 py-2 text-left transition hover:border-primary/50 hover:bg-surface-2"
                          onClick={() => openFull(r.id)}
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
        )}
      </AnimatePresence>

      {/* Tam ekran okuma modalı */}
      <Modal
        open={fullReport !== null}
        onClose={() => setFullReport(null)}
        title={fullReport ? `${fullReport.universityName} — KİDR ${fullReport.year}` : ''}
        wide
      >
        <div className="max-h-[70vh] space-y-2 overflow-y-auto">
          {/* Bölümler <details> ile tembel açılır — topluca render edilmez (§7.3) */}
          {fullReport?.sections.map((s, i) => (
            <details key={i} className="rounded-lg border border-border">
              <summary className="cursor-pointer px-3 py-2 text-xs font-medium">
                {s.code === 'RAW' ? s.title : `${s.code} ${s.title}`}
              </summary>
              <p className="whitespace-pre-wrap px-3 pb-3 text-xs leading-relaxed text-text-muted">
                {s.text}
              </p>
            </details>
          ))}
        </div>
      </Modal>
    </>
  );
}
