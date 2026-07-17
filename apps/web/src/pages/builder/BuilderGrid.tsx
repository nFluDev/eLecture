import {
  GRID_COLUMNS,
  GRID_ROW_HEIGHT,
  type CardLayout,
  type DashboardCardItem,
} from '@akademiq/shared';
import { useRef, useState } from 'react';
import { CardRenderer } from '../../components/cards/CardRenderer';

type DragKind = 'move' | 'left' | 'right' | 'top' | 'bottom';

interface DragState {
  cardId: string;
  kind: DragKind;
  startX: number;
  startY: number;
  startLayout: CardLayout;
}

const GAP = 12;
const MIN_W = 6;
const MIN_H = 4;

/**
 * Builder canvas (project.md §11): cards move by dragging their inner area and
 * resize from all four edges. Everything snaps to the high-resolution grid.
 */
export function BuilderGrid({
  cards,
  onLayoutChange,
  onEdit,
  onDelete,
}: {
  cards: DashboardCardItem[];
  onLayoutChange: (cardId: string, layout: CardLayout) => void;
  onEdit: (card: DashboardCardItem) => void;
  onDelete: (card: DashboardCardItem) => void;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<DragState | null>(null);
  const [ghost, setGhost] = useState<CardLayout | null>(null);

  const maxRow = Math.max(12, ...cards.map((c) => c.layout.y + c.layout.h)) + 8;

  function cellWidth(): number {
    const width = containerRef.current?.clientWidth ?? 960;
    return (width - GAP * (GRID_COLUMNS - 1)) / GRID_COLUMNS;
  }

  function beginDrag(card: DashboardCardItem, kind: DragKind, e: React.PointerEvent) {
    e.preventDefault();
    e.stopPropagation();
    const state: DragState = {
      cardId: card.id,
      kind,
      startX: e.clientX,
      startY: e.clientY,
      startLayout: { ...card.layout },
    };
    setDrag(state);
    setGhost({ ...card.layout });

    function onMove(ev: PointerEvent) {
      const dxCells = Math.round((ev.clientX - state.startX) / (cellWidth() + GAP / GRID_COLUMNS));
      const dyCells = Math.round((ev.clientY - state.startY) / (GRID_ROW_HEIGHT + GAP / 4));
      const l = state.startLayout;
      let next: CardLayout = { ...l };
      switch (state.kind) {
        case 'move':
          next = { ...l, x: l.x + dxCells, y: l.y + dyCells };
          break;
        case 'right':
          next = { ...l, w: l.w + dxCells };
          break;
        case 'left':
          next = { ...l, x: l.x + dxCells, w: l.w - dxCells };
          break;
        case 'bottom':
          next = { ...l, h: l.h + dyCells };
          break;
        case 'top':
          next = { ...l, y: l.y + dyCells, h: l.h - dyCells };
          break;
      }
      // Clamp to grid bounds and minimum size.
      next.w = Math.max(MIN_W, Math.min(GRID_COLUMNS, next.w));
      next.h = Math.max(MIN_H, next.h);
      next.x = Math.max(0, Math.min(GRID_COLUMNS - next.w, next.x));
      next.y = Math.max(0, next.y);
      setGhost(next);
    }

    function onUp(ev: PointerEvent) {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      setDrag(null);
      setGhost((finalGhost) => {
        if (
          finalGhost &&
          (finalGhost.x !== state.startLayout.x ||
            finalGhost.y !== state.startLayout.y ||
            finalGhost.w !== state.startLayout.w ||
            finalGhost.h !== state.startLayout.h)
        ) {
          onLayoutChange(state.cardId, finalGhost);
        }
        return null;
      });
      void ev;
    }

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  }

  function styleFor(layout: CardLayout): React.CSSProperties {
    const cw = cellWidth();
    return {
      position: 'absolute',
      left: layout.x * (cw + GAP / GRID_COLUMNS) + 0,
      top: layout.y * (GRID_ROW_HEIGHT + GAP / 4),
      width: layout.w * cw + (layout.w - 1) * (GAP / GRID_COLUMNS),
      height: layout.h * GRID_ROW_HEIGHT + (layout.h - 1) * (GAP / 4),
    };
  }

  return (
    <div
      ref={containerRef}
      className="relative w-full rounded-xl border border-dashed border-border bg-surface-2/40"
      style={{ height: maxRow * (GRID_ROW_HEIGHT + GAP / 4) }}
    >
      {cards.map((card) => {
        const isDragging = drag?.cardId === card.id;
        const layout = isDragging && ghost ? ghost : card.layout;
        return (
          <div
            key={card.id}
            style={styleFor(layout)}
            className={`group transition-shadow ${isDragging ? 'z-20 opacity-90 shadow-2xl' : ''}`}
          >
            {/* Taşıma: kartın iç alanından (kenarlar resize'a ayrılmıştır, §11) */}
            <div
              className="absolute inset-1.5 z-10 cursor-grab active:cursor-grabbing"
              onPointerDown={(e) => beginDrag(card, 'move', e)}
            />
            {/* Dört kenar resize tutamaçları */}
            <div
              className="absolute inset-y-2 left-0 z-20 w-1.5 cursor-ew-resize rounded bg-transparent transition group-hover:bg-primary/30"
              onPointerDown={(e) => beginDrag(card, 'left', e)}
            />
            <div
              className="absolute inset-y-2 right-0 z-20 w-1.5 cursor-ew-resize rounded bg-transparent transition group-hover:bg-primary/30"
              onPointerDown={(e) => beginDrag(card, 'right', e)}
            />
            <div
              className="absolute inset-x-2 top-0 z-20 h-1.5 cursor-ns-resize rounded bg-transparent transition group-hover:bg-primary/30"
              onPointerDown={(e) => beginDrag(card, 'top', e)}
            />
            <div
              className="absolute inset-x-2 bottom-0 z-20 h-1.5 cursor-ns-resize rounded bg-transparent transition group-hover:bg-primary/30"
              onPointerDown={(e) => beginDrag(card, 'bottom', e)}
            />
            {/* Kart araç düğmeleri */}
            <div className="absolute right-2 top-2 z-30 hidden gap-1 group-hover:flex">
              <button
                type="button"
                className="rounded-md border border-border bg-surface px-2 py-1 text-[10px] shadow transition hover:bg-surface-2"
                onClick={() => onEdit(card)}
              >
                Düzenle
              </button>
              <button
                type="button"
                className="rounded-md border border-border bg-surface px-2 py-1 text-[10px] text-danger shadow transition hover:bg-danger hover:text-white"
                onClick={() => onDelete(card)}
              >
                Sil
              </button>
            </div>
            <div className="pointer-events-none h-full">
              <CardRenderer card={card} />
            </div>
          </div>
        );
      })}
      {cards.length === 0 ? (
        <div className="absolute inset-0 flex items-center justify-center text-sm text-text-muted">
          Sağ üstteki &quot;Kart Ekle&quot; ile başlayın.
        </div>
      ) : null}
    </div>
  );
}
