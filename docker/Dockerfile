# Wattska: one image serving the PWA and the API.
#
# Everything is built on the machine's own kind of processor. The last stage only copies files, and none
# of the server's libraries are compiled, so an image for another kind (a Raspberry Pi's) needs no emulator.
FROM --platform=$BUILDPLATFORM node:24-slim AS source
WORKDIR /app
COPY package.json package-lock.json ./
COPY packages/core/package.json packages/core/
COPY packages/devices/package.json packages/devices/
COPY apps/server/package.json apps/server/
COPY apps/client/package.json apps/client/

FROM source AS build
RUN npm ci --no-audit --no-fund
COPY . .
# Without .git, build-info.ts keeps the build-info.json written by `npm run docker:build`
# (or falls back to "<version>+unknown"); the client bundle and the server both read it.
RUN node scripts/build-info.ts --write && npm run build

# What the server runs on: the client's libraries are already in its bundle.
FROM source AS libraries
RUN npm ci --omit=dev --workspace=@wattska/server --no-audit --no-fund

FROM node:24-slim
ARG WATTSKA_VERSION=unknown
ARG WATTSKA_REVISION=
LABEL org.opencontainers.image.title="Wattska" \
      org.opencontainers.image.description="A self-hosted indoor-cycling game for smart trainers" \
      org.opencontainers.image.source="https://github.com/akempster/wattska" \
      org.opencontainers.image.documentation="https://github.com/akempster/wattska/blob/main/docs/deploy.md" \
      org.opencontainers.image.version="${WATTSKA_VERSION}" \
      org.opencontainers.image.revision="${WATTSKA_REVISION}" \
      org.opencontainers.image.licenses="AGPL-3.0-only"
WORKDIR /app
ENV NODE_ENV=production \
    WATTSKA_DATA_DIR=/data \
    WATTSKA_CLIENT_DIST=/app/apps/client/dist \
    PORT=8787
COPY --from=libraries /app/node_modules ./node_modules
COPY --from=build /app/package.json /app/build-info.json /app/LICENSE ./
COPY --from=build /app/scripts/build-info.ts ./scripts/
COPY --from=build /app/packages/core/package.json ./packages/core/
COPY --from=build /app/packages/core/src ./packages/core/src
COPY --from=build /app/apps/server/package.json ./apps/server/
COPY --from=build /app/apps/server/src ./apps/server/src
COPY --from=build /app/apps/client/dist ./apps/client/dist
VOLUME /data
EXPOSE 8787
HEALTHCHECK --interval=30s --timeout=3s CMD node -e "fetch('http://127.0.0.1:8787/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "apps/server/src/main.ts"]
