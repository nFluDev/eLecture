# ============================================================
# AkademiQ — tek imaj: API + build edilmiş web SPA
# Dokploy'da tek servis olarak çalışır.
#
# Kalıcı dosyalar için Dokploy'da Advanced → Mounts → Volume Mount:
#   /app/data  → kalıcı veri volume'u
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

# Kaynak kod + build
COPY . .
RUN npm run prisma:generate \
  && npm run build

# ------------------------------------------------------------

FROM node:22-bookworm-slim

RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates curl \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app
ENV NODE_ENV=production

# Uygulama (node_modules dahil)
COPY --from=build /app /app

# Kalıcı dizin varsayılanları (volume mount hedefleri)
# NODE_EXTRA_CA_CERTS: mis.yokak.gov.tr TLS zincirinde ara sertifika eksik
# gönderiyor (Sectigo DV R36); Node'un güven deposuna EK olarak yüklenir.
ENV UPLOADS_DIR=/app/data/uploads \
    RECORDINGS_DIR=/app/data/recordings \
    TMP_DIR=/app/data/tmp \
    WEB_DIST_DIR=/app/apps/web/dist \
    NODE_EXTRA_CA_CERTS=/app/apps/api/certs/yokak-ca-chain.pem

RUN mkdir -p /app/data/uploads /app/data/recordings /app/data/tmp \
  && chmod +x /app/docker-entrypoint.sh

# Dokploy bu port'u kullanır — .env'deki PORT ile eşleşmeli
EXPOSE 3001

# Sağlık kontrolü — Dokploy/Traefik container'ın canlı olduğunu anlar
HEALTHCHECK --interval=15s --timeout=5s --start-period=30s --retries=3 \
  CMD curl -f http://localhost:3001/api/health || exit 1

CMD ["/app/docker-entrypoint.sh"]
