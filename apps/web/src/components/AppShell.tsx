import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import type { NotificationItem } from '@akademiq/shared';
import { AnimatePresence, motion } from 'framer-motion';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, NavLink, useLocation, useNavigate, useOutlet } from 'react-router';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { useCall } from '../lib/call';
import { useDashboard } from '../lib/dashboard';
import { useTheme } from '../lib/theme';
import { useUniversity } from '../lib/university';
import {
  BellIcon,
  ChevronsLeftIcon,
  ChevronsRightIcon,
  LogoutIcon,
  MoonIcon,
  SunIcon,
} from './ui/icons';

interface NavItem {
  to: string;
  label: string;
  icon: string;
  /** none: herkes; view: üye+; manage: editör+ (katılımcı veri GÖREMEZ, §4). */
  access: 'none' | 'view' | 'manage';
}

const NAV_ITEMS: NavItem[] = [
  { to: '/', label: 'Ana Sayfa', icon: '⌂', access: 'none' },
  { to: '/karsilastirma', label: 'Karşılaştırma', icon: '⇄', access: 'view' },
  { to: '/yonetim', label: 'Yönetim', icon: '⚙', access: 'manage' },
  { to: '/kidr', label: 'KİDR Editörü', icon: '✎', access: 'view' },
  { to: '/kayitlar', label: 'Kayıtlar', icon: '▣', access: 'none' },
];

const SIDEBAR_KEY = 'akademiq-sidebar';
const MIN_W = 200;
const MAX_W = 380;
const COLLAPSED_W = 64;

function UniversitySwitcher({ collapsed }: { collapsed: boolean }) {
  const { memberships, active, locked, switchTo } = useUniversity();

  if (!active) {
    if (collapsed) return null;
    return (
      <div className="rounded-lg border border-border bg-surface-2 px-3 py-2.5 text-xs text-text-muted">
        Üniversite bağlantısı bekleniyor
      </div>
    );
  }

  const trigger = collapsed ? (
    <button
      type="button"
      className="mx-auto flex h-9 w-9 items-center justify-center rounded-lg border border-border bg-surface-2 text-xs font-bold transition hover:border-primary/60"
      title={active.universityName}
    >
      {active.universityName[0]}
    </button>
  ) : (
    <button
      type="button"
      className="flex w-full items-center justify-between gap-2 rounded-lg border border-border bg-surface-2 px-3 py-2.5 text-left text-xs font-medium transition hover:border-primary/50"
      title={active.universityName}
    >
      <span className="truncate">{active.universityName}</span>
      <span className="shrink-0 text-text-muted">▾</span>
    </button>
  );

  if (locked) {
    return collapsed ? (
      <div
        className="mx-auto flex h-9 w-9 items-center justify-center rounded-lg border border-border bg-surface-2 text-xs font-bold"
        title={active.universityName}
      >
        {active.universityName[0]}
      </div>
    ) : (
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
      <DropdownMenu.Trigger asChild>{trigger}</DropdownMenu.Trigger>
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
function TemplateCategoryNav({
  onNavigate,
  collapsed,
}: {
  onNavigate?: () => void;
  collapsed?: boolean;
}) {
  const { canViewData } = useUniversity();
  const { template } = useDashboard();
  if (!canViewData || !template) return null;
  const custom = template.categories.filter((c) => c.kind === 'CUSTOM');
  if (custom.length === 0) return null;
  return (
    <>
      {!collapsed ? (
        <div className="px-3 pb-1 pt-4 text-[10px] font-semibold uppercase tracking-wide text-text-muted">
          Veri Sayfaları
        </div>
      ) : (
        <div className="mx-3 my-2 border-t border-border" />
      )}
      {custom.map((c) => (
        <NavLink
          key={c.id}
          to={`/kategori/${c.id}`}
          onClick={onNavigate}
          title={c.name}
          className={({ isActive }) =>
            `flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm transition ${
              collapsed ? 'justify-center' : ''
            } ${
              isActive
                ? 'bg-primary-soft font-semibold text-primary'
                : 'text-text-muted hover:bg-surface-2 hover:text-text'
            }`
          }
        >
          <span className="w-4 text-center">▦</span>
          {!collapsed ? <span className="truncate">{c.name}</span> : null}
        </NavLink>
      ))}
    </>
  );
}

/** Sağ tıkla açılan bildirim baloncuğu — kategorilerin üzerinde yüzer. */
function NotificationBubble({
  open,
  onClose,
  onUnreadChange,
}: {
  open: boolean;
  onClose: () => void;
  onUnreadChange: (n: number) => void;
}) {
  const [items, setItems] = useState<NotificationItem[]>([]);
  const { joinCall } = useCall();
  const navigate = useNavigate();

  useEffect(() => {
    if (!open) return;
    api<{ items: NotificationItem[]; unread: number }>('/notifications')
      .then((r) => {
        setItems(r.items.slice(0, 8));
        onUnreadChange(r.unread);
      })
      .catch(() => undefined);
  }, [open, onUnreadChange]);

  async function markRead(n: NotificationItem) {
    if (!n.readAt) {
      await api(`/notifications/${n.id}/read`, { method: 'POST' }).catch(() => undefined);
      setItems((prev) =>
        prev.map((x) => (x.id === n.id ? { ...x, readAt: new Date().toISOString() } : x)),
      );
      onUnreadChange(Math.max(0, items.filter((x) => !x.readAt).length - 1));
    }
  }

  /** Arama bildirimi hâlâ tazeyse (10 dk) katılma teklif et. */
  function callRoom(n: NotificationItem): string | null {
    if (n.type !== 'CALL_INCOMING') return null;
    const room = (n.data as { room?: string } | null)?.room;
    if (!room) return null;
    const ageMs = Date.now() - new Date(n.createdAt).getTime();
    return ageMs < 10 * 60 * 1000 ? room : null;
  }

  return (
    <AnimatePresence>
      {open ? (
        <>
          <div className="fixed inset-0 z-40" onClick={onClose} onContextMenu={(e) => { e.preventDefault(); onClose(); }} />
          <motion.div
            initial={{ opacity: 0, y: 8, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 6, scale: 0.97 }}
            transition={{ duration: 0.14 }}
            className="absolute bottom-full left-2 right-2 z-50 mb-2 max-h-80 overflow-y-auto rounded-xl border border-border bg-surface p-2 shadow-2xl"
          >
            <div className="flex items-center justify-between px-2 pb-1.5">
              <span className="text-xs font-semibold">Bildirimler</span>
              <button
                type="button"
                className="text-[10px] text-primary hover:underline"
                onClick={() => {
                  onClose();
                  navigate('/bildirimler');
                }}
              >
                Tümünü gör
              </button>
            </div>
            {items.length === 0 ? (
              <p className="px-2 py-3 text-xs text-text-muted">Bildirim yok.</p>
            ) : (
              <ul className="space-y-1">
                {items.map((n) => {
                  const room = callRoom(n);
                  return (
                    <li key={n.id}>
                      <button
                        type="button"
                        onClick={() => markRead(n)}
                        className={`w-full rounded-lg px-2.5 py-2 text-left transition hover:bg-surface-2 ${
                          n.readAt ? 'opacity-60' : ''
                        }`}
                      >
                        <div className="flex items-start gap-2">
                          {!n.readAt ? (
                            <span className="mt-1 h-1.5 w-1.5 shrink-0 rounded-full bg-primary" />
                          ) : (
                            <span className="mt-1 h-1.5 w-1.5 shrink-0" />
                          )}
                          <div className="min-w-0 flex-1">
                            <div className="truncate text-[11px] font-medium">{n.title}</div>
                            {n.body ? (
                              <div className="truncate text-[10px] text-text-muted">{n.body}</div>
                            ) : null}
                          </div>
                        </div>
                        {room ? (
                          <div className="mt-1.5 flex gap-1.5 pl-3.5">
                            <span
                              className="rounded-md bg-primary px-2 py-1 text-[10px] font-semibold text-white transition hover:bg-primary-hover"
                              onClick={(e) => {
                                e.stopPropagation();
                                markRead(n);
                                onClose();
                                joinCall(room);
                              }}
                            >
                              Katıl
                            </span>
                            <span
                              className="rounded-md border border-border px-2 py-1 text-[10px] text-text-muted transition hover:bg-surface-2"
                              onClick={(e) => {
                                e.stopPropagation();
                                markRead(n);
                              }}
                            >
                              Reddet
                            </span>
                          </div>
                        ) : null}
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </motion.div>
        </>
      ) : null}
    </AnimatePresence>
  );
}

function SidebarContent({
  onNavigate,
  collapsed = false,
}: {
  onNavigate?: () => void;
  collapsed?: boolean;
}) {
  const { user, logout } = useAuth();
  const { canSeeData, canViewData } = useUniversity();
  const { dark, toggle } = useTheme();
  const navigate = useNavigate();
  const [unread, setUnread] = useState(0);
  const [bubbleOpen, setBubbleOpen] = useState(false);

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

  const visibleNav = NAV_ITEMS.filter(
    (item) =>
      item.access === 'none' ||
      (item.access === 'view' && canViewData) ||
      (item.access === 'manage' && canSeeData),
  );

  return (
    <div className="flex h-full flex-col">
      <div className={`flex items-center gap-2.5 pb-4 pt-5 ${collapsed ? 'justify-center px-2' : 'px-4'}`}>
        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-primary text-sm font-bold text-white">
          A
        </div>
        {!collapsed ? (
          <div className="min-w-0">
            <div className="text-sm font-semibold tracking-tight">AkademiQ</div>
            <div className="truncate text-[10px] text-text-muted">Kalite Yönetim Platformu</div>
          </div>
        ) : null}
      </div>

      <div className={collapsed ? 'px-2 pb-3' : 'px-3 pb-3'}>
        <UniversitySwitcher collapsed={collapsed} />
      </div>

      <nav className={`flex-1 space-y-0.5 overflow-y-auto ${collapsed ? 'px-2' : 'px-3'}`}>
        {visibleNav.map((item) => (
          <NavLink
            key={item.to}
            to={item.to}
            end={item.to === '/'}
            onClick={onNavigate}
            title={item.label}
            className={({ isActive }) =>
              `flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm transition ${
                collapsed ? 'justify-center' : ''
              } ${
                isActive
                  ? 'bg-primary-soft font-semibold text-primary'
                  : 'text-text-muted hover:bg-surface-2 hover:text-text'
              }`
            }
          >
            <span className="w-4 text-center">{item.icon}</span>
            {!collapsed ? item.label : null}
          </NavLink>
        ))}
        <TemplateCategoryNav onNavigate={onNavigate} collapsed={collapsed} />
      </nav>

      {/* Profil alanı: foto + ad + bildirim + çıkış (project.md §10).
          Bildirim: sol tık sayfayı açar, SAĞ TIK baloncuğu açar. */}
      <div className={`relative border-t border-border ${collapsed ? 'p-2' : 'p-3'}`}>
        <NotificationBubble
          open={bubbleOpen}
          onClose={() => setBubbleOpen(false)}
          onUnreadChange={setUnread}
        />
        <div className={`flex items-center ${collapsed ? 'flex-col gap-1.5' : 'gap-2'}`}>
          <Link
            to="/profil"
            onClick={onNavigate}
            title="Profil"
            className={`flex min-w-0 items-center gap-2.5 rounded-lg transition hover:bg-surface-2 ${
              collapsed ? 'p-1.5' : 'flex-1 px-2 py-2'
            }`}
          >
            {user?.photoUrl ? (
              <img src={user.photoUrl} alt="" className="h-8 w-8 shrink-0 rounded-full object-cover" />
            ) : (
              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-surface-2 text-xs font-semibold text-text-muted">
                {user?.firstName?.[0]}
                {user?.lastName?.[0]}
              </div>
            )}
            {!collapsed ? (
              <div className="min-w-0">
                <div className="truncate text-xs font-medium">
                  {user?.firstName} {user?.lastName}
                </div>
                <div className="truncate text-[10px] text-text-muted">{user?.email}</div>
              </div>
            ) : null}
          </Link>
          <button
            type="button"
            onClick={() => {
              onNavigate?.();
              navigate('/bildirimler');
            }}
            onContextMenu={(e) => {
              e.preventDefault();
              setBubbleOpen((o) => !o);
            }}
            className="relative rounded-lg p-2 text-text-muted transition hover:bg-surface-2 hover:text-text"
            aria-label="Bildirimler (sağ tık: hızlı görünüm)"
            title="Bildirimler — sağ tık: hızlı görünüm"
          >
            <BellIcon size={16} />
            {unread > 0 ? (
              <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-danger px-1 text-[9px] font-bold text-white">
                {unread > 99 ? '99+' : unread}
              </span>
            ) : null}
          </button>
          <button
            type="button"
            onClick={onLogout}
            className="rounded-lg p-2 text-text-muted transition hover:bg-surface-2 hover:text-danger"
            aria-label="Çıkış yap"
            title="Çıkış yap"
          >
            <LogoutIcon size={16} />
          </button>
        </div>
        <button
          type="button"
          onClick={toggle}
          title={dark ? 'Açık tema' : 'Koyu tema'}
          className={`mt-2 flex items-center justify-center gap-2 rounded-lg border border-border text-[11px] text-text-muted transition hover:bg-surface-2 ${
            collapsed ? 'mx-auto h-8 w-8' : 'w-full px-3 py-1.5'
          }`}
        >
          {dark ? <SunIcon size={13} /> : <MoonIcon size={13} />}
          {!collapsed ? (dark ? 'Açık tema' : 'Koyu tema') : null}
        </button>
      </div>
    </div>
  );
}

export function AppShell() {
  const [mobileOpen, setMobileOpen] = useState(false);
  const location = useLocation();

  // Masaüstü sidebar: sağ kenar tutamacı — TIKLA collapse/expand, SÜRÜKLE resize.
  const [sidebar, setSidebar] = useState<{ w: number; c: boolean }>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(SIDEBAR_KEY) ?? '');
      return { w: Math.min(MAX_W, Math.max(MIN_W, saved.w ?? 256)), c: Boolean(saved.c) };
    } catch {
      return { w: 256, c: false };
    }
  });

  useEffect(() => {
    localStorage.setItem(SIDEBAR_KEY, JSON.stringify(sidebar));
  }, [sidebar]);

  const dragMoved = useRef(false);

  const onHandleDown = useCallback(
    (e: React.PointerEvent) => {
      e.preventDefault();
      dragMoved.current = false;
      const startX = e.clientX;
      const startW = sidebar.c ? COLLAPSED_W : sidebar.w;
      function onMove(ev: PointerEvent) {
        const delta = ev.clientX - startX;
        if (Math.abs(delta) > 4) dragMoved.current = true;
        const next = startW + delta;
        if (next < (MIN_W + COLLAPSED_W) / 2) {
          // Tam sıkıştırılınca collapsed olur.
          setSidebar((s) => ({ ...s, c: true }));
        } else {
          setSidebar({ w: Math.min(MAX_W, Math.max(MIN_W, next)), c: false });
        }
      }
      function onUp() {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        if (!dragMoved.current) {
          // Sürükleme yoksa: tıklama = collapse/expand.
          setSidebar((s) => ({ ...s, c: !s.c }));
        }
      }
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
    },
    [sidebar],
  );

  const effectiveWidth = sidebar.c ? COLLAPSED_W : sidebar.w;

  return (
    <div className="flex min-h-full">
      {/* Masaüstü sidebar — collapse/resize/expand */}
      <aside
        className="relative hidden shrink-0 border-r border-border bg-surface transition-[width] duration-150 lg:block"
        style={{ width: effectiveWidth }}
      >
        {/* Sticky sarmalayıcı ekran yüksekliğindedir; tutamaç BUNUN içindedir,
            böylece düğme sayfa kaydırmasından bağımsız olarak her zaman
            görünür alanın (sol panelin) tam ortasında durur. */}
        <div className="sticky top-0 h-screen">
          <div className="h-full overflow-hidden">
            <SidebarContent collapsed={sidebar.c} />
          </div>
          {/* Kenar tutamacı: tıkla → collapse/expand, sürükle → resize.
              Buton her zaman görünür; hover yalnızca tıklanabilirliği vurgular. */}
          <div
            className="group absolute inset-y-0 -right-1.5 z-40 hidden w-3 cursor-ew-resize lg:block"
            onPointerDown={onHandleDown}
            title={sidebar.c ? 'Genişlet (tıkla) / sürükle' : 'Daralt (tıkla) / sürükle'}
          >
            <div className="absolute left-1/2 top-1/2 flex h-10 w-4 -translate-x-1/2 -translate-y-1/2 cursor-pointer items-center justify-center rounded-full border border-border bg-surface text-text-muted shadow transition group-hover:border-primary/60 group-hover:text-primary group-hover:shadow-md">
              {sidebar.c ? <ChevronsRightIcon size={11} /> : <ChevronsLeftIcon size={11} />}
            </div>
          </div>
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
              transition={{ type: 'tween', duration: 0.2 }}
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
            transition={{ duration: 0.14, ease: 'easeOut' }}
            className="min-h-full"
          >
            <FrozenOutlet key={location.pathname} />
          </motion.div>
        </AnimatePresence>
      </main>
    </div>
  );
}
