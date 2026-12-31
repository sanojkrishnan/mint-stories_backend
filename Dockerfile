FROM node:24-bookworm-slim
ENV NODE_ENV=production PORT=3000 FFMPEG_PATH=/usr/bin/ffmpeg
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates ffmpeg fonts-dejavu-core && rm -rf /var/lib/apt/lists/* && mkdir logs && chown node:node logs
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund
COPY src ./src
COPY scripts/createAdmin.js ./scripts/createAdmin.js
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=6s CMD node -e "fetch('http://127.0.0.1:'+process.env.PORT+'/api/v1/health',{signal:AbortSignal.timeout(4500)}).then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node","src/server.js"]
