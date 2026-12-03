import { Injectable, computed, signal } from '@angular/core';
import { normalizeBingo, drawnNumbers, latestStage, type BingoDoc } from './bingo-static';
import { loadContent } from './content';
import { readJson, writeJson } from './storage';

interface Cached {
  doc: BingoDoc;
  fetchedAt: number;
}

const CACHE_KEY = 'bingo.v1';
const COOLDOWN_MS = 3000;

/**
 * 已開號碼（assets/content/bingo.json）。手動更新（按鈕、下拉）＋3 秒冷卻；
 * 最後一次成功取得的內容存在 localStorage，網路不好時仍可顯示。
 */
@Injectable({ providedIn: 'root' })
export class BingoSource {
  private readonly cache = signal<Cached | null>(readJson<Cached>(CACHE_KEY));
  readonly loading = signal(false);
  readonly error = signal(false);
  readonly coolingDown = signal(false);

  readonly doc = computed(() => this.cache()?.doc ?? null);
  readonly fetchedAt = computed(() => this.cache()?.fetchedAt ?? null);
  readonly drawn = computed(() => {
    const d = this.doc();
    return d ? drawnNumbers(d) : [];
  });
  readonly recent = computed(() => {
    const d = this.doc();
    return (d && latestStage(d)?.numbers) || [];
  });

  /** 進頁時若快取比這個舊（或沒有快取）才自動讀取，其餘靠使用者手動更新 */
  refreshIfStale(maxAgeMs = 60_000): void {
    const at = this.fetchedAt();
    if (at === null || Date.now() - at > maxAgeMs) void this.refresh();
  }

  async refresh(): Promise<void> {
    if (this.loading() || this.coolingDown()) return;
    this.loading.set(true);
    try {
      const doc = normalizeBingo(await loadContent<unknown>('bingo'));
      const next: Cached = { doc, fetchedAt: Date.now() };
      this.cache.set(next);
      writeJson(CACHE_KEY, next);
      this.error.set(false);
    } catch {
      this.error.set(true);
    } finally {
      this.loading.set(false);
      this.coolingDown.set(true);
      setTimeout(() => this.coolingDown.set(false), COOLDOWN_MS);
    }
  }
}
