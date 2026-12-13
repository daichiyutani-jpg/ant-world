/**
 * 食料と栄養。食物の成分（湿重量あたりの割合）は一般的な値を丸めたもの（資料からの推定）。
 * 腐敗の速さ・必要量はゲーム上の設定。食料は「取り込んだ量 − 消費 − 腐敗」で増減し、ほかから湧くことはない。
 */
import type { FoodItem, FoodStore } from '../state';
import { nid } from '../ctx';

export type FoodKind = FoodItem['kind'];
export const COMPOSITION: Record<FoodKind, { protein: number; carb: number; fat: number; water: number; mineral: number }> = {
  prey: { protein: 0.2, carb: 0.01, fat: 0.07, water: 0.68, mineral: 0.02 },
  carrion: { protein: 0.19, carb: 0.01, fat: 0.07, water: 0.6, mineral: 0.02 },
  seed: { protein: 0.15, carb: 0.55, fat: 0.15, water: 0.1, mineral: 0.03 },
  sugar: { protein: 0.01, carb: 0.27, fat: 0, water: 0.71, mineral: 0.005 },
  fungus: { protein: 0.06, carb: 0.1, fat: 0.02, water: 0.8, mineral: 0.01 },
  leaf: { protein: 0.03, carb: 0.1, fat: 0.01, water: 0.75, mineral: 0.01 },
};
export const FOOD_LABEL: Record<FoodKind, string> = { prey: '獲物（生肉）', carrion: '死骸', seed: '種子', sugar: '甘露・蜜', fungus: 'キノコ（菌糸の膨らみ）', leaf: '切った葉（菌園の材料）' };

export function emptyStore(): FoodStore { return { protein: 0, carb: 0, fat: 0, water: 0, mineral: 0, items: [], fungusGarden: 0, repleteMg: 0, waste: 0, corpses: 0 }; }

export function storeTotal(f: FoodStore): number {
  return f.protein + f.carb + f.fat + f.mineral + f.items.reduce((s, i) => s + i.mg * (1 - COMPOSITION[i.kind].water), 0) + f.repleteMg * 0.29;
}

/** 栄養ごとの充足度（0=空、1=十分）。採餌の量を炭水化物とタンパク質で別々に決めるために使う */
export function storeFill(f: FoodStore, adultsMg: number, larvaeMg: number, queenMg: number): { carb: number; prot: number } {
  const itemsP = f.items.reduce((s, i) => s + i.protein, 0), itemsC = f.items.reduce((s, i) => s + i.carb, 0);
  const carb = (f.carb + f.fat + itemsC + f.repleteMg * 0.29) / Math.max(5, adultsMg * 0.15);       // 約10日分
  const prot = (f.protein + itemsP) / Math.max(2, larvaeMg * 0.3 + queenMg * 0.1);                    // 約10日分
  return { carb: Math.min(2, carb), prot: Math.min(2, prot) };
}

/** 食料を巣へ入れる。液体（甘露）はすぐ使える貯蔵へ、固形は保管品へ */
export function addFood(f: FoodStore, kind: FoodKind, mg: number, source: string, t: number, contaminated = false) {
  if (mg <= 0) return;
  const c = COMPOSITION[kind];
  if (kind === 'sugar') {
    f.carb += mg * c.carb; f.water += mg * c.water; f.protein += mg * c.protein; f.mineral += mg * c.mineral;
    return;
  }
  // 同じ日・同じ種類・同じ由来はまとめる（記録の増えすぎを防ぐ）
  const day = Math.floor(t / 1440);
  const last = f.items.find((i) => i.kind === kind && i.source === source && Math.floor((t - i.age) / 1440) === day && i.contaminated === contaminated);
  if (last) { last.mg += mg; last.protein += mg * c.protein; last.carb += mg * c.carb; last.fat += mg * c.fat; last.water += mg * c.water; last.mineral += mg * c.mineral; return; }
  f.items.push({ id: nid(), kind, mg, protein: mg * c.protein, carb: mg * c.carb, fat: mg * c.fat, water: mg * c.water, mineral: mg * c.mineral, age: 0, spoil: 0, source, contaminated });
}

/** 加工（解体・噛み砕き）：保管品を使える栄養に変える。workerCap = 今時間に加工できる量(mg) */
export function processFood(f: FoodStore, workerCap: number, wantProtein: number): number {
  let used = 0;
  // 腐りかけを先に、種子は後回し
  const order = [...f.items].sort((a, b) => (a.kind === 'seed' ? 1 : 0) - (b.kind === 'seed' ? 1 : 0) || b.spoil - a.spoil);
  for (const it of order) {
    if (used >= workerCap || (it.kind === 'seed' && f.protein > wantProtein)) break;
    if (it.kind === 'leaf') continue; // 葉は菌園へ
    const take = Math.min(it.mg, workerCap - used);
    const r = take / it.mg;
    f.protein += it.protein * r; f.carb += it.carb * r; f.fat += it.fat * r; f.water += it.water * r * 0.5; f.mineral += it.mineral * r;
    f.waste += take * 0.15; // 外骨格など食べられない部分
    it.mg -= take; it.protein -= it.protein * r; it.carb -= it.carb * r; it.fat -= it.fat * r; it.water -= it.water * r; it.mineral -= it.mineral * r;
    used += take;
  }
  f.items = f.items.filter((i) => i.mg > 0.001);
  return used;
}

/** 貯蔵の上限（mg）。nutrientMg = 加工済みの栄養、seedMg = 種子の貯蔵室 */
export interface StoreCap { nutrientMg: number; seedMg: number }
export function storeCap(adultsMg: number, larvaeMg: number, seedHarvester: boolean): StoreCap {
  return { nutrientMg: 5 + adultsMg * 0.5 + larvaeMg * 0.8, seedMg: seedHarvester ? 20 + adultsMg * 4 : 5 + adultsMg * 0.3 };
}
/** 種子の貯蔵の埋まり具合（1で満杯） */
export function seedFill(f: FoodStore, cap: StoreCap): number { return f.items.reduce((a, i) => a + (i.kind === 'seed' ? i.mg : 0), 0) / Math.max(1, cap.seedMg); }

/** 腐敗（1時間）。温度・湿度が高いほど速い。腐った物は汚染され、病気の元になる */
export function spoilStep(f: FoodStore, tempC: number, humidity: number, hygiene: number, cap?: StoreCap): number {
  let lost = 0;
  // 蓄えきれない分（働きアリの素嚢・脂肪体と貯蔵室の容量を超えた分）は、1時間に2%ずつ傷んで捨てられる（ゲーム上の設定）
  if (cap) {
    const proc = f.protein + f.carb + f.fat + f.mineral;
    if (proc > cap.nutrientMg) { const r = Math.min(1, ((proc - cap.nutrientMg) / proc) * 0.02 * 24) / 24; const l = proc * r; f.protein -= f.protein * r; f.carb -= f.carb * r; f.fat -= f.fat * r; f.mineral -= f.mineral * r; f.waste += l; lost += l; }
    const seeds = f.items.filter((i) => i.kind === 'seed'); const sm = seeds.reduce((a, i) => a + i.mg, 0);
    if (sm > cap.seedMg) { const r = Math.min(1, ((sm - cap.seedMg) / sm) * 0.02); for (const it of seeds) { const l = it.mg * r; it.mg -= l; it.protein -= it.protein * r; it.carb -= it.carb * r; it.fat -= it.fat * r; it.water -= it.water * r; it.mineral -= it.mineral * r; f.waste += l; lost += l; } }
  }
  const rate = Math.max(0, (tempC - 2) / 25) * (0.5 + humidity / 100) / 72; // 25℃・湿度高めで約3日で腐る
  for (const it of f.items) {
    it.age += 60;
    if (it.kind === 'seed') { if (humidity > 85) it.spoil += rate * 0.05; continue; }
    if (it.kind === 'leaf') { it.spoil += rate * 2; continue; }
    it.spoil += rate * (1 - hygiene * 0.4);
    if (it.spoil > 1 && !it.contaminated) it.contaminated = true;
    if (it.spoil > 1.5) { const l = it.mg * 0.05; it.mg -= l; f.waste += l; lost += l; }
  }
  // 使える栄養の自然な劣化（ごくわずか）
  return lost;
}

/** 汚染された食料の量（病気の危険の目安） */
export function contamination(f: FoodStore): number { return f.items.filter((i) => i.contaminated).reduce((s, i) => s + i.mg, 0); }
