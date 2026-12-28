FROM oven/bun:1.4.3 AS build
WORKDIR /app
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile
COPY tsconfig.json ./
COPY apps ./apps
COPY libs ./libs
RUN bun run build

FROM oven/bun:1.4.3 AS runtime
WORKDIR /app
ENV NODE_ENV=production
COPY --from=build --chown=bun:bun /app/node_modules ./node_modules
COPY --from=build --chown=bun:bun /app/dist ./dist
COPY --chown=bun:bun proto ./proto
COPY --chown=bun:bun scripts ./scripts
USER bun
CMD ["bun", "scripts/run-services.mjs"]
