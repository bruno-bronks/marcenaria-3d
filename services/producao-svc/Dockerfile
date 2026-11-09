# syntax=docker/dockerfile:1.7
# Build a partir da raiz do monorepo:  docker build -f services/producao-svc/Dockerfile -t esquadro-producao-svc .

FROM node:22.19.0-bookworm-slim AS build
RUN npm install -g pnpm@10.34.8 --no-fund --no-audit
WORKDIR /repo
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml ./
COPY packages/core/package.json packages/core/
COPY packages/identidade/package.json packages/identidade/
COPY services/producao-svc/package.json services/producao-svc/
RUN pnpm install --frozen-lockfile --filter producao-svc...
COPY packages/core/src packages/core/src
COPY packages/identidade/src packages/identidade/src
COPY services/producao-svc/src services/producao-svc/src
COPY services/producao-svc/tsup.config.ts services/producao-svc/
RUN pnpm --filter producao-svc build

FROM gcr.io/distroless/nodejs22-debian12:nonroot AS runtime
ARG SERVICE_VERSION=0.0.0-dev
ENV NODE_ENV=production SERVICE_VERSION=${SERVICE_VERSION} PORT=8080
LABEL org.opencontainers.image.title="esquadro-producao-svc" \
      org.opencontainers.image.source="https://github.com/bruno-bronks/marcenaria-3d" \
      org.opencontainers.image.licenses="LicenseRef-Proprietary"
WORKDIR /app
COPY --from=build --chown=nonroot:nonroot /repo/services/producao-svc/dist/main.js ./main.js
USER nonroot
EXPOSE 8080
CMD ["main.js"]
