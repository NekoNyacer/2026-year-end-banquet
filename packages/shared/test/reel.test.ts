import { describe, expect, it } from 'vitest';
import { clampStopIndex, reelIndex, reelNumberAt, reelPosition, reelSpeed, stopToleranceMs } from '../src/reel';

const m = { itemMs: 110, wobble: 0.45, periodMs: 2300, phase: 1.3 };

describe('reel math', () => {
  it('starts at 0 and is strictly increasing', () => {
    expect(reelPosition(m, 0)).toBeCloseTo(0, 10);
    let prev = -1;
    for (let t = 0; t < 20_000; t += 7) {
      const p = reelPosition(m, t);
      expect(p).toBeGreaterThan(prev);
      prev = p;
    }
  });

  it('averages itemMs per item over whole periods', () => {
    const t = m.periodMs * 10;
    expect(reelPosition(m, t)).toBeCloseTo(t / m.itemMs, 6);
  });

  it('speed stays within (1±wobble)/itemMs', () => {
    for (let t = 0; t < 5000; t += 13) {
      const s = reelSpeed(m, t);
      expect(s).toBeGreaterThanOrEqual((1 - m.wobble) / m.itemMs - 1e-12);
      expect(s).toBeLessThanOrEqual((1 + m.wobble) / m.itemMs + 1e-12);
    }
  });

  it('wobble 0 is constant speed', () => {
    const c = { ...m, wobble: 0 };
    expect(reelIndex(c, 1100)).toBe(10);
  });

  it('numberAt wraps around', () => {
    const p = { numbers: [5, 9, 12] };
    expect(reelNumberAt(p, 0)).toBe(5);
    expect(reelNumberAt(p, 4)).toBe(9);
    expect(reelNumberAt(p, -1)).toBe(12);
  });

  it('clampStopIndex keeps honest lagging indexes and clamps cheats', () => {
    const now = 8000;
    const serverIdx = reelIndex(m, now);
    const lagIdx = reelIndex(m, now - 300);
    expect(clampStopIndex(m, now, 1200, lagIdx)).toBe(lagIdx);
    // 未來的位置 → 夾到現在
    expect(clampStopIndex(m, now, 1200, serverIdx + 30)).toBe(serverIdx);
    // 太久以前 → 夾到容忍窗下緣
    expect(clampStopIndex(m, now, 1200, 0)).toBe(reelIndex(m, now - 1200));
    expect(clampStopIndex(m, now, 1200, Number.NaN)).toBe(serverIdx);
  });

  it('stopToleranceMs：依 RTT 與回報的畫面延遲放寬，但有上下限', () => {
    // 還沒量到 RTT → 上限
    expect(stopToleranceMs(null, undefined, 1200)).toBe(1200);
    // RTT 很小 → 下限 400
    expect(stopToleranceMs(10, undefined, 1200)).toBe(400);
    // RTT 100 → 100×1.5+250 = 400；加上畫面延遲 300 → 700
    expect(stopToleranceMs(100, undefined, 1200)).toBe(400);
    expect(stopToleranceMs(100, 300, 1200)).toBe(700);
    // 回報的延遲最多採計 500
    expect(stopToleranceMs(100, 5000, 1200)).toBe(900);
    // 總長不超過上限；負值、非數字不採計
    expect(stopToleranceMs(600, 500, 1200)).toBe(1200);
    expect(stopToleranceMs(100, -50, 1200)).toBe(400);
    expect(stopToleranceMs(100, Number.NaN, 1200)).toBe(400);
  });
});
