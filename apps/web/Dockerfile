# syntax=docker/dockerfile:1.7
# Build a partir da raiz do monorepo:  docker build -f apps/web/Dockerfile -t esquadro-web .
FROM node:22.19.0-bookworm-slim AS build
RUN npm install -g pnpm@10.34.8 --no-fund --no-audit
WORKDIR /repo
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml ./
COPY packages/core/package.json packages/core/
COPY packages/editor-estado/package.json packages/editor-estado/
COPY apps/web/package.json apps/web/
RUN pnpm install --frozen-lockfile --filter @esquadro/web...
COPY packages/core/src packages/core/src
COPY packages/editor-estado/src packages/editor-estado/src
COPY apps/web apps/web
# Fonte única das páginas /termos e /privacidade (geradas no build). Exige "!docs/legal" no .dockerignore da raiz.
COPY docs/legal docs/legal
# Fonte única das páginas /ajuda e /ajuda/<tema> (F6.2). Exige "!docs/ajuda" no .dockerignore da raiz.
COPY docs/ajuda docs/ajuda
RUN pnpm --filter @esquadro/web exec vite build

FROM nginxinc/nginx-unprivileged:1.30.4-alpine AS runtime
LABEL org.opencontainers.image.title="esquadro-web" \
      org.opencontainers.image.source="https://github.com/bruno-bronks/marcenaria-3d" \
      org.opencontainers.image.licenses="LicenseRef-Proprietary"
COPY apps/web/nginx.conf /etc/nginx/nginx.conf
COPY --from=build /repo/apps/web/dist /usr/share/nginx/html
USER 101
EXPOSE 8080
