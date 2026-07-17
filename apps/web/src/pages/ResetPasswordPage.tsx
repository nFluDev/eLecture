import { PASSWORD_MIN_LENGTH } from '@akademiq/shared';
import { useState, type FormEvent } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { AuthLayout } from '../components/AuthLayout';
import { ApiRequestError, api } from '../lib/api';
import { useToast } from '../lib/toast';

export function ResetPasswordPage() {
  const { toast } = useToast();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const token = searchParams.get('token');

  const [password, setPassword] = useState('');
  const [passwordConfirm, setPasswordConfirm] = useState('');
  const [busy, setBusy] = useState(false);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (password !== passwordConfirm) {
      toast('error', 'Şifreler eşleşmiyor.');
      return;
    }
    setBusy(true);
    try {
      const res = await api<{ message: string }>('/auth/reset-password', {
        method: 'POST',
        body: { token, password, passwordConfirm },
      });
      toast('success', res.message);
      navigate('/giris');
    } catch (err) {
      toast('error', err instanceof ApiRequestError ? err.message : 'Şifre sıfırlanamadı.');
    } finally {
      setBusy(false);
    }
  }

  if (!token) {
    return (
      <AuthLayout title="Şifre Sıfırlama">
        <div className="rounded-lg border border-danger/40 p-5 text-sm text-danger">
          Şifre sıfırlama bağlantısı eksik veya hatalı.
        </div>
        <Link to="/sifremi-unuttum" className="btn-primary mt-6">
          Yeni bağlantı iste
        </Link>
      </AuthLayout>
    );
  }

  return (
    <AuthLayout title="Yeni şifre belirleyin">
      <form onSubmit={onSubmit} className="space-y-4">
        <div>
          <label className="mb-1.5 block text-sm font-medium">Yeni şifre</label>
          <input
            type="password"
            className="field"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete="new-password"
            minLength={PASSWORD_MIN_LENGTH}
            required
          />
        </div>
        <div>
          <label className="mb-1.5 block text-sm font-medium">Yeni şifre (tekrar)</label>
          <input
            type="password"
            className="field"
            value={passwordConfirm}
            onChange={(e) => setPasswordConfirm(e.target.value)}
            autoComplete="new-password"
            minLength={PASSWORD_MIN_LENGTH}
            required
          />
        </div>
        <button type="submit" className="btn-primary" disabled={busy}>
          {busy ? 'Kaydediliyor…' : 'Şifreyi Güncelle'}
        </button>
      </form>
    </AuthLayout>
  );
}
