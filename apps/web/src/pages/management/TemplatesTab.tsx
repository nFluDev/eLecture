import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router';
import { ApiRequestError, api } from '../../lib/api';
import { useDashboard } from '../../lib/dashboard';
import { useToast } from '../../lib/toast';
import { useConfirm } from '../../components/ui/Modal';

interface TemplateListItem {
  id: string;
  name: string;
  isDefault: boolean;
  isPublished: boolean;
  publishedVersion: number;
  updatedAt: string;
}

export function TemplatesTab() {
  const { toast } = useToast();
  const confirm = useConfirm();
  const { reload: reloadDashboard } = useDashboard();
  const [templates, setTemplates] = useState<TemplateListItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);
  const [syncing, setSyncing] = useState(false);

  const load = useCallback(() => {
    api<TemplateListItem[]>('/templates')
      .then(setTemplates)
      .catch(() => toast('error', 'Şablonlar yüklenemedi.'))
      .finally(() => setLoading(false));
  }, [toast]);

  useEffect(load, [load]);

  async function create() {
    setCreating(true);
    try {
      const t = await api<{ id: string }>('/templates', {
        method: 'POST',
        body: { name: `Şablon ${templates.length + 1}` },
      });
      toast('success', 'Şablon oluşturuldu.');
      load();
      return t;
    } catch (err) {
      toast('error', err instanceof ApiRequestError ? err.message : 'Şablon oluşturulamadı.');
    } finally {
      setCreating(false);
    }
  }

  /** Varsayılan şablonu güncel veritabanı şemasından yeniden üretir. */
  async function syncDefault() {
    setSyncing(true);
    try {
      await api('/templates/default/sync', { method: 'POST' });
      toast('success', 'Varsayılan şablon veritabanından yeniden oluşturuldu.');
      load();
      reloadDashboard();
    } catch (err) {
      toast(
        'error',
        err instanceof ApiRequestError
          ? err.message
          : 'Varsayılan şablon oluşturulamadı. Veritabanı bağlantısını kontrol edin.',
      );
    } finally {
      setSyncing(false);
    }
  }

  async function publish(id: string) {
    const ok = await confirm({
      title: 'Şablonu yayınla',
      message:
        'Bu şablon üniversitenin aktif panosu olacak; önceki yayın otomatik kaldırılacak. Kullanıcılar bir sonraki sayfa yenilemede yeni şablonu görür.',
      confirmLabel: 'Yayınla',
    });
    if (!ok) return;
    try {
      await api(`/templates/${id}/publish`, { method: 'POST' });
      toast('success', 'Şablon yayınlandı.');
      load();
      reloadDashboard();
    } catch (err) {
      toast('error', err instanceof ApiRequestError ? err.message : 'Yayınlama başarısız.');
    }
  }

  async function remove(id: string) {
    const ok = await confirm({
      title: 'Şablonu sil',
      message: 'Şablon ve tüm kategorileri/kartları kalıcı olarak silinecek.',
      confirmLabel: 'Sil',
      danger: true,
    });
    if (!ok) return;
    try {
      await api(`/templates/${id}`, { method: 'DELETE' });
      toast('success', 'Şablon silindi.');
      load();
    } catch (err) {
      toast('error', err instanceof ApiRequestError ? err.message : 'Silme başarısız.');
    }
  }

  if (loading) return <div className="mt-4 h-40 animate-pulse rounded-lg bg-surface-2" />;

  return (
    <div className="mt-4">
      <div className="flex items-center justify-between">
        <p className="text-xs text-text-muted">
          Birden fazla taslak barındırabilirsiniz; aynı anda tek şablon yayında olur.
          Varsayılan şablon veritabanınızdan otomatik üretilir; silinemez ve düzenlenemez.
        </p>
        <div className="flex shrink-0 gap-2">
          <button
            type="button"
            className="btn-ghost !py-2 text-xs"
            onClick={syncDefault}
            disabled={syncing}
            title="Varsayılan şablonu güncel veritabanı şemasından yeniden üretir"
          >
            {syncing ? 'Oluşturuluyor…' : '⟳ Varsayılanı Yenile'}
          </button>
          <button
            type="button"
            className="btn-primary !w-auto !py-2 text-xs"
            onClick={create}
            disabled={creating}
          >
            ＋ Şablon Oluştur
          </button>
        </div>
      </div>

      {templates.length === 0 ? (
        <div className="mt-4 rounded-xl border border-border bg-surface p-8 text-center text-sm text-text-muted">
          Henüz şablon yok. &quot;Varsayılanı Yenile&quot; ile veritabanınızdan otomatik bir
          şablon üretebilir ya da kendi şablonunuzu oluşturabilirsiniz; Ana Sayfa ve
          Karşılaştır kategorileri hazır gelir.
        </div>
      ) : (
        <ul className="mt-4 space-y-2">
          {templates.map((t) => (
            <li
              key={t.id}
              className="flex flex-col gap-3 rounded-xl border border-border bg-surface px-4 py-3 sm:flex-row sm:items-center sm:justify-between"
            >
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="truncate text-sm font-medium">{t.name}</span>
                  {t.isDefault ? (
                    <span
                      className="rounded-full bg-primary-soft px-2 py-0.5 text-[10px] font-semibold text-primary"
                      title="Veritabanından otomatik üretilir; silinemez ve düzenlenemez"
                    >
                      🔒 VARSAYILAN
                    </span>
                  ) : null}
                  {t.isPublished ? (
                    <span className="rounded-full bg-success/10 px-2 py-0.5 text-[10px] font-semibold text-success">
                      YAYINDA · v{t.publishedVersion}
                    </span>
                  ) : null}
                </div>
                <div className="mt-0.5 text-xs text-text-muted">
                  Son güncelleme: {new Date(t.updatedAt).toLocaleString('tr-TR')}
                </div>
              </div>
              <div className="flex shrink-0 gap-2">
                <Link to={`/yonetim/sablon/${t.id}`} className="btn-ghost !py-2 text-xs">
                  {t.isDefault ? 'Görüntüle' : 'Düzenle'}
                </Link>
                {!t.isPublished ? (
                  <>
                    <button
                      type="button"
                      className="btn-primary !w-auto !py-2 text-xs"
                      onClick={() => publish(t.id)}
                    >
                      Bunu Yayınla
                    </button>
                    {!t.isDefault ? (
                      <button
                        type="button"
                        className="btn-ghost !py-2 text-xs !text-danger"
                        onClick={() => remove(t.id)}
                      >
                        Sil
                      </button>
                    ) : null}
                  </>
                ) : null}
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
