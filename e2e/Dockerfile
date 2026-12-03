# Playwright 官方映像（已內含 Chromium、WebKit 與系統相依），版本需與 package.json 的 @playwright/test 一致
FROM mcr.microsoft.com/playwright:v1.65.2-noble
WORKDIR /e2e
ENV CI=true
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY playwright.config.ts serve.mjs ./
COPY tests ./tests
CMD ["npx", "playwright", "test"]
