# syntax=docker/dockerfile:1
# 賓果後端映像。建置 context 為 repo 根目錄（deploy/docker-compose.yml 的 context: ..）：
#   docker build -f apps/game-server/Dockerfile -t yearend-game-server .
# 排除清單見同目錄的 Dockerfile.dockerignore（BuildKit 依 Dockerfile 名稱自動套用）。

########## 建置階段 ##########
FROM node:26-slim AS build
WORKDIR /repo

# 先只複製 manifest，讓相依安裝可被快取
COPY package.json package-lock.json tsconfig.base.json ./
COPY packages/shared/package.json packages/shared/
COPY packages/game-engine/package.json packages/game-engine/
COPY apps/game-server/package.json apps/game-server/
# lockfile 含 web workspace，需要它的 manifest 才能通過 npm ci 的一致性檢查（不會安裝前端相依）
COPY apps/web/package.json apps/web/

# --ignore-scripts：不執行任何套件的安裝腳本。
# better-sqlite3 13 內含 linux-x64 / linux-arm64（glibc 與 musl）預編譯檔，esbuild 由平台套件提供執行檔，
# 兩者都不需要安裝腳本，也就不需要 python / g++ 等編譯工具。
RUN npm ci --workspace @yearend/game-server --include-workspace-root=false --ignore-scripts --no-audit --no-fund

COPY packages/shared packages/shared
COPY packages/game-engine packages/game-engine
COPY apps/game-server apps/game-server
RUN npm run build -w @yearend/game-server \
 && mkdir -p /out/node_modules \
 && cp apps/game-server/dist/server.mjs apps/game-server/dist/server.mjs.map /out/ \
 && cp -r apps/game-server/tools /out/tools \
 && cp -r node_modules/better-sqlite3 /out/node_modules/

########## 執行階段 ##########
FROM node:26-slim
ENV NODE_ENV=production \
    PORT=8787 \
    DB_PATH=/app/data/game.sqlite \
    BACKUP_DIR=/app/backups
WORKDIR /app
COPY --from=build --chown=node:node /out/ /app/
# data：SQLite（compose 掛 named volume）；backups：tools/db.mjs 的輸出（compose 掛到主機 deploy/backups/）
RUN mkdir -p /app/data /app/backups && chown node:node /app/data /app/backups
# 以非 root 使用者執行（node 映像內建 uid 1000 的 node 帳號）
USER node
EXPOSE 8787
HEALTHCHECK --interval=30s --timeout=3s --start-period=15s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:'+(process.env.PORT||8787)+'/healthz').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]
CMD ["node", "--enable-source-maps", "server.mjs"]
