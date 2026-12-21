import { Injectable, computed, signal } from '@angular/core';
import { loadContent } from './content';
import { buildRoster, isValidEmpId, lookupSeat, normalizeEmpId, readEmpId, type RosterIndex, type Seat } from './roster';
import { readString, removeKey, writeString } from './storage';

const KEY = 'identity.v1';

export type LoginResult = 'ok' | 'invalid' | 'network';

/**
 * 「登入」＝輸入員工編號、對照名冊。沒有伺服器，也不是真正的驗證：
 * 編號只用來決定賓果卡與座位，領獎一律在現場核對識別證。
 */
@Injectable({ providedIn: 'root' })
export class Identity {
  private readonly id = signal<string | null>(readEmpId(readString(KEY)) || null);
  private readonly index = signal<RosterIndex | null>(null);
  private pending: Promise<RosterIndex> | null = null;

  /** 目前輸入的員工編號（已正規化）；尚未輸入為 null */
  readonly empId = this.id.asReadonly();
  readonly roster = this.index.asReadonly();
  /** 名冊載入後才有值；編號不在名冊裡也是 null */
  readonly seat = computed<Seat | null>(() => {
    const id = this.id();
    const r = this.index();
    return id && r ? lookupSeat(r, id) : null;
  });

  /** 載入名冊（只抓一次；失敗時下次再試） */
  ensureRoster(): Promise<RosterIndex> {
    const have = this.index();
    if (have) return Promise.resolve(have);
    this.pending ??= loadContent<unknown>('roster')
      .then((raw) => {
        const r = buildRoster(raw);
        this.index.set(r);
        return r;
      })
      .finally(() => {
        this.pending = null;
      });
    return this.pending;
  }

  async login(raw: string): Promise<LoginResult> {
    const id = normalizeEmpId(raw);
    if (!isValidEmpId(id)) return 'invalid';
    let roster: RosterIndex;
    try {
      roster = await this.ensureRoster();
    } catch {
      return 'network';
    }
    if (!lookupSeat(roster, id)) return 'invalid';
    this.id.set(id);
    writeString(KEY, id);
    return 'ok';
  }

  logout(): void {
    this.id.set(null);
    removeKey(KEY);
  }
}
