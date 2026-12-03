import { describe, expect, it } from 'vitest';
import { BINGO_MAX_NUMBER, reelIndex, reelNumberAt } from '@yearend/shared';
import { BingoEngine, csvCell } from '../src/engine';
import { EngineError, type DrawOutcome, type EngineSnapshot, type SpinOutcome } from '../src/types';
import { FakeClock, addPlayers, makeDeps, makeEngine, seededRng } from './helpers';

const ROUND = { title: '第一輪', prize: '範例獎品 A', winnerLimit: 3, linesRequired: 1 };

function expectEngineError(fn: () => unknown, code: string): void {
  try {
    fn();
  } catch (e) {
    expect(e).toBeInstanceOf(EngineError);
    expect((e as EngineError).code).toBe(code);
    return;
  }
  throw new Error(`expected EngineError ${code}`);
}

function touchAll(engine: BingoEngine, ids: string[]): void {
  for (const id of ids) engine.touch(id);
}

/** 找出轉盤第一次轉到 n 的時間點，於該瞬間由按停者按停（模擬眼明手快的按停者） */
function aimAndStop(engine: BingoEngine, clock: FakeClock, sp: SpinOutcome, n: number): DrawOutcome {
  if (!sp.stopperId) throw new Error('no stopper');
  for (let t = 0; t < 14_000; t += 5) {
    const idx = reelIndex(sp.reel, t);
    if (reelNumberAt(sp.reel, idx) === n) {
      clock.t = sp.startedAt + t;
      return engine.stop(sp.spinId, sp.stopperId, idx);
    }
  }
  throw new Error(`number ${n} not reachable`);
}

/** 開出指定號碼（先刷新所有玩家心跳，確保有按停者） */
function drawNumber(engine: BingoEngine, clock: FakeClock, ids: string[], n: number): DrawOutcome {
  touchAll(engine, ids);
  const sp = engine.spin();
  const d = aimAndStop(engine, clock, sp, n);
  expect(d.number).toBe(n);
  clock.advance(1000);
  return d;
}

function cardOf(engine: BingoEngine, id: string): number[] {
  const c = engine.playerView(id).card;
  if (!c) throw new Error('no card');
  return c;
}

/** 讓玩家完成第一橫列（index 0–4） */
function completeTopRow(engine: BingoEngine, clock: FakeClock, ids: string[], playerId: string): void {
  const drawn = new Set(engine.playerView(playerId).drawn);
  for (const n of cardOf(engine, playerId).slice(0, 5)) if (!drawn.has(n)) drawNumber(engine, clock, ids, n);
}

function startedGame(players = 6, opts = {}, round = ROUND) {
  const ctx = makeEngine(11, opts);
  const ids = addPlayers(ctx.engine, players);
  ctx.engine.createRound(round);
  ctx.engine.startRound();
  return { ...ctx, ids };
}

describe('玩家註冊與驗證', () => {
  it('清理暱稱、發 32 碼 hex token、可用 token 找回身分', () => {
    const { engine } = makeEngine();
    const { playerId, token } = engine.registerPlayer({ nickname: '  小​明  ', table: ' 12 ' });
    expect(token).toMatch(/^[0-9a-f]{32}$/);
    expect(engine.authenticate(token)).toBe(playerId);
    expect(engine.authenticate('0'.repeat(32))).toBeNull();
    const me = engine.playerView(playerId).me;
    expect(me.nickname).toBe('小明');
    expect(me.table).toBe('12');
  });

  it('拒絕空暱稱', () => {
    const { engine } = makeEngine();
    expectEngineError(() => engine.registerPlayer({ nickname: '   ' }), 'BAD_NICKNAME');
    expectEngineError(() => engine.registerPlayer({ nickname: 123 }), 'BAD_NICKNAME');
  });

  it('超過 maxPlayers 拒絕註冊', () => {
    const { engine } = makeEngine(1, { maxPlayers: 2 });
    addPlayers(engine, 2);
    expectEngineError(() => engine.registerPlayer({ nickname: 'x' }), 'SERVER_FULL');
  });

  it('快照不含原始 token', () => {
    const { engine } = makeEngine();
    const { token } = engine.registerPlayer({ nickname: 'a' });
    expect(JSON.stringify(engine.snapshot())).not.toContain(token);
  });
});

describe('回合狀態機', () => {
  it('idle → waiting → running → waiting → ended', () => {
    const { engine } = makeEngine();
    addPlayers(engine, 2);
    expect(engine.phase()).toBe('idle');
    engine.createRound(ROUND);
    expect(engine.phase()).toBe('waiting');
    expectEngineError(() => engine.createRound(ROUND), 'INVALID_STATE');
    expectEngineError(() => engine.spin(), 'INVALID_STATE');
    engine.startRound();
    expect(engine.phase()).toBe('running');
    expect(engine.status()).toMatchObject({ phase: 'running', online: 2, roundTitle: '第一輪' });
    const res = engine.closeRound();
    expect(res.reason).toBe('HOST');
    expect(engine.phase()).toBe('waiting');
    engine.createRound({ ...ROUND, title: '第二輪' });
    const end = engine.endSession();
    expect(end?.reason).toBe('SESSION_END');
    expect(engine.phase()).toBe('ended');
    expect(engine.endSession()).toBeNull();
    expectEngineError(() => engine.createRound(ROUND), 'INVALID_STATE');
  });

  it('驗證回合設定', () => {
    const { engine } = makeEngine();
    expectEngineError(() => engine.createRound({ ...ROUND, title: '  ' }), 'BAD_MESSAGE');
    expectEngineError(() => engine.createRound({ ...ROUND, winnerLimit: 0 }), 'BAD_MESSAGE');
    expectEngineError(() => engine.createRound({ ...ROUND, linesRequired: 13 }), 'BAD_MESSAGE');
    expectEngineError(() => engine.createRound({ ...ROUND, winnerLimit: 1.5 }), 'BAD_MESSAGE');
  });

  it('開始時為所有已註冊玩家發卡；之後加入者觀戰，下一回合才有卡', () => {
    const { engine, ids } = startedGame(5);
    for (const id of ids) expect(cardOf(engine, id)).toHaveLength(25);
    const late = engine.registerPlayer({ nickname: '遲到者' }).playerId;
    expect(engine.playerView(late).card).toBeNull();
    expect(engine.claim(late)).toMatchObject({ ok: false, reason: 'NO_CARD' });
    engine.closeRound();
    engine.createRound(ROUND);
    expect(engine.startRound().dealt).toBe(6);
    expect(engine.playerView(late).card).toHaveLength(25);
  });

  it('每回合重新發卡', () => {
    const { engine, ids } = startedGame(1);
    const c1 = cardOf(engine, ids[0]!);
    engine.closeRound();
    engine.createRound(ROUND);
    engine.startRound();
    expect(cardOf(engine, ids[0]!)).not.toEqual(c1);
  });
});

describe('抽號', () => {
  it('系統抽號不重複，75 個用盡後無法再轉', () => {
    const { engine, clock } = startedGame(0);
    const seen = new Set<number>();
    for (let i = 0; i < BINGO_MAX_NUMBER; i++) {
      const sp = engine.spin();
      expect(sp.stopperId).toBeNull();
      expect(sp.reel.numbers).toHaveLength(BINGO_MAX_NUMBER - i);
      const d = engine.forceStop();
      expect(d.seq).toBe(i + 1);
      expect(d.by).toBe('system');
      expect(seen.has(d.number)).toBe(false);
      seen.add(d.number);
      clock.advance(100);
    }
    expect(seen.size).toBe(BINGO_MAX_NUMBER);
    expectEngineError(() => engine.spin(), 'INVALID_STATE');
  });

  it('轉盤轉動中不能再轉；沒有轉盤時不能強制停止', () => {
    const { engine } = startedGame(2);
    expectEngineError(() => engine.forceStop(), 'NO_SPIN');
    engine.spin();
    expectEngineError(() => engine.spin(), 'INVALID_STATE');
  });
});

describe('按停（可瞄準的轉盤）', () => {
  it('開出的號碼＝按停者按下瞬間畫面中央的號碼', () => {
    const { engine, clock } = startedGame(4);
    const sp = engine.spin();
    clock.advance(3456);
    const idx = reelIndex(sp.reel, 3456 - 250); // 手機畫面落後伺服器 250ms
    const d = engine.stop(sp.spinId, sp.stopperId!, idx);
    expect(d).toMatchObject({ by: 'player', stopperId: sp.stopperId, index: idx });
    expect(d.clamped).toBeUndefined();
    expect(d.number).toBe(reelNumberAt(sp.reel, idx));
    expect(engine.displayView().drawn).toEqual([d.number]);
  });

  it('可以瞄準任一個想要的號碼（眼明手快）', () => {
    const { engine, clock, ids } = startedGame(4);
    for (const target of [7, 33, 75, 1]) drawNumber(engine, clock, ids, target);
    expect(engine.displayView().drawn).toEqual([7, 33, 75, 1]);
  });

  it('偽造未來位置或過舊位置會被夾回容忍窗', () => {
    const { engine, clock } = startedGame(4);
    const sp = engine.spin();
    clock.advance(5000);
    const future = engine.stop(sp.spinId, sp.stopperId!, reelIndex(sp.reel, 9000));
    expect(future.clamped).toBe(true);
    expect(future.index).toBe(reelIndex(sp.reel, 5000));

    clock.advance(1000);
    const sp2 = engine.spin();
    clock.advance(6000);
    const old = engine.stop(sp2.spinId, sp2.stopperId!, 0);
    expect(old.clamped).toBe(true);
    expect(old.index).toBe(reelIndex(sp2.reel, 6000 - engine.options.stopLagToleranceMs));
  });

  it('伺服器可依連線延遲收緊容忍窗', () => {
    const { engine, clock } = startedGame(4);
    const sp = engine.spin();
    clock.advance(5000);
    const d = engine.stop(sp.spinId, sp.stopperId!, reelIndex(sp.reel, 4000), 300);
    expect(d.clamped).toBe(true);
    expect(d.index).toBe(reelIndex(sp.reel, 4700));
  });

  it('非按停者、錯誤 spinId 會被拒絕', () => {
    const { engine, ids } = startedGame(4);
    const sp = engine.spin();
    const other = ids.find((id) => id !== sp.stopperId)!;
    expectEngineError(() => engine.stop(sp.spinId, other, 0), 'NOT_STOPPER');
    expectEngineError(() => engine.stop('r1-s99', sp.stopperId!, 0), 'NO_SPIN');
    engine.stop(sp.spinId, sp.stopperId!, 0);
    expectEngineError(() => engine.stop(sp.spinId, sp.stopperId!, 0), 'NO_SPIN');
  });

  it('逾時後才按，改由系統抽號', () => {
    const { engine, clock } = startedGame(4);
    const sp = engine.spin();
    clock.advance(engine.options.stopTimeoutMs + 1);
    const d = engine.stop(sp.spinId, sp.stopperId!, reelIndex(sp.reel, 15_000));
    expect(d.by).toBe('system');
    expect(d.stopperId).toBeUndefined();
  });

  it('只有按停者看到 youAreStopper；轉盤時間以相對值提供', () => {
    const { engine, clock, ids } = startedGame(4);
    const sp = engine.spin();
    clock.advance(2000);
    for (const id of ids) {
      const v = engine.playerView(id);
      expect(v.spin?.youAreStopper).toBe(id === sp.stopperId);
      expect(v.spin?.elapsedMs).toBe(2000);
      expect(v.spin?.deadlineInMs).toBe(engine.options.stopTimeoutMs - 2000);
    }
    expect(engine.displayView().spin?.stopperNickname).toBe(engine.getPlayer(sp.stopperId!)!.nickname);
  });
});

describe('按停者選擇', () => {
  it('只從有卡、在線、心跳新鮮的玩家中挑選', () => {
    const { engine, clock, ids } = startedGame(4);
    const late = engine.registerPlayer({ nickname: '無卡' }).playerId;
    engine.disconnect(ids[0]!);
    clock.advance(engine.options.heartbeatMs * 2 + 1);
    // 只有 ids[1] 有新鮮心跳（late 沒有卡）
    engine.touch(ids[1]!);
    engine.touch(late);
    for (let i = 0; i < 3; i++) {
      const sp = engine.spin();
      expect(sp.stopperId).toBe(ids[1]);
      engine.forceStop();
    }
  });

  it('本場次當過的人先排除，全部當過才重置（跨回合）', () => {
    const { engine, clock, ids } = startedGame(5);
    const picked: string[] = [];
    for (let i = 0; i < 5; i++) {
      touchAll(engine, ids);
      const sp = engine.spin();
      picked.push(sp.stopperId!);
      engine.forceStop();
      clock.advance(100);
      if (i === 2) {
        // 換回合不重置
        engine.closeRound();
        engine.createRound(ROUND);
        engine.startRound();
      }
    }
    expect(new Set(picked).size).toBe(5);
    touchAll(engine, ids);
    const sixth = engine.spin();
    expect(ids).toContain(sixth.stopperId);
  });

  it('沒有可選的按停者時由系統在較短逾時後抽號', () => {
    const { engine, clock, ids } = startedGame(2);
    for (const id of ids) engine.disconnect(id);
    const sp = engine.spin();
    expect(sp.stopperId).toBeNull();
    expect(sp.deadlineAt - sp.startedAt).toBe(engine.options.noStopperTimeoutMs);
    expect(engine.displayView().spin?.stopperNickname).toBeNull();
    clock.advance(engine.options.noStopperTimeoutMs - 1);
    expect(engine.checkTimeout()).toBeNull();
    clock.advance(1);
    expect(engine.checkTimeout()).toMatchObject({ by: 'system', seq: 1 });
  });
});

describe('逾時處理', () => {
  it('按停者 15 秒未按 → 系統抽號', () => {
    const { engine, clock } = startedGame(3);
    engine.spin();
    clock.advance(14_999);
    expect(engine.checkTimeout()).toBeNull();
    clock.advance(1);
    expect(engine.checkTimeout()?.by).toBe('system');
    expect(engine.currentSpin()).toBeNull();
    expect(engine.checkTimeout()).toBeNull();
  });

  it('按停者斷線 → 寬限時間後系統抽號；寬限內重連仍可按', () => {
    const { engine, clock } = startedGame(3);
    const sp = engine.spin();
    clock.advance(1000);
    engine.disconnect(sp.stopperId!);
    expect(engine.currentSpin()!.deadlineAt).toBe(clock.t + engine.options.stopperDisconnectGraceMs);
    clock.advance(engine.options.stopperDisconnectGraceMs);
    expect(engine.checkTimeout()?.by).toBe('system');

    const sp2 = engine.spin();
    engine.disconnect(sp2.stopperId!);
    clock.advance(1000);
    engine.touch(sp2.stopperId!);
    const d = engine.stop(sp2.spinId, sp2.stopperId!, reelIndex(sp2.reel, 1000));
    expect(d.by).toBe('player');
  });
});

describe('提交賓果', () => {
  it('回合未開始或暫停時 NOT_RUNNING', () => {
    const { engine } = makeEngine();
    const [a] = addPlayers(engine, 1);
    expect(engine.claim(a!)).toMatchObject({ ok: false, reason: 'NOT_RUNNING' });
    engine.createRound(ROUND);
    expect(engine.claim(a!)).toMatchObject({ ok: false, reason: 'NOT_RUNNING' });
    engine.startRound();
    engine.pause();
    expect(engine.claim(a!)).toMatchObject({ ok: false, reason: 'NOT_RUNNING' });
  });

  it('未連線卻提交 → NO_LINE 並冷卻 10 秒；冷卻中 COOLDOWN', () => {
    const { engine, clock, ids } = startedGame(2);
    const a = ids[0]!;
    expect(engine.claim(a)).toEqual({ ok: false, reason: 'NO_LINE', lines: 0, retryAfterMs: 10_000 });
    clock.advance(4000);
    expect(engine.claim(a)).toEqual({ ok: false, reason: 'COOLDOWN', retryAfterMs: 6000 });
    expect(engine.playerView(a).me.cooldownMs).toBe(6000);
    clock.advance(6000);
    expect(engine.claim(a)).toMatchObject({ ok: false, reason: 'NO_LINE' });
  });

  it('累計 5 次無效提交後在主持人頁標記；冷卻中的提交不計入', () => {
    const { engine, clock, ids } = startedGame(2);
    for (let i = 0; i < 4; i++) {
      engine.claim(ids[0]!);
      clock.advance(10_000);
    }
    expect(engine.hostView().flagged).toHaveLength(0);
    engine.claim(ids[0]!);
    expect(engine.hostView().flagged).toEqual([expect.objectContaining({ playerId: ids[0], invalidClaims: 5 })]);
    engine.claim(ids[0]!);
    expect(engine.hostView().flagged[0]!.invalidClaims).toBe(5);
  });

  it('成功提交：依處理順序排名、4 碼驗證碼不重複、不可重複得獎', () => {
    const { engine, clock, ids } = startedGame(6, {}, { ...ROUND, winnerLimit: 5 });
    const [a, b] = ids as [string, string];
    completeTopRow(engine, clock, ids, a);
    completeTopRow(engine, clock, ids, b);
    const first = engine.claim(b);
    const second = engine.claim(a);
    expect(first).toMatchObject({ ok: true, rank: 1 });
    expect(second).toMatchObject({ ok: true, rank: 2 });
    if (!first.ok || !second.ok) throw new Error('unreachable');
    expect(first.code).toMatch(/^\d{4}$/);
    expect(first.code).not.toBe(second.code);
    expect(engine.claim(a)).toMatchObject({ ok: false, reason: 'ALREADY_WON' });
    expect(engine.playerView(b).me.win).toEqual({ roundId: 'r1', rank: 1, code: first.code });
    expect(engine.displayView().winners.map((w) => w.rank)).toEqual([1, 2]);
    expect(engine.hostView().winners.map((w) => w.code)).toEqual([first.code, second.code]);
    expect(engine.hostView().claims[0]).toMatchObject({ ok: false, reason: 'ALREADY_WON' });
    // 公開名單不含驗證碼與 playerId
    expect(JSON.stringify(engine.displayView().winners)).not.toContain(first.code);
  });

  it('linesRequired = 2 時一條線不算', () => {
    const { engine, clock, ids } = startedGame(3, {}, { ...ROUND, linesRequired: 2 });
    completeTopRow(engine, clock, ids, ids[0]!);
    expect(engine.claim(ids[0]!)).toMatchObject({ ok: false, reason: 'NO_LINE', lines: 1 });
  });

  it('名額滿自動結束回合（並取消轉盤），之後提交 NOT_RUNNING', () => {
    const { engine, clock, ids } = startedGame(4, {}, { ...ROUND, winnerLimit: 2 });
    const [a, b, c] = ids as [string, string, string];
    for (const id of [a, b, c]) completeTopRow(engine, clock, ids, id);
    touchAll(engine, ids);
    engine.spin(); // 轉盤轉動中也能提交
    expect(engine.claim(a)).toMatchObject({ ok: true, rank: 1 });
    const second = engine.claim(c);
    expect(second.ok && second.closed).toMatchObject({ reason: 'FULL', winners: [{ rank: 1 }, { rank: 2 }] });
    expect(engine.currentSpin()).toBeNull();
    expect(engine.currentRound()?.status).toBe('CLOSED');
    expect(engine.claim(b)).toMatchObject({ ok: false, reason: 'NOT_RUNNING' });
  });

  it('oneWinPerSession：同一場次只能得獎一次（可關閉）', () => {
    for (const oneWin of [true, false]) {
      const { engine, clock, ids } = startedGame(3, { oneWinPerSession: oneWin }, { ...ROUND, winnerLimit: 1 });
      completeTopRow(engine, clock, ids, ids[0]!);
      expect(engine.claim(ids[0]!).ok).toBe(true);
      engine.createRound(ROUND);
      engine.startRound();
      completeTopRow(engine, clock, ids, ids[0]!);
      const r = engine.claim(ids[0]!);
      expect(r.ok).toBe(!oneWin);
      if (oneWin) expect(r).toMatchObject({ reason: 'ALREADY_WON' });
    }
  });
});

describe('暫停與繼續', () => {
  it('暫停取消轉盤（不開號），按停者保留資格；繼續後可再轉', () => {
    const { engine, ids } = startedGame(1);
    const sp = engine.spin();
    expect(sp.stopperId).toBe(ids[0]);
    engine.pause();
    expect(engine.currentSpin()).toBeNull();
    expect(engine.displayView().drawn).toEqual([]);
    expect(engine.currentRound()?.paused).toBe(true);
    expect(engine.getPlayer(ids[0]!)!.stoppedInSession).toBe(false);
    expectEngineError(() => engine.spin(), 'INVALID_STATE');
    expectEngineError(() => engine.pause(), 'INVALID_STATE');
    engine.resume();
    const sp2 = engine.spin();
    expect(sp2.stopperId).toBe(ids[0]);
    expectEngineError(() => engine.resume(), 'INVALID_STATE');
  });
});

describe('snapshot / restore', () => {
  it('往返後檢視一致、token 仍有效，且之後的行為與原引擎相同', () => {
    const clock = new FakeClock();
    const deps = makeDeps(5, clock);
    const engine = new BingoEngine(deps, { claimCooldownMs: 5000 });
    const tokens = Array.from({ length: 6 }, (_, i) => engine.registerPlayer({ nickname: `p${i}`, table: 'A1' }));
    const ids = tokens.map((t) => t.playerId);
    engine.createRound({ ...ROUND, winnerLimit: 4 });
    engine.startRound();
    completeTopRow(engine, clock, ids, ids[0]!);
    engine.claim(ids[0]!);
    engine.claim(ids[1]!);
    touchAll(engine, ids);
    engine.spin();
    clock.advance(1200);

    const snap = JSON.parse(JSON.stringify(engine.snapshot())) as EngineSnapshot;
    const restored = BingoEngine.restore(snap, { ...deps }, { claimCooldownMs: 5000 });

    // 連線狀態為暫態：還原後全部離線
    expect(restored.onlineCount()).toBe(0);
    for (const id of ids) engine.disconnect(id);
    // disconnect 會縮短按停者逾時，還原端不會；比對前先對齊
    for (const id of ids) restored.disconnect(id);
    for (const id of ids) expect(restored.playerView(id)).toEqual(engine.playerView(id));
    expect(restored.hostView()).toEqual(engine.hostView());
    for (const t of tokens) expect(restored.authenticate(t.token)).toBe(t.playerId);

    // 兩邊給相同的亂數序列並執行相同操作，結果必須一致
    const run = (e: BingoEngine, rngSeed: number) => {
      (e as unknown as { deps: { rng: unknown } }).deps.rng = seededRng(rngSeed);
      const out: unknown[] = [];
      touchAll(e, ids);
      const sp = e.currentSpin()!;
      out.push(e.stop(sp.spinId, sp.stopperId!, reelIndex(sp.reel, 1000)));
      out.push(e.claim(ids[1]!));
      out.push(e.spin());
      out.push(e.forceStop());
      out.push(e.claim(ids[2]!));
      out.push(e.hostView());
      out.push(e.exportCsv());
      return out;
    };
    const t0 = clock.t;
    const a = run(engine, 99);
    clock.t = t0;
    const b = run(restored, 99);
    expect(b).toEqual(a);
  });

  it('拒絕未知版本的快照', () => {
    const { engine, deps } = makeEngine();
    const snap = { ...engine.snapshot(), v: 2 } as unknown as EngineSnapshot;
    expect(() => BingoEngine.restore(snap, deps)).toThrow();
  });
});

describe('匯出 CSV', () => {
  it('含表頭與得獎者，並防公式注入', () => {
    const { engine, clock } = makeEngine();
    const ids = [engine.registerPlayer({ nickname: '=SUM("x")', table: '3' }).playerId];
    engine.createRound({ ...ROUND, title: '第一輪, 加碼', winnerLimit: 1 });
    engine.startRound();
    completeTopRow(engine, clock, ids, ids[0]!);
    expect(engine.claim(ids[0]!).ok).toBe(true);
    const lines = engine.exportCsv().trim().split('\r\n');
    expect(lines[0]).toBe('回合,標題,獎項,名次,暱稱,桌號,驗證碼,得獎時間(UTC+8)');
    expect(lines[1]).toContain('"第一輪, 加碼"');
    expect(lines[1]).toContain(`"'=SUM(""x"")"`);
  });

  it('csvCell', () => {
    expect(csvCell('abc')).toBe('abc');
    expect(csvCell('-1')).toBe("'-1");
    expect(csvCell('a"b')).toBe('"a""b"');
  });
});

describe('伺服器輔助方法', () => {
  it('snapshotJson 與 snapshot 內容一致；currentSpinInfo 對應目前轉盤', () => {
    const { engine, clock } = startedGame(3);
    expect(JSON.parse(engine.snapshotJson())).toEqual(engine.snapshot());
    expect(engine.currentSpinInfo()).toBeNull();
    const sp = engine.spin();
    clock.advance(700);
    expect(engine.currentSpinInfo()).toEqual(engine.displayView().spin);
    expect(engine.currentSpinInfo()).toMatchObject({ spinId: sp.spinId, elapsedMs: 700 });
  });
});
