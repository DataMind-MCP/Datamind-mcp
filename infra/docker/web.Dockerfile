# syntax=docker/dockerfile:1.7
# DataMind web tier: the built React app served by Nginx, which is also the only public
# entry point (TLS, security headers, /api proxy to the Host, Server-Sent Events).
# Build from the repository root:
#   docker build -f infra/docker/web.Dockerfile -t datamind-web .
#
# Base images pinned by tag and index digest (verified 2026-12-31).
ARG NODE_IMAGE=node:24-bookworm-slim@sha256:57701ab7c5e907b8a28c043c4ae5dad66156fc2016bc05602f07d688cf2c0202
ARG NGINX_IMAGE=nginx:1.28-alpine@sha256:a8b39bd9cf0f83869a2162827a0caf6137ddf759d50a171451b335cecc87d236

FROM ${NODE_IMAGE} AS build
WORKDIR /app/client
COPY client/package.json client/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY client/ ./
# Same-origin build: no VITE_* variable is needed (an absolute API URL is refused).
RUN npm run build

FROM ${NGINX_IMAGE} AS runtime
COPY --from=build /app/client/dist /usr/share/nginx/html
COPY infra/nginx/modes /opt/datamind/nginx/modes
COPY infra/nginx/snippets /etc/nginx/snippets
COPY infra/nginx/nginx.conf /etc/nginx/nginx.conf
COPY infra/nginx/datamind-select-config.sh /usr/local/bin/datamind-select-config
COPY infra/nginx/40-datamind-config.sh /docker-entrypoint.d/40-datamind-config.sh
RUN chmod 755 /usr/local/bin/datamind-select-config /docker-entrypoint.d/40-datamind-config.sh \
 && mkdir -p /var/www/certbot \
 && rm -f /etc/nginx/conf.d/default.conf
# Nginx workers run as the unprivileged `nginx` user; only the master process binds 80/443.
EXPOSE 80 443
HEALTHCHECK --interval=15s --timeout=4s --start-period=10s --retries=5 \
  CMD wget -q -O /dev/null http://127.0.0.1/healthz || exit 1
