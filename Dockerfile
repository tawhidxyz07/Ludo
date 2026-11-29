# Ludo & Carrom — standalone public server
#
# Node 24 (node:sqlite is in-core, so no native build tools are needed).
# The SQLite file lives in /app/data — mount a persistent volume there on
# the host, or the database is lost on redeploy/restart.
FROM node:24-slim

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --omit=dev

COPY server.js ./
COPY src ./src
COPY public ./public

ENV NODE_ENV=production
ENV PORT=3000
ENV DATA_DIR=/app/data

RUN mkdir -p /app/data

EXPOSE 3000

CMD ["node", "server.js"]
