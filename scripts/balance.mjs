// 長時間のバランス確認（1年×4シードと10年。個体数・食料・死因・保存サイズを表示する）
import { spawnSync } from 'node:child_process';
const r = spawnSync(process.platform === 'win32' ? 'npx.cmd' : 'npx', ['vitest', 'run', '--silent=false'], { stdio: 'inherit', env: { ...process.env, BALANCE: '1' }, shell: process.platform === 'win32' });
process.exit(r.status ?? 1);
