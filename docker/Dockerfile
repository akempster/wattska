# Neutron: one image serving the PWA and the API.
FROM node:24-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY packages/core/package.json packages/core/
COPY packages/devices/package.json packages/devices/
COPY apps/server/package.json apps/server/
COPY apps/client/package.json apps/client/
RUN npm ci --no-audit --no-fund
COPY . .
# Without .git, build-info.ts keeps the build-info.json written by `npm run docker:build`
# (or falls back to "<version>+unknown"); the client bundle and the server both read it.
RUN node scripts/build-info.ts --write && npm run build && npm prune --omit=dev --no-audit --no-fund

FROM node:24-slim
ARG NEUTRON_VERSION=unknown
LABEL org.opencontainers.image.title="neutron" \
      org.opencontainers.image.version="${NEUTRON_VERSION}" \
      org.opencontainers.image.licenses="AGPL-3.0-only"
WORKDIR /app
ENV NODE_ENV=production \
    NEUTRON_DATA_DIR=/data \
    NEUTRON_CLIENT_DIST=/app/apps/client/dist \
    PORT=8787
COPY --from=build /app/package.json /app/build-info.json /app/LICENSE ./
COPY --from=build /app/scripts ./scripts
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/packages ./packages
COPY --from=build /app/apps/server ./apps/server
COPY --from=build /app/apps/client/dist ./apps/client/dist
COPY --from=build /app/apps/client/package.json ./apps/client/package.json
VOLUME /data
EXPOSE 8787
HEALTHCHECK --interval=30s --timeout=3s CMD node -e "fetch('http://127.0.0.1:8787/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "apps/server/src/main.ts"]
