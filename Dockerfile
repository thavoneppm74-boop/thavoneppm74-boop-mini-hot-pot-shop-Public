# Production Cloud Run image for Mini Hot Pot Shop central backend (HTTPS + WSS /api/live-voice)
# Secrets (GEMINI_API_KEY) are NEVER baked into this image; inject them via Google Secret Manager at runtime.

FROM node:22-slim AS builder
WORKDIR /app

COPY package.json bun.lock* package-lock.json* ./
RUN if [ -f package-lock.json ]; then npm ci; else npm install; fi

COPY index.html tsconfig.json vite.config.ts firebase-applet-config.json ./
COPY src ./src
COPY public ./public
COPY server ./server
COPY server.ts ./
COPY scripts ./scripts

RUN npm run build && npm run desktop:server-build

FROM node:22-slim AS runner
WORKDIR /app

ENV NODE_ENV=production
ENV HOST=0.0.0.0
ENV PORT=8080

COPY --from=builder /app/dist ./dist
COPY --from=builder /app/dist-server ./dist-server
COPY --from=builder /app/firebase-applet-config.json ./firebase-applet-config.json
COPY --from=builder /app/package.json ./package.json

RUN mkdir -p /app/data && chown -R node:node /app
USER node

EXPOSE 8080

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 8080) + '/api/voice/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["node", "dist-server/server.cjs"]
