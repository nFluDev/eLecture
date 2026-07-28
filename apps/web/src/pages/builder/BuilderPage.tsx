import {
  type CardLayout,
  type CardType,
  type DashboardCardItem,
  type DashboardCategoryItem,
  type DashboardTemplateItem,
} from '@akademiq/shared';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, Navigate, useParams } from 'react-router';
import { ApiRequestError, api } from '../../lib/api';
import { useDashboard } from '../../lib/dashboard';
import { useToast } from '../../lib/toast';
import { useUniversity } from '../../lib/university';
import { CardGrid } from '../../components/cards/CardGrid';
import { Modal, useConfirm } from '../../components/ui/Modal';
import { BuilderGrid } from './BuilderGrid';
import { CARD_TYPE_LABELS, CardConfigModal } from './CardConfigModal';

const HOME_TYPES: CardType[] = ['HOME_WELCOME', 'HOME_HIGHLIGHT', 'KPI', 'CHART', 'TABLE'];
const COMPARE_TYPES: CardType[] = ['COMPARE_KPI', 'COMPARE_DELTA', 'COMPARE_TREND'];
const CUSTOM_TYPES: CardType[] = ['KPI', 'CHART', 'TABLE'];

function typesFor(category: DashboardCategoryItem): CardType[] {
  if (category.kind === 'HOME') return HOME_TYPES;
  if (category.kind === 'COMPARE') return COMPARE_TYPES;
  return CUSTOM_TYPES;
}

export function BuilderPage() {
  const { templateId } = useParams<{ templateId: string }>();
  const { canSeeData } = useUniversity();
  const { toast } = useToast();
  const confirm = useConfirm();
  const { reload: reloadDashboard } = useDashboard();

  const [template, setTemplate] = useState<DashboardTemplateItem | null>(null);
  const [activeCategoryId, setActiveCategoryId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [typePicker, setTypePicker] = useState(false);
  const [configFor, setConfigFor] = useState<{ type: CardType; card: DashboardCardItem | null } | null>(null);
  const [renaming, setRenaming] = useState<DashboardCategoryItem | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [dragCatId, setDragCatId] = useState<string | null>(null);

  const load = useCallback(() => {
    if (!templateId) return;
    api<DashboardTemplateItem>(`/templates/${templateId}`)
      .then((t) => {
        setTemplate(t);
        setActiveCategoryId((prev) => prev ?? t.categories[0]?.id ?? null);
      })
      .catch((e) =>
        toast('error', e instanceof ApiRequestError ? e.message : 'Şablon yüklenemedi.'),
      )
      .finally(() => setLoading(false));
  }, [templateId, toast]);

  useEffect(load, [load]);

  const activeCategory = useMemo(
    () => template?.categories.find((c) => c.id === activeCategoryId) ?? null,
    [template, activeCategoryId],
  );

  // Varsayılan şablon sistem üretimidir: burada yalnızca önizlenir.
  const readOnly = template?.isDefault ?? false;

  if (!canSeeData) return <Navigate to="/" replace />;
  if (loading) {
    return (
      <div className="mx-auto max-w-6xl px-4 py-8 sm:px-6">
        <div className="h-96 animate-pulse rounded-xl bg-surface-2" />
      </div>
    );
  }
  if (!template) return <Navigate to="/yonetim" replace />;

  async function addCategory() {
    await api(`/templates/${template!.id}/categories`, {
      method: 'POST',
      body: { name: `Kategori ${template!.categories.length - 1}` },
    });
    load();
  }

  async function removeCategory(category: DashboardCategoryItem) {
    const ok = await confirm({
      title: 'Kategoriyi sil',
      message: `"${category.name}" kategorisi ve içindeki tüm kartlar silinecek.`,
      confirmLabel: 'Sil',
      danger: true,
    });
    if (!ok) return;
    try {
      await api(`/templates/categories/${category.id}`, { method: 'DELETE' });
      if (activeCategoryId === category.id) setActiveCategoryId(null);
      load();
    } catch (e) {
      toast('error', e instanceof ApiRequestError ? e.message : 'Silinemedi.');
    }
  }

  async function saveRename() {
    if (!renaming) return;
    try {
      await api(`/templates/categories/${renaming.id}`, {
        method: 'PATCH',
        body: { name: renameValue },
      });
      setRenaming(null);
      load();
    } catch (e) {
      toast('error', e instanceof ApiRequestError ? e.message : 'Ad değiştirilemedi.');
    }
  }

  async function reorderCategory(targetId: string) {
    if (!dragCatId || dragCatId === targetId || !template) return;
    const ids = template.categories.map((c) => c.id);
    const from = ids.indexOf(dragCatId);
    const to = ids.indexOf(targetId);
    ids.splice(from, 1);
    ids.splice(to, 0, dragCatId);
    setDragCatId(null);
    await api(`/templates/${template.id}/categories/reorder`, {
      method: 'POST',
      body: { orderedIds: ids },
    });
    load();
  }

  function onLayoutChange(cardId: string, layout: CardLayout) {
    // Optimistik: önce yerelde uygula (snap-back/lag olmasın), sonra kaydet.
    setTemplate((prev) =>
      prev
        ? {
            ...prev,
            categories: prev.categories.map((c) => ({
              ...c,
              cards: c.cards.map((card) =>
                card.id === cardId ? { ...card, layout } : card,
              ),
            })),
          }
        : prev,
    );
    api(`/templates/cards/${cardId}`, { method: 'PATCH', body: { layout } }).catch(() => {
      toast('error', 'Yerleşim kaydedilemedi; sayfa yenileniyor.');
      load();
    });
  }

  async function onDeleteCard(card: DashboardCardItem) {
    const ok = await confirm({
      title: 'Kartı sil',
      message: 'Bu kart şablondan kaldırılacak.',
      confirmLabel: 'Sil',
      danger: true,
    });
    if (!ok) return;
    await api(`/templates/cards/${card.id}`, { method: 'DELETE' });
    load();
  }

  async function publish() {
    const ok = await confirm({
      title: 'Şablonu yayınla',
      message: 'Bu şablon aktif pano olacak; önceki yayın otomatik kalkacak.',
      confirmLabel: 'Yayınla',
    });
    if (!ok) return;
    await api(`/templates/${template!.id}/publish`, { method: 'POST' });
    toast('success', 'Şablon yayınlandı.');
    load();
    reloadDashboard();
  }

  return (
    <div className="flex min-h-full flex-col">
      {/* Üst çubuk */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border bg-surface px-4 py-3 sm:px-6">
        <div className="flex min-w-0 items-center gap-3">
          <Link to="/yonetim" className="btn-ghost !px-3 !py-1.5 text-xs">
            ← Şablonlar
          </Link>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="truncate text-sm font-semibold">{template.name}</span>
              {readOnly ? (
                <span className="shrink-0 rounded-full bg-primary-soft px-2 py-0.5 text-[10px] font-semibold text-primary">
                  🔒 VARSAYILAN
                </span>
              ) : null}
            </div>
            <div className="text-[10px] text-text-muted">
              {template.isPublished ? `Yayında · v${template.publishedVersion}` : 'Taslak'}
              {readOnly ? ' · veritabanından otomatik üretilir, düzenlenemez' : ''}
            </div>
          </div>
        </div>
        <div className="flex gap-2">
          {!readOnly ? (
            <button
              type="button"
              className="btn-primary !w-auto !py-2 text-xs"
              onClick={() => setTypePicker(true)}
              disabled={!activeCategory}
            >
              ＋ Kart Ekle
            </button>
          ) : null}
          {!template.isPublished ? (
            <button type="button" className="btn-ghost !py-2 text-xs" onClick={publish}>
              Bunu Yayınla
            </button>
          ) : null}
        </div>
      </div>

      <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
        {/* Kategori paneli */}
        <div className="shrink-0 border-b border-border bg-surface p-3 lg:w-56 lg:border-b-0 lg:border-r">
          <div className="flex items-center justify-between px-1">
            <h2 className="text-xs font-semibold uppercase tracking-wide text-text-muted">
              Kategoriler
            </h2>
            {!readOnly ? (
              <button
                type="button"
                className="rounded-md px-2 py-1 text-xs text-primary transition hover:bg-primary-soft"
                onClick={addCategory}
              >
                ＋
              </button>
            ) : null}
          </div>
          <ul className="mt-2 flex gap-1 overflow-x-auto lg:flex-col lg:overflow-visible">
            {template.categories.map((c) => (
              <li
                key={c.id}
                draggable={!readOnly}
                onDragStart={() => setDragCatId(c.id)}
                onDragOver={(e) => e.preventDefault()}
                onDrop={() => reorderCategory(c.id)}
                className={`group flex shrink-0 cursor-pointer items-center justify-between gap-1 rounded-lg px-3 py-2 text-xs transition ${
                  c.id === activeCategoryId
                    ? 'bg-primary-soft font-semibold text-primary'
                    : 'text-text-muted hover:bg-surface-2'
                }`}
                onClick={() => setActiveCategoryId(c.id)}
              >
                <span className="flex items-center gap-1.5 truncate">
                  {c.kind !== 'CUSTOM' ? <span title="Kilitli kategori">🔒</span> : null}
                  {c.name}
                </span>
                {c.kind === 'CUSTOM' && !readOnly ? (
                  <span className="hidden shrink-0 gap-0.5 group-hover:flex">
                    <button
                      type="button"
                      className="rounded p-0.5 hover:bg-surface"
                      title="Adını değiştir"
                      onClick={(e) => {
                        e.stopPropagation();
                        setRenaming(c);
                        setRenameValue(c.name);
                      }}
                    >
                      ✎
                    </button>
                    <button
                      type="button"
                      className="rounded p-0.5 text-danger hover:bg-surface"
                      title="Sil"
                      onClick={(e) => {
                        e.stopPropagation();
                        removeCategory(c);
                      }}
                    >
                      ✕
                    </button>
                  </span>
                ) : null}
              </li>
            ))}
          </ul>
          <p className="mt-3 hidden px-1 text-[10px] leading-relaxed text-text-muted lg:block">
            {readOnly
              ? 'Bu şablon veritabanınızdan otomatik üretilir. İçeriği elle değiştirilemez; veri şeması değiştiğinde Şablonlar sekmesindeki "Varsayılanı Yenile" ile güncellenir.'
              : 'Sürükleyerek sıralayın. Ana Sayfa ve Karşılaştır kilitlidir: içerikleri düzenlenebilir, adları değiştirilemez ve silinemezler.'}
          </p>
        </div>

        {/* Grid tuvali — varsayılan şablonda salt-okunur önizleme */}
        <div className="min-w-0 flex-1 overflow-auto p-4">
          {activeCategory ? (
            readOnly ? (
              <CardGrid cards={activeCategory.cards} />
            ) : (
              <BuilderGrid
                cards={activeCategory.cards}
                onLayoutChange={onLayoutChange}
                onEdit={(card) => setConfigFor({ type: card.type, card })}
                onDelete={onDeleteCard}
              />
            )
          ) : null}
        </div>
      </div>

      {/* Kart türü seçici */}
      <Modal open={typePicker} onClose={() => setTypePicker(false)} title="Kart Türü Seçin">
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          {(activeCategory ? typesFor(activeCategory) : []).map((t) => (
            <button
              key={t}
              type="button"
              className="rounded-lg border border-border px-4 py-3 text-left text-sm transition hover:border-primary hover:bg-primary-soft/40"
              onClick={() => {
                setTypePicker(false);
                setConfigFor({ type: t, card: null });
              }}
            >
              {CARD_TYPE_LABELS[t]}
            </button>
          ))}
        </div>
      </Modal>

      {/* Kart yapılandırma (veri bağlama) */}
      {configFor ? (
        <CardConfigModal
          open
          onClose={() => setConfigFor(null)}
          cardType={configFor.type}
          initial={configFor.card}
          onSave={async ({ title, queryDef, options }) => {
            try {
              if (configFor.card) {
                await api(`/templates/cards/${configFor.card.id}`, {
                  method: 'PATCH',
                  body: { title, queryDef, options },
                });
              } else {
                await api(`/templates/categories/${activeCategoryId}/cards`, {
                  method: 'POST',
                  body: { type: configFor.type, title, queryDef, options },
                });
              }
              toast('success', 'Kart kaydedildi.');
              load();
            } catch (e) {
              toast('error', e instanceof ApiRequestError ? e.message : 'Kart kaydedilemedi.');
              throw e;
            }
          }}
        />
      ) : null}

      {/* Kategori yeniden adlandırma */}
      <Modal open={renaming !== null} onClose={() => setRenaming(null)} title="Kategori Adı">
        <div className="space-y-4">
          <input
            className="field"
            value={renameValue}
            onChange={(e) => setRenameValue(e.target.value)}
          />
          <button type="button" className="btn-primary" onClick={saveRename}>
            Kaydet
          </button>
        </div>
      </Modal>
    </div>
  );
}
