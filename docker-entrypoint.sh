#!/bin/sh
# AkademiQ boot dizisi — her (re)deploy'da güvenle tekrar çalışır:
#   1. prisma migrate deploy  → yeni migration varsa uygular, yoksa no-op
#   2. seed                   → upsert tabanlı, idempotent
#   3. API'yi başlat          → SPA'yı da aynı süreçten servis eder

echo "[akademiq] Boot başlıyor..."
echo "[akademiq] PORT=$PORT"
echo "[akademiq] NODE_ENV=$NODE_ENV"
echo "[akademiq] DATABASE_URL uzunluk: $(echo "$DATABASE_URL" | wc -c)"

echo "[akademiq] Veritabanı migration'ları uygulanıyor..."
if npx prisma migrate deploy --schema apps/api/prisma/schema.prisma; then
  echo "[akademiq] Migration tamam."
else
  echo "[akademiq] UYARI: migration başarısız oldu, uygulama yine de başlatılıyor." >&2
fi

echo "[akademiq] Seed çalıştırılıyor (idempotent)..."
if npm run seed --workspace apps/api; then
  echo "[akademiq] Seed tamam."
else
  # Seed hatası boot'u engellemez; mevcut veri korunur, uyarı loglanır.
  echo "[akademiq] UYARI: seed başarısız oldu, uygulama yine de başlatılıyor." >&2
fi

echo "[akademiq] API başlatılıyor..."
exec node apps/api/dist/main.js
