import { Navigate, useParams } from 'react-router';
import { CardGrid } from '../components/cards/CardGrid';
import { PageFilterBar } from '../components/cards/PageFilterBar';
import { useDashboard } from '../lib/dashboard';
import { PageFilterProvider } from '../lib/pageFilter';
import { useUniversity } from '../lib/university';

/** Renders one CUSTOM category of the published template. */
export function CategoryPage() {
  const { categoryId } = useParams<{ categoryId: string }>();
  const { canViewData } = useUniversity();
  const { template, loading } = useDashboard();

  if (!canViewData) return <Navigate to="/" replace />;
  if (loading) {
    return (
      <div className="mx-auto max-w-6xl px-4 py-8 sm:px-6">
        <div className="h-64 animate-pulse rounded-xl bg-surface-2" />
      </div>
    );
  }
  const category = template?.categories.find((c) => c.id === categoryId);
  if (!category) return <Navigate to="/" replace />;

  return (
    <div className="mx-auto max-w-6xl px-4 py-8 sm:px-6">
      <h1 className="text-xl font-semibold tracking-tight">{category.name}</h1>
      <PageFilterProvider cards={category.cards}>
        <div className="mt-6">
          <PageFilterBar />
          <CardGrid cards={category.cards} />
        </div>
      </PageFilterProvider>
    </div>
  );
}
