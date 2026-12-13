/**
 * シード付き乱数（xoshiro128**）。状態は4つの32bit整数で、セーブに入れて再開できる。
 * sim/ では Math.random を使わず、必ずこれを使う（再現性のため）。
 */
export type RngState = [number, number, number, number];

function splitmix32(a: number): () => number {
  return () => {
    a |= 0; a = (a + 0x9e3779b9) | 0;
    let t = a ^ (a >>> 16); t = Math.imul(t, 0x21f0aaad);
    t = t ^ (t >>> 15); t = Math.imul(t, 0x735a2d97);
    return (t ^ (t >>> 15)) >>> 0;
  };
}

/** 文字列や数値のシードを32bit整数にする */
export function hashSeed(seed: string | number): number {
  const s = String(seed);
  let h = 2166136261 >>> 0;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}

export class Rng {
  s: RngState;
  constructor(seed: number | RngState) {
    if (Array.isArray(seed)) { this.s = [...seed] as RngState; return; }
    const sm = splitmix32(seed);
    this.s = [sm(), sm(), sm(), sm()];
    if (this.s.every((v) => v === 0)) this.s[0] = 1;
  }
  /** 0以上2^32未満の整数 */
  u32(): number {
    const s = this.s;
    const r = Math.imul(rotl(Math.imul(s[1], 5), 7), 9) >>> 0;
    const t = s[1] << 9;
    s[2] ^= s[0]; s[3] ^= s[1]; s[1] ^= s[2]; s[0] ^= s[3];
    s[2] ^= t; s[3] = rotl(s[3], 11);
    return r;
  }
  /** [0,1) */
  next(): number { return this.u32() / 4294967296; }
  range(a: number, b: number): number { return a + (b - a) * this.next(); }
  int(a: number, bInclusive: number): number { return a + Math.floor(this.next() * (bInclusive - a + 1)); }
  chance(p: number): boolean { return this.next() < p; }
  pick<T>(arr: readonly T[]): T { return arr[Math.floor(this.next() * arr.length)]; }
  /** 正規分布（Box-Muller） */
  normal(mean = 0, sd = 1): number {
    let u = 0; while (u === 0) u = this.next();
    const v = this.next();
    return mean + sd * Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  }
  /** ポアソン分布（期待値 lambda）。大きい値は正規近似 */
  poisson(lambda: number): number {
    if (lambda <= 0) return 0;
    if (lambda > 30) return Math.max(0, Math.round(this.normal(lambda, Math.sqrt(lambda))));
    const L = Math.exp(-lambda); let k = 0; let p = 1;
    do { k++; p *= this.next(); } while (p > L);
    return k - 1;
  }
  /** 二項分布（n回中 確率p）。大きいnは正規近似 */
  binomial(n: number, p: number): number {
    if (n <= 0 || p <= 0) return 0;
    if (p >= 1) return n;
    if (n < 40) { let k = 0; for (let i = 0; i < n; i++) if (this.next() < p) k++; return k; }
    const m = n * p; const sd = Math.sqrt(n * p * (1 - p));
    return Math.min(n, Math.max(0, Math.round(this.normal(m, sd))));
  }
  /** 重み付き選択 */
  weighted<T>(items: readonly T[], weight: (t: T) => number): T {
    let total = 0; for (const it of items) total += Math.max(0, weight(it));
    let r = this.next() * total;
    for (const it of items) { r -= Math.max(0, weight(it)); if (r < 0) return it; }
    return items[items.length - 1];
  }
  /** 子の乱数（別系統）。親の列を1回進める */
  fork(): Rng { return new Rng(this.u32() ^ 0x5bd1e995); }
  state(): RngState { return [...this.s] as RngState; }
}

function rotl(x: number, k: number): number { return (x << k) | (x >>> (32 - k)); }

/** 座標から決まる乱数（地形生成用）。同じ入力なら常に同じ値 */
export function hash2(seed: number, x: number, y: number): number {
  let h = seed ^ Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
