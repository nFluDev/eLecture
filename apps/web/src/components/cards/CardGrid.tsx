import { GRID_COLUMNS, GRID_ROW_HEIGHT, type DashboardCardItem } from '@akademiq/shared';
import { motion } from 'framer-motion';
import { CardRenderer } from './CardRenderer';

/** Kartlar için hafif, sıralı giriş animasyonu (§14 — ölçülü). */
const cardMotion = (index: number) => ({
  initial: { opacity: 0, y: 10 },
  animate: { opacity: 1, y: 0 },
  transition: { duration: 0.22, delay: Math.min(index * 0.04, 0.4), ease: 'easeOut' as const },
});

/**
 * Read-only high-resolution grid renderer (project.md §11). On small screens
 * the grid collapses to a single column for flawless mobile behavior (§14).
 */
export function CardGrid({ cards }: { cards: DashboardCardItem[] }) {
  if (cards.length === 0) {
    return (
      <div className="rounded-xl border border-border bg-surface p-8 text-center text-sm text-text-muted">
        Bu kategoride henüz kart yok.
      </div>
    );
  }
  return (
    <>
      {/* Mobil: tek kolon akışı */}
      <div className="space-y-3 md:hidden">
        {cards.map((card, i) => (
          <motion.div
            key={card.id}
            {...cardMotion(i)}
            style={{ height: Math.max(card.layout.h, 6) * GRID_ROW_HEIGHT }}
          >
            <CardRenderer card={card} />
          </motion.div>
        ))}
      </div>
      {/* Masaüstü: hassas grid */}
      <div
        className="hidden md:grid"
        style={{
          gridTemplateColumns: `repeat(${GRID_COLUMNS}, minmax(0, 1fr))`,
          gridAutoRows: GRID_ROW_HEIGHT,
          gap: 12,
        }}
      >
        {cards.map((card, i) => (
          <motion.div
            key={card.id}
            {...cardMotion(i)}
            style={{
              gridColumn: `${card.layout.x + 1} / span ${Math.min(card.layout.w, GRID_COLUMNS)}`,
              gridRow: `${card.layout.y + 1} / span ${card.layout.h}`,
            }}
          >
            <CardRenderer card={card} />
          </motion.div>
        ))}
      </div>
    </>
  );
}
