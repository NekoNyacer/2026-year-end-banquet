import { DEFAULT_REEL, DEFAULT_STOP_LAG_TOLERANCE_MS, HEARTBEAT_MS } from '@yearend/shared';
import type { EngineOptions } from '@yearend/game-engine';

export interface ServerConfig {
  port: number;
  /** 監聽位址（預設所有介面；容器內必須是 0.0.0.0） */
  host?: string;
  allowedOrigins: string[];
  adminToken: string;
  dbPath: string;
  heartbeatMs: number;
  /** 交給引擎的參數（逾時、名額、轉盤等） */
  engine: Partial<EngineOptions>;
  /** 每連線限速（token bucket）；主持人連線為 4 倍 */
  rateLimit: { perSecond: number; burst: number };
  /** checkTimeout 計時器週期 */
  tickMs: number;
  /** 閒置連線掃描與 RTT 量測週期 */
  sweepMs: number;
  /** 非關鍵變更（註冊、無效提交）合併寫入的延遲 */
  persistDebounceMs: number;
}

export const ADMIN_TOKEN_MIN_LENGTH = 32;

export class ConfigError extends Error {}

type Env = Record<string, string | undefined>;

function int(env: Env, key: string, def: number, min: number, max: number): number {
  const raw = env[key];
  if (raw === undefined || raw.trim() === '') return def;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < min || n > max) throw new ConfigError(`${key} 必須是 ${min}–${max} 的整數（目前：${raw}）`);
  return n;
}

function num(env: Env, key: string, def: number, min: number, maxExclusive: number): number {
  const raw = env[key];
  if (raw === undefined || raw.trim() === '') return def;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < min || n >= maxExclusive) {
    throw new ConfigError(`${key} 必須介於 ${min} 與 ${maxExclusive}（不含）之間（目前：${raw}）`);
  }
  return n;
}

/** 正規化 Origin：去除尾端斜線，小寫 scheme/host */
export function normalizeOrigin(o: string): string {
  const t = o.trim().replace(/\/+$/, '');
  try {
    return new URL(t).origin;
  } catch {
    return t;
  }
}

export function loadConfig(env: Env = process.env): ServerConfig {
  const adminToken = env.ADMIN_TOKEN ?? '';
  if (adminToken.length < ADMIN_TOKEN_MIN_LENGTH) {
    throw new ConfigError(`ADMIN_TOKEN 未設定或少於 ${ADMIN_TOKEN_MIN_LENGTH} 字元，拒絕啟動`);
  }
  const allowedOrigins = (env.ALLOWED_ORIGINS ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
    .map(normalizeOrigin);
  if (allowedOrigins.length === 0) throw new ConfigError('ALLOWED_ORIGINS 未設定（以逗號分隔多個來源）');

  const heartbeatMs = int(env, 'HEARTBEAT_MS', HEARTBEAT_MS, 5_000, 120_000);
  const stopLagToleranceMs = int(env, 'STOP_LAG_TOLERANCE_MS', DEFAULT_STOP_LAG_TOLERANCE_MS, 200, 5_000);

  return {
    port: int(env, 'PORT', 8787, 0, 65_535),
    host: env.HOST?.trim() || undefined,
    allowedOrigins,
    adminToken,
    dbPath: env.DB_PATH?.trim() || './data/game.sqlite',
    heartbeatMs,
    engine: {
      maxPlayers: int(env, 'MAX_PLAYERS', 1500, 1, 100_000),
      stopTimeoutMs: int(env, 'STOP_TIMEOUT_MS', 15_000, 3_000, 120_000),
      heartbeatMs,
      stopLagToleranceMs,
      reel: {
        itemMs: int(env, 'REEL_ITEM_MS', DEFAULT_REEL.itemMs, 30, 2_000),
        wobble: num(env, 'REEL_WOBBLE', DEFAULT_REEL.wobble, 0, 0.95),
        periodMs: int(env, 'REEL_PERIOD_MS', DEFAULT_REEL.periodMs, 200, 60_000),
      },
    },
    rateLimit: { perSecond: 5, burst: 10 },
    tickMs: 250,
    sweepMs: 5_000,
    persistDebounceMs: 200,
  };
}
