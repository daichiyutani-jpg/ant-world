/**
 * フェロモンの格子。種類別の信号（道しるべ・警報・動員・縄張り）を濃度として持ち、拡散と時間による減衰を計算する。
 * 半減期はゲーム上の設定（道しるべは数十分、警報は1分程度で消えるという一般的な傾向に合わせた）。
 */
export const PH = { trail: 0, alarm: 1, recruit: 2, territory: 3 } as const;
export const PH_LABEL = ['道しるべ（餌）', '警報', '動員（狩り）', '縄張り'];
export const PH_HALF_LIFE_SEC = [1800, 60, 300, 86400 * 3];
export const NCH = 4;

export class PheromoneGrid {
  x0: number; y0: number; cell: number; n: number;
  data: Float32Array;  // [ch][j][i]
  private tmp: Float32Array;
  private decayAcc = 0; private diffAcc = 0;
  constructor(x0: number, y0: number, sizeM: number, cell = 0.05) {
    this.x0 = x0; this.y0 = y0; this.cell = cell; this.n = Math.ceil(sizeM / cell);
    this.data = new Float32Array(NCH * this.n * this.n);
    this.tmp = new Float32Array(this.n * this.n);
  }
  idx(x: number, y: number): number {
    const i = Math.floor((x - this.x0) / this.cell), j = Math.floor((y - this.y0) / this.cell);
    if (i < 0 || j < 0 || i >= this.n || j >= this.n) return -1;
    return j * this.n + i;
  }
  get(ch: number, x: number, y: number): number { const k = this.idx(x, y); return k < 0 ? 0 : this.data[ch * this.n * this.n + k]; }
  add(ch: number, x: number, y: number, v: number) { const k = this.idx(x, y); if (k >= 0) { const o = ch * this.n * this.n + k; this.data[o] = Math.min(1000, this.data[o] + v); } }
  /** 周囲8方向で濃度が最も高い向き（勾配）。なければ null */
  gradient(ch: number, x: number, y: number, r: number): { dx: number; dy: number; v: number } | null {
    let best = 0, bx = 0, by = 0;
    for (let a = 0; a < 8; a++) {
      const ang = (a / 8) * Math.PI * 2; const px = x + Math.cos(ang) * r, py = y + Math.sin(ang) * r;
      const v = this.get(ch, px, py);
      if (v > best) { best = v; bx = Math.cos(ang); by = Math.sin(ang); }
    }
    return best > 0.01 ? { dx: bx, dy: by, v: best } : null;
  }
  /** 時間を進める：減衰（10秒ごと）と拡散（30秒ごと） */
  step(dtSec: number) {
    this.decayAcc += dtSec; this.diffAcc += dtSec;
    const N = this.n * this.n;
    if (this.decayAcc >= 10) {
      for (let ch = 0; ch < NCH; ch++) {
        const f = Math.pow(0.5, this.decayAcc / PH_HALF_LIFE_SEC[ch]);
        const o = ch * N;
        for (let k = 0; k < N; k++) { const v = this.data[o + k]; if (v !== 0) this.data[o + k] = v * f < 0.001 ? 0 : v * f; }
      }
      this.decayAcc = 0;
    }
    if (this.diffAcc >= 30) {
      for (const ch of [PH.alarm, PH.recruit]) this.blur(ch, 0.2);
      this.blur(PH.trail, 0.05);
      this.diffAcc = 0;
    }
  }
  private blur(ch: number, k: number) {
    const n = this.n, N = n * n, o = ch * N, d = this.data, t = this.tmp;
    for (let j = 1; j < n - 1; j++) for (let i = 1; i < n - 1; i++) {
      const p = j * n + i; const v = d[o + p];
      const nb = d[o + p - 1] + d[o + p + 1] + d[o + p - n] + d[o + p + n];
      t[p] = v * (1 - k) + nb * (k / 4);
    }
    for (let j = 1; j < n - 1; j++) for (let i = 1; i < n - 1; i++) d[o + j * n + i] = t[j * n + i];
  }
  /** 表示用に縮小した濃度（ch ごと、size×size） */
  downsample(ch: number, size: number): Float32Array {
    const out = new Float32Array(size * size); const n = this.n; const N = n * n; const f = n / size;
    for (let j = 0; j < size; j++) for (let i = 0; i < size; i++) {
      let m = 0;
      for (let b = 0; b < f; b++) for (let a = 0; a < f; a++) { const v = this.data[ch * N + Math.floor(j * f + b) * n + Math.floor(i * f + a)]; if (v > m) m = v; }
      out[j * size + i] = m;
    }
    return out;
  }
  total(ch: number): number { let s = 0; const N = this.n * this.n; for (let k = 0; k < N; k++) s += this.data[ch * N + k]; return s; }
}
