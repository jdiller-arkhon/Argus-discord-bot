# Build from the repository root:
#   docker build -f bots/roster/Dockerfile -t arkhon/roster-bot .
FROM node:22-bookworm-slim AS base
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH
RUN corepack enable
WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY packages/shared/package.json packages/shared/
COPY bots/roster/package.json bots/roster/

# better-sqlite3 is native. When no prebuilt binary matches this Node version it
# compiles, which needs a toolchain; the headers come from the image itself.
FROM base AS toolchain
RUN apt-get update \
  && apt-get install -y --no-install-recommends python3 make g++ \
  && rm -rf /var/lib/apt/lists/*
ENV npm_config_nodedir=/usr/local

FROM toolchain AS build
RUN pnpm install --frozen-lockfile --filter "@arkhon/roster-bot..."
COPY packages/shared/src packages/shared/src
COPY packages/shared/tsconfig.json packages/shared/
COPY bots/roster/src bots/roster/src
COPY bots/roster/tsconfig.json bots/roster/
RUN pnpm exec tsc -b bots/roster

FROM toolchain AS prod-deps
RUN pnpm install --frozen-lockfile --prod --filter "@arkhon/roster-bot..."

# The runtime image has no compiler: only the installed dependencies are copied in.
FROM base AS runtime
ENV NODE_ENV=production
COPY --from=prod-deps /app/node_modules node_modules
COPY --from=prod-deps /app/packages/shared/node_modules packages/shared/node_modules
COPY --from=prod-deps /app/bots/roster/node_modules bots/roster/node_modules
COPY --from=build /app/packages/shared/dist packages/shared/dist
COPY --from=build /app/bots/roster/dist bots/roster/dist
COPY bots/roster/faq.json bots/roster/
COPY --chmod=755 bots/roster/docker-entrypoint.sh /usr/local/bin/roster-entrypoint
RUN mkdir -p /app/data && chown node:node /app/data
WORKDIR /app/bots/roster
ENV ROSTER_DB_PATH=/app/data/roster.sqlite
EXPOSE 8080
VOLUME ["/app/data"]
# Starts as root only to give `node` the data directory, then runs as `node`.
ENTRYPOINT ["roster-entrypoint"]
CMD ["node", "dist/index.js"]
