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
COPY --from=build /out /app
ENV NODE_ENV=production HOST=0.0.0.0 WORKSPACE_DIR=/workspace DATA_DIR=/data
RUN mkdir -p /data /workspace && chown node:node /data /workspace
USER node
WORKDIR /app/server
EXPOSE 3000
CMD ["node","dist/index.js"]
