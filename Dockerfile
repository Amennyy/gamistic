# PROJECT FRONTLINE - zero-install container.
#
# The runtime has no npm dependencies: three.js is vendored in ./vendor and the
# WebSocket server is implemented in server/websocket.js. That means there is no
# `npm install` step and no build stage - a cold deploy boots in about a second,
# which is exactly what avoids the "page not found" failure mode where a host
# starts the process before dependencies exist.

FROM node:22-alpine

WORKDIR /app

ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=3000

COPY package.json ./
COPY server ./server
COPY shared ./shared
COPY client ./client
COPY vendor ./vendor

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=3s --start-period=5s \
  CMD wget -qO- "http://127.0.0.1:${PORT}/health" > /dev/null || exit 1

USER node

CMD ["node", "server/index.js"]
