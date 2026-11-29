# Criol (versão web): o app compilado, servido por um servidor Node pequeno que também guarda os
# dados de cada usuário (perfil, histórico, configurações e fila) em /data.

FROM --platform=$BUILDPLATFORM node:24-alpine AS build
WORKDIR /app
RUN corepack enable && corepack prepare pnpm@11.5.2 --activate
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
# A versão web não precisa do Electron.
ENV ELECTRON_SKIP_BINARY_DOWNLOAD=1
RUN pnpm install --frozen-lockfile
COPY . .
RUN pnpm run build:web

FROM node:24-alpine
LABEL org.opencontainers.image.title="Criol" \
      org.opencontainers.image.description="Player de música para Navidrome/Subsonic e Jellyfin" \
      org.opencontainers.image.source="https://github.com/tiqui/Criol"

# su-exec: começa como root só para liberar a pasta de dados e roda o app como "node".
RUN apk add --no-cache su-exec
WORKDIR /app
COPY --from=build /app/out/web /app/web
COPY docker/server.mjs /app/server.mjs
COPY --chmod=755 docker/entrypoint.sh /app/entrypoint.sh

# Servidor pré-configurado (opcional) e pasta dos dados dos usuários.
ENV CRIOL_SERVER_URL="" CRIOL_SERVER_TYPE="" CRIOL_SERVER_NAME="" CRIOL_SERVER_LOCK="false" \
    CRIOL_DATA_DIR="/data" PORT="9180" NODE_ENV="production"
VOLUME /data

EXPOSE 9180
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 CMD wget -q -O /dev/null http://127.0.0.1:9180/ || exit 1
ENTRYPOINT ["/app/entrypoint.sh"]
