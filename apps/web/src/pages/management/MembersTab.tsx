import { ROLE_LABELS_TR, type MemberItem } from '@akademiq/shared';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { ApiRequestError, api } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { useToast } from '../../lib/toast';
import { useUniversity } from '../../lib/university';
import { Modal, useConfirm } from '../../components/ui/Modal';

export function MembersTab() {
  const { toast } = useToast();
  const { role } = useUniversity();
  const { user } = useAuth();
  const confirm = useConfirm();
  const isAdmin = role === 'ADMIN';

  const [members, setMembers] = useState<MemberItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [inviteOpen, setInviteOpen] = useState(false);
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteRole, setInviteRole] = useState<'PARTICIPANT' | 'MEMBER' | 'EDITOR'>('PARTICIPANT');
  const [emailEdit, setEmailEdit] = useState<MemberItem | null>(null);
  const [newEmail, setNewEmail] = useState('');

  const load = useCallback(() => {
    api<MemberItem[]>('/members')
      .then(setMembers)
      .catch((e) =>
        toast('error', e instanceof ApiRequestError ? e.message : 'Üyeler yüklenemedi.'),
      )
      .finally(() => setLoading(false));
  }, [toast]);

  useEffect(load, [load]);

  async function invite(e: FormEvent) {
    e.preventDefault();
    try {
      const res = await api<{ message: string }>('/members/invite', {
        method: 'POST',
        body: { email: inviteEmail, role: inviteRole },
      });
      toast('success', res.message);
      setInviteOpen(false);
      setInviteEmail('');
      setInviteRole('PARTICIPANT');
      load();
    } catch (err) {
      toast('error', err instanceof ApiRequestError ? err.message : 'Davet gönderilemedi.');
    }
  }

  async function removeMember(member: MemberItem) {
    const ok = await confirm({
      title: 'Üyeyi çıkar',
      message: `${member.firstName} ${member.lastName} (${member.email}) üniversiteden çıkarılacak. Devam edilsin mi?`,
      confirmLabel: 'Çıkar',
      danger: true,
    });
    if (!ok) return;
    try {
      await api(`/members/${member.userId}`, { method: 'DELETE' });
      toast('success', 'Üye çıkarıldı.');
      load();
    } catch (err) {
      toast('error', err instanceof ApiRequestError ? err.message : 'İşlem başarısız.');
    }
  }

  async function changeRole(member: MemberItem, newRole: 'EDITOR' | 'MEMBER' | 'PARTICIPANT') {
    try {
      await api(`/members/${member.userId}/role`, { method: 'PATCH', body: { role: newRole } });
      toast('success', 'Rol güncellendi.');
      load();
    } catch (err) {
      toast('error', err instanceof ApiRequestError ? err.message : 'Rol değiştirilemedi.');
    }
  }

  async function changeEmail(e: FormEvent) {
    e.preventDefault();
    if (!emailEdit) return;
    try {
      await api(`/members/${emailEdit.userId}/email`, {
        method: 'PATCH',
        body: { email: newEmail },
      });
      toast('success', 'E-posta güncellendi.');
      setEmailEdit(null);
      load();
    } catch (err) {
      toast('error', err instanceof ApiRequestError ? err.message : 'E-posta değiştirilemedi.');
    }
  }

  if (loading) {
    return <div className="mt-4 h-40 animate-pulse rounded-lg bg-surface-2" />;
  }

  return (
    <div className="mt-4">
      <div className="flex items-center justify-between">
        <p className="text-xs text-text-muted">{members.length} üye</p>
        <button type="button" className="btn-primary !w-auto !py-2 text-xs" onClick={() => setInviteOpen(true)}>
          ＋ Üye Davet Et
        </button>
      </div>

      <div className="mt-3 overflow-x-auto rounded-xl border border-border">
        <table className="w-full min-w-[640px] text-sm">
          <thead>
            <tr className="border-b border-border bg-surface-2 text-left text-xs text-text-muted">
              <th className="px-4 py-3 font-medium">Üye</th>
              <th className="px-4 py-3 font-medium">E-posta</th>
              <th className="px-4 py-3 font-medium">Rol</th>
              <th className="px-4 py-3 text-right font-medium">İşlemler</th>
            </tr>
          </thead>
          <tbody>
            {members.map((m) => (
              <tr key={m.userId} className="border-b border-border last:border-0">
                <td className="px-4 py-3">
                  <div className="flex items-center gap-2.5">
                    {m.photoUrl ? (
                      <img src={m.photoUrl} alt="" className="h-7 w-7 rounded-full object-cover" />
                    ) : (
                      <div className="flex h-7 w-7 items-center justify-center rounded-full bg-surface-2 text-[10px] font-semibold text-text-muted">
                        {m.firstName[0]}
                        {m.lastName[0]}
                      </div>
                    )}
                    <span className="font-medium">
                      {m.firstName} {m.lastName}
                      {m.userId === user?.id ? (
                        <span className="ml-1.5 text-[10px] text-text-muted">(siz)</span>
                      ) : null}
                    </span>
                  </div>
                </td>
                <td className="px-4 py-3 text-text-muted">{m.email}</td>
                <td className="px-4 py-3">
                  {isAdmin && m.role !== 'ADMIN' && m.userId !== user?.id ? (
                    <select
                      className="rounded-md border border-border bg-surface px-2 py-1 text-xs"
                      value={m.role}
                      onChange={(e) =>
                        changeRole(m, e.target.value as 'EDITOR' | 'MEMBER' | 'PARTICIPANT')
                      }
                    >
                      <option value="EDITOR">Editör</option>
                      <option value="MEMBER">Üye</option>
                      <option value="PARTICIPANT">Katılımcı</option>
                    </select>
                  ) : (
                    <span className="rounded-full bg-primary-soft px-2.5 py-1 text-xs font-semibold text-primary">
                      {ROLE_LABELS_TR[m.role]}
                    </span>
                  )}
                </td>
                <td className="px-4 py-3 text-right">
                  <div className="inline-flex gap-1.5">
                    {isAdmin ? (
                      <button
                        type="button"
                        className="rounded-md border border-border px-2 py-1 text-[11px] text-text-muted transition hover:bg-surface-2"
                        onClick={() => {
                          setEmailEdit(m);
                          setNewEmail(m.email);
                        }}
                      >
                        E-posta
                      </button>
                    ) : null}
                    {m.role !== 'ADMIN' && m.userId !== user?.id ? (
                      <button
                        type="button"
                        className="rounded-md border border-border px-2 py-1 text-[11px] text-danger transition hover:bg-danger hover:text-white"
                        onClick={() => removeMember(m)}
                      >
                        Çıkar
                      </button>
                    ) : null}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <Modal open={inviteOpen} onClose={() => setInviteOpen(false)} title="Üye Davet Et">
        <form onSubmit={invite} className="space-y-4">
          <div>
            <label className="mb-1.5 block text-xs font-medium">E-posta</label>
            <input
              type="email"
              className="field"
              value={inviteEmail}
              onChange={(e) => setInviteEmail(e.target.value)}
              placeholder="kisi@universite.edu.tr"
              required
            />
          </div>
          <div>
            <label className="mb-1.5 block text-xs font-medium">Rol</label>
            <select
              className="field"
              value={inviteRole}
              onChange={(e) =>
                setInviteRole(e.target.value as 'PARTICIPANT' | 'MEMBER' | 'EDITOR')
              }
            >
              <option value="PARTICIPANT">Katılımcı — veri göremez, sohbet/aramaya katılır</option>
              <option value="MEMBER">Üye — panoları ve karşılaştırmayı görüntüler</option>
              {isAdmin ? (
                <option value="EDITOR">Editör — veri yönetir, şablon kurar</option>
              ) : null}
            </select>
          </div>
          <p className="text-xs leading-relaxed text-text-muted">
            E-posta kayıtlı bir hesaba aitse kullanıcı doğrudan üniversiteye bağlanır ve
            e-postayla bilgilendirilir; değilse davet bağlantısı gönderilir.
          </p>
          <button type="submit" className="btn-primary">
            Davet Gönder
          </button>
        </form>
      </Modal>

      <Modal open={emailEdit !== null} onClose={() => setEmailEdit(null)} title="E-posta Değiştir">
        <form onSubmit={changeEmail} className="space-y-4">
          <p className="text-xs text-text-muted">
            {emailEdit?.firstName} {emailEdit?.lastName} kullanıcısının e-posta adresi
            değiştirilecek.
          </p>
          <input
            type="email"
            className="field"
            value={newEmail}
            onChange={(e) => setNewEmail(e.target.value)}
            required
          />
          <button type="submit" className="btn-primary">
            Güncelle
          </button>
        </form>
      </Modal>
    </div>
  );
}
