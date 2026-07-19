import { Navigate } from 'react-router';
import { CardGrid } from '../components/cards/CardGrid';
import { useDashboard } from '../lib/dashboard';
import { useUniversity } from '../lib/university';

/**
 * Comparison screen (project.md §12): renders the locked "Karşılaştır"
 * category of the published template. Every option list on this screen comes
 * from live data bindings — nothing is hand-defined.
 */
export function ComparisonPage() {
  const { canViewData } = useUniversity();
  const { template, loading } = useDashboard();

  if (!canViewData) return <Navigate to="/" replace />;

  const category = template?.categories.find((c) => c.kind === 'COMPARE');

  return (
    <div className="mx-auto max-w-6xl px-4 py-8 sm:px-6">
      <h1 className="text-xl font-semibold tracking-tight">Karşılaştırma</h1>
      <p className="mt-1 text-sm text-text-muted">
        Yıllara ve kategorilere göre kurumsal göstergelerin karşılaştırması.
      </p>
      <div className="mt-6">
        {loading ? (
          <div className="h-64 animate-pulse rounded-xl bg-surface-2" />
        ) : category ? (
          <CardGrid cards={category.cards} />
        ) : (
          <div className="rounded-xl border border-border bg-surface p-8 text-center text-sm text-text-muted">
            Yayınlanmış bir şablon bulunamadı. Yönetim → Şablonlar bölümünden şablon
            oluşturup Karşılaştır kategorisine kart ekleyin.
          </div>
        )}
      </div>
    </div>
  );
}
