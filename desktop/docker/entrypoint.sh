#!/bin/sh
# Libera a pasta de dados para o usuário "node" (volumes novos chegam como root) e inicia o Criol.
set -eu
mkdir -p "${CRIOL_DATA_DIR:-/data}"
chown -R node:node "${CRIOL_DATA_DIR:-/data}" 2>/dev/null || true
exec su-exec node node /app/server.mjs
