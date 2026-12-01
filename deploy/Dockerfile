# syntax=docker/dockerfile:1
# Starling production images. Build context is the repo root:
#   docker build -f deploy/Dockerfile --target api -t starling-api .
# Targets: api (Hono server), web (static build behind a tiny Caddy), cron (nightly pg_dump + R2 copy).
# ---- API build: server `npm ci`, then esbuild -> dist/index.js + dist/migrate.js ----
FROM node:22-alpine AS server-build
WORKDIR /app/server
COPY server/package.json server/package-lock.json ./
RUN npm ci
COPY server/ ./
RUN npm run build

# ---- API runtime: production deps only, non-root ----
FROM node:22-alpine AS api
ENV NODE_ENV=production PORT=8787 HOST=0.0.0.0 PROBLEMS_DIR=/app/problems
WORKDIR /app
COPY server/package.json server/package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY --from=server-build /app/server/dist ./dist
# node dist/migrate.js reads ./drizzle relative to the working directory (MIGRATIONS_DIR overrides).
COPY server/drizzle ./drizzle
# The API reads the web app's problem JSONs at startup (PROBLEMS_DIR).
COPY src/problems /app/problems
USER node
EXPOSE 8787
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD wget -q -O /dev/null "http://127.0.0.1:${PORT}/api/health" || exit 1
# Migrate, then serve; `exec` replaces the shell so SIGTERM reaches node.
CMD ["sh", "-c", "node dist/migrate.js && exec node dist/index.js"]

# ---- Web build: tsc + vite build -> /app/dist ----
FROM node:22-alpine AS web-build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY index.html tsconfig.json vite.config.ts ./
COPY public ./public
COPY src ./src
RUN npm run build

# ---- Web runtime: static files only. TLS, headers and CSP live in the edge Caddy (deploy/starling.caddy) ----
FROM caddy:2-alpine AS web
COPY deploy/web.Caddyfile /etc/caddy/Caddyfile
COPY --from=web-build /app/dist /srv
USER 65534:65534
EXPOSE 8080

# ---- Cron: daily backup (pg_dump 16 + rclone for R2) ----
FROM postgres:16-alpine AS cron
RUN apk add --no-cache rclone && mkdir -p /app/deploy /backups && chown 70:70 /backups
COPY deploy/cron.sh deploy/backup.sh deploy/restore.sh /app/deploy/
ENTRYPOINT []
USER postgres
CMD ["sh", "/app/deploy/cron.sh"]
