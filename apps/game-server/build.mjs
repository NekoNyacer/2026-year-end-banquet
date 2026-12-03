// 以 esbuild 把伺服器（含 workspace 套件、ws、zod）打包成單一 ESM 檔。
// better-sqlite3 是原生模組，保留為 external，執行時由 node_modules 載入。
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

await build({
  absWorkingDir: dirname(fileURLToPath(import.meta.url)),
  entryPoints: ['src/main.ts'],
  outfile: 'dist/server.mjs',
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'esm',
  sourcemap: true,
  legalComments: 'none',
  external: ['better-sqlite3', 'bufferutil', 'utf-8-validate'],
  // 被打包的 CommonJS 相依（ws）需要 require
  banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
  logLevel: 'info',
});
