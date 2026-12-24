import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  OnDestroy,
  computed,
  inject,
  signal,
  viewChild,
} from "@angular/core";
import { FormsModule } from "@angular/forms";
import {
  IonContent,
  NavController,
  type ViewDidEnter,
  type ViewDidLeave,
} from "@ionic/angular";
import { environment } from "../../../environments/environment";
import { loadContent, type KaniDoc } from "../../core/content";
import { Identity } from "../../core/identity";
import { EMP_ID_LENGTH, isValidEmpId, normalizeEmpId } from "../../core/roster";
import type { KaniViewer } from "../profile/kani-viewer";

/** idle：輸入中；scan：驗票（掃描光、發光、蓋章）；enter：穿過大門（放大＋閃光），結束後換到首頁 */
type Phase = "idle" | "scan" | "enter";

const SCAN_MS = 1500;
const ENTER_MS = 950;
/** 頁面出現後先讓人能輸入，再開始載入 3D 卡尼 */
const KANI_DELAY_MS = 1200;
/** 站著待機時的表情 */
const KANI_FACE = "happy";

const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

function prefersReducedMotion(): boolean {
  return (
    globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false
  );
}

/** 3D 卡尼約 2 MB：省流量模式、慢速網路、記憶體小的手機、偏好減少動態時只用靜態圖（iOS 不提供前三項資訊，視為可以） */
function canShowKani3d(): boolean {
  const nav = navigator as Navigator & {
    connection?: { saveData?: boolean; effectiveType?: string };
    deviceMemory?: number;
  };
  const slow = /2g|3g/.test(nav.connection?.effectiveType ?? "");
  return (
    !prefersReducedMotion() &&
    !nav.connection?.saveData &&
    !slow &&
    (nav.deviceMemory ?? 4) > 2
  );
}

/** 全形轉半形後只留數字 */
function onlyDigits(raw: string): string {
  return normalizeEmpId(raw).replace(/\D/g, "");
}

function formatEventDate(date: string): string {
  const weekday = new Intl.DateTimeFormat("zh-TW", {
    weekday: "narrow",
    timeZone: "UTC",
  }).format(new Date(date));
  return `${date.replaceAll("-", ".")}（${weekday}）`;
}

/**
 * 大門（QR Code 開啟的第一頁）：上半是園區場景，前景是一張入場門票，員工編號直接填在票上的八個格子。
 *
 * 場景由 2026-12-21 主視覺 SVG 拆出的零件組成（`assets/img/gate/`：雲、彩旗、帳篷招牌、
 * 含山丘的園區、卡尼），橫式改排成直式；道路是模板裡的向量圖，跟著畫面高度伸縮。
 * 位置與比例的算法寫在 CSS 的「園區場景」段落。
 *
 * 卡尼先顯示主視覺的靜態圖，頁面可以使用之後才在背景載入 3D 模型來取代；
 * 裝置或網路條件不適合（canShowKani3d）、不支援 WebGL、載入失敗時都維持靜態圖。
 *
 * 太矮的裝置整頁可捲動。員工編號只用來對照名冊，沒有密碼。
 */
@Component({
  selector: "app-gate-page",
  imports: [IonContent, FormsModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: "./gate.page.html",
  styleUrl: "./gate.page.css",
})
export class GatePage implements OnDestroy, ViewDidEnter, ViewDidLeave {
  protected readonly identity = inject(Identity);
  private readonly nav = inject(NavController);

  protected readonly env = environment;
  /** 門票上的日期：2027-01-15 → 2027.01.15（五） */
  protected readonly eventDate = formatEventDate(environment.event.date);

  protected readonly empId = signal(this.identity.empId() ?? "");
  protected readonly busy = signal(false);
  protected readonly error = signal("");
  protected readonly phase = signal<Phase>("idle");

  protected readonly empIdLength = EMP_ID_LENGTH;
  /** 八個格子各自的數字，還沒輸入的是空字串 */
  protected readonly digits = computed(() =>
    Array.from({ length: EMP_ID_LENGTH }, (_, i) => this.empId()[i] ?? ""),
  );
  /** 下一個要輸入的格子；輸滿時停在最後一格 */
  protected readonly activeCell = computed(() =>
    Math.min(this.empId().length, EMP_ID_LENGTH - 1),
  );

  /** 3D 卡尼已經可以顯示（否則是靜態圖） */
  protected readonly kani3d = signal(false);
  private readonly kaniStage =
    viewChild.required<ElementRef<HTMLElement>>("kaniStage");
  private viewer: KaniViewer | null = null;
  private poses: KaniDoc["poses"] = [];
  private lastPose = "";
  private kaniTimer: ReturnType<typeof setTimeout> | undefined;
  /** 每次載入或離開都加一，讓過期的載入結果自己作廢 */
  private kaniRun = 0;

  constructor() {
    // 先把名冊抓好，按下按鈕時比較快；失敗沒關係，送出時會再試一次
    this.identity.ensureRoster().catch(() => undefined);
  }

  ionViewDidEnter(): void {
    if (this.viewer || !canShowKani3d()) return;
    clearTimeout(this.kaniTimer);
    this.kaniTimer = setTimeout(() => void this.openKani(), KANI_DELAY_MS);
  }

  ionViewDidLeave(): void {
    this.closeKani();
  }

  ngOnDestroy(): void {
    this.closeKani();
  }

  private async openKani(): Promise<void> {
    const run = ++this.kaniRun;
    try {
      const [{ KaniViewer }, doc] = await Promise.all([
        import("../profile/kani-viewer"),
        loadContent<KaniDoc>("kani"),
      ]);
      if (run !== this.kaniRun || this.phase() !== "idle") return;
      const viewer = await KaniViewer.create(
        this.kaniStage().nativeElement,
        true,
      );
      // 載入途中已離開，或已經在播驗票動畫：不要中途換掉卡尼
      if (run !== this.kaniRun || this.phase() !== "idle") {
        viewer.dispose();
        return;
      }
      this.viewer = viewer;
      this.poses = doc.poses;
      // 動作播完會自己淡回待機，表情也一起換回來
      viewer.onClipChange = () => void viewer.setExpression(KANI_FACE);
      await viewer.setExpression(KANI_FACE);
      if (run !== this.kaniRun) return;
      this.kani3d.set(true);
      this.playPose("wave_right");
    } catch (e) {
      console.warn("[gate] 3D 卡尼載入失敗，維持靜態圖", e);
    }
  }

  /** 點卡尼：隨機播一組動作＋表情（kani.json 搭配好的），不和上一次重複 */
  protected playRandomPose(): void {
    if (this.phase() !== "idle") return;
    const choices = this.poses.filter((p) => p.key !== this.lastPose);
    const pose = choices[Math.floor(Math.random() * choices.length)];
    if (pose) this.playPose(pose.key);
  }

  private playPose(key: string, fade?: number): void {
    this.lastPose = key;
    this.viewer?.play(key, fade);
    const expression = this.poses.find((p) => p.key === key)?.expression;
    void this.viewer?.setExpression(expression ?? KANI_FACE);
  }

  private closeKani(): void {
    clearTimeout(this.kaniTimer);
    this.kaniRun++;
    this.viewer?.dispose();
    this.viewer = null;
    this.kani3d.set(false);
  }

  /**
   * 只留數字（全形轉半形），並寫回輸入框，讓它和格子顯示的內容一致。
   * 長度由 maxlength 限制；少數手機鍵盤不遵守，超過時維持原本的號碼（不截斷，免得變成別人的編號）。
   */
  protected onEmpIdInput(raw: string, field: HTMLInputElement): void {
    const digits = onlyDigits(raw);
    const id = digits.length > EMP_ID_LENGTH ? this.empId() : digits;
    if (field.value !== id) field.value = id;
    this.empId.set(id);
    this.error.set("");
  }

  /**
   * 貼上：完整八碼就整組取代，其他長度接在游標處，超過八碼則不收。
   * 不交給瀏覽器處理，因為 maxlength 會截斷，讓新舊號碼拼成別人的編號。
   */
  protected onEmpIdPaste(ev: ClipboardEvent, field: HTMLInputElement): void {
    ev.preventDefault();
    if (this.phase() !== "idle") return;
    const digits = onlyDigits(ev.clipboardData?.getData("text") ?? "");
    const { value, selectionStart, selectionEnd } = field;
    const id =
      digits.length === EMP_ID_LENGTH
        ? digits
        : value.slice(0, selectionStart ?? value.length) +
          digits +
          value.slice(selectionEnd ?? value.length);
    this.onEmpIdInput(id, field);
  }

  /** 輸入框是透明的，看不到游標；固定放在最後，刪除與補打才符合格子的順序。有選取範圍時不動，才能整組取代 */
  protected caretToEnd(field: HTMLInputElement): void {
    if (field.selectionStart !== field.selectionEnd) return;
    const end = field.value.length;
    field.setSelectionRange(end, end);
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
    const reduce = prefersReducedMotion();
    this.phase.set("scan");
    this.playPose("cheer_jump", 0.1);
    navigator.vibrate?.(30);
    await wait(reduce ? 600 : SCAN_MS);
    this.phase.set("enter");
    await wait(reduce ? 300 : ENTER_MS);
  }
}
