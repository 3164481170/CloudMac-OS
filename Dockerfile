FROM node:24-bookworm-slim AS build
ARG TARGETARCH
RUN --mount=type=secret,id=ca \
    apt-get update && apt-get install -y --no-install-recommends curl unzip ca-certificates && \
    case "$TARGETARCH" in amd64) arch=64 ;; arm64) arch=arm64-v8a ;; *) exit 1 ;; esac && \
    if [ -f /run/secrets/ca ]; then export CURL_CA_BUNDLE=/run/secrets/ca; fi && \
    curl -fsSL --retry 3 --connect-timeout 15 --max-time 180 \
      "https://github.com/XTLS/Xray-core/releases/latest/download/Xray-linux-${arch}.zip" -o /tmp/xray.zip && \
    unzip -q /tmp/xray.zip xray -d /usr/local/bin && chmod 755 /usr/local/bin/xray && \
    rm /tmp/xray.zip
WORKDIR /app
COPY . .
RUN --mount=type=secret,id=ca \
    if [ -f /run/secrets/ca ]; then export NODE_EXTRA_CA_CERTS=/run/secrets/ca; fi && \
    apt-get update && apt-get install -y --no-install-recommends python3 g++ make && \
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
    NPM_CONFIG_PREFIX=/root/.npm-global PATH=/usr/local/bin:/root/.npm-global/bin:${PATH}
# Keep the server and its shells unprivileged. Only the two CLI directories are writable under /root.
RUN --mount=type=bind,from=build,source=/out,target=/out \
    apt-get update && apt-get install -y --no-install-recommends bash ca-certificates git curl && \
    rm -rf /var/lib/apt/lists/* && cp -a /out /app && \
    chmod 711 /root && install -d -m 700 -o node -g node "$CODEX_HOME" "$NPM_CONFIG_PREFIX" "$WORKSPACE_DIR" "$DATA_DIR"
COPY --from=build /usr/local/bin/xray /usr/local/bin/xray
COPY --chmod=755 docker-entrypoint.sh /usr/local/bin/cloudmac-entrypoint
COPY --chmod=755 codex-proxy /usr/local/bin/codex-proxy
RUN ln -s codex-proxy /usr/local/bin/codex && \
    install -o node -g node -m 644 /dev/null /etc/environment
# Keep a seed outside the npm volume so existing deployments can upgrade offline.
RUN --mount=type=secret,id=ca \
    if [ -f /run/secrets/ca ]; then export NODE_EXTRA_CA_CERTS=/run/secrets/ca; fi && \
    npm install -g --include=optional --no-audit @openai/codex@latest && \
    "$NPM_CONFIG_PREFIX/bin/codex" --version && \
    mv "$NPM_CONFIG_PREFIX" /opt/codex-seed && chmod -R a+rX /opt/codex-seed && \
    install -d -m 700 -o node -g node "$NPM_CONFIG_PREFIX" && rm -rf /home/node/.npm
USER node
ENTRYPOINT ["/usr/local/bin/cloudmac-entrypoint"]
EXPOSE 3000
CMD ["node","/app/server/dist/index.js"]
