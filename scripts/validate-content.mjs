/**
 * 發布前檢查 apps/web/src/assets/content 下的 JSON（沒有任何相依套件，Node 就能跑）。
 * 本機：npm run validate；CI 在建置前也會跑，有錯誤就不部署（避免把壞資料發給上千支手機）。
 *
 * 錯誤（exit 1）：JSON 解析失敗、欄位缺漏或格式錯誤、賓果號碼超出範圍或重複、名冊座位重複（座號選填，有寫才檢查）。
 * 警告（不擋部署）：得獎名單裡的員工編號不在名冊內。
 */
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const dir = fileURLToPath(new URL('../apps/web/src/assets/content/', import.meta.url));
const errors = [];
const warnings = [];
const err = (file, msg) => errors.push(`${file}: ${msg}`);
const warn = (file, msg) => warnings.push(`${file}: ${msg}`);

function load(name) {
  try {
    return JSON.parse(readFileSync(dir + name, 'utf8'));
  } catch (e) {
    err(name, `讀取或解析失敗（${e.message}）`);
    return null;
  }
}

const isPosInt = (v) => Number.isInteger(v) && v > 0;
const isStr = (v) => typeof v === 'string' && v.trim() !== '';
const isEmpId = (v) => typeof v === 'string' && /^\d{8}$/.test(v);

// --- roster.json -------------------------------------------------------
const roster = load('roster.json');
const rosterIds = new Set();
if (roster) {
  const f = 'roster.json';
  // seatsPerTable、seat 都是選填：只排桌不排座時可以整個拿掉
  if (roster.seatsPerTable !== undefined && !isPosInt(roster.seatsPerTable)) err(f, 'seatsPerTable 有寫的話必須是正整數');
  if (!Array.isArray(roster.employees) || roster.employees.length === 0) err(f, 'employees 必須是非空陣列');
  const seatKeys = new Set();
  (roster.employees ?? []).forEach((e, i) => {
    const at = `employees[${i}]`;
    if (!isEmpId(e?.id)) return err(f, `${at}.id 必須是 8 碼數字字串（保留前導零）`);
    const id = e.id;
    if (rosterIds.has(id)) err(f, `員工編號重複：${id}`);
    rosterIds.add(id);
    if (!isPosInt(e.table)) return err(f, `${at}（${e.id}）table 必須是正整數`);
    if (e.seat === undefined) return;
    if (!isPosInt(e.seat)) return err(f, `${at}（${e.id}）seat 有寫的話必須是正整數`);
    if (isPosInt(roster.seatsPerTable) && e.seat > roster.seatsPerTable) err(f, `${e.id} 的座號 ${e.seat} 超過每桌 ${roster.seatsPerTable} 位`);
    const k = `${e.table}-${e.seat}`;
    if (seatKeys.has(k)) err(f, `座位重複：第 ${e.table} 桌 ${e.seat} 號（${e.id}）`);
    seatKeys.add(k);
  });
}

// --- bingo.json --------------------------------------------------------
const bingo = load('bingo.json');
let drawnCount = 0;
if (bingo) {
  const f = 'bingo.json';
  if (!Number.isInteger(bingo.linesRequired) || bingo.linesRequired < 1 || bingo.linesRequired > 12) err(f, 'linesRequired 必須是 1～12 的整數');
  if (!Array.isArray(bingo.stages)) err(f, 'stages 必須是陣列');
  const seen = new Map();
  const ids = new Set();
  (bingo.stages ?? []).forEach((s, i) => {
    const at = `stages[${i}]`;
    if (!isStr(s?.id)) err(f, `${at}.id 必須是非空字串`);
    else if (ids.has(s.id)) err(f, `階段 id 重複：${s.id}`);
    else ids.add(s.id);
    if (!isStr(s?.title)) err(f, `${at}.title 必須是非空字串`);
    if (!Array.isArray(s?.numbers)) return err(f, `${at}.numbers 必須是陣列`);
    for (const n of s.numbers) {
      if (!Number.isInteger(n) || n < 1 || n > 75) err(f, `${at}（${s.title}）號碼 ${JSON.stringify(n)} 不在 1～75`);
      else if (seen.has(n)) err(f, `號碼 ${n} 重複：${seen.get(n)} 與 ${s.title}`);
      else {
        seen.set(n, s.title);
        drawnCount++;
      }
    }
  });
}

// --- winners.json ------------------------------------------------------
const winners = load('winners.json');
let winnerRows = 0;
if (winners) {
  const f = 'winners.json';
  if (!Array.isArray(winners.batches)) err(f, 'batches 必須是陣列');
  const batchIds = new Set();
  (winners.batches ?? []).forEach((b, i) => {
    const at = `batches[${i}]`;
    if (!isStr(b?.batchId)) err(f, `${at}.batchId 必須是非空字串`);
    else if (batchIds.has(b.batchId)) err(f, `batchId 重複：${b.batchId}`);
    else batchIds.add(b.batchId);
    if (!isStr(b?.title)) err(f, `${at}.title 必須是非空字串`);
    if (b?.publishedAt !== undefined && !Number.isFinite(Date.parse(b.publishedAt))) err(f, `${at}.publishedAt 不是有效的時間`);
    if (!Array.isArray(b?.rows)) return err(f, `${at}.rows 必須是陣列`);
    b.rows.forEach((r, j) => {
      winnerRows++;
      if (!isStr(r?.prize) || !isStr(r?.name)) return err(f, `${at}.rows[${j}] 需要 prize、name 兩個非空字串`);
      if (!isEmpId(r?.empId)) return err(f, `${at}.rows[${j}].empId 必須是 8 碼數字字串（保留前導零）`);
      if (rosterIds.size && !rosterIds.has(r.empId)) warn(f, `${b.title}：${r.name} 的員工編號 ${r.empId} 不在名冊裡`);
    });
  });
}

// --- schedule.json / menu.json ----------------------------------------
const schedule = load('schedule.json');
if (schedule) {
  if (!Array.isArray(schedule.items)) err('schedule.json', 'items 必須是陣列');
  (schedule.items ?? []).forEach((it, i) => {
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(it?.time ?? '')) err('schedule.json', `items[${i}].time「${it?.time}」必須是 HH:mm`);
    if (!isStr(it?.title)) err('schedule.json', `items[${i}].title 必須是非空字串`);
  });
}
const menu = load('menu.json');
if (menu) {
  const f = 'menu.json';
  if (!Array.isArray(menu.regions) || menu.regions.length === 0) err(f, 'regions 必須是非空陣列');
  const regionIds = new Set();
  (menu.regions ?? []).forEach((r, i) => {
    const at = `regions[${i}]`;
    if (!isStr(r?.id)) err(f, `${at}.id 必須是非空字串`);
    else if (regionIds.has(r.id)) err(f, `地區 id 重複：${r.id}`);
    else regionIds.add(r.id);
    if (!isStr(r?.label)) err(f, `${at}.label 必須是非空字串`);
    if (!Array.isArray(r?.dishes)) return err(f, `${at}.dishes 必須是陣列`);
    const orders = new Set();
    r.dishes.forEach((d, j) => {
      const dat = `${at}.dishes[${j}]`;
      if (!isPosInt(d?.order)) err(f, `${dat}.order 必須是正整數`);
      else if (orders.has(d.order)) err(f, `${r.label ?? r.id} 的菜色順序重複：${d.order}`);
      else orders.add(d.order);
      if (!isStr(d?.name)) err(f, `${dat}.name 必須是非空字串`);
    });
  });
}

// --- kani.json（角色介紹頁）--------------------------------------------
// 圖片依 key 對應 assets/kani/img/<前綴>_<key>.webp；改 key 前要先放好同名圖檔
const kani = load('kani.json');
if (kani) {
  const f = 'kani.json';
  const imgDir = fileURLToPath(new URL('../apps/web/src/assets/kani/img/', import.meta.url));
  for (const k of ['name', 'nameEn', 'role', 'detailHint']) if (!isStr(kani[k])) err(f, `${k} 必須是非空字串`);
  if (!Array.isArray(kani.facts) || kani.facts.length === 0) err(f, 'facts 必須是非空陣列');
  (kani.facts ?? []).forEach((p, i) => {
    if (!isStr(p?.label) || !isStr(p?.value)) err(f, `facts[${i}] 需要 label、value 兩個非空字串`);
  });
  (kani.details ?? []).forEach((d, i) => {
    if (!isStr(d?.tag) || !isStr(d?.desc)) err(f, `details[${i}] 需要 tag（標記上的短名）與 desc`);
  });
  const exprKeys = new Set((kani.expressions ?? []).map((e) => e?.key));
  (kani.poses ?? []).forEach((p, i) => {
    if (p?.expression !== undefined && !exprKeys.has(p.expression)) err(f, `poses[${i}].expression「${p.expression}」不在 expressions 的 key 裡`);
  });
  if (!existsSync(`${imgDir}turnaround_front.webp`)) err(f, '找不到造型細節用的正面圖 assets/kani/img/turnaround_front.webp');
  const groups = { expressions: 'expr', poses: 'pose', details: 'detail' };
  for (const [g, prefix] of Object.entries(groups)) {
    if (!Array.isArray(kani[g]) || kani[g].length === 0) {
      err(f, `${g} 必須是非空陣列`);
      continue;
    }
    const keys = new Set();
    kani[g].forEach((it, i) => {
      const at = `${g}[${i}]`;
      if (!isStr(it?.key) || !isStr(it?.label)) return err(f, `${at} 需要 key、label 兩個非空字串`);
      if (keys.has(it.key)) err(f, `${g} 的 key 重複：${it.key}`);
      keys.add(it.key);
      // 表情與動作另有一張角色介紹頁「靜態」用的全身圖
      for (const file of [`${prefix}_${it.key}.webp`, ...(g === 'details' ? [] : [`still_${prefix}_${it.key}.webp`])]) {
        if (!existsSync(imgDir + file)) err(f, `${at}（${it.label}）找不到圖檔 assets/kani/img/${file}`);
      }
    });
  }
}

// --- 結果 --------------------------------------------------------------
console.log(`名冊 ${rosterIds.size} 人・已開號碼 ${drawnCount} 個・得獎 ${winnerRows} 筆・節目 ${schedule?.items?.length ?? 0} 項`);
for (const w of warnings) console.warn(`警告  ${w}`);
for (const e of errors) console.error(`錯誤  ${e}`);
if (errors.length) {
  console.error(`\n共 ${errors.length} 個錯誤，請修正後再發布。`);
  process.exit(1);
}
console.log('內容檢查通過');
