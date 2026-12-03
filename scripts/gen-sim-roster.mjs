/**
 * 產生「模擬」員工名冊 apps/web/src/assets/content/roster.json。
 * 正式活動前，用人資提供的真實名單（員工編號、桌次、座號）取代 roster.json 即可，這支腳本不會再用到。
 *
 * 用法：node scripts/gen-sim-roster.mjs [人數=1000] [每桌座位數=10]
 * 結果可重現（固定種子），重跑會得到一模一樣的檔案。
 */
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const count = Number(process.argv[2] ?? 1000);
const perTable = Number(process.argv[3] ?? 10);
if (!Number.isInteger(count) || count < 1 || !Number.isInteger(perTable) || perTable < 1) {
  console.error('人數與每桌座位數必須是正整數');
  process.exit(1);
}

// mulberry32：固定種子的亂數
let a = 20270115;
const rnd = () => {
  a = (a + 0x6d2b79f5) >>> 0;
  let t = a;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

// 座位 (桌, 號) 全部列出後洗牌，再依序發給員工編號 000001…，讓編號和桌次沒有規律
const seats = [];
for (let i = 0; i < count; i++) seats.push({ table: Math.floor(i / perTable) + 1, seat: (i % perTable) + 1 });
for (let i = seats.length - 1; i > 0; i--) {
  const j = Math.floor(rnd() * (i + 1));
  [seats[i], seats[j]] = [seats[j], seats[i]];
}

const width = 6;
const lines = seats.map((s, i) => `    { "id": "${String(i + 1).padStart(width, '0')}", "table": ${s.table}, "seat": ${s.seat} }`);
const first = String(1).padStart(width, '0');
const last = String(count).padStart(width, '0');
const json = `{
  "updatedAt": "2026-12-03T09:00:00+08:00",
  "demo": true,
  "hint": "示範名冊：可輸入 ${first} ～ ${last}",
  "seatsPerTable": ${perTable},
  "employees": [
${lines.join(',\n')}
  ]
}
`;

const out = fileURLToPath(new URL('../apps/web/src/assets/content/roster.json', import.meta.url));
writeFileSync(out, json);
console.log(`已寫入 ${out}（${count} 人、${Math.ceil(count / perTable)} 桌）`);
