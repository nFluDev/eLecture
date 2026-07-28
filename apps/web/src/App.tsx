import { Suspense, lazy, type ReactNode } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router';
import { AppShell } from './components/AppShell';
import { ConfirmProvider } from './components/ui/Modal';
import { CallWidget } from './components/CallWidget';
import { AuthProvider, useAuth } from './lib/auth';
import { CallProvider } from './lib/call';
import { DashboardProvider } from './lib/dashboard';
import { ToastProvider } from './lib/toast';
import { UniversityProvider } from './lib/university';
import { CategoryPage } from './pages/CategoryPage';
import { ComparisonPage } from './pages/ComparisonPage';
import { ForgotPasswordPage } from './pages/ForgotPasswordPage';
import { HomePage } from './pages/HomePage';

// Ağır sayfalar (TipTap/Yjs ve builder) ayrı chunk'larda yüklenir.
const KidrPage = lazy(() =>
  import('./pages/kidr/KidrPage').then((m) => ({ default: m.KidrPage })),
);
const BuilderPage = lazy(() =>
  import('./pages/builder/BuilderPage').then((m) => ({ default: m.BuilderPage })),
);
import { LoginPage } from './pages/LoginPage';
import { ManagementPage } from './pages/management/ManagementPage';
import { NotificationsPage } from './pages/NotificationsPage';
import { ProfilePage } from './pages/ProfilePage';
import { RecordingsPage } from './pages/RecordingsPage';
import { RegisterPage } from './pages/RegisterPage';
import { ResetPasswordPage } from './pages/ResetPasswordPage';
import { VerifyEmailPage } from './pages/VerifyEmailPage';

function FullScreenSpinner() {
  return (
    <div className="flex min-h-full items-center justify-center">
      <div className="h-8 w-8 animate-spin rounded-full border-2 border-border border-t-primary" />
    </div>
  );
}

/**
 * Lazy sayfalar için sınır SAYFANIN kendisinde durur: chunk ilk kez inerken
 * AppShell (sidebar dahil) yerinde kalır, yalnızca içerik alanında spinner
 * görünür. Suspense tüm Routes'u sardığında ilk tıklama tam sayfa yenileme
 * gibi hissettiriyordu.
 */
function LazyPage({ children }: { children: ReactNode }) {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-[60vh] items-center justify-center">
          <div className="h-8 w-8 animate-spin rounded-full border-2 border-border border-t-primary" />
        </div>
      }
    >
      {children}
    </Suspense>
  );
}

function RequireAuth({ children }: { children: ReactNode }) {
  const { user, initializing } = useAuth();
  if (initializing) return <FullScreenSpinner />;
  if (!user) return <Navigate to="/giris" replace />;
  return (
    <UniversityProvider>
      <DashboardProvider>
        <CallProvider>
          {children}
          <CallWidget />
        </CallProvider>
      </DashboardProvider>
    </UniversityProvider>
  );
}

function RedirectIfAuthed({ children }: { children: ReactNode }) {
  const { user, initializing } = useAuth();
  if (initializing) return <FullScreenSpinner />;
  if (user) return <Navigate to="/" replace />;
  return <>{children}</>;
}

export function App() {
  return (
    <ToastProvider>
      <ConfirmProvider>
        <AuthProvider>
          <BrowserRouter>
            <Routes>
              <Route
                element={
                  <RequireAuth>
                    <AppShell />
                  </RequireAuth>
                }
              >
                <Route path="/" element={<HomePage />} />
                <Route path="/karsilastirma" element={<ComparisonPage />} />
                <Route path="/kategori/:categoryId" element={<CategoryPage />} />
                <Route path="/yonetim" element={<ManagementPage />} />
                <Route
                  path="/yonetim/sablon/:templateId"
                  element={
                    <LazyPage>
                      <BuilderPage />
                    </LazyPage>
                  }
                />
                <Route path="/bildirimler" element={<NotificationsPage />} />
                <Route path="/profil" element={<ProfilePage />} />
                <Route
                  path="/kidr"
                  element={
                    <LazyPage>
                      <KidrPage />
                    </LazyPage>
                  }
                />
                <Route path="/kayitlar" element={<RecordingsPage />} />
              </Route>
              <Route
                path="/giris"
                element={
                  <RedirectIfAuthed>
                    <LoginPage />
                  </RedirectIfAuthed>
                }
              />
              <Route
                path="/kayit"
                element={
                  <RedirectIfAuthed>
                    <RegisterPage />
                  </RedirectIfAuthed>
                }
              />
              <Route path="/dogrulama" element={<VerifyEmailPage />} />
              <Route path="/sifremi-unuttum" element={<ForgotPasswordPage />} />
              <Route path="/sifre-sifirla" element={<ResetPasswordPage />} />
              <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>
          </BrowserRouter>
        </AuthProvider>
      </ConfirmProvider>
    </ToastProvider>
  );
}
