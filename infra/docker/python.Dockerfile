# syntax=docker/dockerfile:1.7
# DataMind Python MCP server (Python 3.11, FastAPI + FastMCP). Build from the repository root:
#   docker build -f infra/docker/python.Dockerfile -t datamind-python .
#
# The same image runs the server and the maintenance commands (`python -m scripts.<name>`)
# that migrate, generate and load the synthetic dataset. The churn model binary is NOT in
# the image: it is mounted read-only at CHURN_ARTIFACT_DIR (see docs/deployment).
#
# Base image pinned by tag and index digest (verified 2026-12-31).
ARG PYTHON_IMAGE=python:3.11-slim-bookworm@sha256:239247b4474bd06f64928957080b8b3f0e6b889288c1d1c9cbe77ad489628254

FROM ${PYTHON_IMAGE} AS build
ENV PIP_DISABLE_PIP_VERSION_CHECK=1 PIP_NO_CACHE_DIR=1
RUN python -m venv /opt/venv
COPY server/requirements.txt /tmp/requirements.txt
# Every dependency has a manylinux wheel for x86_64 CPython 3.11, so no compiler is needed.
RUN /opt/venv/bin/pip install --require-virtualenv -r /tmp/requirements.txt

FROM ${PYTHON_IMAGE} AS runtime
ENV PATH=/opt/venv/bin:$PATH \
    PYTHONPATH=/app/server \
    PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    APP_ENV=production \
    HOST=0.0.0.0 \
    PORT=8000
RUN groupadd --system --gid 10001 datamind \
 && useradd --system --uid 10001 --gid datamind --home-dir /app --shell /usr/sbin/nologin datamind
COPY --from=build /opt/venv /opt/venv
WORKDIR /app/server
# The context is filtered by .dockerignore: no tests, no .env files, no generated data,
# no model binaries. server/models holds the committed model metadata (JSON) only.
COPY --chown=root:root server/ ./
# Writable parent for the generated dataset and its staging directory (a named volume mounts here).
RUN mkdir -p /var/lib/datamind/data && chown datamind:datamind /var/lib/datamind/data
USER datamind
EXPOSE 8000
HEALTHCHECK --interval=15s --timeout=5s --start-period=30s --retries=5 \
  CMD python -c "import urllib.request,sys; sys.exit(0 if urllib.request.urlopen('http://127.0.0.1:8000/health', timeout=4).status == 200 else 1)"
CMD ["python", "main.py"]
