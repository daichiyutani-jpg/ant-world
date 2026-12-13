// SPECIFICATION.md の箇条書きをすべて項目にして IMPLEMENTATION_CHECKLIST.md を作る。
// 状態は docs/checklist-status.json（キー = "節番号|項目文"）に置き、作り直しても消えない。
// 使い方: node scripts/make-checklist.mjs
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const spec = readFileSync(join(root, 'SPECIFICATION.md'), 'utf8');
const statusPath = join(root, 'docs', 'checklist-status.json');
const status = existsSync(statusPath) ? JSON.parse(readFileSync(statusPath, 'utf8')) : {};

const STATES = ['未着手', '開発中', '実装済み', 'テスト済み', '修正必要', '技術的制約あり'];
const items = [];
let sec = '0', secTitle = '';
for (const line of spec.split(/\r?\n/)) {
  const h = line.match(/^## (\d+)\. (.+)$/);
  if (h) { sec = h[1]; secTitle = h[2]; continue; }
  const b = line.match(/^- (.+)$/);
  if (b) items.push({ sec, secTitle, text: b[1].trim() });
}

const counts = Object.fromEntries(STATES.map((s) => [s, 0]));
const out = [];
out.push('# IMPLEMENTATION_CHECKLIST（自動生成・手で編集しない）');
out.push('');
out.push('SPECIFICATION.md の箇条書き全項目。状態は `docs/checklist-status.json` を編集し `npm run checklist` で作り直す。');
out.push('状態: ' + STATES.join(' / ') + '。「実装済み」はコードがある、「テスト済み」は自動テストまたは画面確認で確かめた。');
out.push('');
let cur = '';
let n = 0;
const newStatus = {};
for (const it of items) {
  const key = `${it.sec}|${it.text}`;
  const st = status[key] ?? { s: '未着手', note: '' };
  newStatus[key] = st;
  counts[st.s] = (counts[st.s] ?? 0) + 1;
  if (it.sec !== cur) {
    cur = it.sec; n = 0;
    out.push(`\n## ${it.sec}. ${it.secTitle}\n`);
    out.push('| ID | 項目 | 状態 | 根拠・メモ |');
    out.push('|---|---|---|---|');
  }
  n++;
  const id = `S${it.sec.padStart(2, '0')}-${String(n).padStart(3, '0')}`;
  out.push(`| ${id} | ${it.text.replace(/\|/g, '／')} | ${st.s} | ${(st.note ?? '').replace(/\|/g, '／')} |`);
}
const summary = ['', '## 集計', '', `全 ${items.length} 項目`, '', ...STATES.map((s) => `- ${s}: ${counts[s] ?? 0}`)];
out.splice(5, 0, ...summary, '');
writeFileSync(join(root, 'IMPLEMENTATION_CHECKLIST.md'), out.join('\n') + '\n');
writeFileSync(statusPath, JSON.stringify(newStatus, null, 1) + '\n');
console.log(`items=${items.length}`, counts);
