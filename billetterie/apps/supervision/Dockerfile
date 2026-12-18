# Aucune dépendance npm : Node seul suffit (http, fetch).
FROM node:24-alpine
ENV NODE_ENV=production
WORKDIR /app
COPY package.json ./
COPY src src
COPY public public
USER node
EXPOSE 8090
HEALTHCHECK --interval=10s --timeout=3s CMD wget -qO- http://127.0.0.1:8090/healthz || exit 1
CMD ["node", "src/server.js"]
