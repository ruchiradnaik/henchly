# One image for the API, worker and web dev server. Each compose service picks its command.
FROM node:26-slim
RUN npm install -g pnpm@11.28.5
WORKDIR /app
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json ./
COPY apps/web/package.json apps/web/
COPY apps/server/package.json apps/server/
COPY apps/worker/package.json apps/worker/
COPY apps/desktop/package.json apps/desktop/
COPY packages/core/package.json packages/core/
RUN pnpm install --frozen-lockfile
COPY . .
