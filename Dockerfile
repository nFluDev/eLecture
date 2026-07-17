# ============================================================
# AkademiQ — tek imaj: API + build edilmiş web SPA
# Dokploy'da tek servis olarak çalışır (project.md §17).
#
# Kalıcı dosyalar için Dokploy'da Advanced → Mounts → Volume Mount:
#   /app/uploads    → uploads volume
#   /app/recordings → recordings volume
# ============================================================

FROM node:22-bookworm-slim AS build

# openssl: Prisma engine gereksinimi
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates git \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# Önce manifest'ler — bağımlılık katmanı cache'lenir
COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
COPY packages/shared/package.json packages/shared/
RUN npm ci

# Kaynak kod + build (Cache-bust to force rebuild)
# Timestamp: 2026-07-18T00:18:00
COPY . .
RUN npm run prisma:generate \
  && npm run build

# ------------------------------------------------------------

FROM node:22-bookworm-slim

RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app
ENV NODE_ENV=production

# Uygulama (node_modules dahil — CLI ve seed ts-node ile container içinden çalışır, §17)
COPY --from=build /app /app

# Kalıcı dizin varsayılanları (volume mount hedefleri)
ENV UPLOADS_DIR=/app/uploads \
    RECORDINGS_DIR=/app/recordings \
    TMP_DIR=/app/tmp \
    WEB_DIST_DIR=/app/apps/web/dist \
    PORT=3000

RUN mkdir -p /app/uploads /app/recordings /app/tmp \
  && chmod +x /app/docker-entrypoint.sh

EXPOSE 3000

ENTRYPOINT ["/app/docker-entrypoint.sh"]
