FROM oven/bun:1 AS build
WORKDIR /app
COPY package.json bun.lockb ./
RUN bun install --frozen-lockfile
COPY . .
ARG VITE_APP_BASE=/neural/
RUN VITE_APP_BASE="$VITE_APP_BASE" bun run build

FROM node:24-alpine
WORKDIR /app
ARG VITE_APP_BASE=/neural/
ENV APP_BASE=$VITE_APP_BASE APP_PORT=8080
COPY --from=build /app/dist ./dist
COPY server ./server
USER node
EXPOSE 8080
CMD ["node", "server/serve.ts"]
