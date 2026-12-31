# syntax=docker/dockerfile:1.7
# DataMind Host (Node.js 24). Build from the repository root:
#   docker build -f infra/docker/host.Dockerfile --target runtime -t datamind-host .
#
# Targets
#   runtime  production image: compiled code and production dependencies only
#   tools    one-shot image for `prisma migrate deploy` and the account seed
#            (needs the Prisma CLI and tsx, so it keeps the dev dependencies)
#
# Base image pinned by tag and index digest (verified 2026-12-31).
ARG NODE_IMAGE=node:24-bookworm-slim@sha256:57701ab7c5e907b8a28c043c4ae5dad66156fc2016bc05602f07d688cf2c0202

FROM ${NODE_IMAGE} AS base
WORKDIR /app/host

# ---- build: all dependencies, Prisma client, TypeScript -> dist ----
FROM base AS build
# The Prisma schema and config come first because `npm ci` runs `prisma generate`.
COPY host/package.json host/package-lock.json host/prisma.config.ts ./
COPY host/prisma ./prisma
RUN npm ci --no-audit --no-fund
COPY host/tsconfig.json ./
COPY host/src ./src
RUN npx prisma generate && npm run build

# ---- tools: migrations and seed (run on demand, not part of the running stack) ----
FROM build AS tools
ENV NODE_ENV=production npm_config_cache=/tmp/.npm
USER node
CMD ["npx", "prisma", "migrate", "deploy"]

# ---- prod-deps: production dependencies only ----
FROM base AS prod-deps
COPY host/package.json host/package-lock.json ./
# --ignore-scripts: the postinstall hook runs `prisma generate`, which needs the CLI
# (a dev dependency). The generated client is compiled into dist by the build stage.
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund && npm cache clean --force

# ---- runtime ----
FROM base AS runtime
ENV NODE_ENV=production PORT=4000
COPY --from=prod-deps /app/host/node_modules ./node_modules
COPY --from=build /app/host/dist ./dist
COPY host/package.json ./
USER node
EXPOSE 4000
HEALTHCHECK --interval=15s --timeout=5s --start-period=40s --retries=5 \
  CMD node -e "fetch('http://127.0.0.1:4000/api/v1/health/live').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "dist/server.js"]
