// 在 Docker 裡跑 E2E：建置前端（e2e 設定）→ 啟動 game-server 與 Playwright 容器 → 收掉容器 → 以測試結果結束。
//   cd e2e && npm run test:docker            （全部）
//   cd e2e && npm run test:docker -- bingo   （其餘參數傳給 playwright test）
import { spawnSync } from 'node:child_process';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const run = (cmd, args, opts = {}) => spawnSync(cmd, args, { stdio: 'inherit', shell: process.platform === 'win32', cwd: here, ...opts }).status ?? 1;

if (!process.argv.includes('--skip-build')) {
  const code = run('npm', ['run', 'build:e2e'], { cwd: `${here}/../apps/web` });
  if (code !== 0) process.exit(code);
}

const extra = process.argv.slice(2).filter((a) => a !== '--skip-build');
const env = { ...process.env, PW_ARGS: extra.join(' ') };
const code = run('docker', ['compose', 'up', '--build', '--abort-on-container-exit', '--exit-code-from', 'e2e'], { env });
run('docker', ['compose', 'down']);
console.log(code === 0 ? '\nE2E 通過。報告：e2e/playwright-report/index.html' : `\nE2E 失敗（exit ${code}）。報告：e2e/playwright-report/index.html`);
process.exit(code);
