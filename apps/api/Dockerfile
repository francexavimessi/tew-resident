# The API, the worker and the CLI, one image (plan A6):
#   node dist/server.js | node dist/worker.js | node dist/cli.js <command>
#
#   docker build -f apps/api/Dockerfile --build-arg APP_VERSION=<sha> .     (from the repo root)
#
# Plain Dockerfile syntax only, so it also builds without BuildKit. The settings come from the
# environment of the container (apps/api/src/config/env.ts); none are in the image.

FROM node:24-slim AS base
WORKDIR /app
ENV CI=true COREPACK_ENABLE_DOWNLOAD_PROMPT=0
# The manifests of every workspace package: the lockfile covers them all.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
COPY packages/shared/package.json packages/shared/
COPY e2e/package.json e2e/
# pnpm, in the version of `packageManager`.
RUN corepack enable && corepack install

# What dist/ needs at run time.
FROM base AS prod-deps
RUN pnpm install --frozen-lockfile --prod --filter '@tew-resident/api...'

FROM prod-deps AS build
RUN pnpm install --frozen-lockfile --filter '@tew-resident/api...'
COPY tsconfig.base.json ./
COPY packages/shared packages/shared
COPY apps/api apps/api
RUN pnpm --filter @tew-resident/api build

FROM node:24-slim AS fonts
RUN apt-get update && apt-get install -y --no-install-recommends fonts-noto-core

FROM node:24-slim
ENV NODE_ENV=production HOST=0.0.0.0 PORT=4000 UPLOADS_DIR=/data/uploads
# For the text of the placeholder picture (src/storage/placeholder.ts): the settings of fontconfig,
# and Noto Sans for Thai and Latin. Without them every letter is a box.
RUN apt-get update \
  && apt-get install -y --no-install-recommends fontconfig-config \
  && rm -rf /var/lib/apt/lists/*
COPY --from=fonts \
  /usr/share/fonts/truetype/noto/NotoSans-Regular.ttf \
  /usr/share/fonts/truetype/noto/NotoSans-Bold.ttf \
  /usr/share/fonts/truetype/noto/NotoSansThai-Regular.ttf \
  /usr/share/fonts/truetype/noto/NotoSansThai-Bold.ttf \
  /usr/share/fonts/truetype/noto/
# A new volume mounted here starts with this owner, so the process can write to it.
RUN mkdir -p /data/uploads && chown node:node /data/uploads

# The layout of the workspace: pnpm's links are relative to it.
WORKDIR /app/apps/api
COPY --from=prod-deps /app/node_modules /app/node_modules
COPY --from=prod-deps /app/apps/api/node_modules ./node_modules
COPY apps/api/package.json ./
COPY apps/api/drizzle ./drizzle
COPY apps/api/seed ./seed
COPY --from=build /app/apps/api/dist ./dist

USER node
EXPOSE 4000
HEALTHCHECK --interval=10s --timeout=3s --start-period=30s --start-interval=1s --retries=3 \
  CMD ["node", "-e", "fetch(`http://127.0.0.1:${process.env.PORT}/api/health/live`).then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
CMD ["node", "dist/server.js"]
# Last, because it changes with every release. /api/health shows it.
ARG APP_VERSION=dev
ENV APP_VERSION=$APP_VERSION
