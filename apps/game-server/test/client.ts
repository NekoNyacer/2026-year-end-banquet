import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import WebSocket from 'ws';
import type { HostCmd, PlayerView, ServerMsg } from '@yearend/shared';
import type { ServerConfig } from '../src/config';
import { silentLogger } from '../src/log';
import { startGameServer, type GameServer } from '../src/server';

export const ORIGIN = 'http://localhost:4200';
export const ADMIN = 'test-admin-token-0123456789-abcdefghijklmnop';

type Msg<T extends ServerMsg['t']> = Extract<ServerMsg, { t: T }>;

interface Waiter {
  pred: (m: ServerMsg) => boolean;
  resolve: (m: ServerMsg) => void;
  reject: (e: Error) => void;
  timer: NodeJS.Timeout;
}

/** 測試用客戶端：收到的訊息排入佇列，next() 取出第一則符合條件的訊息 */
export class TestClient {
  readonly queue: ServerMsg[] = [];
  readonly raw: string[] = [];
  private waiters: Waiter[] = [];
  readonly closed: Promise<{ code: number; reason: string }>;

  private constructor(readonly ws: WebSocket) {
    ws.on('message', (data) => {
      const text = data.toString();
      this.raw.push(text);
      const m = JSON.parse(text) as ServerMsg;
      const i = this.waiters.findIndex((w) => w.pred(m));
      if (i >= 0) {
        const [w] = this.waiters.splice(i, 1);
        clearTimeout(w!.timer);
        w!.resolve(m);
      } else {
        this.queue.push(m);
      }
    });
    this.closed = new Promise((resolve) => ws.on('close', (code, reason) => resolve({ code, reason: reason.toString() })));
  }

  static connect(url: string, origin: string | null = ORIGIN): Promise<TestClient> {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(url, origin === null ? {} : { origin });
      ws.once('open', () => resolve(new TestClient(ws)));
      ws.once('unexpected-response', (_req, res) => reject(new Error(`HTTP ${res.statusCode}`)));
      ws.once('error', reject);
    });
  }

  send(obj: unknown): void {
    this.ws.send(typeof obj === 'string' ? obj : JSON.stringify(obj));
  }

  next<T extends ServerMsg['t']>(t: T, pred: (m: Msg<T>) => boolean = () => true, timeoutMs = 3000): Promise<Msg<T>> {
    const match = (m: ServerMsg): boolean => m.t === t && pred(m as Msg<T>);
    const i = this.queue.findIndex(match);
    if (i >= 0) return Promise.resolve(this.queue.splice(i, 1)[0] as Msg<T>);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.waiters = this.waiters.filter((w) => w.timer !== timer);
        reject(new Error(`timeout waiting for ${t}; queue=${JSON.stringify(this.queue.map((q) => q.t))}`));
      }, timeoutMs);
      this.waiters.push({ pred: match, resolve: resolve as (m: ServerMsg) => void, reject, timer });
    });
  }

  /** 確認一段時間內沒有收到某類訊息 */
  async expectNone(t: ServerMsg['t'], ms = 300): Promise<void> {
    await new Promise((r) => setTimeout(r, ms));
    if (this.queue.some((m) => m.t === t)) throw new Error(`unexpected ${t}`);
  }

  clear(): void {
    this.queue.length = 0;
  }

  close(): Promise<{ code: number; reason: string }> {
    this.ws.close();
    return this.closed;
  }
}

let reqSeq = 0;
export const newReqId = (): string => `r${++reqSeq}`;

export async function joinPlayer(url: string, nickname: string, table?: string) {
  const c = await TestClient.connect(url);
  c.send({ t: 'hello', v: 1, role: 'player', nickname, ...(table ? { table } : {}) });
  const w = await c.next('welcome');
  if (w.role !== 'player') throw new Error('not player welcome');
  return { c, token: w.token, playerId: w.playerId, state: w.state };
}

export async function rejoinPlayer(url: string, token: string) {
  const c = await TestClient.connect(url);
  c.send({ t: 'hello', v: 1, role: 'player', token });
  const w = await c.next('welcome');
  if (w.role !== 'player') throw new Error('not player welcome');
  return { c, playerId: w.playerId, state: w.state as PlayerView };
}

export async function joinHost(url: string): Promise<TestClient> {
  const c = await TestClient.connect(url);
  c.send({ t: 'hello', v: 1, role: 'host', adminToken: ADMIN });
  await c.next('welcome');
  return c;
}

export async function hostCmd(host: TestClient, cmd: HostCmd): Promise<Msg<'hostResult'>> {
  const reqId = newReqId();
  host.send({ t: 'host', reqId, cmd });
  return host.next('hostResult', (m) => m.reqId === reqId);
}

export interface Booted {
  server: GameServer;
  url: string;
  http: string;
  dbPath: string;
}

export function tempDbPath(): { dbPath: string; cleanup: () => void } {
  const dir = mkdtempSync(join(tmpdir(), 'yearend-gs-'));
  return { dbPath: join(dir, 'game.sqlite'), cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

export async function boot(dbPath: string, overrides: Partial<ServerConfig> = {}): Promise<Booted> {
  const cfg: ServerConfig = {
    port: 0,
    host: '127.0.0.1',
    allowedOrigins: [ORIGIN],
    adminToken: ADMIN,
    dbPath,
    heartbeatMs: 25_000,
    engine: { stopperDisconnectGraceMs: 300 },
    rateLimit: { perSecond: 1000, burst: 1000 },
    tickMs: 50,
    sweepMs: 1000,
    persistDebounceMs: 50,
    ...overrides,
  };
  const server = await startGameServer(cfg, silentLogger);
  return { server, url: `ws://127.0.0.1:${server.port}/ws`, http: `http://127.0.0.1:${server.port}`, dbPath };
}
