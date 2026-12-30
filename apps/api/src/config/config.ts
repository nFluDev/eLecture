import * as dotenv from 'dotenv';
import { existsSync } from 'fs';
import { join } from 'path';

// Load root .env so api and web share a single file (monorepo root).
for (const candidate of [
  join(process.cwd(), '.env'),
  join(process.cwd(), '..', '..', '.env'),
]) {
  if (existsSync(candidate)) {
    dotenv.config({ path: candidate });
    break;
  }
}

function str(key: string, def: string): string {
  const v = process.env[key];
  return v === undefined || v === '' ? def : v;
}

function num(key: string, def: number): number {
  const v = Number(process.env[key]);
  return Number.isFinite(v) ? v : def;
}

function bool(key: string, def: boolean): boolean {
  const v = process.env[key];
  if (v === undefined || v === '') return def;
  return v === 'true' || v === '1';
}

export const config = {
  appName: str('APP_NAME', 'AkademiQ'),
  appDesc: str('APP_DESC', 'Yapay Zeka Destekli Kalite Yönetim Platformu'),
  appUrl: str('APP_URL', 'http://localhost:5173'),
  port: num('PORT', 3000),
  nodeEnv: str('NODE_ENV', 'development'),
  isProd: str('NODE_ENV', 'development') === 'production',

  databaseUrl: str('DATABASE_URL', ''),

  jwtSecret: str('JWT_SECRET', 'insecure-dev-secret'),
  jwtAccessTtl: str('JWT_ACCESS_TTL', '15m'),
  jwtRefreshTtl: str('JWT_REFRESH_TTL', '7d'),
  encryptionKey: str('ENCRYPTION_KEY', ''),
  bcryptRounds: num('BCRYPT_ROUNDS', 12),

  rateLimitWindow: num('RATE_LIMIT_WINDOW', 60),
  rateLimitMax: num('RATE_LIMIT_MAX', 100),
  rateLimitAuthMax: num('RATE_LIMIT_AUTH_MAX', 10),

  corsOrigins: str('CORS_ORIGINS', '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean),

  refreshCookieName: str('REFRESH_COOKIE_NAME', 'akademiq_rt'),
  cookieSecure: bool('COOKIE_SECURE', false),
  cookieSameSite: str('COOKIE_SAMESITE', 'lax') as 'lax' | 'strict' | 'none',

  smtp: {
    host: str('SMTP_HOST', ''),
    port: num('SMTP_PORT', 587),
    secure: bool('SMTP_SECURE', false),
    user: str('SMTP_USER', ''),
    pass: str('SMTP_PASS', ''),
    from: str('SMTP_FROM', 'AkademiQ <no-reply@example.com>'),
  },

  /** Production: built SPA served by the API when this dir exists. */
  webDistDir: str('WEB_DIST_DIR', './apps/web/dist'),

  uploadsDir: str('UPLOADS_DIR', './data/uploads'),
  recordingsDir: str('RECORDINGS_DIR', './data/recordings'),
  tmpDir: str('TMP_DIR', './data/tmp'),
  maxUploadMb: num('MAX_UPLOAD_MB', 500),
  maxImagesPerUser: num('MAX_IMAGES_PER_USER', 9),
  avatarMaxSize: num('AVATAR_MAX_SIZE', 400),

  /**
   * Kurum içi AI sağlayıcısı (OpenAI uyumlu). Varsayılan: LM Studio üzerinde
   * barındırılan Qwen 3.5 9B. Anahtar zorunlu değildir; bulut sağlayıcıya
   * dönülürse AI_API_KEY tanımlamak yeterlidir.
   */
  ai: {
    apiKey: str('AI_API_KEY', ''),
    baseUrl: str('AI_BASE_URL', 'http://localhost:1234/v1').replace(/\/+$/, ''),
    model: str('AI_MODEL', 'qwen/qwen3.5-9b'),
    fallbackModels: str('AI_FALLBACK_MODELS', '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
    // Qwen 3.5 akıl yürütmesi de bu bütçeden harcanır; düşük değerde yanıt
    // boş dönebiliyor (doğrulandı), bu yüzden bol tutuluyor.
    maxTokens: num('AI_MAX_TOKENS', 16384),
    temperature: num('AI_TEMPERATURE', 0.4),
    /**
     * KRİTİK: Qwen 3.5 varsayılan olarak uzun uzun akıl yürütüyor ve bütçenin
     * tamamını buna harcayıp BOŞ içerik dönebiliyor (canlı doğrulandı: 1200
     * token → 0 karakter cevap). 'none' düşünmeyi tamamen kapatır; aynı
     * istek 10 sn yerine 0.6 sn'de ve dolu yanıtla döner. Boş bırakılırsa
     * parametre hiç gönderilmez (diğer sağlayıcılarla uyum için).
     */
    reasoningEffort: str('AI_REASONING_EFFORT', 'none'),
    /** Kendi sunucumuzda kota yok: istekler arası bekleme varsayılan 0. */
    requestIntervalMs: num('AI_REQUEST_INTERVAL_MS', 0),
    timeoutMs: num('AI_TIMEOUT_MS', 180000),
  },

  uniPool: {
    max: num('UNI_POOL_MAX', 5),
    idleTimeoutMs: num('UNI_POOL_IDLE_TIMEOUT_MS', 60000),
    connectTimeoutMs: num('UNI_DB_CONNECT_TIMEOUT_MS', 8000),
  },

  logLevel: str('LOG_LEVEL', 'info'),
  defaultLocale: str('DEFAULT_LOCALE', 'tr'),
};

// Üretimde varsayılan/örnek JWT anahtarıyla açılma: kaynak herkese açık.
if (config.isProd && ['insecure-dev-secret', 'change-me'].includes(config.jwtSecret)) {
  throw new Error('Production ortamında JWT_SECRET güçlü ve benzersiz bir değer olmalıdır.');
}

export type AppConfig = typeof config;
