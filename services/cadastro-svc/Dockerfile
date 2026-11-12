# syntax=docker/dockerfile:1.7
# Build a partir da raiz do monorepo:  docker build -f services/cadastro-svc/Dockerfile -t esquadro-cadastro-svc .

FROM node:22.19.0-bookworm-slim AS build
RUN npm install -g pnpm@10.34.8 --no-fund --no-audit
WORKDIR /repo
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml ./
COPY packages/identidade/package.json packages/identidade/
COPY services/cadastro-svc/package.json services/cadastro-svc/
RUN pnpm install --frozen-lockfile --filter cadastro-svc...
COPY packages/identidade/src packages/identidade/src
COPY services/cadastro-svc/src services/cadastro-svc/src
COPY services/cadastro-svc/tsup.config.ts services/cadastro-svc/
RUN pnpm --filter cadastro-svc build

FROM gcr.io/distroless/nodejs22-debian12:nonroot AS runtime
ARG SERVICE_VERSION=0.0.0-dev
ENV NODE_ENV=production SERVICE_VERSION=${SERVICE_VERSION} PORT=8080
LABEL org.opencontainers.image.title="esquadro-cadastro-svc" \
      org.opencontainers.image.source="https://github.com/bruno-bronks/marcenaria-3d" \
      org.opencontainers.image.licenses="LicenseRef-Proprietary"
WORKDIR /app
COPY --from=build --chown=nonroot:nonroot /repo/services/cadastro-svc/dist/main.js ./main.js
USER nonroot
EXPOSE 8080
CMD ["main.js"]
