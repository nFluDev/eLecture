import { useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router';
import { AuthLayout } from '../components/AuthLayout';
import { ApiRequestError, api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { useToast } from '../lib/toast';

export function LoginPage() {
  const { login } = useAuth();
  const { toast } = useToast();
  const navigate = useNavigate();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [unverified, setUnverified] = useState(false);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setUnverified(false);
    try {
      await login({ email, password });
      navigate('/');
    } catch (err) {
      const message = err instanceof ApiRequestError ? err.message : 'Giriş yapılamadı.';
      if (message.includes('doğrulanmamış')) setUnverified(true);
      toast('error', message);
    } finally {
      setBusy(false);
    }
  }

  async function resend() {
    try {
      await api('/auth/resend-verification', { method: 'POST', body: { email } });
      toast('success', 'Doğrulama e-postası yeniden gönderildi.');
    } catch {
      toast('error', 'E-posta gönderilemedi.');
    }
  }

  return (
    <AuthLayout title="Giriş yapın" subtitle="Hesabınızla devam edin.">
      <form onSubmit={onSubmit} className="space-y-4">
        <div>
          <label className="mb-1.5 block text-sm font-medium">E-posta</label>
          <input
            type="email"
            className="field"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            autoComplete="email"
            required
          />
        </div>
        <div>
          <div className="mb-1.5 flex items-center justify-between">
            <label className="block text-sm font-medium">Şifre</label>
            <Link to="/sifremi-unuttum" className="text-xs text-primary hover:underline">
              Şifremi unuttum
            </Link>
          </div>
          <input
            type="password"
            className="field"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete="current-password"
            required
          />
        </div>
        {unverified ? (
          <button type="button" onClick={resend} className="text-sm text-primary hover:underline">
            Doğrulama e-postasını yeniden gönder
          </button>
        ) : null}
        <button type="submit" className="btn-primary" disabled={busy}>
          {busy ? 'Giriş yapılıyor…' : 'Giriş Yap'}
        </button>
      </form>
      <p className="mt-6 text-sm text-text-muted">
        Hesabınız yok mu?{' '}
        <Link to="/kayit" className="font-medium text-primary hover:underline">
          Kayıt olun
        </Link>
      </p>
    </AuthLayout>
  );
}
