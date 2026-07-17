import { useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { AuthLayout } from '../components/AuthLayout';
import { ApiRequestError, api } from '../lib/api';

export function VerifyEmailPage() {
  const [searchParams] = useSearchParams();
  const token = searchParams.get('token');
  const [state, setState] = useState<'pending' | 'ok' | 'fail'>('pending');
  const [message, setMessage] = useState('E-posta adresiniz doğrulanıyor…');
  const requested = useRef(false);

  useEffect(() => {
    if (requested.current) return;
    requested.current = true;
    if (!token) {
      setState('fail');
      setMessage('Doğrulama bağlantısı eksik veya hatalı.');
      return;
    }
    api<{ message: string }>('/auth/verify-email', { method: 'POST', body: { token } })
      .then((res) => {
        setState('ok');
        setMessage(res.message);
      })
      .catch((err) => {
        setState('fail');
        setMessage(err instanceof ApiRequestError ? err.message : 'Doğrulama başarısız.');
      });
  }, [token]);

  return (
    <AuthLayout title="E-posta Doğrulama">
      <div
        className={`rounded-lg border p-5 text-sm leading-relaxed ${
          state === 'ok'
            ? 'border-success/40 text-success'
            : state === 'fail'
              ? 'border-danger/40 text-danger'
              : 'border-border text-text-muted'
        }`}
      >
        {message}
      </div>
      {state !== 'pending' ? (
        <Link to="/giris" className="btn-primary mt-6">
          Giriş sayfasına git
        </Link>
      ) : null}
    </AuthLayout>
  );
}
