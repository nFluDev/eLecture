import type { InvitationItem, JoinRequestItem } from '@akademiq/shared';
import { ROLE_LABELS_TR } from '@akademiq/shared';
import { useCallback, useEffect, useState } from 'react';
import { ApiRequestError, api } from '../../lib/api';
import { useToast } from '../../lib/toast';

const INVITATION_STATUS_TR: Record<InvitationItem['status'], string> = {
  PENDING: 'Bekliyor',
  ACCEPTED: 'Kabul edildi',
  CANCELLED: 'İptal edildi',
  EXPIRED: 'Süresi doldu',
};

export function JoinRequestsTab() {
  const { toast } = useToast();
  const [requests, setRequests] = useState<JoinRequestItem[]>([]);
  const [loading, setLoading] = useState(true);

  const load = useCallback(() => {
    api<JoinRequestItem[]>('/join-requests')
      .then(setRequests)
      .catch(() => toast('error', 'Katılım istekleri yüklenemedi.'))
      .finally(() => setLoading(false));
  }, [toast]);

  useEffect(load, [load]);

  async function decide(id: string, action: 'approve' | 'reject') {
    try {
      const res = await api<{ message: string }>(`/join-requests/${id}/${action}`, {
        method: 'POST',
      });
      toast('success', res.message);
      load();
    } catch (err) {
      toast('error', err instanceof ApiRequestError ? err.message : 'İşlem başarısız.');
    }
  }

  if (loading) return <div className="mt-4 h-32 animate-pulse rounded-lg bg-surface-2" />;

  if (requests.length === 0) {
    return (
      <div className="mt-4 rounded-lg border border-border bg-surface p-8 text-center text-sm text-text-muted">
        Bekleyen katılım isteği yok.
      </div>
    );
  }

  return (
    <ul className="mt-4 space-y-2">
      {requests.map((r) => (
        <li
          key={r.id}
          className="flex flex-col gap-3 rounded-xl border border-border bg-surface px-4 py-3 sm:flex-row sm:items-center sm:justify-between"
        >
          <div>
            <div className="text-sm font-medium">
              {r.user.firstName} {r.user.lastName}
            </div>
            <div className="text-xs text-text-muted">
              {r.user.email} · {new Date(r.createdAt).toLocaleString('tr-TR')}
            </div>
          </div>
          <div className="flex gap-2">
            <button
              type="button"
              className="btn-primary !w-auto !py-2 text-xs"
              onClick={() => decide(r.id, 'approve')}
            >
              Onayla
            </button>
            <button
              type="button"
              className="btn-ghost !py-2 text-xs !text-danger"
              onClick={() => decide(r.id, 'reject')}
            >
              Reddet
            </button>
          </div>
        </li>
      ))}
    </ul>
  );
}

export function InvitationsTab() {
  const { toast } = useToast();
  const [invitations, setInvitations] = useState<InvitationItem[]>([]);
  const [loading, setLoading] = useState(true);

  const load = useCallback(() => {
    api<InvitationItem[]>('/members/invitations')
      .then(setInvitations)
      .catch(() => toast('error', 'Davetler yüklenemedi.'))
      .finally(() => setLoading(false));
  }, [toast]);

  useEffect(load, [load]);

  async function cancel(id: string) {
    try {
      await api(`/members/invitations/${id}`, { method: 'DELETE' });
      toast('success', 'Davet iptal edildi.');
      load();
    } catch (err) {
      toast('error', err instanceof ApiRequestError ? err.message : 'İşlem başarısız.');
    }
  }

  if (loading) return <div className="mt-4 h-32 animate-pulse rounded-lg bg-surface-2" />;

  if (invitations.length === 0) {
    return (
      <div className="mt-4 rounded-lg border border-border bg-surface p-8 text-center text-sm text-text-muted">
        Gönderilmiş davet yok. Üyeler sekmesinden davet gönderebilirsiniz.
      </div>
    );
  }

  return (
    <div className="mt-4 overflow-x-auto rounded-xl border border-border">
      <table className="w-full min-w-[560px] text-sm">
        <thead>
          <tr className="border-b border-border bg-surface-2 text-left text-xs text-text-muted">
            <th className="px-4 py-3 font-medium">E-posta</th>
            <th className="px-4 py-3 font-medium">Rol</th>
            <th className="px-4 py-3 font-medium">Durum</th>
            <th className="px-4 py-3 font-medium">Tarih</th>
            <th className="px-4 py-3 text-right font-medium">İşlem</th>
          </tr>
        </thead>
        <tbody>
          {invitations.map((i) => (
            <tr key={i.id} className="border-b border-border last:border-0">
              <td className="px-4 py-3">{i.email}</td>
              <td className="px-4 py-3 text-text-muted">{ROLE_LABELS_TR[i.role]}</td>
              <td className="px-4 py-3">
                <span
                  className={`rounded-full px-2.5 py-1 text-xs font-medium ${
                    i.status === 'PENDING'
                      ? 'bg-primary-soft text-primary'
                      : i.status === 'ACCEPTED'
                        ? 'bg-success/10 text-success'
                        : 'bg-surface-2 text-text-muted'
                  }`}
                >
                  {INVITATION_STATUS_TR[i.status]}
                </span>
              </td>
              <td className="px-4 py-3 text-xs text-text-muted">
                {new Date(i.createdAt).toLocaleDateString('tr-TR')}
              </td>
              <td className="px-4 py-3 text-right">
                {i.status === 'PENDING' ? (
                  <button
                    type="button"
                    className="rounded-md border border-border px-2 py-1 text-[11px] text-danger transition hover:bg-danger hover:text-white"
                    onClick={() => cancel(i.id)}
                  >
                    İptal Et
                  </button>
                ) : null}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
