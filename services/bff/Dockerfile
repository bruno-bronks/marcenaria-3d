# syntax=docker/dockerfile:1.7
# Build a partir da raiz do monorepo:  docker build -f services/bff/Dockerfile -t esquadro-bff .

FROM node:22.19.0-bookworm-slim AS build
RUN npm install -g pnpm@10.34.8 --no-fund --no-audit
WORKDIR /repo
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml ./
COPY services/bff/package.json services/bff/
RUN pnpm install --frozen-lockfile --filter bff...
COPY services/bff/src services/bff/src
COPY services/bff/tsup.config.ts services/bff/
RUN pnpm --filter bff build

FROM gcr.io/distroless/nodejs22-debian12:nonroot AS runtime
ARG SERVICE_VERSION=0.0.0-dev
ENV NODE_ENV=production SERVICE_VERSION=${SERVICE_VERSION} PORT=8080
LABEL org.opencontainers.image.title="esquadro-bff" \
      org.opencontainers.image.source="https://github.com/bruno-bronks/marcenaria-3d" \
      org.opencontainers.image.licenses="LicenseRef-Proprietary"
WORKDIR /app
COPY --from=build --chown=nonroot:nonroot /repo/services/bff/dist/main.js ./main.js
USER nonroot
EXPOSE 8080
CMD ["main.js"]
