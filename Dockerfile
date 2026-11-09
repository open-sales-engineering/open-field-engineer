FROM node:26-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY apps/server/package.json apps/server/package.json
COPY apps/web/package.json apps/web/package.json
COPY apps/desktop/package.json apps/desktop/package.json
COPY packages/contracts/package.json packages/contracts/package.json
COPY patches patches
RUN ELECTRON_SKIP_BINARY_DOWNLOAD=1 npm ci --no-fund
COPY . .
RUN npm run build -- --server-only && rmdir .ofe-local
RUN npm prune --omit=dev --ignore-scripts --no-fund

FROM node:26-bookworm-slim AS runtime
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build /app /app
RUN mkdir -p /data && chown node:node /data
USER node
EXPOSE 4310
CMD ["node", "apps/server/dist/index.js"]
