import { NICKNAME_MAX, TABLE_MAX } from './constants';

// 去除控制字元（C0/C1、零寬、雙向控制），合併空白並修剪
const CONTROL = /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/g;

export function cleanText(input: unknown, max: number): string {
  if (typeof input !== 'string') return '';
  const s = input.replace(CONTROL, '').replace(/\s+/g, ' ').trim();
  return Array.from(s).slice(0, max).join('');
}

export function cleanNickname(input: unknown): string {
  return cleanText(input, NICKNAME_MAX);
}

export function cleanTable(input: unknown): string | undefined {
  const t = cleanText(input, TABLE_MAX);
  return t === '' ? undefined : t;
}
