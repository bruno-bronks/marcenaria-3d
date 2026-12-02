# syntax=docker/dockerfile:1.7
# Build a partir da raiz do monorepo:  docker build -f services/projeto-svc/Dockerfile -t esquadro-projeto-svc .
# Em CI as imagens base são fixadas por digest (Renovate atualiza) — docs/09-qualidade/sast-sbom.md §4.

FROM node:22.19.0-bookworm-slim AS build
# corepack do Node 22.12 tem chaves de assinatura do npm desatualizadas → pnpm fixado via npm
RUN npm install -g pnpm@10.34.8 --no-fund --no-audit
WORKDIR /repo
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml ./
COPY packages/core/package.json packages/core/
COPY packages/editor-estado/package.json packages/editor-estado/
COPY packages/identidade/package.json packages/identidade/
COPY services/projeto-svc/package.json services/projeto-svc/
RUN pnpm install --frozen-lockfile --filter projeto-svc...
COPY packages/core/src packages/core/src
COPY packages/editor-estado/src packages/editor-estado/src
COPY packages/identidade/src packages/identidade/src
COPY services/projeto-svc/src services/projeto-svc/src
COPY services/projeto-svc/tsup.config.ts services/projeto-svc/
RUN pnpm --filter projeto-svc build

FROM gcr.io/distroless/nodejs22-debian12:nonroot AS runtime
ARG SERVICE_VERSION=0.0.0-dev
ENV NODE_ENV=production SERVICE_VERSION=${SERVICE_VERSION} PORT=8080
LABEL org.opencontainers.image.title="esquadro-projeto-svc" \
      org.opencontainers.image.source="https://github.com/bruno-bronks/marcenaria-3d" \
      org.opencontainers.image.licenses="LicenseRef-Proprietary"
WORKDIR /app
COPY --from=build --chown=nonroot:nonroot /repo/services/projeto-svc/dist/main.js ./main.js
# Boas práticas globais (SPEC-006 R7.2; ADR-0024 §4): sincronizadas no início, ao lado do main.js (/app/conhecimento).
COPY --chown=nonroot:nonroot services/projeto-svc/conhecimento ./conhecimento
USER nonroot
EXPOSE 8080
CMD ["main.js"]
