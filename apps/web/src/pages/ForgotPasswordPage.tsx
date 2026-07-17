import { useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { AuthLayout } from '../components/AuthLayout';
import { api } from '../lib/api';
import { useToast } from '../lib/toast';

export function ForgotPasswordPage() {
  const { toast } = useToast();
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      await api('/auth/forgot-password', { method: 'POST', body: { email } });
      setSent(true);
    } catch {
      toast('error', 'İstek gönderilemedi. Lütfen tekrar deneyin.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <AuthLayout
      title="Şifremi unuttum"
      subtitle="E-posta adresinizi girin; sıfırlama bağlantısı gönderelim."
    >
      {sent ? (
        <div className="rounded-lg border border-border bg-surface p-5 text-sm leading-relaxed text-text-muted">
          Hesap mevcutsa <span className="font-medium text-text">{email}</span> adresine şifre
          sıfırlama bağlantısı gönderildi. Gelen kutunuzu kontrol edin.
        </div>
      ) : (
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
          <button type="submit" className="btn-primary" disabled={busy}>
            {busy ? 'Gönderiliyor…' : 'Sıfırlama Bağlantısı Gönder'}
          </button>
        </form>
      )}
      <p className="mt-6 text-sm text-text-muted">
        <Link to="/giris" className="font-medium text-primary hover:underline">
          Giriş sayfasına dön
        </Link>
      </p>
    </AuthLayout>
  );
}
