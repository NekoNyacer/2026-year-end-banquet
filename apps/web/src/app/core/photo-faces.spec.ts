import { describe, expect, it } from 'vitest';
import { reuseHead, type PhotoFace } from './photo-faces';

const face = (x: number, width: number): PhotoFace => ({ x, y: 100, width, height: width, angle: 0, eyeY: 0, turn: 0, outline: [{ x, y: 100 }] });

describe('預覽沿用上次的頭髮範圍', () => {
  const before = { ...face(100, 50), head: { opening: [], profile: [{ y: -40, left: -30, right: 35 }] } };

  it('同一張臉靠近鏡頭：輪廓跟著臉放大，臉的開口用最新位置', () => {
    const now = reuseHead(face(110, 100), [before]);
    expect(now.head).toEqual({ profile: [{ y: -80, left: -60, right: 70 }], opening: now.outline });
  });
  it('離得太遠是別人，不沿用', () => {
    expect(reuseHead(face(300, 50), [before]).head).toBeUndefined();
  });
});
