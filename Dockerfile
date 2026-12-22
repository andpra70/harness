FROM alpine/ollama:latest AS ollama
FROM node:24-trixie-slim

RUN apt-get update && apt-get install -y --no-install-recommends \
    bash build-essential ca-certificates cargo chromium curl dnsutils git golang-go iproute2 iputils-ping jq openssh-client python3 rustc unzip \
    && rm -rf /var/lib/apt/lists/*
COPY --from=oven/bun:1 /usr/local/bin/bun /usr/local/bin/bun
COPY --from=ollama /usr/bin/ollama /usr/bin/ollama
COPY --from=ollama /usr/lib/ollama /usr/lib/ollama
WORKDIR /app
COPY package.json bun.lockb ./
RUN bun install --frozen-lockfile
COPY . .
RUN mkdir -p /workspace/prototype /root/.ollama
ENV HOST=0.0.0.0 \
    PORT=8080 \
    HARNESS_DOCKER=1 \
    HARNESS_WORKSPACE_ROOT=/workspace \
    HARNESS_PROJECT=prototype \
    HARNESS_PROJECT_DIR=/workspace/prototype \
    OLLAMA_HOST=127.0.0.1:11434 \
    OLLAMA_BASE_URL=http://127.0.0.1:11434 \
    PLAYWRIGHT_EXECUTABLE_PATH=/usr/bin/chromium \
    PLAYWRIGHT_VISIBLE=0 \
    VITE_APP_BASE=/harness/
EXPOSE 8080 11434
CMD ["sh", "docker-entrypoint.sh"]
