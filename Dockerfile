FROM node:24-alpine AS deps
WORKDIR /app
COPY package*.json ./
RUN --mount=type=secret,id=proxy_ca \
    if [ -f /run/secrets/proxy_ca ]; then export NODE_EXTRA_CA_CERTS=/run/secrets/proxy_ca; fi; \
    npm ci --omit=dev --no-fund --no-audit && \
    mkdir /client && mv node_modules/@zxing node_modules/lucide-static /client/

FROM python:3.13-alpine AS web
WORKDIR /app
RUN --mount=type=bind,source=src,target=/app/src \
    --mount=type=bind,source=build.py,target=/app/build.py \
    --mount=type=bind,source=package.json,target=/app/package.json \
    --mount=type=bind,from=deps,source=/client,target=/app/node_modules \
    python3 build.py

FROM node:24-alpine
ARG APP_VERSION=3.0.1
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY --chown=node:node --from=web /app/web ./web
COPY --chown=node:node src/core.js ./src/core.js
COPY --chown=node:node server.cjs .
RUN mkdir /app/sequence && chown node:node /app/sequence
LABEL org.opencontainers.image.title="手机采销系统" \
      org.opencontainers.image.description="支持手机与电脑、离线开单和自动同步的采销管理系统" \
      org.opencontainers.image.version="${APP_VERSION}" \
      org.opencontainers.image.licenses="MIT" \
      org.opencontainers.image.source="https://github.com/yuri95162/shouji-caixiao"
USER node
EXPOSE 3000
CMD ["node","server.cjs"]
