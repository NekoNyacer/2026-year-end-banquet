import type { Routes } from '@angular/router';

/**
 * 所有路由 lazy-load（規格 §5.1）。
 * 大門與各分頁頁面（含賓果）都掛在同一個無路徑的外殼（TabsShell）底下：外殼裡的 outlet 負責它們之間的轉場，
 * 底部導覽列留在外殼上不動（只在分頁頁面顯示，大門不顯示）。
 * 其他頁（拍照、後台…）在最外層 outlet，進出時整個外殼（含導覽列）一起滑動。
 *
 * 大門必須是外殼的子路由，不能和外殼並列：Ionic 用「路由網址」當頁面快取的 key，
 * 並列的兩個 `path: ''` 網址同為 `/`，外殼會被誤認成已存在的大門頁而沿用，畫面不會換。
 */
export const routes: Routes = [
  {
    path: '',
    loadComponent: () => import('./shared/tabs-shell').then((m) => m.TabsShell),
    children: [
      { path: '', pathMatch: 'full', loadComponent: () => import('./pages/gate/gate.page').then((m) => m.GatePage), title: '夢想嘉年華' },
      { path: 'map', loadComponent: () => import('./pages/map/map.page').then((m) => m.MapPage), title: '園區地圖｜夢想嘉年華' },
      { path: 'schedule', loadComponent: () => import('./pages/schedule/schedule.page').then((m) => m.SchedulePage), title: '節目表｜夢想嘉年華' },
      { path: 'menu', loadComponent: () => import('./pages/menu/menu.page').then((m) => m.MenuPage), title: '桌菜菜單｜夢想嘉年華' },
      { path: 'winners', loadComponent: () => import('./pages/winners/winners.page').then((m) => m.WinnersPage), title: '得獎名單｜夢想嘉年華' },
      { path: 'seats', loadComponent: () => import('./pages/seats/seats.page').then((m) => m.SeatsPage), title: '座位表｜夢想嘉年華' },
      { path: 'bingo', loadComponent: () => import('./pages/bingo/bingo.page').then((m) => m.BingoPage), title: '賓果｜夢想嘉年華' },
    ],
  },
  { path: 'photo', loadComponent: () => import('./pages/photo/photo.page').then((m) => m.PhotoPage), title: '吉祥物拍照｜夢想嘉年華' },
  { path: 'staff', loadComponent: () => import('./pages/staff/staff.page').then((m) => m.StaffPage), title: '名單後台｜夢想嘉年華' },
  { path: 'host', loadComponent: () => import('./pages/host/host.page').then((m) => m.HostPage), title: '賓果主持台' },
  { path: 'display', loadComponent: () => import('./pages/display/display.page').then((m) => m.DisplayPage), title: '賓果大螢幕' },
  { path: '**', redirectTo: '' },
];
