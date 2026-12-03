import { generateCard } from '@yearend/game-engine/card';
import { BINGO_MAX_NUMBER } from '@yearend/shared';
import { normalizeEmpId } from './roster';

/** 與 game-engine 的 Rng 結構相同 */
interface Rng {
  int(maxExclusive: number): number;
}

/**
 * 靜態版賓果：沒有伺服器，卡片由員工編號決定，已開號碼來自 assets/content/bingo.json。
 * 工作人員每個階段把新號碼加進 bingo.json 再部署；誰得獎由主持人當場核對（/verify）。
 */
export interface BingoStage {
  id: string;
  title: string;
  /** 預定時間（顯示用，例如 19:00） */
  at?: string;
  /** 這個階段開出的號碼 */
  numbers: number[];
}

export interface BingoDoc {
  updatedAt?: string;
  demo?: boolean;
  title: string;
  /** 需要連成幾條線才算賓果 */
  linesRequired: number;
  stages: BingoStage[];
}

export const EMPTY_BINGO: BingoDoc = { title: '賓果大挑戰', linesRequired: 1, stages: [] };

const isBingoNumber = (n: unknown): n is number => typeof n === 'number' && Number.isInteger(n) && n >= 1 && n <= BINGO_MAX_NUMBER;

/** 防禦性解析：不合法的號碼略過，後面階段重複的號碼只算一次 */
export function normalizeBingo(raw: unknown): BingoDoc {
  if (!raw || typeof raw !== 'object') return EMPTY_BINGO;
  const o = raw as Record<string, unknown>;
  const seen = new Set<number>();
  const stagesRaw = Array.isArray(o['stages']) ? (o['stages'] as unknown[]) : [];
  const stages = stagesRaw.map((s, i): BingoStage => {
    const x = (s && typeof s === 'object' ? s : {}) as Record<string, unknown>;
    const nums = (Array.isArray(x['numbers']) ? (x['numbers'] as unknown[]) : []).filter(isBingoNumber).filter((n) => {
      if (seen.has(n)) return false;
      seen.add(n);
      return true;
    });
    return {
      id: typeof x['id'] === 'string' && x['id'] ? x['id'] : `stage-${i + 1}`,
      title: typeof x['title'] === 'string' && x['title'] ? x['title'] : `第 ${i + 1} 階段`,
      at: typeof x['at'] === 'string' ? x['at'] : undefined,
      numbers: nums,
    };
  });
  const lines = o['linesRequired'];
  return {
    updatedAt: typeof o['updatedAt'] === 'string' ? o['updatedAt'] : undefined,
    demo: o['demo'] === true,
    title: typeof o['title'] === 'string' && o['title'] ? o['title'] : EMPTY_BINGO.title,
    linesRequired: typeof lines === 'number' && Number.isInteger(lines) && lines >= 1 && lines <= 12 ? lines : 1,
    stages,
  };
}

/** 到目前為止所有開出的號碼（依開出順序，不重複） */
export function drawnNumbers(doc: BingoDoc): number[] {
  return doc.stages.flatMap((s) => s.numbers);
}

/** 最後一個有號碼的階段（沒有則 null） */
export function latestStage(doc: BingoDoc): BingoStage | null {
  for (let i = doc.stages.length - 1; i >= 0; i--) if (doc.stages[i]!.numbers.length) return doc.stages[i]!;
  return null;
}

/** 字串 → 32 位元種子（xmur3） */
function seedFrom(text: string): number {
  let h = 1779033703 ^ text.length;
  for (let i = 0; i < text.length; i++) {
    h = Math.imul(h ^ text.charCodeAt(i), 3432918353);
    h = (h << 13) | (h >>> 19);
  }
  h = Math.imul(h ^ (h >>> 16), 2246822507);
  h = Math.imul(h ^ (h >>> 13), 3266489909);
  return (h ^ (h >>> 16)) >>> 0;
}

/** 可重現的亂數（mulberry32）；同一個字串永遠產生同一串數字 */
export function seededRng(text: string): Rng {
  let a = seedFrom(text);
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return { int: (max) => Math.floor(next() * max) };
}

/** 員工的賓果卡（5×5，row-major，中央 0 = 免費格）：同一個編號、同一個 salt 永遠是同一張 */
export function cardFor(empId: string, salt: string): number[] {
  return generateCard(seededRng(`${salt}|${normalizeEmpId(empId)}`));
}
