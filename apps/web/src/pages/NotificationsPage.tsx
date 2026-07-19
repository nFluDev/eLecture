import type { NotificationItem } from '@akademiq/shared';
import { useCallback, useEffect, useState } from 'react';
import { api } from '../lib/api';
import { useCall } from '../lib/call';
import { useToast } from '../lib/toast';

const TYPE_ICONS: Record<string, string> = {
  MEMBERSHIP_APPROVED: '✓',
  MEMBERSHIP_REJECTED: '✕',
  MEMBERSHIP_ADDED: '＋',
  JOIN_REQUEST_RECEIVED: '👤',
  ROLE_CHANGED: '⚙',
  CALL_INCOMING: '📞',
  CALL_MISSED: '📵',
  CALL_ENDED: '📴',
  RECORDING_READY: '🎬',
  RECORDING_SHARED: '📤',
};

/** Arama bildirimi 10 dk içindeyse hâlâ katılınabilir kabul edilir. */
function activeCallRoom(n: NotificationItem): string | null {
  if (n.type !== 'CALL_INCOMING') return null;
  const room = (n.data as { room?: string } | null)?.room;
  if (!room) return null;
  return Date.now() - new Date(n.createdAt).getTime() < 10 * 60 * 1000 ? room : null;
}

export function NotificationsPage() {
  const { toast } = useToast();
  const { joinCall } = useCall();
  const [items, setItems] = useState<NotificationItem[]>([]);
  const [unread, setUnread] = useState(0);
  const [loading, setLoading] = useState(true);

  const load = useCallback(() => {
    api<{ items: NotificationItem[]; total: number; unread: number }>('/notifications')
      .then((r) => {
        setItems(r.items);
        setUnread(r.unread);
      })
      .catch(() => toast('error', 'Bildirimler yüklenemedi.'))
      .finally(() => setLoading(false));
  }, [toast]);

  useEffect(load, [load]);

  async function markAllRead() {
    await api('/notifications/read-all', { method: 'POST' });
    load();
  }

  async function markRead(id: string) {
    await api(`/notifications/${id}/read`, { method: 'POST' });
    load();
  }

  return (
    <div className="mx-auto max-w-3xl px-4 py-8 sm:px-6">
      <div className="flex items-center justify-between">
        <h1 className="text-xl font-semibold tracking-tight">Bildirimler</h1>
        {unread > 0 ? (
          <button type="button" className="btn-ghost !py-2 text-xs" onClick={markAllRead}>
            Tümünü okundu işaretle
          </button>
        ) : null}
      </div>

      {loading ? (
        <div className="mt-6 space-y-2">
          {[0, 1, 2].map((i) => (
            <div key={i} className="h-16 animate-pulse rounded-lg bg-surface-2" />
          ))}
        </div>
      ) : items.length === 0 ? (
        <div className="mt-6 rounded-lg border border-border bg-surface p-8 text-center text-sm text-text-muted">
          Henüz bildiriminiz yok.
        </div>
      ) : (
        <ul className="mt-6 space-y-2">
          {items.map((n) => (
            <li key={n.id}>
              <button
                type="button"
                onClick={() => !n.readAt && markRead(n.id)}
                className={`w-full rounded-lg border px-4 py-3 text-left transition ${
                  n.readAt
                    ? 'border-border bg-surface opacity-70'
                    : 'border-primary/30 bg-primary-soft/40 hover:border-primary/60'
                }`}
              >
                <div className="flex items-start gap-3">
                  <span className="mt-0.5 text-base">{TYPE_ICONS[n.type] ?? '•'}</span>
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-medium">{n.title}</div>
                    {n.body ? (
                      <div className="mt-0.5 text-xs text-text-muted">{n.body}</div>
                    ) : null}
                    <div className="mt-1 text-[10px] text-text-muted">
                      {new Date(n.createdAt).toLocaleString('tr-TR')}
                    </div>
                    {activeCallRoom(n) ? (
                      <div className="mt-2 flex gap-2">
                        <span
                          className="rounded-md bg-primary px-3 py-1.5 text-[11px] font-semibold text-white transition hover:bg-primary-hover"
                          onClick={(e) => {
                            e.stopPropagation();
                            markRead(n.id);
                            joinCall(activeCallRoom(n)!);
                          }}
                        >
                          📞 Katıl
                        </span>
                        <span
                          className="rounded-md border border-border px-3 py-1.5 text-[11px] text-text-muted transition hover:bg-surface-2"
                          onClick={(e) => {
                            e.stopPropagation();
                            markRead(n.id);
                          }}
                        >
                          Reddet
                        </span>
                      </div>
                    ) : null}
                  </div>
                  {!n.readAt ? (
                    <span className="mt-1 h-2 w-2 shrink-0 rounded-full bg-primary" />
                  ) : null}
                </div>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
