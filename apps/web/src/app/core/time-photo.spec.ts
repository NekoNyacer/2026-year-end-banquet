import { describe, expect, it } from 'vitest';
import { completedLines } from '../shared/bingo-card';
import { clampTransform, coverTransform, limitLongSide, outputSizeFor, swipeStep, withSvgSize, wrapIndex, zoomAt } from './photo';
import { eventTimeMs, scheduleState, taipeiDateString, taipeiTime } from './time';

describe('節目進度 scheduleState', () => {
  const items = [{ time: '18:00' }, { time: '18:30' }, { time: '19:00' }];
  const at = (hhmm: string) => eventTimeMs('2027-01-15', hhmm);

  it('活動前', () => {
    expect(scheduleState(items, '2027-01-15', at('17:59'))).toEqual({ status: 'before', current: -1, next: 0 });
  });
  it('進行中與下一個', () => {
    expect(scheduleState(items, '2027-01-15', at('18:30'))).toEqual({ status: 'live', current: 1, next: 2 });
    expect(scheduleState(items, '2027-01-15', at('19:10'))).toEqual({ status: 'live', current: 2, next: -1 });
  });
  it('最後一項 30 分鐘後結束', () => {
    expect(scheduleState(items, '2027-01-15', at('19:30')).status).toBe('after');
  });
  it('一律以台灣時間顯示', () => {
    const ms = Date.parse('2027-01-15T12:34:56Z');
    expect(taipeiTime(ms)).toBe('20:34');
    expect(taipeiTime(ms, true)).toBe('20:34:56');
    expect(taipeiDateString(Date.parse('2027-01-15T17:00:00Z'))).toBe('2027-01-16');
  });
});

describe('相框合成座標', () => {
  const out = { w: 1080, h: 1440 };
  const photo = { w: 4000, h: 3000 };

  it('cover：蓋滿並置中', () => {
    const t = coverTransform(photo, out);
    expect(t.scale).toBeCloseTo(0.48);
    expect(t.y).toBeCloseTo(0);
    expect(t.x).toBeCloseTo((1080 - 4000 * 0.48) / 2);
  });

  it('clamp：不能縮到露出空白、不能拖出畫面', () => {
    const t = clampTransform({ scale: 0.1, x: 500, y: 500 }, photo, out);
    expect(t.scale).toBeCloseTo(0.48);
    expect(t.x).toBeLessThanOrEqual(0);
    expect(t.y).toBe(0);
    expect(t.x + photo.w * t.scale).toBeGreaterThanOrEqual(out.w);
  });

  it('zoomAt：縮放中心點保持不動', () => {
    const t = zoomAt({ scale: 1, x: -100, y: -50 }, 2, 300, 400);
    // 縮放前畫布 (300,400) 對應相片座標 (400,450)，縮放後仍在 (300,400)
    expect(400 * t.scale + t.x).toBeCloseTo(300);
    expect(450 * t.scale + t.y).toBeCloseTo(400);
  });

  it('長邊上限 2048', () => {
    expect(limitLongSide({ w: 4032, h: 3024 })).toEqual({ w: 2048, h: 1536 });
    expect(limitLongSide({ w: 800, h: 600 })).toEqual({ w: 800, h: 600 });
  });

  it('輸出尺寸跟著預覽畫面比例', () => {
    expect(outputSizeFor({ w: 390, h: 780 })).toEqual({ w: 1080, h: 2160 });
    expect(outputSizeFor({ w: 1600, h: 800 })).toEqual({ w: 2160, h: 1080 });
    expect(outputSizeFor({ w: 300, h: 900 })).toEqual({ w: 800, h: 2400 });
  });
});

describe('相框切換', () => {
  it('swipeStep：向左滑＝下一個、向右滑＝上一個', () => {
    expect(swipeStep(-120, 10)).toBe(1);
    expect(swipeStep(120, -10)).toBe(-1);
  });
  it('swipeStep：太短、或比較像上下滑動都不算', () => {
    expect(swipeStep(-30, 0)).toBe(0);
    expect(swipeStep(-80, 80)).toBe(0);
    expect(swipeStep(0, 0)).toBe(0);
  });
  it('wrapIndex：循環', () => {
    expect(wrapIndex(2, 3)).toBe(2);
    expect(wrapIndex(3, 3)).toBe(0);
    expect(wrapIndex(-1, 3)).toBe(2);
    expect(wrapIndex(5, 0)).toBe(0);
  });
});

describe('SVG 相框尺寸補齊 withSvgSize', () => {
  const size = { w: 1080, h: 1440 };

  it('只有 viewBox（Responsive 匯出）→ 補上 width／height', () => {
    const out = withSvgSize('<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1080 1440"><rect/></svg>', size);
    expect(out).toContain('width="1080"');
    expect(out).toContain('height="1440"');
    expect(out).toContain('viewBox="0 0 1080 1440"');
    expect(out).toContain('<rect/></svg>');
  });
  it('百分比視為沒有尺寸', () => {
    const out = withSvgSize('<svg width="100%" height="100%" viewBox="0 0 1080 1440"></svg>', size);
    expect(out).toBe('<svg width="1080" height="1440" viewBox="0 0 1080 1440"></svg>');
  });
  it('已有明確尺寸就不動', () => {
    const svg = '<svg width="1080px" height=\'1440\' viewBox="0 0 1080 1440"></svg>';
    expect(withSvgSize(svg, size)).toBe(svg);
  });
  it('只缺一邊就只補那一邊；stroke-width 不會被誤認', () => {
    const out = withSvgSize('<svg width="1080" stroke-width="2" viewBox="0 0 1080 1440"></svg>', size);
    expect(out).toBe('<svg height="1440" width="1080" stroke-width="2" viewBox="0 0 1080 1440"></svg>');
  });
  it('不是 SVG 就原樣回傳', () => {
    expect(withSvgSize('<html></html>', size)).toBe('<html></html>');
  });
});

describe('賓果卡本機連線提示', () => {
  it('中央免費格 + 斜線', () => {
    const card = Array.from({ length: 25 }, (_, i) => (i === 12 ? 0 : i + 1));
    expect(completedLines(card, new Set([1, 7, 19, 25]))).toHaveLength(1);
    expect(completedLines(card, new Set([1, 2, 3, 4]))).toHaveLength(0);
  });
});
