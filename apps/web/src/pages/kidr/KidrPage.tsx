import { useCallback, useEffect, useState } from 'react';
import { ApiRequestError, api } from '../../lib/api';
import { useToast } from '../../lib/toast';
import { useUniversity } from '../../lib/university';
import { useConfirm } from '../../components/ui/Modal';
import { KidrEditor } from './KidrEditor';

interface KidrDocListItem {
  id: string;
  title: string;
  ownerName: string;
  createdAt: string;
  updatedAt: string;
}

/**
 * KIDR editor entry (project.md §7): a global page reachable from anywhere;
 * gated by the per-university entitlement flag.
 */
export function KidrPage() {
  const { active, canViewData } = useUniversity();
  const { toast } = useToast();
  const confirm = useConfirm();
  const [documents, setDocuments] = useState<KidrDocListItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [openDocId, setOpenDocId] = useState<string | null>(null);

  // Üyeler de rapor yazabilir (ve diğer üniversitelerin raporlarını okur).
  const enabled = Boolean(active?.kidrEnabled) && canViewData;

  const load = useCallback(() => {
    if (!enabled) {
      setLoading(false);
      return;
    }
    api<KidrDocListItem[]>('/kidr/documents')
      .then(setDocuments)
      .catch((e) =>
        toast('error', e instanceof ApiRequestError ? e.message : 'Dokümanlar yüklenemedi.'),
      )
      .finally(() => setLoading(false));
  }, [enabled, toast]);

  useEffect(load, [load]);

  async function create() {
    try {
      const doc = await api<{ id: string }>('/kidr/documents', {
        method: 'POST',
        body: { title: `KİDR ${new Date().getFullYear()}` },
      });
      load();
      setOpenDocId(doc.id);
    } catch (e) {
      toast('error', e instanceof ApiRequestError ? e.message : 'Doküman oluşturulamadı.');
    }
  }

  async function remove(doc: KidrDocListItem) {
    const ok = await confirm({
      title: 'Dokümanı sil',
      message: `"${doc.title}" kalıcı olarak silinecek.`,
      confirmLabel: 'Sil',
      danger: true,
    });
    if (!ok) return;
    await api(`/kidr/documents/${doc.id}`, { method: 'DELETE' });
    load();
  }

  if (!enabled) {
    return (
      <div className="mx-auto max-w-3xl px-4 py-8 sm:px-6">
        <h1 className="text-xl font-semibold tracking-tight">KİDR Editörü</h1>
        <div className="mt-6 rounded-xl border border-border bg-surface p-8 text-center">
          <div className="text-3xl">🔒</div>
          <h2 className="mt-3 text-sm font-semibold">Modül etkin değil</h2>
          <p className="mx-auto mt-1.5 max-w-md text-xs leading-relaxed text-text-muted">
            KİDR Editörü ayrı lisanslanan bir modüldür ve{' '}
            {active ? `${active.universityName} için` : 'üniversiteniz için'} henüz
            etkinleştirilmemiş. Etkinleştirme için platform yöneticinizle iletişime geçin.
          </p>
        </div>
      </div>
    );
  }

  if (openDocId) {
    return <KidrEditor docId={openDocId} onBack={() => setOpenDocId(null)} />;
  }

  return (
    <div className="mx-auto max-w-3xl px-4 py-8 sm:px-6">
      <div className="flex items-center justify-between">
        <h1 className="text-xl font-semibold tracking-tight">KİDR Editörü</h1>
        <button type="button" className="btn-primary !w-auto !py-2 text-xs" onClick={create}>
          ＋ Yeni Rapor
        </button>
      </div>
      <p className="mt-1 text-sm text-text-muted">
        YÖKAK Kurum İç Değerlendirme Raporu — gerçek zamanlı ortak yazım ve yapay zeka desteği.
      </p>

      {loading ? (
        <div className="mt-6 h-40 animate-pulse rounded-xl bg-surface-2" />
      ) : documents.length === 0 ? (
        <div className="mt-6 rounded-xl border border-border bg-surface p-8 text-center text-sm text-text-muted">
          Henüz rapor yok. &quot;Yeni Rapor&quot; ile başlayın; YÖKAK şablonunu tek tıkla
          editöre çekebilirsiniz.
        </div>
      ) : (
        <ul className="mt-6 space-y-2">
          {documents.map((d) => (
            <li
              key={d.id}
              className="flex items-center justify-between gap-3 rounded-xl border border-border bg-surface px-4 py-3"
            >
              <button
                type="button"
                className="min-w-0 flex-1 text-left"
                onClick={() => setOpenDocId(d.id)}
              >
                <div className="truncate text-sm font-medium">{d.title}</div>
                <div className="mt-0.5 text-xs text-text-muted">
                  {d.ownerName} · Son değişiklik {new Date(d.updatedAt).toLocaleString('tr-TR')}
                </div>
              </button>
              <div className="flex shrink-0 gap-2">
                <button
                  type="button"
                  className="btn-ghost !py-2 text-xs"
                  onClick={() => setOpenDocId(d.id)}
                >
                  Aç
                </button>
                <button
                  type="button"
                  className="btn-ghost !py-2 text-xs !text-danger"
                  onClick={() => remove(d)}
                >
                  Sil
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
