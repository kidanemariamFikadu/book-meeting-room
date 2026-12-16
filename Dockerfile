# Book Meeting Room — production image.
#
# One process serves the JSON API and the built React bundle from the same
# origin, which is the whole point of the monolith: session cookies behave in
# production exactly as they do in development, with no CORS and no second
# deployment (docs/02-architecture.md section 9).
#
# Build:  docker build -t book-meeting-room .
# Run:    see docker-compose.prod.yml, or docs/09-configuration.md section 3.

# -----------------------------------------------------------------------------
# Stage 1 — dependencies
#
# Separated so a source-only change does not reinstall node_modules. Only the
# manifests are copied, so this layer is cached until a dependency changes.
# -----------------------------------------------------------------------------
FROM node:22-bookworm-slim AS deps

WORKDIR /app

# Workspace manifests. npm needs every workspace's package.json present before
# `npm ci` will resolve the tree.
COPY package.json package-lock.json ./
COPY shared/package.json ./shared/
COPY client/package.json ./client/
COPY server/package.json ./server/

# `npm ci` installs exactly the lockfile, and fails rather than silently
# updating it — which is what you want in a build you intend to reproduce.
#
# The retry settings are not superstition: this install pulls several hundred
# packages, and a single dropped connection on a slow or contended link fails
# the whole build. The cache mount keeps a retry from starting from nothing.
RUN --mount=type=cache,target=/root/.npm \
    npm ci --include=dev \
      --fetch-retries=5 \
      --fetch-retry-mintimeout=20000 \
      --fetch-retry-maxtimeout=120000 \
      --fetch-timeout=600000


# -----------------------------------------------------------------------------
# Stage 2 — build
# -----------------------------------------------------------------------------
FROM node:22-bookworm-slim AS build

# openssl, so Prisma's platform detection sees the real OpenSSL version when
# it generates the client. Without it the slim image reports no OpenSSL and
# Prisma generated an engine for debian-openssl-1.1.x, which the runtime
# image then could not load. The binaryTargets in schema.prisma pin this too;
# both are here because either alone is a silent failure waiting to recur.
RUN apt-get update \
  && apt-get install -y --no-install-recommends openssl \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# The whole installed tree, rather than a list of per-workspace directories.
# npm workspaces HOIST to the root `node_modules`, so `shared/node_modules` and
# friends usually do not exist at all — naming them explicitly fails the build.
# Copying the deps stage wholesale is correct however npm chose to lay it out.
COPY --from=deps /app ./

# Source last, so a code change invalidates only this layer and not the
# install above it. .dockerignore keeps node_modules out of this copy, so it
# cannot clobber what we just brought in.
COPY . .

# The Prisma client is generated code, not a published package: it must be
# generated against this schema before anything that imports it compiles.
RUN npx prisma generate

# shared -> client -> server, which is the dependency order.
RUN npm run build


# -----------------------------------------------------------------------------
# Stage 3 — production dependencies
#
# A SEPARATE, clean install rather than pruning the build tree.
#
# `npm prune --omit=dev` across a workspace monorepo leaves far too much
# behind: the first attempt shipped TypeScript, Vite, fast-check and the whole
# of lucide-react — about 100 MB of build and client tooling that a server
# process never loads. Installing from the lockfile with --omit=dev gives a
# tree that contains only what runs.
#
# Scoped to the server and shared workspaces. The CLIENT's dependencies are
# build-time only in this architecture — React, Radix and lucide-react are
# compiled into client/dist by Vite, and the server process never imports
# them. Installing the whole workspace set added ~60 MB of code that is
# already inside the bundle.
#
# `prisma generate` is deliberately NOT run here. Invoking it via npx when the
# CLI is absent makes npx install it, and the Prisma 6 CLI drags in `effect`
# and `typescript` — about 130 MB of tooling in an image meant only to run.
# The generated client is copied from the build stage instead.
#
# `--omit=peer` is what keeps that CLI out. `@prisma/client` declares `prisma`
# as an OPTIONAL PEER dependency, and npm installs optional peers by default,
# so --omit=dev alone still pulled in the CLI and its `effect`, `typescript`
# and `fast-check` tree. Omitting peers is right for a runtime image: a peer
# dependency is the consumer's to provide, and nothing here loads one at
# runtime. Migrations are run from the `migrate` stage, which does have the CLI.
# -----------------------------------------------------------------------------
FROM node:22-bookworm-slim AS prod-deps

WORKDIR /app

COPY package.json package-lock.json ./
COPY shared/package.json ./shared/
COPY client/package.json ./client/
COPY server/package.json ./server/

RUN --mount=type=cache,target=/root/.npm \
    npm ci --omit=dev --omit=peer \
      --workspace server \
      --workspace shared \
      --include-workspace-root \
      --fetch-retries=5 \
      --fetch-retry-mintimeout=20000 \
      --fetch-retry-maxtimeout=120000 \
      --fetch-timeout=600000


# -----------------------------------------------------------------------------
# Stage 4 — migrations
#
#   docker build --target migrate -t book-meeting-room-migrate .
#   docker run --rm -e DATABASE_URL=... book-meeting-room-migrate
#
# A separate image, because `prisma migrate deploy` needs the Prisma CLI and
# the runtime image deliberately does not carry it. Keeping them apart also
# keeps schema changes an explicit, observable step rather than something the
# app does to the database on startup — which is what you want when several
# instances start at once, or when a migration needs to be rolled back by a
# human who is watching.
#
# The schema and migrations come from the build stage, so this applies exactly
# the migrations that were built, not whatever is in a working copy.
# -----------------------------------------------------------------------------
FROM node:22-bookworm-slim AS migrate

RUN apt-get update \
  && apt-get install -y --no-install-recommends openssl \
  && rm -rf /var/lib/apt/lists/*

ENV NODE_ENV=production
WORKDIR /app

COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/package.json ./package.json
COPY --from=build /app/prisma       ./prisma

USER node

CMD ["npx", "prisma", "migrate", "deploy"]

# -----------------------------------------------------------------------------
# Stage 5 — runtime (the DEFAULT build target: it must stay last)
#
# No compilers, no source, no development dependencies. Only what is needed to
# run: the compiled server, the built client, the Prisma schema and migrations,
# and the production-only module tree.
# -----------------------------------------------------------------------------
FROM node:22-bookworm-slim AS runtime

# openssl is required by the Prisma query engine. tini gives us a real init so
# that SIGTERM reaches Node rather than being swallowed by PID 1 semantics —
# without it, `docker stop` kills the process instead of letting the graceful
# shutdown drain in-flight requests and stop the workers cleanly.
RUN apt-get update \
  && apt-get install -y --no-install-recommends openssl tini \
  && rm -rf /var/lib/apt/lists/*

ENV NODE_ENV=production \
    PORT=3000 \
    TZ=UTC

WORKDIR /app

COPY --from=prod-deps /app/node_modules ./node_modules
COPY --from=build     /app/package.json ./package.json

# The generated Prisma client, lifted from the build stage so the CLI that
# generates it need not be installed here. `.prisma/client` holds the
# generated code and the query engine; `@prisma/client` is the thin wrapper
# that loads it.
COPY --from=build /app/node_modules/.prisma       ./node_modules/.prisma
COPY --from=build /app/node_modules/@prisma/client ./node_modules/@prisma/client

COPY --from=build /app/shared/dist ./shared/dist
COPY --from=build /app/shared/package.json ./shared/package.json
COPY --from=build /app/server/dist ./server/dist
COPY --from=build /app/server/package.json ./server/package.json

# The client bundle. `resolveClientDist()` in server/src/static.ts walks up
# from the running module looking for `client/dist/index.html`, so the layout
# here must mirror the repository.
COPY --from=build /app/client/dist ./client/dist

# Schema and migrations travel with the image, so `prisma migrate deploy` can
# be run from this exact build rather than from a working copy that may have
# drifted.
COPY --from=build /app/prisma ./prisma

# First-run owner bootstrap. Plain Node runs it directly (type stripping, Node
# 22.18+), and it needs only @prisma/client and @node-rs/argon2, both already
# in this image:  npm run docker:prod:bootstrap
COPY scripts/bootstrap-owner.ts ./scripts/bootstrap-owner.ts

# node:22 ships an unprivileged `node` user. Running as root inside a container
# is not isolation — a container escape starts from whatever user you were.
USER node

EXPOSE 3000

# Distinct from /healthz, which an orchestrator uses to decide on a restart.
# This is the liveness probe for Docker itself.
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

ENTRYPOINT ["/usr/bin/tini", "--"]

# No --env-file here: in production the environment comes from the orchestrator,
# not from a file baked near the image (docs/08-security.md).
CMD ["node", "server/dist/index.js"]

