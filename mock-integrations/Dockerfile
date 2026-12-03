# syntax=docker/dockerfile:1
# mock-integrations: the Express service on port 4100 used when INTEGRATION_MODE=mock.
FROM node:22-alpine
RUN corepack enable
WORKDIR /app
ENV NODE_ENV=production PORT=4100

COPY package.json pnpm-lock.yaml ./
RUN pnpm install --prod --frozen-lockfile

COPY src ./src
# Lead source feeds (E13-05), copied from the app by scripts/sync-lead-feeds.mjs.
COPY feeds ./feeds

USER node
EXPOSE 4100
# node:22-alpine has Node's built-in fetch, so the healthcheck needs no curl or wget.
HEALTHCHECK --interval=10s --timeout=3s --start-period=5s --retries=5 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:' + (process.env.PORT || 4100) + '/health').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
CMD ["node", "src/server.js"]
