# Iron Tide game server. Build context is the repo root (Railway: dockerfilePath apps/server/Dockerfile).
FROM node:22-slim AS build
WORKDIR /repo
RUN corepack enable
COPY . .
RUN pnpm install --frozen-lockfile --filter @game/server... \
 && pnpm --filter @game/server build

# Runtime: the server is one esbuild bundle (engine included), so no node_modules are needed.
FROM node:22-slim
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build /repo/apps/server/dist/server.mjs ./server.mjs
USER node
EXPOSE 3001
CMD ["node", "server.mjs"]
