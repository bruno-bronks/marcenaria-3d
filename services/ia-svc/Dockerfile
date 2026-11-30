# syntax=docker/dockerfile:1.7
# Build com contexto na pasta do serviço:  docker build -t esquadro-ia-svc services/ia-svc
#
# Imagens fixadas por digest (o Renovate, com docker:pinDigests, propõe as atualizações).
# Runtime: distroless "cc" (glibc + libgcc, sem shell) com o CPython 3.12 do python-build-standalone instalado pelo uv.
# A distroless "python3" do Debian 12 traz Python 3.11, e a do Debian 13 traz 3.13; o serviço exige 3.12 (ADR-0023).

FROM ghcr.io/astral-sh/uv:0.13.9@sha256:d3b601f0c7b118bc1753febf7c41cc80981df678445e0254284eecf84db79a7d AS uv

FROM python:3.12.16-slim-bookworm@sha256:44cf1793efa7c7a476bb0f2cff81443f4a072c90c1cb127e2924933daa3e8c64 AS build
COPY --from=uv /uv /usr/local/bin/uv
ENV UV_COMPILE_BYTECODE=1 \
    UV_LINK_MODE=copy \
    UV_PYTHON_PREFERENCE=only-managed \
    UV_PYTHON_INSTALL_DIR=/opt/python \
    UV_PROJECT_ENVIRONMENT=/app/.venv
WORKDIR /src
# Interpretador fixo; sem testes da stdlib, Tcl/Tk, pip e cabeçalhos C (não usados em runtime).
RUN uv python install 3.12.16 \
 && cd /opt/python/cpython-3.12.16-linux-x86_64-gnu \
 && rm -rf include lib/tcl* lib/tk* lib/itcl* lib/thread* lib/libtcl* lib/libtk* \
           lib/python3.12/test lib/python3.12/idlelib lib/python3.12/tkinter lib/python3.12/ensurepip \
           lib/python3.12/lib2to3 lib/python3.12/site-packages/pip*
COPY pyproject.toml uv.lock ./
# Só dependências de produção, exatamente as do uv.lock (com hashes); falha se o lock estiver desatualizado.
RUN uv sync --frozen --no-dev --no-install-project --python 3.12.16
COPY src ./src
# O pacote entra no venv como instalação normal (não editável): o runtime não precisa da pasta src.
RUN uv sync --frozen --no-dev --no-editable --python 3.12.16

FROM gcr.io/distroless/cc-debian12:nonroot@sha256:9dac0a79194e45a7da0158a9c6da57b217585af0786db3845d1f0ec1a0dd182f AS runtime
ARG SERVICE_VERSION=0.0.0-dev
ENV SERVICE_VERSION=${SERVICE_VERSION} PORT=8080 \
    PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 IA_PROMPTS_DIR=/app/prompts \
    PATH=/app/.venv/bin:/usr/bin:/bin
LABEL org.opencontainers.image.title="esquadro-ia-svc" \
      org.opencontainers.image.source="https://github.com/bruno-bronks/marcenaria-3d" \
      org.opencontainers.image.licenses="LicenseRef-Proprietary"
# Mesmo caminho do build: o python do venv é um link para o interpretador em /opt/python.
# Arquivos do root, só leitura para o usuário 65532 (além do readOnlyRootFilesystem do chart).
COPY --from=build /opt/python /opt/python
COPY --from=build /app/.venv /app/.venv
# Prompts versionados (SPEC-006 R15): lidos na partida; a versão (hash) vai em cada log.
COPY prompts /app/prompts
WORKDIR /app
USER 65532:65532
EXPOSE 8080
# 1 worker assíncrono (VPS de 2 núcleos, ADR-0023 §1); log de acesso desligado (o app registra sem IP nem query).
ENTRYPOINT ["/app/.venv/bin/python", "-m", "uvicorn"]
CMD ["ia_svc.main:app", "--host", "0.0.0.0", "--port", "8080", "--workers", "1", "--no-access-log", "--timeout-graceful-shutdown", "20"]
