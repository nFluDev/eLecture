#!/bin/sh
# AkademiQ boot dizisi — her (re)deploy'da güvenle tekrar çalışır:
#   1. prisma migrate deploy  → yeni migration varsa uygular, yoksa no-op
#   2. seed                   → upsert tabanlı, idempotent (202 üniversite + demo)
#   3. API'yi başlat          → SPA'yı da aynı süreçten servis eder
set -e

echo "[akademiq] Veritabanı migration'ları uygulanıyor..."
npx prisma migrate deploy --schema apps/api/prisma/schema.prisma

echo "[akademiq] Seed çalıştırılıyor (idempotent)..."
if npm run seed --workspace apps/api; then
  echo "[akademiq] Seed tamam."
else
  # Seed hatası boot'u engellemez; mevcut veri korunur, uyarı loglanır.
  echo "[akademiq] UYARI: seed başarısız oldu, uygulama yine de başlatılıyor." >&2
fi

echo "[akademiq] API başlatılıyor..."
exec node apps/api/dist/main.js
