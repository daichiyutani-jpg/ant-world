/**
 * 個体（成虫）の生成・能力計算・加齢。
 * 能力はレベル制ではなく「遺伝 × 幼虫期の栄養（体格） × 経験 × 健康 × 年齢 × 負傷」で毎回計算する（指示書§8）。
 * 成虫の体格は羽化時に決まり、その後は変わらない（経験で大きくはならない）。
 */
import type { AntSpecies } from '../data/types';
import { ANT_BY_ID } from '../data/ants';
import type { AntRecord, Caste, Role } from '../state';
import { EXP_KEYS, EXP_I } from '../state';
import { type Genome, T, traitMul, trait, homozygosity } from './genetics';
import type { Rng } from '../rng';
import { MIN_PER_DAY } from '../time';

export const ABILITY_KEYS = ['attack', 'defense', 'speed', 'stamina', 'mandible', 'venom', 'carry', 'dig', 'sense', 'comm', 'judge', 'team', 'fertility', 'nursing', 'thermal', 'immunity'] as const;
export type AbilityKey = (typeof ABILITY_KEYS)[number];
export const ABILITY_LABEL: Record<AbilityKey, string> = {
  attack: '攻撃能力', defense: '防御能力', speed: '移動速度', stamina: '持久力', mandible: '顎の能力', venom: '毒の能力', carry: '運搬能力', dig: '掘削能力',
  sense: '感覚能力', comm: '情報伝達能力', judge: '判断能力', team: '集団連携能力', fertility: '繁殖能力', nursing: '育児能力', thermal: '温度・湿度耐性', immunity: '病気への耐性',
};
export type Abilities = Record<AbilityKey, number>;

const MAND_POWER: Record<string, number> = { short: 1, long: 1.1, trap: 1.6, sickle: 1.5, serrated: 1.05, leafcut: 1.3, crusher: 1.4 };

/** 成長限界：経験による伸びの上限（遺伝で個体差） */
export function expCap(a: AntRecord): number { return 0.18 + 0.1 * Math.max(-1.5, Math.min(1.5, (trait(a.genome, T.dilig) + trait(a.genome, T.sense)) / 2)); }
/** 経験値 → 効率の倍率（飽和曲線・上限あり） */
export function expBonus(a: AntRecord, key: (typeof EXP_KEYS)[number]): number {
  const e = a.exp[EXP_I[key]] ?? 0;
  return 1 + expCap(a) * (1 - Math.exp(-e / 40));
}

export function ageDays(a: AntRecord, now: number): number { return (now - a.born) / MIN_PER_DAY; }

/** 年齢による補正：羽化直後（体が柔らかい）は弱く、寿命の終盤は衰える */
export function ageFactor(a: AntRecord, now: number): number {
  const d = ageDays(a, now);
  const callow = Math.min(1, 0.55 + d / 10);
  const frac = d / Math.max(1, a.lifespanDays);
  const old = frac < 0.75 ? 1 : Math.max(0.5, 1 - (frac - 0.75) * 1.6);
  return callow * old;
}

export function legsLost(a: AntRecord): number { let n = 0; for (let i = 0; i < 6; i++) if (a.injuries.legs & (1 << i)) n++; return n; }
export function antennaeLost(a: AntRecord): number { return (a.injuries.antennae & 1 ? 1 : 0) + (a.injuries.antennae & 2 ? 1 : 0); }

/** 能力（0..100 目安）。種の基本×個体差×状態 */
export function abilities(a: AntRecord, now: number, sp: AntSpecies = ANT_BY_ID[a.sp]): Abilities {
  const g = a.genome;
  const age = ageFactor(a, now);
  const hp = 0.4 + 0.6 * a.health;
  const nut = 0.6 + 0.4 * Math.min(1, a.hunger * 1.5);
  const tired = 1 - 0.35 * a.fatigue;
  const legs = legsLost(a); const ant = antennaeLost(a);
  const legF = Math.max(0.25, 1 - legs * 0.14);
  const antF = Math.max(0.35, 1 - ant * 0.3);
  const mandF = 1 - a.injuries.mandible * 0.7;
  const bodyF = 1 - a.injuries.body * 0.5;
  const sizeRel = a.sizeMm / ((sp.lengthMm.worker[0] + sp.lengthMm.worker[1]) / 2);
  const logMass = Math.log10(Math.max(0.05, a.massMg));        // 0.1mg→-1, 100mg→2
  const base = (v: number) => Math.max(1, Math.min(100, v));
  const state = age * hp * nut * tired;
  const mand = (MAND_POWER[sp.morph.mand] ?? 1) * (0.6 + 0.4 * sizeRel * (a.caste === 'major' ? sp.morph.majorHead : 1)) * traitMul(g, T.mand);
  return {
    attack: base((20 + logMass * 18) * mand * state * mandF * expBonus(a, 'hunt') * (sp.sting ? 1.15 : 1) * (sp.acid ? 1.1 : 1)),
    defense: base((25 + logMass * 15) * (0.8 + 0.2 * sizeRel) * traitMul(g, T.size) * hp * bodyF * (sp.morph.spines > 0.5 ? 1.15 : 1) * expBonus(a, 'defend')),
    speed: base(Math.log10(sp.speedMmS + 1) * 30 * traitMul(g, T.legs) * legF * age * tired),
    stamina: base(50 * traitMul(g, T.legs) * hp * nut * legF * age),
    mandible: base(45 * mand * mandF * age),
    venom: base((sp.venom ? (sp.sting ? 55 : 40) : 5) * hp * age * (sp.id === 'paraponera_clavata' || sp.id === 'pogonomyrmex_barbatus' ? 1.6 : 1)),
    carry: base((25 + logMass * 15) * traitMul(g, T.size) * legF * state * expBonus(a, 'gather')),
    dig: base(40 * traitMul(g, T.size) * mandF * legF * state * expBonus(a, 'dig')),
    sense: base(45 * traitMul(g, T.sense) * antF * age * (0.6 + sp.morph.eye * 0.6) * expBonus(a, 'explore')),
    comm: base(45 * antF * traitMul(g, T.sense) * age * (sp.recruit === 'mass' ? 1.3 : sp.recruit === 'group' ? 1.1 : 0.9)),
    judge: base(40 * traitMul(g, T.sense) * expBonus(a, 'avoid') * expBonus(a, 'terrain') * age),
    team: base(40 * (sp.recruit === 'mass' ? 1.3 : 1) * expBonus(a, 'team') * expBonus(a, 'groupHunt') * age),
    fertility: base((a.caste === 'queen' || a.caste === 'gamergate' ? 70 : a.caste === 'gyne' ? 50 : sp.workerRepro !== 'none' ? 15 : 2) * traitMul(g, T.fert) * hp * (1 - homozygosity(g) * 0.3)),
    nursing: base(45 * traitMul(g, T.dilig) * expBonus(a, 'nurse') * state),
    thermal: base(50 * traitMul(g, T.thermal) * hp),
    immunity: base(50 * traitMul(g, T.immune) * hp * nut * (1 - homozygosity(g) * 0.2)),
  };
}

/** 総合力（ランキング用） */
export function overall(ab: Abilities): number {
  return Math.round((ab.attack + ab.defense + ab.speed + ab.stamina + ab.carry + ab.dig + ab.sense + ab.judge + ab.team + ab.nursing) / 10);
}

/** 行動傾向（遺伝による性格の言葉） */
export function temperament(g: Genome): string {
  const b = trait(g, T.bold), d = trait(g, T.dilig);
  const s1 = b > 0.8 ? '大胆' : b < -0.8 ? '慎重' : '標準的';
  const s2 = d > 0.8 ? '働き者' : d < -0.8 ? 'のんびり' : '';
  return [s1, s2].filter(Boolean).join('・');
}

/** 新しい成虫の記録を作る */
export function makeAnt(opts: {
  id: number; sp: AntSpecies; col: number; caste: Caste; sex: 'F' | 'M'; mother: number; father: number; gen: number; born: number;
  genome: Genome; nutrition: number; rng: Rng; ageDays?: number;
}): AntRecord {
  const { sp, rng, genome, caste } = opts;
  const lw = sp.lengthMm.worker;
  let size: number;
  const nut = Math.max(0.3, Math.min(1.2, opts.nutrition));
  const g = traitMul(genome, T.size, 0.06);
  if (caste === 'queen' || caste === 'gyne' || (caste === 'gamergate' && sp.lengthMm.queen[1] > 0)) size = (sp.lengthMm.queen[1] > 0 ? (sp.lengthMm.queen[0] + sp.lengthMm.queen[1]) / 2 : lw[1]) * g * (0.9 + 0.1 * nut);
  else if (caste === 'male') size = ((sp.lengthMm.male[0] + sp.lengthMm.male[1]) / 2 || lw[1]) * g;
  else if (caste === 'major') size = (lw[0] + (lw[1] - lw[0]) * (0.7 + 0.3 * Math.min(1, nut))) * g;
  else {
    // 単形の種は幅が小さく、多型の種は栄養で大きく変わる
    const spread = sp.polymorphism === 'mono' ? 0.3 : 0.55;
    const t = Math.max(0, Math.min(1, (nut - 0.3) / 0.9 * spread + rng.normal(0, 0.08)));
    size = (lw[0] + (lw[1] - lw[0]) * t) * g;
  }
  const refLen = (lw[0] + lw[1]) / 2;
  const refMass = (sp.massMg.worker[0] + sp.massMg.worker[1]) / 2;
  const massMg = caste === 'queen' || caste === 'gyne' ? (sp.massMg.queen || refMass * 4) * (size / ((sp.lengthMm.queen[0] + sp.lengthMm.queen[1]) / 2 || refLen)) ** 3
    : refMass * (size / refLen) ** 3;
  const baseLife = caste === 'queen' || caste === 'gyne' ? sp.lifespan.queenYears * 365 || sp.lifespan.workerDays * 2
    : caste === 'male' ? sp.lifespan.maleDays : caste === 'gamergate' ? sp.lifespan.workerDays * 2 : sp.lifespan.workerDays;
  const lifespanDays = Math.max(5, baseLife * traitMul(genome, T.longev, 0.1) * (0.85 + rng.next() * 0.3));
  const born = opts.born - (opts.ageDays ?? 0) * MIN_PER_DAY;
  return {
    id: opts.id, sp: sp.id, col: opts.col, sex: opts.sex, caste, mother: opts.mother, father: opts.father, gen: opts.gen, born,
    sizeMm: Math.round(size * 100) / 100, massMg: Math.round(massMg * 100) / 100, genome, larvalNutrition: nut, lifespanDays,
    health: 1, hunger: 0.8, water: 0.9, fatigue: 0, stress: 0.1,
    exp: new Array(EXP_KEYS.length).fill(0), expPrey: {},
    injuries: { legs: 0, antennae: 0, mandible: 0, body: 0 }, injuryLog: [], infection: null,
    role: caste === 'queen' || caste === 'gyne' || caste === 'male' || caste === 'gamergate' ? 'reproductive' : caste === 'major' ? 'guard' : 'nurse',
    roleLocked: false, policy: 'auto',
    hunts: { n: 0, success: 0, kills: 0, contribution: 0 },
    activity: { walkM: 0, foodMg: 0, dugCm3: 0, brood: 0, fights: 0 },
    log: [], history: [],
  };
}

/** 年齢・体格・適性・コロニーの需要から役割を決める（年齢多型＋需要に応じた変更） */
export function chooseRole(a: AntRecord, sp: AntSpecies, now: number, need: Record<Role, number>): Role {
  if (a.caste === 'queen' || a.caste === 'gyne' || a.caste === 'male' || a.caste === 'gamergate') return 'reproductive';
  if (a.roleLocked) return a.role;
  if (a.policy !== 'auto') return ({ hunt: 'hunter', gather: 'forager', nurse: 'nurse', dig: 'digger', guard: 'guard' } as const)[a.policy];
  const d = ageDays(a, now); const frac = d / Math.max(1, a.lifespanDays);
  const bold = trait(a.genome, T.bold);
  const score: Record<Role, number> = {
    nurse: (1 - frac) * 1.4 + (a.exp[EXP_I.nurse] > 20 ? 0.3 : 0),
    digger: 0.6 + (frac > 0.15 && frac < 0.5 ? 0.4 : 0),
    cleaner: 0.5 + (frac > 0.2 && frac < 0.55 ? 0.4 : 0),
    forager: frac * 1.5 + bold * 0.15 + (a.exp[EXP_I.gather] > 20 ? 0.3 : 0),
    hunter: frac * 1.3 + bold * 0.25 + (a.exp[EXP_I.hunt] > 20 ? 0.4 : 0) + (sp.dietMix.prey > 0.5 ? 0.3 : 0),
    scout: frac * 1.0 + bold * 0.3 + (a.exp[EXP_I.explore] > 20 ? 0.3 : 0),
    guard: (a.caste === 'major' ? 1.5 : 0.3) + bold * 0.2,
    farmer: sp.nests.includes('fungus') || sp.tendsAphids ? 0.7 + (1 - frac) * 0.3 : 0,
    reserve: 0.2,
    reproductive: -9,
  };
  if (sp.huntActs.length <= 2 || sp.dietMix.prey < 0.05) score.hunter = -9;
  if (a.caste === 'major') { score.nurse *= 0.2; score.guard += 0.5; if (sp.morph.mand === 'crusher' || sp.morph.mand === 'leafcut') score.forager += 0.4; }
  let best: Role = 'reserve', bv = -Infinity;
  for (const r of Object.keys(score) as Role[]) {
    const v = score[r] * (0.4 + (need[r] ?? 0));
    if (v > bv) { bv = v; best = r; }
  }
  return best;
}

export function addLog(a: AntRecord, t: number, text: string) {
  const cap = a.fav ? 300 : 20;
  a.log.push({ t, text }); if (a.log.length > cap) a.log.splice(0, a.log.length - cap);
}

