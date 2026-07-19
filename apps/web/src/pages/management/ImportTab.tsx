import type { ImportBatchItem } from '@akademiq/shared';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiRequestError, api } from '../../lib/api';
import { useToast } from '../../lib/toast';

const STATUS_TR: Record<ImportBatchItem['status'], string> = {
  PENDING: 'Sırada',
  EXTRACTING: 'Arşiv açılıyor',
  CONVERTING: 'Dönüştürülüyor',
  WRITING: 'Veritabanına yazılıyor',
  COMPLETED: 'Tamamlandı',
  FAILED: 'Başarısız',
};

const FILE_STATUS_TR: Record<string, string> = {
  PENDING: 'Bekliyor',
  DONE: 'Aktarıldı',
  FAILED: 'Hata',
  SKIPPED: 'Atlandı',
};

function isActive(status: ImportBatchItem['status']): boolean {
  return status !== 'COMPLETED' && status !== 'FAILED';
}

const YEAR_OPTIONS = Array.from({ length: 16 }, (_, i) => String(new Date().getFullYear() - i));

export function ImportTab() {
  const { toast } = useToast();
  const [batches, setBatches] = useState<ImportBatchItem[]>([]);
  const [uploading, setUploading] = useState(false);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const [year, setYear] = useState('');
  const fileInput = useRef<HTMLInputElement>(null);

  const load = useCallback(() => {
    api<ImportBatchItem[]>('/imports')
      .then(setBatches)
      .catch(() => undefined);
  }, []);

  useEffect(load, [load]);

  // Aktif import varken canlı ilerleme için kısa aralıklı polling (project.md §5).
  useEffect(() => {
    if (!batches.some((b) => isActive(b.status))) return;
    const interval = setInterval(load, 2000);
    return () => clearInterval(interval);
  }, [batches, load]);

  async function upload(file: File) {
    setUploading(true);
    const form = new FormData();
    form.append('file', file);
    if (year) form.append('year', year);
    try {
      await api('/imports', { method: 'POST', body: form });
      toast('success', 'Dosya alındı, aktarım başladı.');
      load();
    } catch (err) {
      toast('error', err instanceof ApiRequestError ? err.message : 'Yükleme başarısız.');
    } finally {
      setUploading(false);
    }
  }

  return (
    <div className="mt-4 space-y-4">
      {/* Yıl seçimi: verilere eklenecek year kolonunun kaynağı */}
      <div className="flex flex-wrap items-center gap-2 rounded-xl border border-border bg-surface px-4 py-3">
        <label className="text-xs font-medium">Veri yılı</label>
        <select
          className="rounded-md border border-border bg-surface px-2.5 py-1.5 text-xs"
          value={year}
          onChange={(e) => setYear(e.target.value)}
        >
          <option value="">Otomatik (dosya/klasör adından)</option>
          {YEAR_OPTIONS.map((y) => (
            <option key={y} value={y}>
              {y}
            </option>
          ))}
        </select>
        <span className="text-[10px] text-text-muted">
          Seçilirse bu yıl tüm dosyalara <code>year</code> kolonu olarak yazılır; seçilmezse
          dosya adındaki yıl kullanılır.
        </span>
      </div>

      {/* Yükleme alanı */}
      <button
        type="button"
        className={`flex w-full flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed px-6 py-10 transition ${
          dragOver
            ? 'border-primary bg-primary-soft/40'
            : 'border-border bg-surface hover:border-primary/50'
        }`}
        onClick={() => fileInput.current?.click()}
        onDragOver={(e) => {
          e.preventDefault();
          setDragOver(true);
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragOver(false);
          const file = e.dataTransfer.files?.[0];
          if (file) upload(file);
        }}
        disabled={uploading}
      >
        <span className="text-2xl">⇪</span>
        <span className="text-sm font-medium">
          {uploading ? 'Yükleniyor…' : 'ZIP, RAR veya Excel dosyası yükleyin'}
        </span>
        <span className="text-xs text-text-muted">
          Arşivlerdeki tüm klasörler taranır; yalnızca .xlsx / .xls dosyaları işlenir.
        </span>
      </button>
      <input
        ref={fileInput}
        type="file"
        accept=".zip,.rar,.xlsx,.xls"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) upload(file);
          e.target.value = '';
        }}
      />

      {/* Import geçmişi + canlı ilerleme */}
      {batches.length === 0 ? (
        <div className="rounded-lg border border-border bg-surface p-6 text-center text-sm text-text-muted">
          Henüz veri aktarımı yapılmadı.
        </div>
      ) : (
        <ul className="space-y-2">
          {batches.map((b) => {
            const done = b.files.filter((f) => f.status !== 'PENDING').length;
            const progress = b.files.length > 0 ? Math.round((done / b.files.length) * 100) : 0;
            return (
              <li key={b.id} className="rounded-xl border border-border bg-surface">
                <button
                  type="button"
                  className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left"
                  onClick={() => setExpanded(expanded === b.id ? null : b.id)}
                >
                  <div className="min-w-0">
                    <div className="truncate text-sm font-medium">{b.sourceName}</div>
                    <div className="mt-0.5 text-xs text-text-muted">
                      {new Date(b.createdAt).toLocaleString('tr-TR')} ·{' '}
                      {b.totalRows.toLocaleString('tr-TR')} satır
                    </div>
                  </div>
                  <span
                    className={`shrink-0 rounded-full px-2.5 py-1 text-xs font-medium ${
                      b.status === 'COMPLETED'
                        ? 'bg-success/10 text-success'
                        : b.status === 'FAILED'
                          ? 'bg-danger/10 text-danger'
                          : 'bg-primary-soft text-primary'
                    }`}
                  >
                    {STATUS_TR[b.status]}
                  </span>
                </button>
                {isActive(b.status) && b.files.length > 0 ? (
                  <div className="px-4 pb-3">
                    <div className="h-1.5 overflow-hidden rounded-full bg-surface-2">
                      <div
                        className="h-full rounded-full bg-primary transition-all duration-500"
                        style={{ width: `${progress}%` }}
                      />
                    </div>
                  </div>
                ) : null}
                {expanded === b.id ? (
                  <div className="border-t border-border px-4 py-3">
                    {b.error ? (
                      <p className="mb-2 text-xs text-danger">{b.error}</p>
                    ) : null}
                    {b.files.length === 0 ? (
                      <p className="text-xs text-text-muted">Dosya listesi hazırlanıyor…</p>
                    ) : (
                      <ul className="space-y-1">
                        {b.files.map((f, i) => (
                          <li key={i} className="text-xs">
                            <div className="flex items-center justify-between gap-2">
                              <span className="min-w-0 truncate font-mono">{f.name}</span>
                              <span className="flex shrink-0 items-center gap-2 text-text-muted">
                                {f.table ? (
                                  <code className="rounded bg-surface-2 px-1.5 py-0.5">
                                    {f.table}
                                  </code>
                                ) : null}
                                {f.rows > 0 ? `${f.rows.toLocaleString('tr-TR')} satır` : null}
                                <span
                                  className={
                                    f.status === 'DONE'
                                      ? 'text-success'
                                      : f.status === 'FAILED'
                                        ? 'text-danger'
                                        : ''
                                  }
                                >
                                  {FILE_STATUS_TR[f.status] ?? f.status}
                                </span>
                              </span>
                            </div>
                            {f.error ? (
                              <div className="mt-0.5 pl-2 text-[10px] text-danger">
                                ↳ {f.error}
                              </div>
                            ) : null}
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
