import { BingoEngine } from '../src/engine';
import type { EngineDeps, EngineOptions, Rng } from '../src/types';

/** 可重現的亂數（mulberry32） */
export function seededRng(seed: number): Rng {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return { int: (max) => Math.floor(next() * max) };
}

/** 測試用雜湊（FNV-1a ×2）；正式伺服器使用 SHA-256 */
export function fnvHash(input: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < input.length; i++) {
    const c = input.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ c, 0x811c9dc5) >>> 0;
  }
  return h1.toString(16).padStart(8, "0") + h2.toString(16).padStart(8, "0");
}

export class FakeClock {
  constructor(public t = 1_700_000_000_000) {}
  now = (): number => this.t;
  advance(ms: number): void {
    this.t += ms;
  }
}

export function makeDeps(seed = 1, clock = new FakeClock()): EngineDeps & { clock: FakeClock } {
  return {
    rng: seededRng(seed),
    now: clock.now,
    hash: fnvHash,
    clock,
  };
}

export function makeEngine(seed = 1, options: Partial<EngineOptions> = {}) {
  const deps = makeDeps(seed);
  const engine = new BingoEngine(deps, options);
  return { engine, deps, clock: deps.clock };
}

/** 註冊 n 位玩家，回傳 playerId 陣列 */
export function addPlayers(engine: BingoEngine, n: number, prefix = '玩家'): string[] {
  return Array.from({ length: n }, (_, i) => engine.registerPlayer({ nickname: `${prefix}${i + 1}`, table: String((i % 9) + 1) }).playerId);
}
