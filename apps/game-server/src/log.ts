/**
 * JSON Lines 日誌。規則：不得記錄 token、ADMIN_TOKEN 或完整的客戶端訊息內容。
 */
export type LogFields = Record<string, unknown>;

export interface Logger {
  debug(msg: string, fields?: LogFields): void;
  info(msg: string, fields?: LogFields): void;
  warn(msg: string, fields?: LogFields): void;
  error(msg: string, fields?: LogFields): void;
}

const ORDER = { debug: 10, info: 20, warn: 30, error: 40 } as const;
type Level = keyof typeof ORDER;

export function createLogger(level: string = 'info'): Logger {
  const min = ORDER[(level as Level) in ORDER ? (level as Level) : 'info'];
  const out = (lvl: Level, msg: string, fields?: LogFields) => {
    if (ORDER[lvl] < min) return;
    const line = JSON.stringify({ t: new Date().toISOString(), lvl, msg, ...fields });
    (lvl === 'warn' || lvl === 'error' ? process.stderr : process.stdout).write(line + '\n');
  };
  return {
    debug: (m, f) => out('debug', m, f),
    info: (m, f) => out('info', m, f),
    warn: (m, f) => out('warn', m, f),
    error: (m, f) => out('error', m, f),
  };
}

export const silentLogger: Logger = { debug() {}, info() {}, warn() {}, error() {} };

export function errorFields(e: unknown): LogFields {
  return e instanceof Error ? { error: e.message, stack: e.stack } : { error: String(e) };
}
