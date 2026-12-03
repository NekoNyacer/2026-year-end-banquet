# Firestore 規則測試的執行環境：Node 26 ＋ Java 21（Firestore Emulator 需要），本機不必安裝 Java。
# 在 repo 根目錄執行：
#   docker build -f firebase/test.Dockerfile -t yearend-rules-test firebase
#   docker run --rm yearend-rules-test
# 或在 firebase/ 目錄：npm run test:docker

FROM eclipse-temurin:21-jre AS jre

FROM node:26-slim
COPY --from=jre /opt/java/openjdk /opt/java/openjdk
ENV JAVA_HOME=/opt/java/openjdk \
    PATH=/opt/java/openjdk/bin:$PATH \
    CI=true \
    FIREBASE_CLI_DISABLE_UPDATE_CHECK=true
WORKDIR /work

COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
# 先下載 Firestore Emulator（jar 檔），之後執行測試不必再下載
RUN npx firebase setup:emulators:firestore

COPY firebase.json firestore.rules firestore.indexes.json ./
COPY test ./test
CMD ["npm", "test"]
