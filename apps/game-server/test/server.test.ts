import { afterEach, describe, expect, it } from 'vitest';
import { BINGO_MAX_NUMBER, reelIndex, reelNumberAt } from '@yearend/shared';
import type { PlayerView } from '@yearend/shared';
import {
  ADMIN,
  ORIGIN,
  TestClient,
  boot,
  hostCmd,
  joinHost,
  joinPlayer,
  newReqId,
  rejoinPlayer,
  tempDbPath,
  type Booted,
} from './client';

const ROUND = { op: 'createRound', title: '測試回合', prize: '範例獎品', winnerLimit: 2, linesRequired: 1 } as const;

let cleanups: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const f of cleanups.reverse()) await f();
  cleanups = [];
});

async function setup(overrides: Parameters<typeof boot>[1] = {}): Promise<Booted> {
  const { dbPath, cleanup } = tempDbPath();
  const b = await boot(dbPath, overrides);
  cleanups.push(cleanup, () => b.server.close());
  return b;
}

function track<T extends { c: TestClient } | TestClient>(x: T): T {
  const c = x instanceof TestClient ? x : x.c;
  cleanups.push(() => {
    c.ws.terminate();
  });
  return x;
}

/** 開出全部號碼（所有卡片都連成線） */
async function drawAll(host: TestClient): Promise<void> {
  for (let i = 0; i < BINGO_MAX_NUMBER; i++) {
    expect((await hostCmd(host, { op: 'spin' })).ok).toBe(true);
    expect((await hostCmd(host, { op: 'forceStop' })).ok).toBe(true);
  }
}

describe('加入與身分', () => {
  it('暱稱加入取得 token；無暱稱或 token 失效時要求註冊', async () => {
    const { url } = await setup();
    const a = track(await joinPlayer(url, '  小明 ', '7'));
    expect(a.token).toMatch(/^[0-9a-f]{32}$/);
    expect(a.state.me).toMatchObject({ nickname: '小明', table: '7' });
    expect(a.state.phase).toBe('idle');

    const b = track(await TestClient.connect(url));
    b.send({ t: 'hello', v: 1, role: 'player' });
    expect(await b.next('error')).toMatchObject({ code: 'NEED_REGISTER' });
    b.send({ t: 'hello', v: 1, role: 'player', token: 'f'.repeat(32) });
    expect(await b.next('error')).toMatchObject({ code: 'NEED_REGISTER' });
    b.send({ t: 'hello', v: 1, role: 'player', nickname: '   ' });
    expect(await b.next('error')).toMatchObject({ code: 'BAD_NICKNAME' });
  });

  it('以 token 重連取回同一張卡；多分頁只在最後一條關閉時才算離線', async () => {
    const { url, server } = await setup();
    const host = track(await joinHost(url));
    const a = track(await joinPlayer(url, 'A'));
    await hostCmd(host, ROUND);
    await hostCmd(host, { op: 'startRound' });
    const st = await a.c.next('state', (m) => (m.state as PlayerView).card !== null);
    const card = (st.state as PlayerView).card;

    const tab2 = track(await rejoinPlayer(url, a.token));
    expect(tab2.playerId).toBe(a.playerId);
    expect(tab2.state.card).toEqual(card);
    expect(server.engine.onlineCount()).toBe(1);
    await a.c.close();
    await new Promise((r) => setTimeout(r, 50));
    expect(server.engine.onlineCount()).toBe(1);
    await tab2.c.close();
    await new Promise((r) => setTimeout(r, 50));
    expect(server.engine.onlineCount()).toBe(0);

    const back = track(await rejoinPlayer(url, a.token));
    expect(back.state.card).toEqual(card);
    expect(server.engine.onlineCount()).toBe(1);
  });
});

describe('回合流程', () => {
  it('發卡 → 轉盤 → 非按停者被拒 → 按停者停在所見號碼（draw 帶 index）', async () => {
    const { url } = await setup();
    const host = track(await joinHost(url));
    const display = track(await TestClient.connect(url));
    display.send({ t: 'hello', v: 1, role: 'display' });
    await display.next('welcome');
    const players = [];
    for (const n of ['A', 'B', 'C']) players.push(track(await joinPlayer(url, n)));

    await hostCmd(host, ROUND);
    expect((await hostCmd(host, { op: 'startRound' })).ok).toBe(true);
    for (const p of players) {
      const st = await p.c.next('state', (m) => (m.state as PlayerView).card !== null);
      expect((st.state as PlayerView).card).toHaveLength(25);
    }

    expect((await hostCmd(host, { op: 'spin' })).ok).toBe(true);
    const spins = await Promise.all(players.map((p) => p.c.next('spin').then((m) => ({ m, at: Date.now() }))));
    const dSpin = await display.next('spin');
    expect(dSpin.youAreStopper).toBe(false);
    const stopperIdx = spins.findIndex((s) => s.m.youAreStopper);
    expect(stopperIdx).toBeGreaterThanOrEqual(0);
    expect(spins.filter((s) => s.m.youAreStopper)).toHaveLength(1);
    const stopper = players[stopperIdx]!;
    const other = players[(stopperIdx + 1) % 3]!;
    const spin = spins[stopperIdx]!;

    // 非按停者
    const badReq = newReqId();
    other.c.send({ t: 'stop', reqId: badReq, spinId: spin.m.spinId, index: 0 });
    expect(await other.c.next('error', (m) => m.reqId === badReq)).toMatchObject({ code: 'NOT_STOPPER' });

    // 按停者：等 400ms 後以「畫面上看到的格子」按停
    await new Promise((r) => setTimeout(r, 400));
    const elapsed = spin.m.elapsedMs + (Date.now() - spin.at);
    const idx = reelIndex(spin.m.reel, elapsed);
    const expected = reelNumberAt(spin.m.reel, idx);
    stopper.c.send({ t: 'stop', reqId: newReqId(), spinId: spin.m.spinId, index: idx });

    for (const c of [...players.map((p) => p.c), display, host]) {
      const d = await c.next('draw');
      expect(d).toMatchObject({ seq: 1, number: expected, by: 'player', index: idx, stopperNickname: stopper.state.me.nickname });
    }
  });

  it('提交排名、winner 廣播、名額滿 roundClosed、冪等重送、匯出 CSV', async () => {
    const { url } = await setup();
    const host = track(await joinHost(url));
    const display = track(await TestClient.connect(url));
    display.send({ t: 'hello', v: 1, role: 'display' });
    await display.next('welcome');
    const [a, b, c] = [track(await joinPlayer(url, 'A', '1')), track(await joinPlayer(url, 'B')), track(await joinPlayer(url, 'C'))];

    await hostCmd(host, ROUND);
    await hostCmd(host, { op: 'startRound' });
    // 尚未連線就提交 → NO_LINE + 冷卻
    const early = newReqId();
    c.c.send({ t: 'claim', reqId: early });
    expect(await c.c.next('claimResult', (m) => m.reqId === early)).toMatchObject({ ok: false, reason: 'NO_LINE', retryAfterMs: 10_000 });

    await drawAll(host);
    expect((await hostCmd(host, { op: 'spin' })).ok).toBe(false);

    const ra = newReqId();
    a.c.send({ t: 'claim', reqId: ra });
    const resA = await a.c.next('claimResult', (m) => m.reqId === ra);
    expect(resA).toMatchObject({ ok: true, rank: 1 });
    expect(resA.code).toMatch(/^\d{4}$/);
    const w1 = await display.next('winner');
    expect(w1.winner).toEqual({ roundId: 'r1', rank: 1, nickname: 'A', table: '1' });

    // 冪等：同一 reqId 重送得到完全相同的回覆，不會重複得獎
    const before = a.c.raw.length;
    a.c.send({ t: 'claim', reqId: ra });
    const again = await a.c.next('claimResult', (m) => m.reqId === ra);
    expect(again).toEqual(resA);
    expect(a.c.raw.length).toBe(before + 1);

    const rb = newReqId();
    b.c.send({ t: 'claim', reqId: rb });
    expect(await b.c.next('claimResult', (m) => m.reqId === rb)).toMatchObject({ ok: true, rank: 2 });
    const closed = await display.next('roundClosed');
    expect(closed).toMatchObject({ roundId: 'r1', reason: 'FULL' });
    expect(closed.winners.map((w) => w.nickname)).toEqual(['A', 'B']);
    expect(JSON.stringify(closed)).not.toContain(resA.code!);

    const rc = newReqId();
    c.c.send({ t: 'claim', reqId: rc });
    expect(await c.c.next('claimResult', (m) => m.reqId === rc)).toMatchObject({ ok: false, reason: 'NOT_RUNNING' });

    const exp = await hostCmd(host, { op: 'exportResults' });
    expect(exp.csv).toContain(resA.code!);
    expect(exp.csv!.split('\r\n')[0]).toContain('驗證碼');
  });

  it('主持人指令失敗回 hostResult ok:false 與中文原因', async () => {
    const { url } = await setup();
    const host = track(await joinHost(url));
    const r = await hostCmd(host, { op: 'startRound' });
    expect(r.ok).toBe(false);
    expect(r.error).toContain('回合');
  });

  it('按停者斷線 → 寬限後系統抽號', async () => {
    const { url } = await setup();
    const host = track(await joinHost(url));
    const a = track(await joinPlayer(url, 'A'));
    await hostCmd(host, ROUND);
    await hostCmd(host, { op: 'startRound' });
    await hostCmd(host, { op: 'spin' });
    expect((await a.c.next('spin')).youAreStopper).toBe(true);
    a.c.ws.terminate();
    const d = await host.next('draw', () => true, 3000);
    expect(d.by).toBe('system');
    expect(d.index).toBeUndefined();
  });
});

describe('重啟還原', () => {
  it('關閉後以同一個 SQLite 重開：玩家、卡片、已開號碼、回合狀態都還在', async () => {
    const { dbPath, cleanup } = tempDbPath();
    cleanups.push(cleanup);
    const b1 = await boot(dbPath);
    const host = await joinHost(b1.url);
    const a = await joinPlayer(b1.url, '甲', 'T1');
    await hostCmd(host, ROUND);
    await hostCmd(host, { op: 'startRound' });
    for (let i = 0; i < 3; i++) {
      await hostCmd(host, { op: 'spin' });
      await hostCmd(host, { op: 'forceStop' });
    }
    const late = await joinPlayer(b1.url, '晚到'); // 走 debounce 寫入
    const before = b1.server.engine.playerView(a.playerId);
    const closeCodes = Promise.all([a.c.closed, host.closed, late.c.closed]);
    await b1.server.close();
    expect((await closeCodes).map((x) => x.code)).toEqual([1012, 1012, 1012]);

    const b2 = await boot(dbPath);
    cleanups.push(() => b2.server.close());
    const again = track(await rejoinPlayer(b2.url, a.token));
    expect(again.playerId).toBe(a.playerId);
    expect(again.state.card).toEqual(before.card);
    expect(again.state.drawn).toEqual(before.drawn);
    expect(again.state.drawn).toHaveLength(3);
    expect(again.state.phase).toBe('running');
    expect(again.state.me).toMatchObject({ nickname: '甲', table: 'T1' });
    const lateAgain = track(await rejoinPlayer(b2.url, late.token));
    expect(lateAgain.playerId).toBe(late.playerId);

    const fresh = track(await joinPlayer(b2.url, '新人'));
    expect([a.playerId, late.playerId]).not.toContain(fresh.playerId);
    const host2 = track(await joinHost(b2.url));
    expect((await hostCmd(host2, { op: 'spin' })).ok).toBe(true);
  });
});

describe('安全與防濫用', () => {
  it('Origin 不在白名單或缺少 Origin 時拒絕升級；錯誤路徑 404', async () => {
    const { url, http } = await setup();
    await expect(TestClient.connect(url, 'https://evil.example')).rejects.toThrow('HTTP 403');
    await expect(TestClient.connect(url, null)).rejects.toThrow('HTTP 403');
    await expect(TestClient.connect(http.replace('http', 'ws') + '/other', ORIGIN)).rejects.toThrow('HTTP 404');
    // 白名單比對會正規化尾端斜線
    track(await TestClient.connect(url, ORIGIN + '/'));
  });

  it('非法訊息：非 JSON、未先 hello、版本不符、過大、越權指令', async () => {
    const { url } = await setup();
    const c = track(await TestClient.connect(url));
    c.send('not json');
    expect(await c.next('error')).toMatchObject({ code: 'BAD_MESSAGE' });
    c.send({ t: 'ping' });
    expect(await c.next('error')).toMatchObject({ code: 'NOT_HELLO' });
    c.send({ t: 'hello', v: 2, role: 'display' });
    expect(await c.next('error')).toMatchObject({ code: 'BAD_VERSION' });
    c.send({ t: 'hello', v: 1, role: 'player', nickname: 'x'.repeat(5000) });
    expect(await c.next('error')).toMatchObject({ code: 'TOO_LARGE' });
    c.send({ t: 'hello', v: 1, role: 'player', token: '<script>' });
    expect(await c.next('error')).toMatchObject({ code: 'BAD_MESSAGE' });

    const p = track(await joinPlayer(url, 'P'));
    const r1 = newReqId();
    p.c.send({ t: 'host', reqId: r1, cmd: { op: 'endSession' } });
    expect(await p.c.next('error', (m) => m.reqId === r1)).toMatchObject({ code: 'FORBIDDEN' });

    const d = track(await TestClient.connect(url));
    d.send({ t: 'hello', v: 1, role: 'display' });
    await d.next('welcome');
    const r2 = newReqId();
    d.send({ t: 'host', reqId: r2, cmd: { op: 'spin' } });
    expect(await d.next('error', (m) => m.reqId === r2)).toMatchObject({ code: 'FORBIDDEN' });
    const r3 = newReqId();
    d.send({ t: 'claim', reqId: r3 });
    expect(await d.next('error', (m) => m.reqId === r3)).toMatchObject({ code: 'FORBIDDEN' });
    // 連線仍可用
    d.send({ t: 'ping' });
    await d.next('pong');
  });

  it('主持人密碼錯 4 次回 FORBIDDEN，第 5 次 LOCKED 並斷線', async () => {
    const { url } = await setup();
    const c = track(await TestClient.connect(url));
    for (let i = 0; i < 4; i++) {
      c.send({ t: 'hello', v: 1, role: 'host', adminToken: 'wrong' });
      expect(await c.next('error')).toMatchObject({ code: 'FORBIDDEN' });
    }
    c.send({ t: 'hello', v: 1, role: 'host', adminToken: ADMIN.slice(0, -1) + 'X' });
    expect(await c.next('error')).toMatchObject({ code: 'LOCKED' });
    expect((await c.closed).code).toBe(1008);
  });

  it('每連線限速：超量回 RATE_LIMITED，嚴重洪水才斷線（不以 IP 計）', async () => {
    const { url } = await setup({ rateLimit: { perSecond: 5, burst: 10 } });
    const a = track(await joinPlayer(url, 'A'));
    const b = track(await joinPlayer(url, 'B')); // 同 IP 的另一條連線不受影響
    for (let i = 0; i < 20; i++) a.c.send({ t: 'ping' });
    expect(await a.c.next('error')).toMatchObject({ code: 'RATE_LIMITED' });
    b.c.send({ t: 'ping' });
    await b.c.next('pong');

    for (let i = 0; i < 200; i++) a.c.send({ t: 'ping' });
    expect((await a.c.closed).code).toBe(1008);
    b.c.send({ t: 'ping' });
    await b.c.next('pong');
  });
});

describe('HTTP 端點', () => {
  it('/status 只對白名單回 CORS；/healthz；其他 404', async () => {
    const { http, url } = await setup();
    track(await joinPlayer(url, 'A'));

    const ok = await fetch(`${http}/status`, { headers: { Origin: ORIGIN } });
    expect(ok.status).toBe(200);
    expect(ok.headers.get('access-control-allow-origin')).toBe(ORIGIN);
    expect(await ok.json()).toEqual({ phase: 'idle', online: 1 });

    const evil = await fetch(`${http}/status`, { headers: { Origin: 'https://evil.example' } });
    expect(evil.status).toBe(200);
    expect(evil.headers.get('access-control-allow-origin')).toBeNull();

    const pre = await fetch(`${http}/status`, { method: 'OPTIONS', headers: { Origin: ORIGIN } });
    expect(pre.status).toBe(204);

    const health = await fetch(`${http}/healthz`);
    expect(await health.json()).toMatchObject({ ok: true, connections: 1 });
    expect((await fetch(`${http}/nope`)).status).toBe(404);
    expect((await fetch(`${http}/status`, { method: 'POST' })).status).toBe(405);
  });
});
