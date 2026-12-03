// 資料庫維運工具：備份、列出、清空、還原。不需要編譯，Docker 映像內位於 /app/tools/db.mjs。
//
// Docker（在 deploy/ 目錄執行）：
//   備份（伺服器執行中也可以）  docker compose exec game-server node tools/db.mjs backup
//   備份（伺服器已停止）        docker compose run --rm --no-deps game-server node tools/db.mjs backup
//   列出備份                    docker compose run --rm --no-deps game-server node tools/db.mjs list
//   清空（彩排後，需先停伺服器） docker compose run --rm --no-deps game-server node tools/db.mjs reset
//   還原（需先停伺服器）        docker compose run --rm --no-deps game-server node tools/db.mjs restore <備份檔名>
//
// 不用 Docker 時在 apps/game-server 目錄執行 node tools/db.mjs <指令>（讀取同目錄 .env 的 DB_PATH）。
//
// 備份資料夾預設為資料庫資料夾旁的 backups/（容器內 /app/backups ＝ 主機的 deploy/backups/），可用 BACKUP_DIR 覆寫。
// 清空與還原前，會先把目前的資料庫搬到備份資料夾（不會直接刪除）。

import Database from 'better-sqlite3';
import { copyFileSync, existsSync, mkdirSync, readdirSync, rmSync, statSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';

try {
  process.loadEnvFile();
} catch {
  /* 沒有 .env 就用環境變數或預設值 */
}

const DB = resolve(process.env.DB_PATH?.trim() || './data/game.sqlite');
const BACKUP_DIR = resolve(process.env.BACKUP_DIR?.trim() || join(dirname(DB), '..', 'backups'));
const PORT = Number(process.env.PORT) || 8787;
const SIDE_FILES = ['', '-wal', '-shm'];

/** 台北時間的檔名用時間戳，例如 2027-01-15_19-30-05 */
function stamp() {
  return new Date().toLocaleString('sv-SE', { timeZone: 'Asia/Taipei', hour12: false }).replace(' ', '_').replaceAll(':', '-');
}

function fail(msg) {
  console.error(`✗ ${msg}`);
  process.exit(1);
}

function mb(bytes) {
  return `${(bytes / 1024 / 1024).toFixed(2)} MB`;
}

/** 檢查檔案是完整、可被伺服器載入的資料庫 */
function verify(file) {
  const db = new Database(file, { readonly: true, fileMustExist: true });
  try {
    const ok = db.pragma('integrity_check', { simple: true });
    if (ok !== 'ok') throw new Error(`integrity_check: ${ok}`);
    const row = db.prepare('SELECT at FROM snapshot WHERE id = 1').get();
    return row ? new Date(row.at) : null;
  } finally {
    db.close();
  }
}

/** 伺服器是否還在執行（compose run 的容器可用服務名稱 game-server 連到正在跑的服務） */
async function serverRunning() {
  for (const host of ['game-server', '127.0.0.1']) {
    try {
      const res = await fetch(`http://${host}:${PORT}/healthz`, { signal: AbortSignal.timeout(1500) });
      if (res.ok) return true;
    } catch {
      /* 連不到＝沒在跑 */
    }
  }
  return false;
}

async function requireStopped(cmd) {
  if (await serverRunning()) {
    fail(`伺服器還在執行。請先執行 docker compose stop game-server，再執行 ${cmd}。`);
  }
}

/** 把目前的資料庫（含 -wal、-shm）搬到備份資料夾的子資料夾 */
function moveAside(label) {
  if (!existsSync(DB)) return null;
  const dir = join(BACKUP_DIR, `${label}-${stamp()}`);
  mkdirSync(dir, { recursive: true });
  for (const s of SIDE_FILES) {
    const f = DB + s;
    if (!existsSync(f)) continue;
    copyFileSync(f, join(dir, basename(f)));
    rmSync(f);
  }
  return dir;
}

async function backup() {
  if (!existsSync(DB)) fail(`找不到資料庫 ${DB}`);
  mkdirSync(BACKUP_DIR, { recursive: true });
  const dest = join(BACKUP_DIR, `backup-${stamp()}.sqlite`);
  const db = new Database(DB, { readonly: true, fileMustExist: true });
  try {
    await db.backup(dest); // SQLite 線上備份：伺服器執行中也能取得一致的副本
  } finally {
    db.close();
  }
  // 備份檔改為單一檔案模式（不帶 -wal／-shm），方便複製；還原後伺服器啟動時會自動切回 WAL
  const copy = new Database(dest);
  copy.pragma('journal_mode = DELETE');
  copy.close();
  const at = verify(dest);
  console.log(`✓ 備份完成：${dest}（${mb(statSync(dest).size)}，快照時間 ${at ? at.toISOString() : '無'}）`);
}

function list() {
  if (!existsSync(BACKUP_DIR)) {
    console.log(`（${BACKUP_DIR} 沒有備份）`);
    return;
  }
  const rows = readdirSync(BACKUP_DIR, { withFileTypes: true })
    .map((d) => ({ name: d.name + (d.isDirectory() ? '/' : ''), st: statSync(join(BACKUP_DIR, d.name)) }))
    .sort((a, b) => a.st.mtimeMs - b.st.mtimeMs);
  for (const r of rows) console.log(`${r.st.mtime.toISOString()}  ${r.st.isDirectory() ? '      -' : mb(r.st.size).padStart(9)}  ${r.name}`);
  if (existsSync(DB)) console.log(`\n目前資料庫：${DB}（${mb(statSync(DB).size)}）`);
}

async function reset() {
  await requireStopped('reset');
  const moved = moveAside('reset');
  console.log(moved ? `✓ 已清空。原資料庫搬到 ${moved}` : '✓ 目前沒有資料庫，不需清空');
  console.log('  啟動伺服器後日誌應顯示 "fresh state"。');
}

async function restore(name) {
  if (!name) fail('用法：node tools/db.mjs restore <備份檔名>（可先用 list 查看）');
  const src = join(BACKUP_DIR, basename(name)); // 只接受備份資料夾內的檔名
  if (!existsSync(src) || statSync(src).isDirectory()) fail(`找不到備份檔 ${src}`);
  await requireStopped('restore');
  let at;
  try {
    at = verify(src);
  } catch (e) {
    fail(`備份檔無法使用：${e.message}`);
  }
  const moved = moveAside('before-restore');
  mkdirSync(dirname(DB), { recursive: true });
  copyFileSync(src, DB);
  console.log(`✓ 已從 ${basename(src)} 還原（快照時間 ${at ? at.toISOString() : '無'}）`);
  if (moved) console.log(`  原資料庫搬到 ${moved}`);
  console.log('  啟動伺服器後日誌應顯示 "state restored"。');
}

const [cmd, arg] = process.argv.slice(2);
switch (cmd) {
  case 'backup':
    await backup();
    break;
  case 'list':
    list();
    break;
  case 'reset':
    await reset();
    break;
  case 'restore':
    await restore(arg);
    break;
  default:
    console.log('用法：node tools/db.mjs <backup | list | reset | restore 檔名>');
    process.exit(cmd ? 1 : 0);
}
