/// <reference types="vitest/config" />
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

const pkg = JSON.parse(readFileSync('package.json', 'utf8')) as { version: string };

function listFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => { const f = join(dir, n); return statSync(f).isDirectory() ? listFiles(f) : [f]; });
}

/** ビルド後、dist の全ファイルを先読みする Service Worker（dist/sw.js）を作る。中身のハッシュが版になる。 */
function serviceWorker(): Plugin {
  let outDir = 'dist';
  return {
    name: 'antworld-service-worker',
    apply: 'build',
    configResolved(c) { outDir = c.build.outDir; },
    closeBundle() {
      const files = listFiles(outDir).map((f) => relative(outDir, f).split(sep).join('/'))
        .filter((f) => f !== 'sw.js' && f !== '.nojekyll' && !f.endsWith('.map')).sort();
      const h = createHash('sha256');
      for (const f of files) h.update(f).update(readFileSync(join(outDir, f)));
      h.update(readFileSync('sw/sw-template.js')); // Service Worker の中身だけを変えた時も版を変える
      const version = `${pkg.version}-${h.digest('hex').slice(0, 10)}`;
      const sw = readFileSync('sw/sw-template.js', 'utf8')
        .replace("'__VERSION__'", `'${version}'`)
        .replace('__ASSETS__', JSON.stringify(['./', ...files], null, 2));
      if (sw.includes('__VERSION__') || sw.includes('__ASSETS__')) throw new Error('sw-template.js の置き換えに失敗');
      writeFileSync(join(outDir, 'sw.js'), sw);
      writeFileSync(join(outDir, '.nojekyll'), '');
      console.log(`\n[service worker] ${version}, ${files.length + 1} files`);
    },
  };
}

export default defineConfig({
  base: './',
  define: { __APP_VERSION__: JSON.stringify(pkg.version) },
  plugins: [react(), serviceWorker()],
  worker: { format: 'es' },
  build: { target: 'es2022', assetsInlineLimit: 0 },
  // 通常のテストは tests/*.test.ts。長時間のバランス確認は BALANCE=1 のときだけ（npm run balance）
  test: { include: process.env.BALANCE ? ['tests/balance/**/*.test.ts'] : ['tests/*.test.ts'], environment: 'node', testTimeout: 300000 },
});
