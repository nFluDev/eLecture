import { motion } from 'framer-motion';
import { CardGrid } from '../components/cards/CardGrid';
import { useAuth } from '../lib/auth';
import { useDashboard } from '../lib/dashboard';
import { useUniversity } from '../lib/university';

/**
 * Home dashboard. Until a published template exists (phase 3), a corporate
 * welcome state is shown; participants never see any university data.
 */
export function HomePage() {
  const { user } = useAuth();
  const { active, canSeeData } = useUniversity();
  const { template, loading } = useDashboard();
  const homeCategory = template?.categories.find((c) => c.kind === 'HOME');

  return (
    <div className="mx-auto max-w-5xl px-4 py-8 sm:px-6">
      <motion.div
        initial={{ opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.3 }}
      >
        <h1 className="text-2xl font-semibold tracking-tight">
          Hoş geldiniz, {user?.firstName}
        </h1>
        {active ? (
          <p className="mt-1.5 text-sm text-text-muted">{active.universityName}</p>
        ) : (
          <p className="mt-1.5 text-sm text-text-muted">
            Henüz bir üniversiteye bağlı değilsiniz. Katılım isteğiniz onay bekliyor olabilir
            ya da bir editörden davet isteyebilirsiniz.
          </p>
        )}

        {active && canSeeData ? (
          loading ? (
            <div className="mt-8 h-64 animate-pulse rounded-xl bg-surface-2" />
          ) : homeCategory ? (
            <div className="mt-6">
              <CardGrid cards={homeCategory.cards} />
            </div>
          ) : (
            <div className="mt-8 rounded-xl border border-border bg-surface p-8 text-center">
              <div className="text-3xl">▦</div>
              <h2 className="mt-3 text-sm font-semibold">Yayınlanmış şablon bekleniyor</h2>
              <p className="mx-auto mt-1.5 max-w-md text-xs leading-relaxed text-text-muted">
                Bu sayfa, üniversitenizin yayınlanan pano şablonunu gösterir. Yönetim →
                Şablonlar bölümünden bir şablon oluşturup yayınlayabilirsiniz.
              </p>
            </div>
          )
        ) : active ? (
          <div className="mt-8 rounded-xl border border-border bg-surface p-8 text-center">
            <div className="text-3xl">💬</div>
            <h2 className="mt-3 text-sm font-semibold">Katılımcı erişimi</h2>
            <p className="mx-auto mt-1.5 max-w-md text-xs leading-relaxed text-text-muted">
              Katılımcı rolünde üniversite verilerine erişilmez. Yazılı ve sesli sohbetlere
              katılabilir, paylaşılan ekranları izleyebilirsiniz.
            </p>
          </div>
        ) : null}
      </motion.div>
    </div>
  );
}
