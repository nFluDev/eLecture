import type { AuthTokensResponse } from '@akademiq/shared';
import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { AuthLayout } from '../components/AuthLayout';
import { ApiRequestError, api } from '../lib/api';
import { useAuth } from '../lib/auth';

export function VerifyEmailPage() {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const { adoptSession } = useAuth();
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
    api<AuthTokensResponse & { message: string }>('/auth/verify-email', {
      method: 'POST',
      body: { token },
    })
      .then((res) => {
        setState('ok');
        setMessage(res.message);
        // Doğrulama = otomatik giriş; kısa bir onay gösterip içeri al.
        adoptSession(res);
        setTimeout(() => navigate('/', { replace: true }), 1200);
      })
      .catch((err) => {
        setState('fail');
        setMessage(err instanceof ApiRequestError ? err.message : 'Doğrulama başarısız.');
      });
  }, [token, adoptSession, navigate]);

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
        {state === 'ok' ? (
          <span className="mt-2 block text-xs text-text-muted">Yönlendiriliyorsunuz…</span>
        ) : null}
      </div>
      {state === 'fail' ? (
        <Link to="/giris" className="btn-primary mt-6">
          Giriş sayfasına git
        </Link>
      ) : null}
    </AuthLayout>
  );
}
