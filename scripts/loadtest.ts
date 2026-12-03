/**
 * 賓果後端壓測（§7.8）。
 *
 *   npx tsx scripts/loadtest.ts --url ws://localhost:8787/ws --admin <ADMIN_TOKEN> [選項]
 *
 * 選項：
 *   --players N        模擬玩家數（預設 1000）
 *   --spins N          轉盤次數（預設 5）
 *   --origin URL       Origin 標頭，必須在伺服器 ALLOWED_ORIGINS 內（預設 http://localhost:4200）
 *   --no-claims        不測同時提交
 *   --storm client     重啟風暴（客戶端模擬）：全部斷線後同時重連
 *   --storm server     重啟風暴（實際重啟）：等伺服器關閉所有連線（請在提示出現後重啟伺服器），再以退避重連
 *
 * 注意：
 * - 會建立「壓測回合」並把目前進行中的回合結束，請勿對正式場次執行。
 * - 所有模擬玩家在同一個 Node 程序內，量到的延遲包含本程序的事件迴圈延遲（偏保守）。
 * - 延遲的起點：有模擬按停者時為其送出 stop 的時間；否則為主持人送出 forceStop 的時間。
 */
import WebSocket from 'ws';
import { reelIndex } from '@yearend/shared';
import type { HostCmd, PlayerView, ServerMsg, SpinInfo } from '@yearend/shared';

/* ───────────── 參數 ───────────── */

if (process.argv.includes('--help')) {
  console.log(`用法：npx tsx scripts/loadtest.ts --url <ws(s)://host/ws> --admin <ADMIN_TOKEN> [選項]
  --players N       模擬玩家數（預設 1000）
  --spins N         轉盤次數（預設 5）
  --origin URL      Origin 標頭（預設 http://localhost:4200，需在 ALLOWED_ORIGINS 內）
  --no-claims       不測同時提交
  --storm client    全部斷線後同時重連
  --storm server    等伺服器重啟（提示出現後請重啟伺服器）再以退避重連
注意：會建立「壓測回合」並結束目前回合，請勿對正式場次執行。`);
  process.exit(0);
}

function arg(name: string, def?: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  if (i < 0) return def;
  const v = process.argv[i + 1];
  return v === undefined || v.startsWith('--') ? 'true' : v;
}

const URL_ = arg('url', 'ws://localhost:8787/ws')!;
const ADMIN = arg('admin', process.env.ADMIN_TOKEN);
const PLAYERS = Number(arg('players', '1000'));
const SPINS = Number(arg('spins', '5'));
const ORIGIN = arg('origin', 'http://localhost:4200')!;
const CLAIMS = !process.argv.includes('--no-claims');
const STORM = arg('storm');
const CONNECT_BATCH = 100;

if (!ADMIN) {
  console.error('需要 --admin <ADMIN_TOKEN>（或環境變數 ADMIN_TOKEN）');
  process.exit(2);
}

/* ───────────── 工具 ───────────── */

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const now = () => performance.now();

function pct(samples: number[], p: number): number {
  if (samples.length === 0) return NaN;
  const s = [...samples].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.max(0, Math.ceil((p / 100) * s.length) - 1))]!;
}

function summary(label: string, samples: number[]): Record<string, string | number> {
  const f = (x: number) => (Number.isNaN(x) ? '-' : Math.round(x));
  return { 項目: label, 樣本數: samples.length, p50: f(pct(samples, 50)), p95: f(pct(samples, 95)), p99: f(pct(samples, 99)), max: f(pct(samples, 100)) };
}

type Handler = (m: ServerMsg, at: number) => void;

class Sim {
  ws!: WebSocket;
  token = '';
  playerId = '';
  card: number[] | null = null;
  lastSpin: { info: SpinInfo & { youAreStopper: boolean }; at: number } | null = null;
  handlers = new Set<Handler>();
  pinger: NodeJS.Timeout | null = null;

  constructor(readonly name: string) {}

  open(): Promise<void> {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(URL_, { origin: ORIGIN, perMessageDeflate: false });
      this.ws = ws;
      ws.once('open', () => resolve());
      ws.once('error', reject);
      ws.once('unexpected-response', (_q, res) => reject(new Error(`HTTP ${res.statusCode}`)));
      ws.on('message', (data) => {
        const at = now();
        const m = JSON.parse(data.toString()) as ServerMsg;
        if (m.t === 'spin') this.lastSpin = { info: m, at };
        if (m.t === 'state' || m.t === 'welcome') {
          const st = m.state as PlayerView;
          if (st.role === 'player') this.card = st.card;
        }
        for (const h of this.handlers) h(m, at);
      });
      ws.on('close', () => {
        if (this.pinger) clearInterval(this.pinger);
      });
    });
  }

  send(o: unknown): void {
    if (this.ws.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(o));
  }

  wait<T extends ServerMsg['t']>(t: T, pred: (m: Extract<ServerMsg, { t: T }>) => boolean = () => true, timeoutMs = 15_000) {
    return new Promise<{ m: Extract<ServerMsg, { t: T }>; at: number }>((resolve, reject) => {
      const h: Handler = (m, at) => {
        if (m.t === t && pred(m as Extract<ServerMsg, { t: T }>)) {
          this.handlers.delete(h);
          clearTimeout(timer);
          resolve({ m: m as Extract<ServerMsg, { t: T }>, at });
        }
      };
      const timer = setTimeout(() => {
        this.handlers.delete(h);
        reject(new Error(`${this.name}: timeout waiting ${t}`));
      }, timeoutMs);
      this.handlers.add(h);
    });
  }

  async hello(): Promise<void> {
    const w = this.wait('welcome');
    this.send(this.token ? { t: 'hello', v: 1, role: 'player', token: this.token } : { t: 'hello', v: 1, role: 'player', nickname: this.name });
    const { m } = await w;
    if (m.role !== 'player') throw new Error('unexpected welcome');
    this.token = m.token;
    this.playerId = m.playerId;
    this.startPing();
  }

  startPing(): void {
    if (this.pinger) clearInterval(this.pinger);
    this.pinger = setInterval(() => this.send({ t: 'ping' }), 25_000);
    this.pinger.unref();
  }
}

let reqSeq = 0;
async function hostCmd(host: Sim, cmd: HostCmd): Promise<Extract<ServerMsg, { t: 'hostResult' }>> {
  const reqId = `lt${++reqSeq}`;
  const p = host.wait('hostResult', (m) => m.reqId === reqId);
  host.send({ t: 'host', reqId, cmd });
  return (await p).m;
}

async function inBatches<T>(items: T[], size: number, fn: (x: T) => Promise<void>): Promise<number> {
  let failed = 0;
  for (let i = 0; i < items.length; i += size) {
    const rs = await Promise.allSettled(items.slice(i, i + size).map(fn));
    failed += rs.filter((r) => r.status === 'rejected').length;
  }
  return failed;
}

/* ───────────── 主流程 ───────────── */

async function main(): Promise<void> {
  console.log(`壓測：${PLAYERS} 位玩家、${SPINS} 次轉盤 → ${URL_}`);
  const t0 = now();
  const sims = Array.from({ length: PLAYERS }, (_, i) => new Sim(`LT${i + 1}`));
  const joinFailed = await inBatches(sims, CONNECT_BATCH, async (s) => {
    await s.open();
    await s.hello();
  });
  const live = sims.filter((s) => s.playerId);
  console.log(`加入完成：${live.length} 成功、${joinFailed} 失敗，耗時 ${Math.round(now() - t0)} ms`);

  const host = new Sim('host');
  await host.open();
  const hw = host.wait('welcome');
  host.send({ t: 'hello', v: 1, role: 'host', adminToken: ADMIN });
  const hostWelcome = (await hw).m;
  if (hostWelcome.role !== 'host') throw new Error('host welcome failed');
  host.startPing();
  const cur = hostWelcome.state.round;
  if (cur && cur.status !== 'CLOSED') await hostCmd(host, { op: 'closeRound' });

  // 發卡
  const dealT = now();
  const dealt = Promise.allSettled(live.map((s) => s.wait('state', (m) => (m.state as PlayerView).card !== null)));
  const cr = await hostCmd(host, { op: 'createRound', title: '壓測回合', prize: '無', winnerLimit: 500, linesRequired: 1 });
  if (!cr.ok) throw new Error(`createRound: ${cr.error}`);
  const sr = await hostCmd(host, { op: 'startRound' });
  if (!sr.ok) throw new Error(`startRound: ${sr.error}`);
  const dealRes = await dealt;
  const dealOk = dealRes.filter((r) => r.status === 'fulfilled').length;
  console.log(`發卡：${dealOk}/${live.length} 位收到卡片，耗時 ${Math.round(now() - dealT)} ms`);

  // 轉盤與開號
  const spinLat: number[] = [];
  const drawLat: number[] = [];
  let drawMissing = 0;
  let playerStops = 0;
  for (let k = 0; k < SPINS; k++) {
    const spinSentAt = now();
    const spinWaits = live.map((s) => s.wait('spin', () => true, 10_000).then((r) => spinLat.push(r.at - spinSentAt)));
    const res = await hostCmd(host, { op: 'spin' });
    if (!res.ok) {
      console.log(`spin 失敗：${res.error}`);
      break;
    }
    await Promise.allSettled(spinWaits);
    const stopper = live.find((s) => s.lastSpin?.info.youAreStopper && s.lastSpin.info.spinId);

    const drawWaits = live.map((s) => s.wait('draw', () => true, 15_000));
    let originAt: number;
    if (stopper && stopper.lastSpin) {
      await sleep(300 + Math.random() * 1200);
      const { info, at } = stopper.lastSpin;
      const idx = reelIndex(info.reel, info.elapsedMs + (now() - at));
      originAt = now();
      stopper.send({ t: 'stop', reqId: `st${++reqSeq}`, spinId: info.spinId, index: idx });
      playerStops++;
    } else {
      await sleep(1000);
      originAt = now();
      void hostCmd(host, { op: 'forceStop' });
    }
    const got = await Promise.allSettled(drawWaits);
    for (const g of got) {
      if (g.status === 'fulfilled') drawLat.push(g.value.at - originAt);
      else drawMissing++;
    }
    for (const s of live) s.lastSpin = null;
    await sleep(300);
  }

  // 同時提交
  const claimLat: number[] = [];
  const reasons: Record<string, number> = {};
  if (CLAIMS) {
    const claimAt = now();
    await Promise.allSettled(
      live.map(async (s) => {
        const reqId = `c${++reqSeq}`;
        const p = s.wait('claimResult', (m) => m.reqId === reqId, 15_000);
        s.send({ t: 'claim', reqId });
        const { m, at } = await p;
        claimLat.push(at - claimAt);
        const key = m.ok ? 'OK' : (m.reason ?? '?');
        reasons[key] = (reasons[key] ?? 0) + 1;
      }),
    );
  }

  console.log('\n延遲（ms）');
  console.table([
    summary('spin 廣播（主持人送出 → 玩家收到）', spinLat),
    summary('draw 廣播（按停/強停送出 → 玩家收到）', drawLat),
    ...(CLAIMS ? [summary('同時提交 claimResult', claimLat)] : []),
  ]);
  console.log(`draw 未收到：${drawMissing}；由模擬玩家按停：${playerStops}/${SPINS}`);
  if (CLAIMS) console.log('提交結果：', reasons);

  if (STORM) await storm(live, STORM === 'server' ? 'server' : 'client');

  await hostCmd(host, { op: 'closeRound' }).catch(() => undefined);
  host.ws.close();
  for (const s of live) s.ws.terminate();
  console.log('\n完成');
  process.exit(0);
}

/** 重連（指數退避 + 抖動：1 秒起、上限 10 秒，與前端相同），回傳成功時間 */
async function reconnect(s: Sim, startedAt: number, deadline: number): Promise<number> {
  let delay = 1000;
  for (;;) {
    try {
      await s.open();
      await s.hello();
      return now() - startedAt;
    } catch {
      s.ws?.terminate();
      if (now() > deadline) throw new Error('give up');
      await sleep(delay * (0.5 + Math.random()));
      delay = Math.min(10_000, delay * 2);
    }
  }
}

async function storm(live: Sim[], mode: 'client' | 'server'): Promise<void> {
  console.log(`\n重啟風暴（${mode === 'client' ? '客戶端同時斷線重連' : '等待伺服器重啟'}）`);
  if (mode === 'server') {
    console.log('>>> 請現在重啟伺服器（最多等 120 秒）');
    const closed = live.map((s) => new Promise<void>((r) => (s.ws.readyState === WebSocket.CLOSED ? r() : s.ws.once('close', () => r()))));
    await Promise.race([Promise.all(closed), sleep(120_000)]);
  } else {
    for (const s of live) s.ws.terminate();
    await sleep(100);
  }
  const startedAt = now();
  const deadline = startedAt + 60_000;
  const times: number[] = [];
  let failed = 0;
  await Promise.all(
    live.map((s) =>
      reconnect(s, startedAt, deadline).then(
        (t) => void times.push(t),
        () => void failed++,
      ),
    ),
  );
  const within30 = times.filter((t) => t <= 30_000).length;
  console.table([summary('重連完成時間', times)]);
  console.log(`30 秒內恢復：${within30}/${live.length}（${((within30 / live.length) * 100).toFixed(1)}%），失敗 ${failed}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
