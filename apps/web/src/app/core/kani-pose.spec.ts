import { describe, expect, it } from 'vitest';
import { KANI_MAX_SIZE, clampKani, dragKani, hitsKani, kaniRect } from './kani-pose';

const view = { w: 400, h: 800 };
const pose = { x: 0.5, y: 0.7, size: 0.4 };

describe('拍照頁卡尼的位置', () => {
  it('一指拖曳：跟著手指走；自拍鏡像時左右相反', () => {
    const move = [[{ x: 0, y: 0 }], [{ x: 40, y: -80 }]] as const;
    expect(dragKani(pose, [...move[0]], [...move[1]], view, false)).toMatchObject({ x: 0.6, y: 0.6, size: 0.4 });
    expect(dragKani(pose, [...move[0]], [...move[1]], view, true).x).toBeCloseTo(0.4);
  });
  it('兩指拉開：放大，位置不動', () => {
    const next = dragKani(pose, [{ x: 100, y: 0 }, { x: 200, y: 0 }], [{ x: 75, y: 0 }, { x: 225, y: 0 }], view, false);
    expect(next.size).toBeCloseTo(0.6);
    expect(next.x).toBeCloseTo(0.5);
  });
  it('去背圖：腳落在指定位置，身高符合比例', () => {
    const r = kaniRect(pose, view);
    expect(r.x + r.w / 2).toBeCloseTo(200);
    expect(r.y + r.h * (1.25 / 1.45)).toBeCloseTo(560);
    expect(r.h).toBeCloseTo(320 * 1.45);
  });
  it('不會整隻跑出畫面，大小有上下限', () => {
    const p = clampKani({ x: 9, y: 9, size: 9 });
    expect(p).toMatchObject({ x: 1, size: KANI_MAX_SIZE });
    expect(p.y - p.size).toBeLessThan(1);
  });
  it('點到身體才算碰到', () => {
    expect(hitsKani(pose, 0.5, 0.5, view)).toBe(true);
    expect(hitsKani(pose, 0.5, 0.2, view)).toBe(false);
    expect(hitsKani(pose, 0.05, 0.5, view)).toBe(false);
  });
});
