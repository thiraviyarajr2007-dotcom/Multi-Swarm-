FROM node:22-slim

WORKDIR /app

COPY package.json package-lock.json* ./
RUN npm ci --omit=dev && npm install --no-save tsx

COPY gateway ./gateway
COPY src ./src

ENV NODE_ENV=production
ENV GATEWAY_HOST=0.0.0.0
ENV GATEWAY_PORT=8787

EXPOSE 8787

CMD ["npx", "tsx", "gateway/server.ts"]
