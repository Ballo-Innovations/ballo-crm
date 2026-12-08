# syntax=docker/dockerfile:1
# Targets:
#   runner  - the Next.js app (standalone output), what dev/stage/prod run
#   migrate - full node_modules + prisma, for `prisma migrate deploy` and `pnpm db:seed`
FROM node:22-alpine AS base
RUN apk add --no-cache openssl && corepack enable
WORKDIR /app

FROM base AS deps
COPY package.json pnpm-lock.yaml ./
# postinstall runs `prisma generate`, which needs the schema.
COPY prisma ./prisma
RUN pnpm install --frozen-lockfile

FROM deps AS build
COPY . .
ENV NEXT_TELEMETRY_DISABLED=1
# next build type-checks the whole app in one process; past ~2 GB (Node's default heap) it
# aborts with "JavaScript heap out of memory". 3 GB matches the verify gate's typecheck limit.
ENV NODE_OPTIONS=--max-old-space-size=3072
# Type-check and lint already passed in pnpm verify; see next.config.ts.
ENV SKIP_BUILD_CHECKS=1
RUN pnpm build

FROM deps AS migrate
COPY tsconfig.json ./
# The seed imports a few app modules (starter templates, sector types).
COPY src ./src
CMD ["pnpm", "exec", "prisma", "migrate", "deploy"]

FROM base AS runner
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 HOSTNAME=0.0.0.0 PORT=3000
RUN addgroup -S app && adduser -S app -G app
COPY --from=build /app/public ./public
COPY --from=build --chown=app:app /app/.next/standalone ./
COPY --from=build --chown=app:app /app/.next/static ./.next/static
USER app
EXPOSE 3000
CMD ["node", "server.js"]
