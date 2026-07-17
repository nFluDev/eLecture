import { useState } from 'react';
import { Navigate } from 'react-router';
import { useUniversity } from '../../lib/university';
import { DatabaseTab } from './DatabaseTab';
import { ImportTab } from './ImportTab';
import { MembersTab } from './MembersTab';
import { InvitationsTab, JoinRequestsTab } from './RequestsTab';
import { TemplatesTab } from './TemplatesTab';

const TABS = [
  { key: 'members', label: 'Üyeler' },
  { key: 'invitations', label: 'Davetler' },
  { key: 'requests', label: 'Katılım İstekleri' },
  { key: 'database', label: 'Veritabanı' },
  { key: 'import', label: 'Veri İçe Aktarma' },
  { key: 'templates', label: 'Şablonlar' },
] as const;

type TabKey = (typeof TABS)[number]['key'];

export function ManagementPage() {
  const { canSeeData, active } = useUniversity();
  const [tab, setTab] = useState<TabKey>('members');

  // Katılımcılar hiçbir üniversite verisi göremez (project.md §4).
  if (!canSeeData) return <Navigate to="/" replace />;

  return (
    <div className="mx-auto max-w-5xl px-4 py-8 sm:px-6">
      <h1 className="text-xl font-semibold tracking-tight">Üniversite Yönetimi</h1>
      <p className="mt-1 truncate text-sm text-text-muted">{active?.universityName}</p>

      <div className="mt-6 flex gap-1 overflow-x-auto border-b border-border">
        {TABS.map((t) => (
          <button
            key={t.key}
            type="button"
            onClick={() => setTab(t.key)}
            className={`whitespace-nowrap border-b-2 px-4 py-2.5 text-sm transition ${
              tab === t.key
                ? 'border-primary font-semibold text-primary'
                : 'border-transparent text-text-muted hover:text-text'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {tab === 'members' ? <MembersTab /> : null}
      {tab === 'invitations' ? <InvitationsTab /> : null}
      {tab === 'requests' ? <JoinRequestsTab /> : null}
      {tab === 'database' ? <DatabaseTab /> : null}
      {tab === 'import' ? <ImportTab /> : null}
      {tab === 'templates' ? <TemplatesTab /> : null}
    </div>
  );
}
