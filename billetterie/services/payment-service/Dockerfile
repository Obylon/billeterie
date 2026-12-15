FROM node:24-alpine
ENV NODE_ENV=production
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY src src
COPY migrations migrations
USER node
EXPOSE 8083
HEALTHCHECK --interval=10s --timeout=3s CMD wget -qO- http://127.0.0.1:8083/health/live || exit 1
CMD ["node", "src/server.js"]
