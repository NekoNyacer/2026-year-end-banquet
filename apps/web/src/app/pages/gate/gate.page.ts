import {
  ChangeDetectionStrategy,
  Component,
  inject,
  signal,
} from "@angular/core";
import { FormsModule } from "@angular/forms";
import { IonContent, NavController } from "@ionic/angular";
import { environment } from "../../../environments/environment";
import { Identity } from "../../core/identity";
import { isValidEmpId, normalizeEmpId } from "../../core/roster";

/** idle：輸入中；scan：驗票（掃描光、發光、蓋章）；enter：穿過大門（放大＋閃光），結束後換到首頁 */
type Phase = "idle" | "scan" | "enter";

const SCAN_MS = 1500;
const ENTER_MS = 950;

const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/**
 * 大門（QR Code 開啟的第一頁）：一整屏的園區背景，前景是一張直式入場門票，員工編號直接填在票根的 No. 欄。
 *
 * 背景是 Figma 匯出的 `gate-bg.png`（1206×2622，@3x），只取兩段：
 *   - 屋頂：圖的上段（y 0–1176），貼齊畫面上緣；
 *   - 地面：圖的下段（y 1632–2622，地平線與彩色道路），貼齊畫面下緣；
 *   中間是純色天空 #2991d2（與圖同色），摩天輪與旋轉木馬站在地平線上。
 * 圖是 `<img>` 絕對定位後用容器裁切，不用 CSS `url()`，這樣建置不會多產生一份重複的圖檔，
 * 路徑也和其他插圖一樣由 `<base href>` 決定（GitHub Pages 的子路徑）。
 *
 * 門票寬度依畫面高度計算，讓整頁盡量一屏放下；太矮的裝置票券停在最小寬度，整頁改為可捲動。
 * 員工編號只用來對照名冊，沒有密碼。
 */
@Component({
  selector: "app-gate-page",
  imports: [IonContent, FormsModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: "./gate.page.html",
  styleUrl: "./gate.page.css",
})
export class GatePage {
  protected readonly identity = inject(Identity);
  private readonly nav = inject(NavController);

  protected readonly env = environment;
  /** 票根上的日期：2027-01-15 → 2027.01.15 */
  protected readonly ticketDate = environment.event.date.replaceAll("-", ".");

  protected readonly empId = signal(this.identity.empId() ?? "");
  protected readonly busy = signal(false);
  protected readonly error = signal("");
  protected readonly phase = signal<Phase>("idle");

  constructor() {
    // 先把名冊抓好，按下按鈕時比較快；失敗沒關係，送出時會再試一次
    this.identity.ensureRoster().catch(() => undefined);
  }

  protected clearEmpId(): void {
    if (this.phase() !== "idle") return;
    this.empId.set("");
    this.error.set("");
  }

  protected async submit(): Promise<void> {
    if (this.busy() || this.phase() !== "idle") return;
    const id = normalizeEmpId(this.empId());
    if (!id) {
      this.error.set("請先輸入員工編號");
      return;
    }
    if (!isValidEmpId(id)) {
      this.error.set("請輸入 8 碼數字員工編號");
      return;
    }
    this.busy.set(true);
    const result = await this.identity.login(id);
    this.busy.set(false);
    if (result === "ok") {
      await this.playEntrance();
      await this.nav.navigateRoot("/map", {
        animated: true,
        animationDirection: "forward",
      });
    } else if (result === "invalid") {
      this.error.set("找不到這個員工編號，請確認後再試");
    } else {
      this.error.set("名冊載入失敗，請檢查網路後再試");
    }
  }

  /** 驗票動畫 → 入場動畫；使用者偏好減少動態時縮短成一下 */
  private async playEntrance(): Promise<void> {
    (document.activeElement as HTMLElement | null)?.blur(); // 收起鍵盤，動畫才看得到全貌
    const reduce =
      globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").matches ??
      false;
    this.phase.set("scan");
    navigator.vibrate?.(30);
    await wait(reduce ? 600 : SCAN_MS);
    this.phase.set("enter");
    await wait(reduce ? 300 : ENTER_MS);
  }
}
