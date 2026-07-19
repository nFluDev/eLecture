import type { DbTableInfo, DbTablePage, UniversityDbStatus } from '@akademiq/shared';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { ApiRequestError, api } from '../../lib/api';
import { useToast } from '../../lib/toast';
import { useUniversity } from '../../lib/university';
import { Modal, useConfirm } from '../../components/ui/Modal';

export function DatabaseTab() {
  const { toast } = useToast();
  const { role } = useUniversity();
  const confirm = useConfirm();
  const isAdmin = role === 'ADMIN';
  const [status, setStatus] = useState<UniversityDbStatus | null>(null);
  const [url, setUrl] = useState('');
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{ ok: boolean; message: string } | null>(null);

  const [tables, setTables] = useState<DbTableInfo[] | null>(null);
  const [tablesLoading, setTablesLoading] = useState(false);
  const [openTable, setOpenTable] = useState<string | null>(null);
  const [tablePage, setTablePage] = useState<DbTablePage | null>(null);
  const [pageLoading, setPageLoading] = useState(false);

  const loadStatus = useCallback(() => {
    api<UniversityDbStatus>('/university-db')
      .then(setStatus)
      .catch(() => undefined);
  }, []);

  useEffect(loadStatus, [loadStatus]);

  async function save(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      const res = await api<{ message: string }>('/university-db', {
        method: 'PUT',
        body: { url },
      });
      toast('success', res.message);
      setUrl('');
      loadStatus();
      setTables(null);
    } catch (err) {
      toast('error', err instanceof ApiRequestError ? err.message : 'Bağlantı kaydedilemedi.');
    } finally {
      setSaving(false);
    }
  }

  async function test() {
    setTesting(true);
    try {
      const res = await api<{ ok: boolean; message: string }>('/university-db/test', {
        method: 'POST',
      });
      setTestResult(res); // sonuç modalla gösterilir (project.md §3.2)
      loadStatus();
    } catch (err) {
      setTestResult({
        ok: false,
        message: err instanceof ApiRequestError ? err.message : 'Test isteği başarısız.',
      });
    } finally {
      setTesting(false);
    }
  }

  async function loadTables() {
    setTablesLoading(true);
    try {
      setTables(await api<DbTableInfo[]>('/university-db/tables'));
    } catch (err) {
      toast('error', err instanceof ApiRequestError ? err.message : 'Tablolar yüklenemedi.');
    } finally {
      setTablesLoading(false);
    }
  }

  const loadTablePage = useCallback(
    async (table: string, page: number) => {
      setPageLoading(true);
      try {
        setTablePage(await api<DbTablePage>(`/university-db/tables/${table}?page=${page}`));
      } catch (err) {
        toast('error', err instanceof ApiRequestError ? err.message : 'Veri yüklenemedi.');
      } finally {
        setPageLoading(false);
      }
    },
    [toast],
  );

  useEffect(() => {
    if (openTable) loadTablePage(openTable, 1);
  }, [openTable, loadTablePage]);

  const totalPages = tablePage ? Math.max(1, Math.ceil(tablePage.total / tablePage.pageSize)) : 1;

  async function dropTable(name: string) {
    const ok = await confirm({
      title: 'Tabloyu sil',
      message: `"${name}" tablosu üniversite veritabanından kalıcı olarak silinecek. Bu tabloya bağlı şablon kartları "yeniden bağlayın" durumuna düşer.`,
      confirmLabel: 'Tabloyu Sil',
      danger: true,
    });
    if (!ok) return;
    try {
      const res = await api<{ message: string }>(`/university-db/tables/${name}`, {
        method: 'DELETE',
      });
      toast('success', res.message);
      loadTables();
    } catch (e) {
      toast('error', e instanceof ApiRequestError ? e.message : 'Tablo silinemedi.');
    }
  }

  async function wipeAll() {
    const ok = await confirm({
      title: 'Tüm veritabanını temizle',
      message:
        'Üniversite veritabanındaki TÜM tablolar kalıcı olarak silinecek. Bu işlem geri alınamaz ve test amaçlıdır. Devam edilsin mi?',
      confirmLabel: 'Hepsini Sil',
      danger: true,
    });
    if (!ok) return;
    try {
      const res = await api<{ message: string }>('/university-db/wipe', { method: 'POST' });
      toast('success', res.message);
      loadTables();
    } catch (e) {
      toast('error', e instanceof ApiRequestError ? e.message : 'Temizleme başarısız.');
    }
  }

  return (
    <div className="mt-4 space-y-4">
      {/* Bağlantı yapılandırması */}
      <section className="rounded-xl border border-border bg-surface p-5">
        <h2 className="text-sm font-semibold">Veritabanı Bağlantısı</h2>
        <p className="mt-1 text-xs leading-relaxed text-text-muted">
          Üniversitenizin kendi PostgreSQL sunucusunun bağlantı adresi. Adres, sunucuda
          AES-256-GCM ile şifrelenerek saklanır.
        </p>
        {status?.configured ? (
          <div className="mt-3 flex flex-wrap items-center gap-2 rounded-lg bg-surface-2 px-3 py-2 text-xs">
            <code className="break-all">{status.displayUrl}</code>
            {status.lastTestOk !== null ? (
              <span
                className={`rounded-full px-2 py-0.5 font-medium ${
                  status.lastTestOk ? 'bg-success/10 text-success' : 'bg-danger/10 text-danger'
                }`}
              >
                {status.lastTestOk ? 'Son test: başarılı' : 'Son test: başarısız'}
              </span>
            ) : (
              <span className="rounded-full bg-surface px-2 py-0.5 text-text-muted">
                Henüz test edilmedi
              </span>
            )}
          </div>
        ) : (
          <div className="mt-3 rounded-lg bg-surface-2 px-3 py-2 text-xs text-text-muted">
            Henüz bağlantı tanımlanmadı.
          </div>
        )}
        <form onSubmit={save} className="mt-4 flex flex-col gap-2 sm:flex-row">
          <input
            className="field font-mono !text-xs"
            placeholder="postgres://kullanici:sifre@sunucu:5432/veritabani"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            required
          />
          <div className="flex gap-2">
            <button type="submit" className="btn-primary !w-auto whitespace-nowrap" disabled={saving}>
              {saving ? 'Kaydediliyor…' : 'Kaydet'}
            </button>
            <button
              type="button"
              className="btn-ghost whitespace-nowrap"
              onClick={test}
              disabled={testing || !status?.configured}
            >
              {testing ? 'Test ediliyor…' : 'Bağlantıyı Test Et'}
            </button>
          </div>
        </form>
      </section>

      {/* Tablo görüntüleme */}
      <section className="rounded-xl border border-border bg-surface p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold">Veritabanı Tabloları</h2>
          <div className="flex gap-2">
            <button
              type="button"
              className="btn-ghost !py-2 text-xs"
              onClick={loadTables}
              disabled={tablesLoading || !status?.configured}
            >
              {tablesLoading ? 'Yükleniyor…' : tables ? 'Yenile' : 'Tabloları Getir'}
            </button>
            {isAdmin && tables && tables.length > 0 ? (
              <button
                type="button"
                className="btn-ghost !py-2 text-xs !text-danger"
                onClick={wipeAll}
                title="Test için: tüm tabloları sil"
              >
                🗑 Tümünü Temizle
              </button>
            ) : null}
          </div>
        </div>
        {tables === null ? (
          <p className="mt-3 text-xs text-text-muted">
            İçe aktarılan veriler bu listede tablo olarak görünür.
          </p>
        ) : tables.length === 0 ? (
          <p className="mt-3 text-xs text-text-muted">
            Henüz tablo yok. Veri İçe Aktarma sekmesinden Excel yükleyin.
          </p>
        ) : (
          <ul className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {tables.map((t) => (
              <li key={t.name} className="group relative">
                <button
                  type="button"
                  onClick={() => setOpenTable(t.name)}
                  className="flex w-full items-center justify-between rounded-lg border border-border px-3 py-2.5 text-left transition hover:border-primary/50 hover:bg-surface-2"
                >
                  <span className="truncate font-mono text-xs">{t.name}</span>
                  <span className="ml-2 shrink-0 rounded-full bg-surface-2 px-2 py-0.5 text-[10px] text-text-muted">
                    {t.rowCount.toLocaleString('tr-TR')} satır
                  </span>
                </button>
                {isAdmin ? (
                  <button
                    type="button"
                    className="absolute -right-1.5 -top-1.5 hidden h-5 w-5 items-center justify-center rounded-full border border-border bg-surface text-[9px] text-text-muted shadow transition-colors hover:border-danger hover:bg-danger hover:text-white group-hover:flex"
                    title="Tabloyu sil"
                    aria-label={`${t.name} tablosunu sil`}
                    onClick={() => dropTable(t.name)}
                  >
                    ✕
                  </button>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* Test sonucu modalı */}
      <Modal
        open={testResult !== null}
        onClose={() => setTestResult(null)}
        title="Bağlantı Testi"
      >
        <div
          className={`rounded-lg border p-4 text-sm ${
            testResult?.ok ? 'border-success/40 text-success' : 'border-danger/40 text-danger'
          }`}
        >
          {testResult?.message}
        </div>
      </Modal>

      {/* Tablo içerik modalı (sayfalı) */}
      <Modal
        open={openTable !== null}
        onClose={() => {
          setOpenTable(null);
          setTablePage(null);
        }}
        title={openTable ?? ''}
        wide
      >
        {pageLoading && !tablePage ? (
          <div className="h-48 animate-pulse rounded-lg bg-surface-2" />
        ) : tablePage ? (
          <div>
            <div className="overflow-x-auto rounded-lg border border-border">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-border bg-surface-2 text-left text-text-muted">
                    {tablePage.columns.map((c) => (
                      <th key={c} className="whitespace-nowrap px-3 py-2 font-medium">
                        {c}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {tablePage.rows.map((row, i) => (
                    <tr key={i} className="border-b border-border last:border-0">
                      {tablePage.columns.map((c) => (
                        <td key={c} className="max-w-56 truncate px-3 py-2">
                          {String(row[c] ?? '')}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="mt-3 flex items-center justify-between text-xs text-text-muted">
              <span>
                Toplam {tablePage.total.toLocaleString('tr-TR')} satır · Sayfa {tablePage.page}/
                {totalPages}
              </span>
              <div className="flex gap-1.5">
                <button
                  type="button"
                  className="btn-ghost !px-3 !py-1.5 text-xs"
                  disabled={tablePage.page <= 1 || pageLoading}
                  onClick={() => openTable && loadTablePage(openTable, tablePage.page - 1)}
                >
                  ← Önceki
                </button>
                <button
                  type="button"
                  className="btn-ghost !px-3 !py-1.5 text-xs"
                  disabled={tablePage.page >= totalPages || pageLoading}
                  onClick={() => openTable && loadTablePage(openTable, tablePage.page + 1)}
                >
                  Sonraki →
                </button>
              </div>
            </div>
          </div>
        ) : null}
      </Modal>
    </div>
  );
}
