import * as Dialog from '@radix-ui/react-dialog';
import { AnimatePresence, motion } from 'framer-motion';
import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';

// Custom modal system — legacy browser dialogs are forbidden (project.md §10).

export function Modal({
  open,
  onClose,
  title,
  children,
  wide,
  noScroll,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  children: ReactNode;
  wide?: boolean;
  /**
   * Kaydırmayı içeriğe bırakır: modalın kendi scrollbar'ı çıkmaz. İçinde
   * zaten kaydırılan bir alan olan modallarda (rapor okuma) iki scrollbar
   * ve birkaç piksellik gereksiz kaydırma oluşuyordu.
   */
  noScroll?: boolean;
}) {
  return (
    <Dialog.Root open={open} onOpenChange={(o) => !o && onClose()}>
      <AnimatePresence>
        {open ? (
          <Dialog.Portal forceMount>
            <Dialog.Overlay asChild forceMount>
              <motion.div
                className="fixed inset-0 z-40 bg-black/45 backdrop-blur-[2px]"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
              />
            </Dialog.Overlay>
            <Dialog.Content asChild forceMount>
              <motion.div
                className={`fixed left-1/2 top-1/2 z-50 w-[calc(100vw-2rem)] ${
                  wide ? 'max-w-3xl' : 'max-w-md'
                } -translate-x-1/2 -translate-y-1/2 rounded-xl border border-border bg-surface p-6 shadow-2xl focus:outline-none ${
                  // noScroll'da yükseklik KESİN olmalı: yalnızca max-h ile
                  // içerideki yüzde/flex zinciri çözülemiyor, içerik kaydırma
                  // alanı oluşmadan kırpılıyordu.
                  noScroll ? 'flex h-[85vh] flex-col overflow-hidden' : 'max-h-[85vh] overflow-y-auto'
                }`}
                initial={{ opacity: 0, scale: 0.96, y: 8 }}
                animate={{ opacity: 1, scale: 1, y: 0 }}
                exit={{ opacity: 0, scale: 0.97, y: 6 }}
                transition={{ duration: 0.18 }}
              >
                <div className="flex items-start justify-between gap-4">
                  <Dialog.Title className="text-lg font-semibold">{title}</Dialog.Title>
                  <Dialog.Close
                    className="rounded-md p-1 text-text-muted transition hover:bg-surface-2 hover:text-text"
                    aria-label="Kapat"
                  >
                    ✕
                  </Dialog.Close>
                </div>
                <div className={`mt-4 ${noScroll ? 'flex min-h-0 flex-1 flex-col' : ''}`}>
                  {children}
                </div>
              </motion.div>
            </Dialog.Content>
          </Dialog.Portal>
        ) : null}
      </AnimatePresence>
    </Dialog.Root>
  );
}

// ----- Confirm dialog (promise-based) -----

interface ConfirmOptions {
  title: string;
  message: string;
  confirmLabel?: string;
  danger?: boolean;
}

const ConfirmContext = createContext<((options: ConfirmOptions) => Promise<boolean>) | null>(null);

export function useConfirm() {
  const ctx = useContext(ConfirmContext);
  if (!ctx) throw new Error('useConfirm must be used within ConfirmProvider');
  return ctx;
}

export function ConfirmProvider({ children }: { children: ReactNode }) {
  const [options, setOptions] = useState<ConfirmOptions | null>(null);
  const resolver = useRef<(value: boolean) => void>(() => undefined);

  const confirm = useCallback((opts: ConfirmOptions) => {
    setOptions(opts);
    return new Promise<boolean>((resolve) => {
      resolver.current = resolve;
    });
  }, []);

  const close = useCallback((value: boolean) => {
    resolver.current(value);
    setOptions(null);
  }, []);

  const value = useMemo(() => confirm, [confirm]);

  return (
    <ConfirmContext.Provider value={value}>
      {children}
      <Modal open={options !== null} onClose={() => close(false)} title={options?.title ?? ''}>
        <p className="text-sm leading-relaxed text-text-muted">{options?.message}</p>
        <div className="mt-6 flex justify-end gap-2">
          <button type="button" className="btn-ghost" onClick={() => close(false)}>
            Vazgeç
          </button>
          <button
            type="button"
            className={`btn-primary !w-auto ${options?.danger ? '!bg-danger hover:!bg-danger/90' : ''}`}
            onClick={() => close(true)}
          >
            {options?.confirmLabel ?? 'Onayla'}
          </button>
        </div>
      </Modal>
    </ConfirmContext.Provider>
  );
}
