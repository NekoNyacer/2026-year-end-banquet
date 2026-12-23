import { Injectable, computed, inject } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router } from '@angular/router';
import { NavController, iosTransitionAnimation, type AnimationBuilder } from '@ionic/angular';
import { filter, map } from 'rxjs';

export type TabKey = 'schedule' | 'menu' | 'map' | 'winners' | 'seats';

/** 底部導覽列由左到右的順序；換分頁時依這個順序決定新頁面從哪一側滑入 */
export const TAB_ORDER: readonly TabKey[] = ['schedule', 'menu', 'map', 'winners', 'seats'];

/** 不在導覽列上、但導覽列要標示成某個分頁的頁面（賓果、角色介紹掛在主舞台底下） */
const SUBPAGE_TAB: Record<string, TabKey | undefined> = { bingo: 'map', profile: 'map' };

const prefersReducedMotion = (): boolean => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

/**
 * 換分頁的轉場：沿用 Ionic iOS 的滑入（含邊緣陰影與視差），縮短為 300ms
 * （Ionic 預設的 540ms 是給整頁 push 用的，平行切換分頁用它會偏拖）。
 * 使用者開了「減少動態」時縮到 1ms（0 會被 Ionic 當成沒指定而改用預設時間）。
 */
export const tabTransition: AnimationBuilder = (el, opts) => iosTransitionAnimation(el, { ...opts, duration: prefersReducedMotion() ? 1 : 300 });

const tabOf = (url: string): TabKey | null => {
  const seg = url.split(/[?#]/)[0]?.split('/')[1] ?? '';
  return (TAB_ORDER as readonly string[]).includes(seg) ? (seg as TabKey) : (SUBPAGE_TAB[seg] ?? null);
};

/**
 * 切換底部分頁的唯一入口（導覽列與主舞台頁的入口卡片都走這裡的方向規則）。
 * 要有轉場必須用 navigateRoot + `animated: true`：Ionic 的 `routerDirection="root"` 預設沒有動畫
 * （nav-controller 的 getAnimation 只在 `animated === true` 時才給 forward）。
 */
@Injectable({ providedIn: 'root' })
export class TabNav {
  private readonly nav = inject(NavController);
  private readonly router = inject(Router);

  private readonly url = toSignal(
    this.router.events.pipe(
      filter((e): e is NavigationEnd => e instanceof NavigationEnd),
      map((e) => e.urlAfterRedirects),
    ),
    { initialValue: this.router.url },
  );

  /** 導覽列目前標示的分頁；不在導覽列範圍（大門、拍照…）時為 null */
  readonly active = computed(() => tabOf(this.url()));

  /** 從目前的分頁走到 `to` 時，新頁面該從哪一側滑入（導覽列上在右邊的從右滑入） */
  directionTo(to: TabKey): 'forward' | 'back' {
    const from = this.active();
    return from === null || TAB_ORDER.indexOf(to) > TAB_ORDER.indexOf(from) ? 'forward' : 'back';
  }

  /**
   * 換分頁。點目前所在的分頁：停在分頁首頁就捲回頂端；
   * 在分頁底下的子頁（賓果、角色介紹）就退回分頁首頁（同 iOS 原生分頁列）。
   */
  go(to: TabKey): Promise<boolean> | void {
    const sameTab = to === this.active();
    if (sameTab && this.path() === `/${to}`) return this.scrollToTop();
    return this.nav.navigateRoot(`/${to}`, {
      animated: true,
      animationDirection: sameTab ? 'back' : this.directionTo(to),
      animation: tabTransition,
    });
  }

  /** `<a href>` 的 click 處理：一般點擊走轉場，Ctrl／Cmd／中鍵等維持瀏覽器預設（開新分頁） */
  link(ev: MouseEvent, to: TabKey): void {
    if (ev.defaultPrevented || ev.button !== 0 || ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey) return;
    ev.preventDefault();
    void this.go(to);
  }

  private path(): string {
    return this.url().split(/[?#]/)[0] ?? '';
  }

  private scrollToTop(): void {
    const page = document.querySelector('app-tabs-shell ion-router-outlet > .ion-page:not(.ion-page-hidden)');
    const content = page?.querySelector(':scope > ion-content') as { scrollToTop?: (ms: number) => Promise<void> } | null | undefined;
    void content?.scrollToTop?.(300);
  }
}
