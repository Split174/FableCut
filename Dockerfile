# FableCut — zero-dependency browser video editor, runnable with one command.
FROM node:22-slim

# ffmpeg: fast export, faststart remux on upload, loudness, auto-duck,
# denoise, silence cutting, proxies. Everything else works without it.
RUN apt-get update \
  && apt-get install -y --no-install-recommends ffmpeg ca-certificates \
  && rm -rf /var/lib/apt/lists

# Pi is a separate agent process. FableCut's own runtime remains dependency-free.
RUN npm install --global @earendil-works/pi-coding-agent@1.5.2 \
  && npm cache clean --force

WORKDIR /app
COPY package.json server.json manifest.json glama.json .mcp.json encoding-profiles.json cli.js ./
COPY *.js ./
COPY index.html style.css favicon.svg CLAUDE.md ./
COPY icons/ ./icons/
COPY library/ ./library/
COPY skills/ ./skills/
COPY examples/ ./examples/

ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=7777 \
    FABLECUT_DATA_DIR=/data

VOLUME ["/data"]
EXPOSE 7777

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "require('http').get('http://127.0.0.1:'+(process.env.PORT||7777)+'/api/project',r=>process.exit(r.statusCode===200?0:1)).on('error',()=>process.exit(1))"

CMD ["node", "server.js"]
