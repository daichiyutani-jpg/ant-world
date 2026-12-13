/** 地図を2Dで描く（開始地点の選択・生態系マップ・指示の場所選び） */
import type { World } from '../sim/world/gen';
import { G } from '../sim/world/gen';

const COL: Record<number, [number, number, number]> = {
  [G.Litter]: [92, 74, 46], [G.Grass]: [78, 112, 54], [G.Water]: [52, 96, 128], [G.Sand]: [196, 172, 120], [G.Road]: [96, 96, 98],
  [G.Building]: [120, 110, 100], [G.Lawn]: [96, 136, 64], [G.Field]: [120, 98, 60], [G.Bare]: [130, 106, 74], [G.Rock]: [118, 114, 106],
};
const cache = new WeakMap<World, ImageData>();

export function baseImage(w: World): ImageData {
  let img = cache.get(w);
  if (img) return img;
  const n = w.n; img = new ImageData(n, n);
  let hmin = Infinity, hmax = -Infinity; for (const h of w.height) { if (h < hmin) hmin = h; if (h > hmax) hmax = h; }
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const k = j * n + i; const c = COL[w.ground[k]] ?? [100, 90, 70];
    const sh = 0.8 + 0.4 * ((w.height[k] - hmin) / Math.max(1, hmax - hmin));
    img.data[k * 4] = c[0] * sh; img.data[k * 4 + 1] = c[1] * sh; img.data[k * 4 + 2] = c[2] * sh; img.data[k * 4 + 3] = 255;
  }
  cache.set(w, img);
  return img;
}

/** 地図を canvas いっぱいに描き、m→px の倍率を返す */
export function drawWorld(cv: HTMLCanvasElement, w: World, dim = 1): number {
  const ctx = cv.getContext('2d')!;
  const px = cv.clientWidth * (window.devicePixelRatio || 1);
  if (cv.width !== px) { cv.width = px; cv.height = px; }
  const off = document.createElement('canvas'); off.width = w.n; off.height = w.n;
  off.getContext('2d')!.putImageData(baseImage(w), 0, 0);
  ctx.imageSmoothingEnabled = false;
  ctx.globalAlpha = dim; ctx.drawImage(off, 0, 0, cv.width, cv.height); ctx.globalAlpha = 1;
  const k = cv.width / w.sizeM;
  for (const t of w.trees) { ctx.fillStyle = '#2f5a2acc'; ctx.beginPath(); ctx.arc(t.x * k, t.y * k, Math.max(3, t.r * k * 3), 0, 6.3); ctx.fill(); ctx.fillStyle = '#5a3e22'; ctx.beginPath(); ctx.arc(t.x * k, t.y * k, Math.max(1.5, t.r * k), 0, 6.3); ctx.fill(); }
  for (const r of w.rocks) { ctx.fillStyle = '#8d8a80'; ctx.beginPath(); ctx.arc(r.x * k, r.y * k, Math.max(1.5, r.r * k), 0, 6.3); ctx.fill(); }
  for (const l of w.logs) { ctx.strokeStyle = '#6a4a2a'; ctx.lineWidth = Math.max(2, l.r * 2 * k); ctx.beginPath(); ctx.moveTo((l.x - Math.cos(l.angle) * l.len / 2) * k, (l.y - Math.sin(l.angle) * l.len / 2) * k); ctx.lineTo((l.x + Math.cos(l.angle) * l.len / 2) * k, (l.y + Math.sin(l.angle) * l.len / 2) * k); ctx.stroke(); }
  return k;
}

export function marker(cv: HTMLCanvasElement, k: number, x: number, y: number, color: string, r = 8, label?: string) {
  const ctx = cv.getContext('2d')!; const d = window.devicePixelRatio || 1;
  ctx.strokeStyle = color; ctx.lineWidth = 2.5 * d; ctx.beginPath(); ctx.arc(x * k, y * k, r * d, 0, 6.3); ctx.stroke();
  ctx.fillStyle = color; ctx.beginPath(); ctx.arc(x * k, y * k, 2.5 * d, 0, 6.3); ctx.fill();
  if (label) { ctx.font = `${11 * d}px sans-serif`; ctx.fillStyle = '#fff'; ctx.strokeStyle = '#000'; ctx.lineWidth = 3 * d; ctx.strokeText(label, x * k + 10 * d, y * k - 8 * d); ctx.fillText(label, x * k + 10 * d, y * k - 8 * d); }
}

/** タップ位置 → 地図上の座標（m） */
export function pickPos(cv: HTMLCanvasElement, w: World, e: { clientX: number; clientY: number }): { x: number; y: number } {
  const r = cv.getBoundingClientRect();
  return { x: ((e.clientX - r.left) / r.width) * w.sizeM, y: ((e.clientY - r.top) / r.height) * w.sizeM };
}
