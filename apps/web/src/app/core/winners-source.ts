import { loadContent } from './content';
import { normalizeWinners, type WinnersDoc } from './winners';

/** 讀取已發布名單（assets/content/winners.json）。`demo: true` 表示示範資料。 */
export async function fetchPublishedWinners(): Promise<{ doc: WinnersDoc; demo: boolean }> {
  const raw = await loadContent<unknown>('winners');
  const demo = !!raw && typeof raw === 'object' && (raw as Record<string, unknown>)['demo'] === true;
  return { doc: normalizeWinners(raw), demo };
}
