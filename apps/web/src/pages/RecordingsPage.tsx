import type { MemberItem, RecordingItem } from '@akademiq/shared';
import { useCallback, useEffect, useState } from 'react';
import { ApiRequestError, api, getAccessToken } from '../lib/api';
import { useAuth } from '../lib/auth';
import { useToast } from '../lib/toast';
import { useUniversity } from '../lib/university';
import { Modal, useConfirm } from '../components/ui/Modal';

function formatSize(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatDuration(seconds: number | null): string {
  if (!seconds) return '—';
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

export function RecordingsPage() {
  const { toast } = useToast();
  const { user } = useAuth();
  const { canSeeData } = useUniversity();
  const confirm = useConfirm();
  const [recordings, setRecordings] = useState<RecordingItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [playing, setPlaying] = useState<{ item: RecordingItem; url: string } | null>(null);
  const [shareFor, setShareFor] = useState<RecordingItem | null>(null);
  const [members, setMembers] = useState<MemberItem[]>([]);
  const [selected, setSelected] = useState<Set<string>>(new Set());

  const load = useCallback(() => {
    api<RecordingItem[]>('/recordings')
      .then(setRecordings)
      .catch(() => toast('error', 'Kayıtlar yüklenemedi.'))
      .finally(() => setLoading(false));
  }, [toast]);

  useEffect(load, [load]);

  useEffect(() => {
    if (!shareFor || !canSeeData) return;
    api<MemberItem[]>('/members')
      .then((list) => setMembers(list.filter((m) => m.userId !== user?.id)))
      .catch(() => setMembers([]));
  }, [shareFor, canSeeData, user]);

  /** Auth başlığıyla indirip blob URL üzerinden oynat/indir. */
  async function fetchBlob(item: RecordingItem): Promise<string> {
    const res = await fetch(`/api/recordings/${item.id}/download`, {
      headers: { Authorization: `Bearer ${getAccessToken() ?? ''}` },
      credentials: 'include',
    });
    if (!res.ok) throw new Error('İndirme başarısız.');
    return URL.createObjectURL(await res.blob());
  }

  async function play(item: RecordingItem) {
    try {
      setPlaying({ item, url: await fetchBlob(item) });
    } catch {
      toast('error', 'Kayıt oynatılamadı.');
    }
  }

  async function download(item: RecordingItem) {
    try {
      const url = await fetchBlob(item);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${item.title}.webm`;
      a.click();
      URL.revokeObjectURL(url);
    } catch {
      toast('error', 'Kayıt indirilemedi.');
    }
  }

  async function remove(item: RecordingItem) {
    const ok = await confirm({
      title: 'Kaydı sil',
      message: `"${item.title}" kalıcı olarak silinecek.`,
      confirmLabel: 'Sil',
      danger: true,
    });
    if (!ok) return;
    await api(`/recordings/${item.id}`, { method: 'DELETE' });
    load();
  }

  async function share() {
    if (!shareFor) return;
    try {
      const res = await api<{ message: string }>(`/recordings/${shareFor.id}/share`, {
        method: 'POST',
        body: { userIds: [...selected] },
      });
      toast('success', res.message);
      setShareFor(null);
      setSelected(new Set());
    } catch (e) {
      toast('error', e instanceof ApiRequestError ? e.message : 'Paylaşım başarısız.');
    }
  }

  return (
    <div className="mx-auto max-w-3xl px-4 py-8 sm:px-6">
      <h1 className="text-xl font-semibold tracking-tight">Kayıtlar</h1>
      <p className="mt-1 text-sm text-text-muted">
        Başlattığınız oturum kayıtları ve sizinle paylaşılanlar.
      </p>

      {loading ? (
        <div className="mt-6 h-40 animate-pulse rounded-xl bg-surface-2" />
      ) : recordings.length === 0 ? (
        <div className="mt-6 rounded-xl border border-border bg-surface p-8 text-center text-sm text-text-muted">
          Henüz kayıt yok. Bir görüşme sırasında ⏺ Kaydet ile oturum kaydı başlatabilirsiniz.
        </div>
      ) : (
        <ul className="mt-6 space-y-2">
          {recordings.map((r) => (
            <li
              key={r.id}
              className="flex flex-col gap-3 rounded-xl border border-border bg-surface px-4 py-3 sm:flex-row sm:items-center sm:justify-between"
            >
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="truncate text-sm font-medium">{r.title}</span>
                  {r.shared ? (
                    <span className="rounded-full bg-primary-soft px-2 py-0.5 text-[10px] font-semibold text-primary">
                      Paylaşılan
                    </span>
                  ) : null}
                </div>
                <div className="mt-0.5 text-xs text-text-muted">
                  {r.ownerName} · {new Date(r.createdAt).toLocaleString('tr-TR')} ·{' '}
                  {formatDuration(r.duration)} · {formatSize(r.sizeBytes)}
                </div>
              </div>
              <div className="flex shrink-0 flex-wrap gap-1.5">
                <button type="button" className="btn-ghost !py-1.5 text-xs" onClick={() => play(r)}>
                  ▶ İzle
                </button>
                <button type="button" className="btn-ghost !py-1.5 text-xs" onClick={() => download(r)}>
                  ⬇ İndir
                </button>
                {!r.shared ? (
                  <>
                    {canSeeData ? (
                      <button
                        type="button"
                        className="btn-ghost !py-1.5 text-xs"
                        onClick={() => setShareFor(r)}
                      >
                        📤 Paylaş
                      </button>
                    ) : null}
                    <button
                      type="button"
                      className="btn-ghost !py-1.5 text-xs !text-danger"
                      onClick={() => remove(r)}
                    >
                      Sil
                    </button>
                  </>
                ) : null}
              </div>
            </li>
          ))}
        </ul>
      )}

      {/* Oynatıcı */}
      <Modal
        open={playing !== null}
        onClose={() => {
          if (playing) URL.revokeObjectURL(playing.url);
          setPlaying(null);
        }}
        title={playing?.item.title ?? ''}
        wide
      >
        {playing ? (
          <video src={playing.url} controls autoPlay className="w-full rounded-lg bg-black" />
        ) : null}
      </Modal>

      {/* Paylaşım — katılımcı seç veya tümünü seç (§9) */}
      <Modal open={shareFor !== null} onClose={() => setShareFor(null)} title="Kaydı Paylaş">
        {members.length === 0 ? (
          <p className="text-sm text-text-muted">Paylaşılabilecek üye bulunamadı.</p>
        ) : (
          <>
            <button
              type="button"
              className="btn-ghost mb-2 !py-1.5 text-xs"
              onClick={() =>
                setSelected((s) =>
                  s.size === members.length ? new Set() : new Set(members.map((m) => m.userId)),
                )
              }
            >
              {selected.size === members.length ? 'Seçimi temizle' : 'Tüm katılımcıları seç'}
            </button>
            <ul className="max-h-64 space-y-1 overflow-y-auto">
              {members.map((m) => (
                <li key={m.userId}>
                  <label className="flex cursor-pointer items-center gap-2.5 rounded-lg px-2 py-1.5 transition hover:bg-surface-2">
                    <input
                      type="checkbox"
                      checked={selected.has(m.userId)}
                      onChange={() =>
                        setSelected((s) => {
                          const next = new Set(s);
                          if (next.has(m.userId)) next.delete(m.userId);
                          else next.add(m.userId);
                          return next;
                        })
                      }
                    />
                    <span className="text-sm">
                      {m.firstName} {m.lastName}
                    </span>
                  </label>
                </li>
              ))}
            </ul>
            <button
              type="button"
              className="btn-primary mt-3"
              disabled={selected.size === 0}
              onClick={share}
            >
              Paylaş ({selected.size})
            </button>
          </>
        )}
      </Modal>
    </div>
  );
}
