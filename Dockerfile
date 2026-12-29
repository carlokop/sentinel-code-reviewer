# syntax=docker/dockerfile:1
# Base image pinned by digest: a rebuild yields the same base. Bump deliberately (docker buildx imagetools inspect node:24-bookworm-slim) and build with --pull.
ARG NODE_IMAGE=node:24-bookworm-slim@sha256:115c0283a4266dd3efe6c0cd3841738842d8fd66fb8b4fd2eebbaee2ff7d27b8
FROM ${NODE_IMAGE} AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY tsconfig.json tsconfig.build.json ./
COPY src ./src
RUN npm run build && npm prune --omit=dev

FROM ${NODE_IMAGE}
# The spike (docs/spike.md) was done with 2.1.345; pin and bump deliberately (2.1.358: first tested with the 5.6 models).
ARG CLAUDE_CODE_VERSION=2.1.358
RUN apt-get update && apt-get upgrade -y && apt-get install -y --no-install-recommends git ca-certificates \
    && rm -rf /var/lib/apt/lists/* \
    && npm install -g @anthropic-ai/claude-code@${CLAUDE_CODE_VERSION} \
    && npm cache clean --force \
    # npm, npx and corepack are not needed at runtime; removing them cuts attack surface and image-scan findings.
    && rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack \
    # No setuid/setgid binaries in the image: a missing no-new-privileges then does not help escalation.
    && (find / -xdev -perm /6000 -type f -exec chmod a-s {} + 2>/dev/null || true)
WORKDIR /app
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY package.json ./
ENV NODE_ENV=production DB_PATH=/data/sentinel.db WORK_DIR=/work CONFIG_DIR=/config PORT=8080
RUN mkdir /data /work /config && chown node:node /data /work
USER node
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+process.env.PORT+'/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
ENTRYPOINT ["node", "dist/server.js"]
