FROM node:20-alpine

WORKDIR /app

# Copy package manifests first
COPY package.json ./

# Copy application source & static assets (including bundled FP16 TrackNetV3 model)
COPY server.js auth.js cert-gen.js ecosystem.config.js ./
COPY public ./public

ENV NODE_ENV=production
ENV CLOUD_MODE=1
ENV DISABLE_LOCAL_HTTPS=1
ENV HOST=0.0.0.0
ENV PORT=3099

RUN mkdir -p /app/data/videos

EXPOSE 3099

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD wget -qO- http://127.0.0.1:${PORT}/api/health || exit 1

CMD ["node", "server.js"]
