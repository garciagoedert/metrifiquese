FROM node:20-alpine

WORKDIR /app

# git e ca-certificates para dependencias do Baileys
RUN apk add --no-cache git ca-certificates

COPY deploy/oracle-whatsapp/package.json ./package.json
RUN npm install --omit=dev --no-audit --no-fund && npm cache clean --force

COPY server/whatsapp-server.js ./server/whatsapp-server.js
COPY server/central-webhook.js ./server/central-webhook.js

RUN mkdir -p /data && chown -R node:node /app /data

ENV NODE_ENV=production \
    WHATSAPP_PORT=8006 \
    WHATSAPP_DATA_DIR=/data \
    AUTO_START_DEFAULT=false

USER node
EXPOSE 8006

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:8006/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "server/whatsapp-server.js"]
