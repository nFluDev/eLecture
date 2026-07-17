import { PASSWORD_MIN_LENGTH, type PhotoItem } from '@akademiq/shared';
import { motion } from 'framer-motion';
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { ApiRequestError, api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { useToast } from '../lib/toast';
import { useConfirm } from '../components/ui/Modal';

export function ProfilePage() {
  const { user, refreshUser } = useAuth();
  const { toast } = useToast();
  const confirm = useConfirm();

  const [firstName, setFirstName] = useState(user?.firstName ?? '');
  const [lastName, setLastName] = useState(user?.lastName ?? '');
  const [savingNames, setSavingNames] = useState(false);

  const [currentPassword, setCurrentPassword] = useState('');
  const [password, setPassword] = useState('');
  const [passwordConfirm, setPasswordConfirm] = useState('');
  const [savingPassword, setSavingPassword] = useState(false);

  const [photos, setPhotos] = useState<PhotoItem[]>([]);
  const fileInput = useRef<HTMLInputElement>(null);

  const loadPhotos = useCallback(() => {
    api<PhotoItem[]>('/profile/photos')
      .then(setPhotos)
      .catch(() => undefined);
  }, []);

  useEffect(loadPhotos, [loadPhotos]);

  async function saveNames(e: FormEvent) {
    e.preventDefault();
    setSavingNames(true);
    try {
      await api('/profile', { method: 'PATCH', body: { firstName, lastName } });
      await refreshUser();
      toast('success', 'Profil bilgileriniz güncellendi.');
    } catch (err) {
      toast('error', err instanceof ApiRequestError ? err.message : 'Güncelleme başarısız.');
    } finally {
      setSavingNames(false);
    }
  }

  async function savePassword(e: FormEvent) {
    e.preventDefault();
    if (password !== passwordConfirm) {
      toast('error', 'Yeni şifreler eşleşmiyor.');
      return;
    }
    setSavingPassword(true);
    try {
      const res = await api<{ message: string }>('/profile/password', {
        method: 'POST',
        body: { currentPassword, password, passwordConfirm },
      });
      toast('success', res.message);
      setCurrentPassword('');
      setPassword('');
      setPasswordConfirm('');
    } catch (err) {
      toast('error', err instanceof ApiRequestError ? err.message : 'Şifre değiştirilemedi.');
    } finally {
      setSavingPassword(false);
    }
  }

  async function uploadPhoto(file: File) {
    const form = new FormData();
    form.append('photo', file);
    try {
      await api('/profile/photo', { method: 'POST', body: form });
      await refreshUser();
      loadPhotos();
      toast('success', 'Fotoğraf yüklendi.');
    } catch (err) {
      toast('error', err instanceof ApiRequestError ? err.message : 'Fotoğraf yüklenemedi.');
    }
  }

  async function activatePhoto(id: string) {
    await api(`/profile/photos/${id}/activate`, { method: 'POST' });
    await refreshUser();
    loadPhotos();
  }

  async function deletePhoto(id: string) {
    const ok = await confirm({
      title: 'Fotoğrafı sil',
      message: 'Bu fotoğraf kalıcı olarak silinecek. Devam edilsin mi?',
      confirmLabel: 'Sil',
      danger: true,
    });
    if (!ok) return;
    await api(`/profile/photos/${id}`, { method: 'DELETE' });
    await refreshUser();
    loadPhotos();
    toast('success', 'Fotoğraf silindi.');
  }

  return (
    <div className="mx-auto max-w-3xl px-4 py-8 sm:px-6">
      <h1 className="text-xl font-semibold tracking-tight">Profil</h1>

      {/* Fotoğraflar */}
      <section className="mt-6 rounded-xl border border-border bg-surface p-5">
        <h2 className="text-sm font-semibold">Profil Fotoğrafları</h2>
        <p className="mt-1 text-xs text-text-muted">
          Fotoğraflar otomatik boyutlandırılır ve sıkıştırılır. Aynı fotoğraf tekrar
          yüklenirse mevcut olan etkinleştirilir.
        </p>
        <div className="mt-4 flex flex-wrap gap-3">
          {photos.map((p) => (
            <div key={p.id} className="group relative">
              <button
                type="button"
                onClick={() => activatePhoto(p.id)}
                className={`block h-20 w-20 overflow-hidden rounded-xl border-2 transition ${
                  p.active ? 'border-primary' : 'border-transparent hover:border-border'
                }`}
                title={p.active ? 'Aktif fotoğraf' : 'Aktif yap'}
              >
                <img src={p.url} alt="" className="h-full w-full object-cover" />
              </button>
              {/* Sil butonu: hover'da arka plan animasyonla kırmızıya döner (project.md §13) */}
              <motion.button
                type="button"
                onClick={() => deletePhoto(p.id)}
                className="absolute -right-1.5 -top-1.5 flex h-6 w-6 items-center justify-center rounded-full border border-border bg-surface text-[10px] text-text-muted shadow transition-colors duration-300 hover:border-danger hover:bg-danger hover:text-white"
                aria-label="Fotoğrafı sil"
                whileHover={{ scale: 1.1 }}
              >
                ✕
              </motion.button>
            </div>
          ))}
          <button
            type="button"
            onClick={() => fileInput.current?.click()}
            className="flex h-20 w-20 items-center justify-center rounded-xl border-2 border-dashed border-border text-2xl text-text-muted transition hover:border-primary hover:text-primary"
            aria-label="Fotoğraf yükle"
          >
            ＋
          </button>
          <input
            ref={fileInput}
            type="file"
            accept="image/*"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) uploadPhoto(file);
              e.target.value = '';
            }}
          />
        </div>
      </section>

      {/* Ad soyad */}
      <section className="mt-4 rounded-xl border border-border bg-surface p-5">
        <h2 className="text-sm font-semibold">Kişisel Bilgiler</h2>
        <form onSubmit={saveNames} className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label className="mb-1.5 block text-xs font-medium">Ad</label>
            <input
              className="field"
              value={firstName}
              onChange={(e) => setFirstName(e.target.value)}
              required
            />
          </div>
          <div>
            <label className="mb-1.5 block text-xs font-medium">Soyad</label>
            <input
              className="field"
              value={lastName}
              onChange={(e) => setLastName(e.target.value)}
              required
            />
          </div>
          <div className="sm:col-span-2">
            <button type="submit" className="btn-primary !w-auto" disabled={savingNames}>
              {savingNames ? 'Kaydediliyor…' : 'Kaydet'}
            </button>
          </div>
        </form>
      </section>

      {/* Şifre değiştirme (project.md §13) */}
      <section className="mt-4 rounded-xl border border-border bg-surface p-5">
        <h2 className="text-sm font-semibold">Şifre Değiştir</h2>
        <form onSubmit={savePassword} className="mt-4 space-y-4">
          <div>
            <label className="mb-1.5 block text-xs font-medium">Mevcut şifre</label>
            <input
              type="password"
              className="field"
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
              autoComplete="current-password"
              required
            />
          </div>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="mb-1.5 block text-xs font-medium">Yeni şifre</label>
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
              <label className="mb-1.5 block text-xs font-medium">Yeni şifre (tekrar)</label>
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
          <button type="submit" className="btn-primary !w-auto" disabled={savingPassword}>
            {savingPassword ? 'Güncelleniyor…' : 'Şifreyi Güncelle'}
          </button>
        </form>
      </section>
    </div>
  );
}
