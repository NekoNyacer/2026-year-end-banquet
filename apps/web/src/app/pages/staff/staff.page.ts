import { ChangeDetectionStrategy, Component, OnDestroy, computed, signal } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { IonContent } from '@ionic/angular';
import type { User } from 'firebase/auth';
import { firebaseConfigured } from '../../core/firebase';
import { taipeiDateString, taipeiTime } from '../../core/time';
import { EMPTY_WINNERS, type WinnersDoc } from '../../core/winners';
import {
  checkWinnersCsv,
  csvTemplate,
  decodeCsvBytes,
  downloadText,
  publishedEmpIds,
  winnersToCsv,
  type CsvCheck,
  type CsvEncoding,
} from '../../core/winners-csv';
import {
  DOC_WARN_BYTES,
  checkAccess,
  estimateDocBytes,
  loadAudit,
  loadPublished,
  logExport,
  publishBatch,
  revokeBatch,
  signIn,
  signOutStaff,
  watchAuth,
  type AuditEntry,
} from './staff-api';

type Section = 'publish' | 'history' | 'export';
type AccessState = 'unknown' | 'checking' | 'allowed' | 'denied';

const ACTION_TEXT = { publish: '發布', revoke: '撤回', export: '匯出' } as const;

/**
 * 中獎名單後台（規格 §5.6）：Google 登入 → 上傳 CSV → 驗證與預覽 → 命名批次 → 確認發布 → 撤回 → 匯出 → 稽核紀錄。
 * Firebase 尚未設定時仍可上傳 CSV 預覽驗證結果（不能發布）。
 */
@Component({
  selector: 'app-staff-page',
  imports: [IonContent, FormsModule, NgTemplateOutlet],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <ion-content>
      <div class="grid min-h-full lg:grid-cols-[220px_1fr]">
        <!-- 側欄 -->
        <aside class="flex flex-col gap-2 bg-neutral p-4 text-neutral-content lg:min-h-full">
          <img src="assets/img/logo-sign.png" alt="夢想嘉年華" class="mb-3 w-40" />
          <nav class="flex gap-2 lg:flex-col" aria-label="後台功能">
            @for (s of sections; track s.key) {
              <button type="button" class="btn btn-ghost justify-start text-base" [class]="section() === s.key ? 'bg-white/15 text-gold-bright' : 'text-neutral-content'" (click)="section.set(s.key)">{{ s.label }}</button>
            }
          </nav>
          <div class="mt-auto pt-6 text-sm opacity-80">
            @if (user(); as u) {
              <p class="truncate">{{ u.email }}</p>
              <button type="button" class="btn btn-ghost btn-xs mt-1 px-0 text-neutral-content" (click)="logout()">登出</button>
            }
          </div>
        </aside>

        <main class="flex flex-col gap-4 p-5 lg:p-8">
          <!-- 狀態提示 -->
          @if (!configured) {
            <div role="note" class="alert border-0 bg-warning/30 text-base-content">
              <div>
                <p class="font-bold">Firebase 尚未設定</p>
                <p class="text-sm">可以先上傳 CSV 檢查格式，但無法登入與發布。設定方式見 README「外部設定」。</p>
              </div>
            </div>
          } @else if (!user()) {
            <section class="card card-border card-line mx-auto mt-8 w-full max-w-md bg-base-100">
              <div class="card-body items-center gap-4 text-center">
                <h1 class="text-2xl font-black">工作人員登入</h1>
                <p class="text-muted">請使用主辦方指定的 Google 帳號登入。</p>
                <button type="button" class="btn btn-neutral w-full" [disabled]="busy()" (click)="login()">使用 Google 登入</button>
                @if (error()) {
                  <p role="alert" class="text-error">{{ error() }}</p>
                }
              </div>
            </section>
          } @else if (access() === 'denied') {
            <div role="alert" class="alert alert-error alert-soft">
              <div>
                <p class="font-bold">無權限</p>
                <p class="text-sm">這個帳號尚未被授權。請把下面的 UID 交給主辦方，加入 firebase/firestore.rules 後重新部署。</p>
                <p class="mt-2 font-mono text-base select-all">{{ user()?.uid }}</p>
              </div>
            </div>
          } @else if (access() === 'checking') {
            <div class="flex justify-center py-10"><span class="loading loading-dots loading-lg text-secondary"></span></div>
          }

          @if (!configured || access() === 'allowed') {
            @switch (section()) {
              @case ('publish') {
                <header>
                  <h1 class="text-3xl font-black">第 {{ published().batches.length + 1 }} 輪名單發布</h1>
                  <p class="mt-1 text-muted">上傳本輪新增的得獎名單 CSV，預覽確認後才會發布給參與者。</p>
                </header>

                <div class="grid gap-4 xl:grid-cols-[1fr_300px]">
                  <div class="flex flex-col gap-4">
                    <!-- 1. 上傳 -->
                    <section class="card card-border card-line bg-base-100">
                      <div class="card-body gap-3">
                        <h2 class="card-title text-lg font-black">1. 上傳 CSV</h2>
                        <label class="flex cursor-pointer items-center justify-between gap-3 rounded-box border-2 border-dashed border-[#c9b79b] bg-base-200 px-4 py-4">
                          <span>
                            @if (fileName()) {
                              已選擇：{{ fileName() }}・{{ check()?.rows?.length ?? 0 }} 筆・編碼 {{ encoding() }}
                            } @else {
                              點這裡選擇 CSV 檔案
                            }
                          </span>
                          <span class="font-bold text-primary">{{ fileName() ? '重新選擇' : '選擇檔案' }}</span>
                          <input type="file" accept=".csv,text/csv" class="hidden" (change)="onFile($event)" />
                        </label>
                        <button type="button" class="link self-start font-bold text-primary" (click)="downloadTemplate()">下載 CSV 範本（欄位：獎項、姓名、員工編號）</button>
                        @if (decodeError()) {
                          <p role="alert" class="font-bold text-error">{{ decodeError() }}</p>
                        }
                      </div>
                    </section>

                    <!-- 2. 預覽 -->
                    @if (check(); as c) {
                      <section class="card card-border card-line bg-base-100">
                        <div class="card-body gap-3">
                          <div class="flex flex-wrap items-center justify-between gap-2">
                            <h2 class="card-title text-lg font-black">2. 預覽與檢查</h2>
                            <div class="flex gap-2">
                              <span class="badge border-0 bg-base-300 font-bold">{{ c.rows.length }} 筆</span>
                              @if (c.warnCount) {
                                <span class="badge badge-warning font-bold">{{ c.warnCount }} 筆需確認</span>
                              }
                              @if (c.errorCount) {
                                <span class="badge badge-error font-bold">{{ c.errorCount }} 筆錯誤</span>
                              }
                            </div>
                          </div>
                          @for (e of c.fileErrors; track e) {
                            <p role="alert" class="font-bold text-error">{{ e }}</p>
                          }
                          <div class="max-h-[420px] overflow-auto rounded-box border-[1.5px] border-line">
                            <table class="table table-sm table-pin-rows">
                              <thead>
                                <tr class="bg-base-300"><th>列</th><th>獎項</th><th>姓名</th><th>員工編號</th><th>檢查</th></tr>
                              </thead>
                              <tbody>
                                @for (r of c.rows; track r.line) {
                                  <tr [class]="r.status === 'error' ? 'bg-error/10' : r.status === 'warn' ? 'bg-warning/15' : ''">
                                    <td class="text-muted">{{ r.line }}</td>
                                    <td>{{ r.prize }}</td>
                                    <td>{{ r.name }}</td>
                                    <td class="font-mono">{{ r.empId }}</td>
                                    <td>
                                      @if (r.status === 'ok') {
                                        <span class="font-bold text-success">正常</span>
                                      } @else {
                                        <span class="font-bold" [class.text-error]="r.status === 'error'" [class.text-warning-content]="r.status === 'warn'">{{ r.messages.join('；') }}</span>
                                      }
                                    </td>
                                  </tr>
                                }
                              </tbody>
                            </table>
                          </div>
                          <p class="text-sm text-muted">員工編號以文字處理，保留前導零。</p>
                        </div>
                      </section>

                      <!-- 3. 確認發布 -->
                      <section class="card card-border card-line bg-base-100">
                        <div class="card-body gap-3">
                          <h2 class="card-title text-lg font-black">3. 命名批次並發布</h2>
                          <label class="flex flex-col gap-1">
                            <span class="text-sm font-bold">批次標題（參與者會看到）</span>
                            <input class="input w-full max-w-md" name="batchTitle" [(ngModel)]="batchTitle" maxlength="40" />
                          </label>
                          @if (c.warnCount) {
                            <label class="flex items-center gap-2">
                              <input type="checkbox" class="checkbox checkbox-warning" [ngModel]="ackWarn()" (ngModelChange)="ackWarn.set($event)" name="ack" />
                              <span>我已確認上述 {{ c.warnCount }} 筆警告，仍要發布</span>
                            </label>
                          }
                          @if (sizeWarn()) {
                            <p role="alert" class="font-bold text-warning-content">名單文件已接近 Firestore 單一文件上限（約 {{ sizeKb() }} KB），建議先匯出備份。</p>
                          }
                          <div class="flex flex-wrap justify-end gap-3">
                            <button type="button" class="btn btn-outline btn-neutral px-8" (click)="resetUpload()">取消</button>
                            <button type="button" class="btn btn-primary px-8" [disabled]="!canPublish()" (click)="publish()">
                              @if (busy()) {
                                <span class="loading loading-spinner"></span>
                              }
                              確認發布
                            </button>
                          </div>
                          @if (!configured) {
                            <p class="text-sm text-muted">（Firebase 尚未設定，僅能預覽）</p>
                          }
                        </div>
                      </section>
                    }
                  </div>

                  <ng-container *ngTemplateOutlet="historyCard" />
                </div>
              }
              @case ('history') {
                <h1 class="text-3xl font-black">發布紀錄</h1>
                <div class="grid gap-4 xl:grid-cols-2">
                  <ng-container *ngTemplateOutlet="historyCard" />
                  <section class="card card-border card-line bg-base-100">
                    <div class="card-body gap-2">
                      <h2 class="card-title text-lg font-black">稽核紀錄</h2>
                      <table class="table table-sm">
                        <thead><tr><th>時間</th><th>帳號</th><th>動作</th><th>筆數</th></tr></thead>
                        <tbody>
                          @for (a of audit(); track a.id) {
                            <tr><td>{{ fmt(a.atMs) }}</td><td class="max-w-40 truncate">{{ a.email }}</td><td>{{ actionText[a.action] }}</td><td>{{ a.rowCount }}</td></tr>
                          } @empty {
                            <tr><td colspan="4" class="text-center text-muted">尚無紀錄</td></tr>
                          }
                        </tbody>
                      </table>
                    </div>
                  </section>
                </div>
              }
              @case ('export') {
                <h1 class="text-3xl font-black">匯出名單</h1>
                <section class="card card-border card-line max-w-xl bg-base-100">
                  <div class="card-body gap-3">
                    <p>匯出全部已發布名單（{{ totalRows() }} 筆），UTF-8 含 BOM，可直接用 Excel 開啟。</p>
                    <p class="text-sm text-muted">提醒：Excel 直接開啟 CSV 會把員工編號的前導零去掉；請用「資料 → 從文字/CSV」匯入並把員工編號欄設為「文字」。</p>
                    <button type="button" class="btn btn-neutral self-start px-8" [disabled]="busy() || !totalRows()" (click)="exportAll()">匯出完整名單</button>
                  </div>
                </section>
              }
            }
          }

          @if (toast(); as t) {
            <div class="toast toast-top toast-end z-[1000]">
              <div role="alert" class="alert font-bold" [class]="t.kind === 'error' ? 'alert-error' : 'alert-success'">{{ t.text }}</div>
            </div>
          }
        </main>
      </div>

      <ng-template #historyCard>
        <section class="card card-border card-line h-fit bg-base-100">
          <div class="card-body gap-2">
            <h2 class="card-title text-lg font-black">發布紀錄</h2>
            <ul>
              @for (b of batchesNewest(); track b.batchId; let i = $index) {
                <li class="flex items-center justify-between gap-2 py-2.5" [class.border-t]="i > 0" [class.border-line]="i > 0">
                  <span>
                    <span class="block font-bold">{{ b.title }}</span>
                    <span class="text-sm text-muted">{{ fmt(b.publishedAtMs) }}・{{ b.rows.length }} 筆</span>
                  </span>
                  <button type="button" class="btn btn-ghost btn-sm font-bold text-primary" [disabled]="busy() || !configured" (click)="revoke(b.batchId, b.title)">撤回</button>
                </li>
              } @empty {
                <li class="py-3 text-muted">尚未發布任何批次</li>
              }
            </ul>
            <button type="button" class="btn btn-outline btn-neutral mt-2 w-full" [disabled]="busy() || !totalRows()" (click)="exportAll()">匯出完整名單</button>
          </div>
        </section>
      </ng-template>
    </ion-content>
  `,
})
export class StaffPage implements OnDestroy {
  protected readonly configured = firebaseConfigured;
  protected readonly actionText = ACTION_TEXT;
  protected readonly sections: { key: Section; label: string }[] = [
    { key: 'publish', label: '名單發布' },
    { key: 'history', label: '發布紀錄' },
    { key: 'export', label: '匯出名單' },
  ];

  protected readonly section = signal<Section>('publish');
  protected readonly user = signal<User | null>(null);
  protected readonly access = signal<AccessState>('unknown');
  protected readonly busy = signal(false);
  protected readonly error = signal('');
  protected readonly toast = signal<{ text: string; kind: 'error' | 'ok' } | null>(null);
  protected readonly published = signal<WinnersDoc>(EMPTY_WINNERS);
  protected readonly audit = signal<AuditEntry[]>([]);

  protected readonly fileName = signal('');
  protected readonly encoding = signal<CsvEncoding>('UTF-8');
  protected readonly decodeError = signal('');
  private readonly csvText = signal('');
  protected readonly ackWarn = signal(false);
  protected batchTitle = '';

  private unsubscribe: (() => void) | null = null;
  private toastTimer: ReturnType<typeof setTimeout> | undefined;

  protected readonly check = computed<CsvCheck | null>(() => {
    const t = this.csvText();
    return t ? checkWinnersCsv(t, publishedEmpIds(this.published())) : null;
  });
  protected readonly batchesNewest = computed(() => this.published().batches.slice().reverse());
  protected readonly totalRows = computed(() => this.published().batches.reduce((n, b) => n + b.rows.length, 0));
  private readonly projectedBytes = computed(() => {
    const c = this.check();
    const rows = c ? c.rows.map(({ prize, name, empId }) => ({ prize, name, empId })) : [];
    const batches = this.published().batches.map((b) => ({ batchId: b.batchId, title: b.title, publishedAt: '', rows: b.rows }));
    return estimateDocBytes([...batches, { batchId: 'x'.repeat(20), title: this.batchTitle, publishedAt: '', rows }]);
  });
  protected readonly sizeWarn = computed(() => this.projectedBytes() > DOC_WARN_BYTES);
  protected readonly sizeKb = computed(() => Math.round(this.projectedBytes() / 1024));
  protected readonly canPublish = computed(() => {
    const c = this.check();
    return (
      this.configured &&
      this.access() === 'allowed' &&
      !this.busy() &&
      !!c &&
      c.rows.length > 0 &&
      c.fileErrors.length === 0 &&
      c.errorCount === 0 &&
      (c.warnCount === 0 || this.ackWarn())
    );
  });

  constructor() {
    if (this.configured) {
      void watchAuth((u) => void this.onUser(u)).then((un) => (this.unsubscribe = un));
    }
  }

  ngOnDestroy(): void {
    this.unsubscribe?.();
    clearTimeout(this.toastTimer);
  }

  protected fmt(ms: number | null): string {
    return ms ? `${taipeiDateString(ms).slice(5)} ${taipeiTime(ms)}` : '—';
  }

  private async onUser(u: User | null): Promise<void> {
    this.user.set(u);
    if (!u) {
      this.access.set('unknown');
      return;
    }
    this.access.set('checking');
    try {
      const ok = await checkAccess();
      this.access.set(ok ? 'allowed' : 'denied');
      if (ok) await this.reload();
    } catch {
      this.access.set('unknown');
      this.showToast('無法連線到 Firebase，請稍後再試', 'error');
    }
  }

  private async reload(): Promise<void> {
    const [doc, audit] = await Promise.all([loadPublished(), loadAudit()]);
    this.published.set(doc);
    this.audit.set(audit);
    if (!this.batchTitle) this.batchTitle = `第 ${doc.batches.length + 1} 輪`;
  }

  protected async login(): Promise<void> {
    this.busy.set(true);
    this.error.set('');
    try {
      await signIn();
    } catch {
      this.error.set('登入失敗，請再試一次');
    } finally {
      this.busy.set(false);
    }
  }

  protected async logout(): Promise<void> {
    await signOutStaff();
  }

  protected async onFile(ev: Event): Promise<void> {
    const input = ev.target as HTMLInputElement;
    const f = input.files?.[0];
    input.value = '';
    if (!f) return;
    this.resetUpload();
    const res = decodeCsvBytes(await f.arrayBuffer());
    this.fileName.set(f.name);
    if (!res.ok) {
      this.decodeError.set(res.error);
      return;
    }
    this.encoding.set(res.encoding);
    this.csvText.set(res.text);
    if (!this.batchTitle) this.batchTitle = `第 ${this.published().batches.length + 1} 輪`;
  }

  protected resetUpload(): void {
    this.fileName.set('');
    this.csvText.set('');
    this.decodeError.set('');
    this.ackWarn.set(false);
  }

  protected downloadTemplate(): void {
    downloadText('得獎名單範本.csv', csvTemplate());
  }

  protected async publish(): Promise<void> {
    const c = this.check();
    const u = this.user();
    if (!c || !u || !this.canPublish()) return;
    const title = this.batchTitle.trim() || `第 ${this.published().batches.length + 1} 輪`;
    if (!globalThis.confirm(`確定發布「${title}」共 ${c.rows.length} 筆？發布後參與者按「更新名單」即可看到。`)) return;
    this.busy.set(true);
    try {
      await publishBatch(u, title, c.rows.map(({ prize, name, empId }) => ({ prize, name, empId })), this.fileName());
      this.showToast(`已發布「${title}」`, 'ok');
      this.resetUpload();
      this.batchTitle = '';
      await this.reload();
    } catch (e) {
      this.showToast((e as Error).message || '發布失敗', 'error');
    } finally {
      this.busy.set(false);
    }
  }

  protected async revoke(batchId: string, title: string): Promise<void> {
    const u = this.user();
    if (!u || !globalThis.confirm(`確定撤回「${title}」？參與者更新後將看不到這批名單。`)) return;
    this.busy.set(true);
    try {
      await revokeBatch(u, batchId);
      this.showToast(`已撤回「${title}」`, 'ok');
      await this.reload();
    } catch (e) {
      this.showToast((e as Error).message || '撤回失敗', 'error');
    } finally {
      this.busy.set(false);
    }
  }

  protected async exportAll(): Promise<void> {
    const doc = this.published();
    downloadText(`得獎名單-${taipeiDateString(Date.now())}.csv`, winnersToCsv(doc));
    const u = this.user();
    if (u && this.configured) {
      try {
        await logExport(u, this.totalRows());
        this.audit.set(await loadAudit());
      } catch {
        /* 稽核寫入失敗不影響下載 */
      }
    }
  }

  private showToast(text: string, kind: 'error' | 'ok'): void {
    this.toast.set({ text, kind });
    clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => this.toast.set(null), 3500);
  }
}
