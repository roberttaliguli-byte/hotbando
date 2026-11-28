# HotBando Router Collector — deployed on customer LAN (near MikroTik router)
# Connects outbound to the HotBando cloud via reverse WebSocket tunnel.
FROM node:18-alpine

WORKDIR /app

COPY collector/package.json ./package.json
RUN npm install --omit=dev

# Keep the shared RouterOS connector in the same relative path used by the
# source. Build with the repository root as context:
# docker build -f collector/Dockerfile -t hotbando-collector .
COPY collector/server.js ./collector/server.js
COPY utils/routerOSConnection.js ./utils/routerOSConnection.js

# Health: collector reports itself to cloud; this port is local-only.
EXPOSE 3001

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3001/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

ENV CLOUD_WS_URL="wss://hotbandowifi.online/api/collector/ws"
ENV COLLECTOR_KEY=""
ENV COLLECTOR_NAME="site-collector"

CMD ["node", "collector/server.js"]
