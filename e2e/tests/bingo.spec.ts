import { chromium, devices, expect, test, type Browser, type BrowserContextOptions, type Page } from '@playwright/test';

// 測試專用主持人密碼（e2e/docker-compose.yml 傳給 game-server），不是正式環境的值
const ADMIN_TOKEN = process.env.ADMIN_TOKEN ?? 'e2e-local-admin-token-0123456789abcdef';
/** 前幾次轉盤由按停者按停，並檢查「按下時看到的號碼＝開出的號碼」；之後改由主持人強制停止以加快測試 */
const AIMED_SPINS = 5;

const norm = (s: string) => s.replace(/\s+/g, '');

async function newPage(browser: Browser, baseURL: string | undefined, opts: BrowserContextOptions, errors: string[], label: string): Promise<Page> {
  const ctx = await browser.newContext({ baseURL, locale: 'zh-TW', timezoneId: 'Asia/Taipei', serviceWorkers: 'block', ...opts });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(`[${label}] ${e.message}`));
  return page;
}

type ProbeWindow = Window & {
  __centerLog?: { t: number; text: string }[];
  __press?: { ts: number; handled: number };
};

/**
 * 在頁面裡記錄「中央號碼每次改變的時間」與「手指按下的時間（event.timeStamp）」。
 * 事件可能排隊一段時間才被處理（WebKit 實測 184 ms），所以不能用處理當下的畫面當作「按下時看到的號碼」。
 */
function installPressProbe(): void {
  const w = window as ProbeWindow;
  w.__centerLog = [];
  let last = '';
  new MutationObserver(() => {
    const text = document.querySelector('[role=dialog] .reel-center')?.textContent?.replace(/\s+/g, '') ?? '';
    if (text === last) return;
    last = text;
    w.__centerLog!.push({ t: performance.now(), text });
    if (w.__centerLog!.length > 400) w.__centerLog!.splice(0, 200);
  }).observe(document.body, { subtree: true, childList: true, characterData: true });
  document.addEventListener('pointerdown', (e) => (w.__press = { ts: e.timeStamp, handled: performance.now() }), { capture: true });
}

/**
 * 手指按下當下畫面上的號碼：按下前最後一次顯示的號碼。
 * 另外接受按下後 8 ms 內畫出的號碼（App 以影格開始時間判斷，DOM 變更稍晚才被觀察到）。
 */
function readPressProbe(): { shown: string[]; detail: string } {
  const w = window as ProbeWindow;
  const log = w.__centerLog ?? [];
  const p = w.__press;
  if (!p) return { shown: [], detail: 'no pointerdown recorded' };
  const before = log.filter((e) => e.t <= p.ts).at(-1);
  const after = log.filter((e) => e.t > p.ts && e.t <= p.ts + 8).map((e) => e.text);
  const shown = [...(before ? [before.text] : []), ...after];
  return { shown, detail: `按下 ${p.ts.toFixed(1)}，處理 ${p.handled.toFixed(1)}，當下畫面 ${shown.join('/') || '無'}` };
}

/** 等最多 timeoutMs，找出畫面上出現「輪到你按停！」的玩家 */
async function findStopper(players: Page[], timeoutMs: number): Promise<Page | null> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    for (const p of players) {
      if (await p.getByRole('dialog', { name: '輪到你按停！' }).isVisible()) return p;
    }
    await players[0].waitForTimeout(100);
  }
  return null;
}

test('賓果：主持人開局 → 玩家加入 → 按停者瞄準 → 連線提交 → 得獎驗證碼', async ({ browser, browserName, baseURL }, testInfo) => {
  test.setTimeout(360_000);
  const iphone = testInfo.project.name.includes('iphone');
  // 主持台與大螢幕在現場是筆電上的桌面版 Chrome，只有玩家用本專案的手機瀏覽器。
  // 分開也避免同一個（軟體繪圖的）瀏覽器同時轉四個轉盤，讓手機端的負載接近實機。
  const desktop: Browser = browserName === 'chromium' ? browser : await chromium.launch();
  const device = iphone ? devices['iPhone 15'] : devices['Pixel 7'];
  const tag = iphone ? 'i' : 'a';
  const roundTitle = `E2E 回合 ${tag}`;
  const errors: string[] = [];

  /* ── 主持台 ── */
  const host = await newPage(desktop, baseURL, { viewport: { width: 1280, height: 900 } }, errors, 'host');
  host.on('dialog', (d) => void d.accept());
  await host.goto('/host');
  await host.locator('input[name=token]').fill(ADMIN_TOKEN);
  await host.getByRole('button', { name: '登入' }).click();

  // 同一個後端場次可能留有上一個專案的回合：進行中就先結束
  const title = host.locator('input[name=title]');
  const endRound = host.getByRole('button', { name: '結束回合' });
  const cancelRound = host.getByRole('button', { name: '取消回合' });
  await expect(title.or(endRound).or(cancelRound)).toBeVisible({ timeout: 15_000 });
  if (await endRound.isVisible()) await endRound.click();
  if (await cancelRound.isVisible()) await cancelRound.click();
  await expect(title).toBeVisible();
  await title.fill(roundTitle);
  await host.locator('input[name=prize]').fill('範例獎品');
  await host.locator('input[name=winnerLimit]').fill('1');
  await host.locator('input[name=lines]').fill('1');
  await host.getByRole('button', { name: '建立回合' }).click();
  const startRound = host.getByRole('button', { name: /開始回合/ });
  await expect(startRound).toBeVisible();

  /* ── 兩位玩家（手機）加入 ── */
  const players: Page[] = [];
  const nicks = [`${tag}小羊甲`, `${tag}小羊乙`];
  for (const nick of nicks) {
    const p = await newPage(browser, baseURL, { ...device }, errors, nick);
    await p.goto('/bingo');
    await p.locator('input[name=nickname]').fill(nick);
    await p.locator('input[name=table]').fill('7');
    await p.getByRole('button', { name: '加入遊戲' }).click();
    await expect(p.getByText(`${roundTitle} 即將開始`)).toBeVisible();
    await expect(p.getByText(`我是 ${nick}（桌號 7）`)).toBeVisible();
    await p.evaluate(installPressProbe);
    players.push(p);
  }

  /* ── 大螢幕 ── */
  const display = await newPage(desktop, baseURL, { viewport: { width: 1600, height: 900 } }, errors, 'display');
  await display.goto('/display');
  await expect(display.getByText(roundTitle).first()).toBeVisible();

  /* ── 開始回合：每位玩家拿到卡片 ── */
  await startRound.click();
  for (const p of players) await expect(p.locator('app-bingo-card')).toBeVisible();

  // 還沒連線就按「賓果！」→ 提示且進入冷卻
  await players[1].getByRole('button', { name: '賓果！' }).click();
  await expect(players[1].getByRole('alert').filter({ hasText: '還沒連成線' })).toBeVisible();
  await expect(players[1].getByRole('button', { name: /冷卻中/ })).toBeVisible();

  /* ── 轉盤 ── */
  const spinBtn = host.getByRole('button', { name: '開始轉盤' });
  const forceBtn = host.getByRole('button', { name: '強制停止' });
  let draws = 0;
  let aimed = 0;
  let winner: Page | null = null;

  while (!winner && draws < 75) {
    await expect(spinBtn).toBeEnabled({ timeout: 15_000 });
    await spinBtn.click();
    await expect(forceBtn).toBeEnabled();
    draws++;

    let frozen: string | null = null;
    let stopperNick = '';
    const stopper = aimed < AIMED_SPINS ? await findStopper(players, 3000) : null;
    if (stopper) {
      const dialog = stopper.getByRole('dialog', { name: '輪到你按停！' });
      await expect(dialog.locator('.reel-live')).toBeVisible(); // 轉盤正在轉
      await stopper.waitForTimeout(400 + Math.random() * 800);
      await dialog.getByRole('button', { name: '停！' }).click();
      // 凍結後畫面停在的那一格（等兩個影格讓凍結畫面畫出來）
      await stopper.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
      frozen = norm(await dialog.locator('.reel-center').innerText());
      const probe = await stopper.evaluate(readPressProbe);
      expect(probe.shown, `按下後畫面應停在手指按下當下看到的號碼（${probe.detail}）`).toContain(frozen);
      stopperNick = nicks[players.indexOf(stopper)];
      aimed++;
    } else {
      await forceBtn.click();
    }

    // 所有玩家都收到第 draws 個號碼
    for (const p of players) await expect(p.getByText(`已開出 ${draws} 個號碼`)).toBeVisible();

    if (frozen) {
      // 可瞄準：開出的號碼＝按停者按下時看到的號碼；其他玩家與大螢幕也停在同一號
      for (const p of players) {
        const latest = p.locator('section', { hasText: '已開出' }).locator('.badge').first();
        expect(norm(await latest.innerText()), `${stopperNick} 看到 ${frozen}`).toBe(frozen);
      }
      await expect(display.getByText(`${stopperNick} 停在 ${frozen[0]} ${frozen.slice(1)}！`)).toBeVisible();
    }

    for (const p of players) {
      const lines = await p.getByText(/已連成 \d+ 條線/).innerText();
      if (/已連成 [1-9]/.test(lines)) {
        winner = p;
        break;
      }
    }
  }
  expect(aimed, '至少要有一次由按停者按停').toBeGreaterThan(0);
  expect(winner, '75 個號碼內一定有人連成一條線').not.toBeNull();

  /* ── 提交賓果 → 得獎驗證碼 ── */
  const w = winner!;
  const winnerNick = nicks[players.indexOf(w)];
  await w.getByRole('button', { name: '賓果！' }).click({ timeout: 20_000 }); // 若在冷卻中會等到可按
  const winDialog = w.getByRole('dialog', { name: '恭喜賓果！' });
  await expect(winDialog).toBeVisible();
  await expect(winDialog).toContainText('第 1 名');
  const code = norm(await winDialog.locator('.font-mono').innerText());
  expect(code).toMatch(/^\d{4}$/);

  // 主持台看得到同一個驗證碼；大螢幕顯示得獎者暱稱，但不顯示驗證碼
  await expect(host.getByRole('cell', { name: code, exact: true })).toBeVisible();
  await expect(display.getByText(winnerNick).first()).toBeVisible();
  await expect(display.getByText(code)).toHaveCount(0);

  // 名額 1 → 回合自動結束，另一位玩家看到得獎名單
  const other = players.find((p) => p !== w)!;
  await expect(other.getByText(`${roundTitle} 已結束`)).toBeVisible();
  await expect(other.getByText(winnerNick).first()).toBeVisible();

  // 關閉得獎視窗後可從「我的得獎」再次查看
  await winDialog.getByRole('button', { name: '好' }).click();
  await w.getByRole('button', { name: `我的得獎・${code}` }).click();
  await expect(winDialog).toBeVisible();

  await testInfo.attach('draws', { body: `${draws} 次開號（${aimed} 次由按停者按停），得獎者 ${winnerNick}，驗證碼 ${code}` });
  expect(errors).toEqual([]);
  if (desktop !== browser) await desktop.close();
});
