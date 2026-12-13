/**
 * 遺伝。アリ（膜翅目）は半倍数性：受精卵(2倍体)は雌、未受精卵(1倍体)は雄になる。
 * 性決定遺伝子座(CSD)が同型接合になった2倍体は「2倍体の雄」（繁殖力がほぼない）になり、近親交配の害として現れる。
 * 形質は少数の量的遺伝子座の平均で表し、変化の幅は現実的な範囲（±25%程度）に抑える。架空の能力は生じない。
 */
import type { Rng } from '../rng';

export const TRAITS = ['体格', '顎の力', '脚力・持久力', '感覚', '大胆さ', '勤勉さ', '免疫', '温度耐性', '長寿', '繁殖力'] as const;
export const T = { size: 0, mand: 1, legs: 2, sense: 3, bold: 4, dilig: 5, immune: 6, thermal: 7, longev: 8, fert: 9 } as const;
export const NT = TRAITS.length;

export interface Genome {
  a: number[];          // 母由来（または1倍体の唯一の組）
  b: number[] | null;   // 父由来（雄は null）
  sex: number[];        // 性決定遺伝子座の対立遺伝子（雌2つ・雄1つ）
  marks: number[];      // 血縁判定用の中立標識（雌は8個=4座×2、雄は4個）
}

const MUT_P = 0.004;   // 1遺伝子座あたりの突然変異確率（ゲーム上の設定）
const MUT_SD = 0.35;

function mutate(v: number, rng: Rng): number { return rng.chance(MUT_P) ? v + rng.normal(0, MUT_SD) : v; }

/** 創始個体用のランダムな遺伝子（集団の平均0・分散1） */
export function randomGenome(rng: Rng, female: boolean, sexAlleles: number): Genome {
  const set = () => Array.from({ length: NT }, () => rng.normal(0, 1));
  const mk = () => Array.from({ length: 4 }, () => rng.int(1, 20));
  return female
    ? { a: set(), b: set(), sex: [rng.int(1, sexAlleles), rng.int(1, sexAlleles)], marks: [...mk(), ...mk()] }
    : { a: set(), b: null, sex: [rng.int(1, sexAlleles)], marks: mk() };
}

/** 2倍体の母から卵1個分の配偶子（減数分裂：各座で母方か父方を選ぶ） */
function gameteFromFemale(m: Genome, rng: Rng) {
  const g = m.a.map((v, i) => mutate(rng.chance(0.5) ? v : (m.b ?? m.a)[i], rng));
  const sex = m.sex[rng.int(0, m.sex.length - 1)];
  const marks: number[] = [];
  for (let i = 0; i < 4; i++) marks.push(rng.chance(0.5) ? m.marks[i] : m.marks[i + 4] ?? m.marks[i]);
  return { g, sex, marks };
}

/** 受精卵（娘） */
export function daughter(mother: Genome, father: Genome, rng: Rng): Genome {
  const eg = gameteFromFemale(mother, rng);
  return { a: eg.g, b: father.a.map((v) => mutate(v, rng)), sex: [eg.sex, father.sex[0]], marks: [...eg.marks, ...father.marks.slice(0, 4)] };
}
/** 未受精卵（息子） */
export function son(mother: Genome, rng: Rng): Genome {
  const eg = gameteFromFemale(mother, rng);
  return { a: eg.g, b: null, sex: [eg.sex], marks: eg.marks };
}
/** 産雌単為生殖（アミメアリ）：中心融合型。母の遺伝子をほぼ受け継ぐ */
export function clone(mother: Genome, rng: Rng): Genome {
  return { a: mother.a.map((v) => mutate(v, rng)), b: (mother.b ?? mother.a).map((v) => mutate(v, rng)), sex: [...mother.sex], marks: [...mother.marks] };
}

export function isDiploidMale(g: Genome): boolean { return g.b !== null && g.sex.length === 2 && g.sex[0] === g.sex[1]; }

/** 形質の値（標準化。0が集団平均） */
export function trait(g: Genome, i: number): number { return g.b ? (g.a[i] + g.b[i]) / 2 : g.a[i]; }
/** 形質を倍率に（1±0.25の範囲） */
export function traitMul(g: Genome, i: number, scale = 0.08): number { return Math.max(0.75, Math.min(1.25, 1 + scale * trait(g, i))); }

/** 標識遺伝子のホモ接合度（0..1）。近交度の目安 */
export function homozygosity(g: Genome): number {
  if (!g.b) return 1;
  let h = 0; for (let i = 0; i < 4; i++) if (g.marks[i] === g.marks[i + 4]) h++;
  return h / 4;
}
/** 2個体の血縁の近さ（共有する標識の割合 0..1） */
export function relatedness(x: Genome, y: Genome): number {
  const sx = new Set(x.marks), sy = y.marks; let s = 0;
  for (const m of sy) if (sx.has(m)) s++;
  return s / sy.length;
}

/** 集団への環境適応の効果を見るための要約（世代別比較に使う） */
export function genomeSummary(g: Genome): number[] { return Array.from({ length: NT }, (_, i) => trait(g, i)); }
