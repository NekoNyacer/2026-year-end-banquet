import { ConfigError, loadConfig } from './config';
import { createLogger, errorFields } from './log';
import { startGameServer } from './server';

// 本機開發：若工作目錄有 .env 就載入（不覆寫既有環境變數）；容器內由 compose 注入
try {
  process.loadEnvFile();
} catch {
  /* 沒有 .env */
}

const log = createLogger(process.env.LOG_LEVEL);

let cfg;
try {
  cfg = loadConfig(process.env);
} catch (e) {
  if (e instanceof ConfigError) log.error(e.message);
  else log.error('config error', errorFields(e));
  process.exit(1);
}

const server = await startGameServer(cfg, log);

let stopping = false;
async function shutdown(signal: string): Promise<void> {
  if (stopping) return;
  stopping = true;
  log.info('shutting down', { signal });
  try {
    await server.close();
  } finally {
    process.exit(0);
  }
}
process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('uncaughtException', (e) => {
  log.error('uncaught exception', errorFields(e));
  try {
    server.flush();
  } finally {
    process.exit(1);
  }
});
