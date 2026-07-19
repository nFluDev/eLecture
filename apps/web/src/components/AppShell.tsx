import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import { AnimatePresence, motion } from 'framer-motion';
import { useEffect, useState } from 'react';
import { Link, NavLink, useLocation, useNavigate, useOutlet } from 'react-router';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { useDashboard } from '../lib/dashboard';
import { useTheme } from '../lib/theme';
import { useUniversity } from '../lib/university';

interface NavItem {
  to: string;
  label: string;
  icon: string;
  editorOnly?: boolean;
}

const NAV_ITEMS: NavItem[] = [
  { to: '/', label: 'Ana Sayfa', icon: '⌂' },
  { to: '/karsilastirma', label: 'Karşılaştırma', icon: '⇄' },
  { to: '/yonetim', label: 'Yönetim', icon: '⚙', editorOnly: true },
  { to: '/kidr', label: 'KİDR Editörü', icon: '✎' },
  { to: '/kayitlar', label: 'Kayıtlar', icon: '▣' },
];

function UniversitySwitcher() {
  const { memberships, active, locked, switchTo } = useUniversity();

  if (!active) {
    return (
      <div className="rounded-lg border border-border bg-surface-2 px-3 py-2.5 text-xs text-text-muted">
        Üniversite bağlantısı bekleniyor
      </div>
    );
  }

  if (locked) {
    return (
      <div
        className="truncate rounded-lg border border-border bg-surface-2 px-3 py-2.5 text-xs font-medium"
        title={active.universityName}
      >
        {active.universityName}
      </div>
    );
  }

  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild>
        <button
          type="button"
          className="flex w-full items-center justify-between gap-2 rounded-lg border border-border bg-surface-2 px-3 py-2.5 text-left text-xs font-medium transition hover:border-primary/50"
          title={active.universityName}
        >
          <span className="truncate">{active.universityName}</span>
          <span className="shrink-0 text-text-muted">▾</span>
        </button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          className="z-50 max-h-72 w-64 overflow-y-auto rounded-lg border border-border bg-surface p-1 shadow-xl"
          sideOffset={6}
          align="start"
        >
          {memberships.map((m) => (
            <DropdownMenu.Item
              key={m.universityId}
              className={`cursor-pointer rounded-md px-3 py-2 text-xs outline-none transition data-highlighted:bg-surface-2 ${
                m.universityId === active.universityId ? 'font-semibold text-primary' : ''
              }`}
              onSelect={() => switchTo(m.universityId)}
            >
              {m.universityName}
            </DropdownMenu.Item>
          ))}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

/**
 * Freezes the outlet of the moment it mounted. Without this, the EXITING page
 * re-renders with the NEW route's content during the transition, which made
 * every navigation look like the page loaded/animated twice.
 */
function FrozenOutlet() {
  const outlet = useOutlet();
  const [frozen] = useState(outlet);
  return <>{frozen}</>;
}

/** Published template's custom categories become data pages in the nav (§11). */
function TemplateCategoryNav({ onNavigate }: { onNavigate?: () => void }) {
  const { canSeeData } = useUniversity();
  const { template } = useDashboard();
  if (!canSeeData || !template) return null;
  const custom = template.categories.filter((c) => c.kind === 'CUSTOM');
  if (custom.length === 0) return null;
  return (
    <>
      <div className="px-3 pb-1 pt-4 text-[10px] font-semibold uppercase tracking-wide text-text-muted">
        Veri Sayfaları
      </div>
      {custom.map((c) => (
        <NavLink
          key={c.id}
          to={`/kategori/${c.id}`}
          onClick={onNavigate}
          className={({ isActive }) =>
            `flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm transition ${
              isActive
                ? 'bg-primary-soft font-semibold text-primary'
                : 'text-text-muted hover:bg-surface-2 hover:text-text'
            }`
          }
        >
          <span className="w-4 text-center">▦</span>
          <span className="truncate">{c.name}</span>
        </NavLink>
      ))}
    </>
  );
}

function SidebarContent({ onNavigate }: { onNavigate?: () => void }) {
  const { user, logout } = useAuth();
  const { canSeeData } = useUniversity();
  const { dark, toggle } = useTheme();
  const navigate = useNavigate();
  const [unread, setUnread] = useState(0);

  useEffect(() => {
    let cancelled = false;
    const load = () =>
      api<{ unread: number }>('/notifications/unread-count')
        .then((r) => !cancelled && setUnread(r.unread))
        .catch(() => undefined);
    load();
    const interval = setInterval(load, 30000);
    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, []);

  async function onLogout() {
    await logout();
    navigate('/giris');
  }

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center gap-2.5 px-4 pb-4 pt-5">
        <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-primary text-sm font-bold text-white">
          A
        </div>
        <div className="min-w-0">
          <div className="text-sm font-semibold tracking-tight">AkademiQ</div>
          <div className="truncate text-[10px] text-text-muted">Kalite Yönetim Platformu</div>
        </div>
      </div>

      <div className="px-3 pb-3">
        <UniversitySwitcher />
      </div>

      <nav className="flex-1 space-y-0.5 overflow-y-auto px-3">
        {NAV_ITEMS.filter((item) => !item.editorOnly || canSeeData).map((item) => (
          <NavLink
            key={item.to}
            to={item.to}
            end={item.to === '/'}
            onClick={onNavigate}
            className={({ isActive }) =>
              `flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm transition ${
                isActive
                  ? 'bg-primary-soft font-semibold text-primary'
                  : 'text-text-muted hover:bg-surface-2 hover:text-text'
              }`
            }
          >
            <span className="w-4 text-center">{item.icon}</span>
            {item.label}
          </NavLink>
        ))}
        <TemplateCategoryNav onNavigate={onNavigate} />
      </nav>

      {/* Profil alanı: foto + ad + bildirim + çıkış (project.md §10) */}
      <div className="border-t border-border p-3">
        <div className="flex items-center gap-2">
          <Link
            to="/profil"
            onClick={onNavigate}
            className="flex min-w-0 flex-1 items-center gap-2.5 rounded-lg px-2 py-2 transition hover:bg-surface-2"
          >
            {user?.photoUrl ? (
              <img
                src={user.photoUrl}
                alt=""
                className="h-8 w-8 shrink-0 rounded-full object-cover"
              />
            ) : (
              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-surface-2 text-xs font-semibold text-text-muted">
                {user?.firstName?.[0]}
                {user?.lastName?.[0]}
              </div>
            )}
            <div className="min-w-0">
              <div className="truncate text-xs font-medium">
                {user?.firstName} {user?.lastName}
              </div>
              <div className="truncate text-[10px] text-text-muted">{user?.email}</div>
            </div>
          </Link>
          <Link
            to="/bildirimler"
            onClick={onNavigate}
            className="relative rounded-lg p-2 text-text-muted transition hover:bg-surface-2 hover:text-text"
            aria-label="Bildirimler"
          >
            🔔
            {unread > 0 ? (
              <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-danger px-1 text-[9px] font-bold text-white">
                {unread > 99 ? '99+' : unread}
              </span>
            ) : null}
          </Link>
          <button
            type="button"
            onClick={onLogout}
            className="rounded-lg p-2 text-text-muted transition hover:bg-surface-2 hover:text-danger"
            aria-label="Çıkış yap"
            title="Çıkış yap"
          >
            ⎋
          </button>
        </div>
        <button
          type="button"
          onClick={toggle}
          className="mt-2 w-full rounded-lg border border-border px-3 py-1.5 text-[11px] text-text-muted transition hover:bg-surface-2"
        >
          {dark ? '☀︎ Açık tema' : '☾ Koyu tema'}
        </button>
      </div>
    </div>
  );
}

export function AppShell() {
  const [mobileOpen, setMobileOpen] = useState(false);
  const location = useLocation();

  return (
    <div className="flex min-h-full">
      {/* Masaüstü sidebar */}
      <aside className="hidden w-64 shrink-0 border-r border-border bg-surface lg:block">
        <div className="sticky top-0 h-screen">
          <SidebarContent />
        </div>
      </aside>

      {/* Mobil üst çubuk + çekmece */}
      <div className="fixed inset-x-0 top-0 z-30 flex items-center justify-between border-b border-border bg-surface px-4 py-3 lg:hidden">
        <div className="flex items-center gap-2">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-primary text-xs font-bold text-white">
            A
          </div>
          <span className="text-sm font-semibold">AkademiQ</span>
        </div>
        <button
          type="button"
          className="rounded-lg border border-border px-3 py-1.5 text-sm"
          onClick={() => setMobileOpen(true)}
          aria-label="Menüyü aç"
        >
          ☰
        </button>
      </div>
      <AnimatePresence>
        {mobileOpen ? (
          <>
            <motion.div
              className="fixed inset-0 z-40 bg-black/45 lg:hidden"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setMobileOpen(false)}
            />
            <motion.aside
              className="fixed inset-y-0 left-0 z-50 w-72 bg-surface shadow-2xl lg:hidden"
              initial={{ x: '-100%' }}
              animate={{ x: 0 }}
              exit={{ x: '-100%' }}
              transition={{ type: 'tween', duration: 0.22 }}
            >
              <SidebarContent onNavigate={() => setMobileOpen(false)} />
            </motion.aside>
          </>
        ) : null}
      </AnimatePresence>

      {/* İçerik — yumuşak sayfa geçişleri (project.md §14) */}
      <main className="min-w-0 flex-1 pt-14 lg:pt-0">
        <AnimatePresence mode="wait" initial={false}>
          <motion.div
            key={location.pathname}
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            transition={{ duration: 0.18, ease: 'easeOut' }}
            className="min-h-full"
          >
            <FrozenOutlet key={location.pathname} />
          </motion.div>
        </AnimatePresence>
      </main>
    </div>
  );
}
