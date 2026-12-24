# The web app: the standalone server of `next build` (plan A6).
#
#   docker build -f apps/web/Dockerfile --build-arg APP_VERSION=<sha> .     (from the repo root)
#
# Plain Dockerfile syntax only, so it also builds without BuildKit. The build downloads the fonts
# of app/layout.tsx from Google. The settings (PUBLIC_SITE_URL, API_INTERNAL_URL,
# TURNSTILE_SITE_KEY) are read when the server runs, so one image serves any domain.

FROM node:24-slim AS base
WORKDIR /app
ENV CI=true COREPACK_ENABLE_DOWNLOAD_PROMPT=0 NEXT_TELEMETRY_DISABLED=1
# The manifests of every workspace package: the lockfile covers them all.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
COPY packages/shared/package.json packages/shared/
COPY e2e/package.json e2e/
# pnpm, in the version of `packageManager`.
RUN corepack enable && corepack install

FROM base AS build
RUN pnpm install --frozen-lockfile --filter '@tew-resident/web...'
COPY tsconfig.base.json ./
COPY packages/shared packages/shared
COPY apps/web apps/web
RUN pnpm --filter @tew-resident/web build

FROM node:24-slim
# HOSTNAME is where server.js listens; Docker sets it to the container's name otherwise.
ENV NODE_ENV=production HOSTNAME=0.0.0.0 PORT=3000 NEXT_TELEMETRY_DISABLED=1
WORKDIR /app/apps/web
# server.js and the traced node_modules, then what `next build` leaves out of them. The app has no
# public/ folder; one would be copied here too.
COPY --from=build /app/apps/web/.next/standalone /app
COPY --from=build /app/apps/web/.next/static ./.next/static

USER node
EXPOSE 3000
HEALTHCHECK --interval=10s --timeout=3s --start-period=30s --start-interval=1s --retries=3 \
  CMD ["node", "-e", "fetch(`http://127.0.0.1:${process.env.PORT}/healthz`).then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
CMD ["node", "server.js"]
# Last, because it changes with every release.
ARG APP_VERSION=dev
ENV APP_VERSION=$APP_VERSION
