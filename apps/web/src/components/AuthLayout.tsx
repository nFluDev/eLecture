import { motion } from 'framer-motion';
import type { ReactNode } from 'react';
import { useTheme } from '../lib/theme';

export function AuthLayout({
  title,
  subtitle,
  children,
}: {
  title: string;
  subtitle?: string;
  children: ReactNode;
}) {
  const { dark, toggle } = useTheme();

  return (
    <div className="flex min-h-full flex-col lg:flex-row">
      {/* Kurumsal tanıtım paneli — mobilde üstte kompakt, masaüstünde solda */}
      <div className="flex flex-col justify-between bg-[#0e1a33] p-8 text-white lg:w-[42%] lg:p-12 dark:bg-[#0a1226]">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-white/10 text-lg font-bold">
            A
          </div>
          <div>
            <div className="text-lg font-semibold tracking-tight">AkademiQ</div>
            <div className="text-xs text-white/60">
              Yapay Zeka Destekli Kalite Yönetim Platformu
            </div>
          </div>
        </div>
        <div className="hidden lg:block">
          <h1 className="max-w-md text-3xl font-semibold leading-snug">
            Üniversiteniz için uçtan uca kalite yönetimi
          </h1>
          <p className="mt-4 max-w-md text-sm leading-relaxed text-white/70">
            Veri içe aktarma, canlı panolar, karşılaştırma analizleri ve yapay
            zeka destekli KİDR editörü — tek kurumsal platformda.
          </p>
        </div>
        <div className="hidden text-xs text-white/40 lg:block">
          TÜBİTAK 1005 Projesi — RTEÜ Ardeşen MYO
        </div>
      </div>

      {/* Form alanı */}
      <div className="relative flex flex-1 items-center justify-center px-4 py-10 sm:px-8">
        <button
          type="button"
          onClick={toggle}
          aria-label={dark ? 'Açık temaya geç' : 'Koyu temaya geç'}
          className="btn-ghost absolute right-4 top-4 !w-auto !px-3 !py-2 text-xs"
        >
          {dark ? '☀︎ Açık' : '☾ Koyu'}
        </button>
        <motion.div
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.3, ease: 'easeOut' }}
          className="w-full max-w-md"
        >
          <h2 className="text-2xl font-semibold tracking-tight">{title}</h2>
          {subtitle ? <p className="mt-1.5 text-sm text-text-muted">{subtitle}</p> : null}
          <div className="mt-8">{children}</div>
        </motion.div>
      </div>
    </div>
  );
}
