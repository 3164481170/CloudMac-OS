FROM node:24-bookworm-slim AS build
WORKDIR /app
COPY . .
RUN --mount=type=secret,id=ca \
    if [ -f /run/secrets/ca ]; then export NODE_EXTRA_CA_CERTS=/run/secrets/ca; fi && \
    apt-get update && apt-get install -y --no-install-recommends python3 g++ make ca-certificates && \
    npm_config_nodedir=/usr/local npm ci --no-audit --fetch-retries=1 && \
    npm run build && npm prune --omit=dev --no-audit && \
    mkdir -p /out/client /out/server && mv node_modules /out/ && \
    mv client/dist /out/client/ && mv server/dist server/package.json /out/server/ && \
    if [ -d server/node_modules ]; then mv server/node_modules /out/server/; fi && \
    chmod -R a+rX /out && rm -rf /root/.npm

FROM node:24-bookworm-slim
ENV NODE_ENV=production HOST=0.0.0.0 PORT=3000 \
    WORKSPACE_DIR=/data/workspace DATA_DIR=/data/db MAX_UPLOAD_MB=500 \
    HOME=/home/node SHELL=/bin/bash CODEX_HOME=/root/.codex \
    NPM_CONFIG_PREFIX=/root/.npm-global PATH=/root/.npm-global/bin:${PATH}
# Keep the server and its shells unprivileged. Only the two CLI directories are writable under /root.
RUN --mount=type=bind,from=build,source=/out,target=/out \
    apt-get update && apt-get install -y --no-install-recommends bash ca-certificates git curl && \
    rm -rf /var/lib/apt/lists/* && cp -a /out /app && \
    chmod 711 /root && install -d -m 700 -o node -g node "$CODEX_HOME" "$NPM_CONFIG_PREFIX" "$WORKSPACE_DIR" "$DATA_DIR"
USER node
EXPOSE 3000
CMD ["node","/app/server/dist/index.js"]
