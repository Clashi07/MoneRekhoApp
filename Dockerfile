# MoneRekho API (apps/api) for Render / any Docker host. TLS is terminated by the platform (HTTPS).
FROM node:24-slim
WORKDIR /app
RUN corepack enable

# Only what the API needs: workspace manifests first (layer cache), then sources.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc tsconfig.base.json ./
COPY packages ./packages
COPY apps/api ./apps/api
RUN pnpm install --frozen-lockfile --filter "@notify-hub/api..."

ENV NODE_ENV=production
WORKDIR /app/apps/api
# Non-root at runtime.
USER node
EXPOSE 10000
CMD ["node", "--import", "tsx", "src/server.ts"]
