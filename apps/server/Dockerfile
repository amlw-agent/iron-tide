# Iron Tide game server. Build context is the repo root (Railway: dockerfilePath apps/server/Dockerfile).
FROM node:22-slim AS build
WORKDIR /repo
RUN corepack enable
COPY . .
RUN pnpm install --frozen-lockfile --filter @game/server... --filter @game/web... \
 && pnpm --filter @game/server build \
 && VITE_ONLINE=1 VITE_API_URL=/api pnpm --filter @game/web exec vite build --outDir /repo/build/web

# Runtime: the server is one esbuild bundle (engine included), so no node_modules are needed.
FROM node:22-slim
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build /repo/apps/server/dist/server.mjs ./server.mjs
# the web app, served by the same server (one origin for the browser, the API under /api)
COPY --from=build /repo/build/web ./web
# the privacy policy page (/privacy) is rendered from this, the only copy
COPY --from=build /repo/docs/PRIVACY.md ./PRIVACY.md
# the community rules page (/community), likewise
COPY --from=build /repo/docs/COMMUNITY.md ./COMMUNITY.md
USER node
EXPOSE 3001
CMD ["node", "server.mjs"]
