import type { UniversityListItem } from '@akademiq/shared';
import { PASSWORD_MIN_LENGTH } from '@akademiq/shared';
import { useEffect, useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router';
import { AuthLayout } from '../components/AuthLayout';
import { UniversityPicker } from '../components/UniversityPicker';
import { ApiRequestError, api } from '../lib/api';
import { useToast } from '../lib/toast';

export function RegisterPage() {
  const { toast } = useToast();
  const [searchParams] = useSearchParams();
  const inviteToken = searchParams.get('davet') ?? undefined;

  const [universities, setUniversities] = useState<UniversityListItem[]>([]);
  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [passwordConfirm, setPasswordConfirm] = useState('');
  const [universityId, setUniversityId] = useState<string | undefined>();
  const [termsAccepted, setTermsAccepted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);

  useEffect(() => {
    api<UniversityListItem[]>('/universities')
      .then(setUniversities)
      .catch(() => toast('error', 'Üniversite listesi yüklenemedi.'));
  }, [toast]);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (password !== passwordConfirm) {
      toast('error', 'Şifreler eşleşmiyor.');
      return;
    }
    if (!termsAccepted) {
      toast('error', 'Hizmet şartlarını kabul etmelisiniz.');
      return;
    }
    setBusy(true);
    try {
      await api('/auth/register', {
        method: 'POST',
        body: {
          firstName,
          lastName,
          email,
          password,
          passwordConfirm,
          universityId: inviteToken ? undefined : universityId,
          inviteToken,
          termsAccepted,
        },
      });
      setDone(true);
    } catch (err) {
      toast('error', err instanceof ApiRequestError ? err.message : 'Kayıt başarısız.');
    } finally {
      setBusy(false);
    }
  }

  if (done) {
    return (
      <AuthLayout title="E-postanızı kontrol edin">
        <div className="rounded-lg border border-border bg-surface p-5 text-sm leading-relaxed text-text-muted">
          <p>
            <span className="font-medium text-text">{email}</span> adresine bir doğrulama
            bağlantısı gönderdik. Hesabınızı etkinleştirmek için bağlantıya tıklayın.
          </p>
          {universityId ? (
            <p className="mt-3">
              Üniversite bağlantı isteğiniz, doğrulamanın ardından ilgili üniversitenin onay
              kuyruğuna iletilecektir.
            </p>
          ) : null}
        </div>
        <Link to="/giris" className="btn-primary mt-6">
          Giriş sayfasına dön
        </Link>
      </AuthLayout>
    );
  }

  return (
    <AuthLayout
      title="Hesap oluşturun"
      subtitle={
        inviteToken
          ? 'Davet bağlantısıyla kayıt oluyorsunuz; hesabınız ilgili üniversiteye otomatik bağlanacak.'
          : 'Kurumunuzu seçerek katılım isteği oluşturabilirsiniz.'
      }
    >
      <form onSubmit={onSubmit} className="space-y-4">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label className="mb-1.5 block text-sm font-medium">Ad</label>
            <input
              type="text"
              className="field"
              value={firstName}
              onChange={(e) => setFirstName(e.target.value)}
              autoComplete="given-name"
              required
            />
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-medium">Soyad</label>
            <input
              type="text"
              className="field"
              value={lastName}
              onChange={(e) => setLastName(e.target.value)}
              autoComplete="family-name"
              required
            />
          </div>
        </div>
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
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label className="mb-1.5 block text-sm font-medium">Şifre</label>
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
            <label className="mb-1.5 block text-sm font-medium">Şifre (tekrar)</label>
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
        </div>
        {!inviteToken ? (
          <div>
            <label className="mb-1.5 block text-sm font-medium">Üniversite</label>
            <UniversityPicker
              universities={universities}
              value={universityId}
              onChange={setUniversityId}
            />
            <p className="mt-1.5 text-xs text-text-muted">
              Seçim yaparsanız kaydınız üniversitenin onay kuyruğuna iletilir.
            </p>
          </div>
        ) : null}
        <label className="flex items-start gap-2.5 text-sm text-text-muted">
          <input
            type="checkbox"
            className="mt-0.5 h-4 w-4 accent-[var(--color-primary)]"
            checked={termsAccepted}
            onChange={(e) => setTermsAccepted(e.target.checked)}
            required
          />
          <span>
            <span className="font-medium text-text">Hizmet şartlarını</span> okudum ve kabul
            ediyorum.
          </span>
        </label>
        <button type="submit" className="btn-primary" disabled={busy}>
          {busy ? 'Kayıt oluşturuluyor…' : 'Kayıt Ol'}
        </button>
      </form>
      <p className="mt-6 text-sm text-text-muted">
        Zaten hesabınız var mı?{' '}
        <Link to="/giris" className="font-medium text-primary hover:underline">
          Giriş yapın
        </Link>
      </p>
    </AuthLayout>
  );
}
