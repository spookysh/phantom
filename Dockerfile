# syntax=docker/dockerfile:1.7
# Spooky CMS — Self-Hosted Single-Container Image (Apache-2.0)
# Runs either the `kage` (Ghost 6.80-compatible) or `fumi` (WordPress 7.1.5-compatible) engine.

FROM oven/bun:1-alpine AS builder
WORKDIR /app

RUN corepack enable && corepack prepare pnpm@10 --activate

COPY package.json pnpm-workspace.yaml pnpm-lock.yaml tsconfig.base.json ./
COPY packages ./packages
COPY adapters ./adapters
COPY apps/standalone ./apps/standalone

RUN pnpm install --frozen-lockfile --ignore-scripts
RUN pnpm --filter @spookysh/fumi-admin build

FROM oven/bun:1-alpine AS runner
WORKDIR /app

ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=3000 \
    SPOOKY_ENGINE=kage \
    SPOOKY_DB=/data/spooky.db \
    SPOOKY_MEDIA_DIR=/data/media

COPY --from=builder /app/package.json /app/pnpm-workspace.yaml /app/tsconfig.base.json ./
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/packages ./packages
COPY --from=builder /app/adapters ./adapters
COPY --from=builder /app/apps/standalone ./apps/standalone

RUN mkdir -p /data/media && chown -R bun:bun /data /app

USER bun
VOLUME ["/data"]
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD bun -e 'fetch("http://127.0.0.1:" + (process.env.PORT || 3000) + "/healthz").then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))'

ENTRYPOINT ["bun", "apps/standalone/src/cli.ts"]
CMD ["--engine", "kage", "--port", "3000", "--db", "/data/spooky.db"]
