/**
 * プレイヤーの指示（方針の指示。個々のアリを直接操作はしない）。
 * 危険すぎる指示は、アリが自律判断で拒否・撤退することがある（推定被害が大きい時）。
 */
import type { Sim } from './engine';
import type { PlayerOrder, Colony, Discovery } from './state';
import { ORG_BY_ID } from './data/organisms';
import { speciesOf, mainNest, counts } from './colony/colony';
import { statisticalHunt, pickPrey, estimateHunt, fighterOf, conditionsAt } from './hunt/hunt';
import { createNest, chooseNestType } from './colony/nest';
import { addFood } from './colony/food';
import { territoryAround } from './ecology/wild';
import { hashSeed } from './rng';
import { groundAt, G, patchIndex } from './world/gen';
import { EXP_I } from './state';

export function processOrders(sim: Sim) {
  const s = sim.s; const ctx = sim.ctx;
  for (const o of s.orders) {
    if (o.status !== 'active') continue;
    const c = s.colonies.find((x) => x.id === o.colony && x.alive);
    if (!c) { o.status = 'cancelled'; continue; }
    if (sim.agents.handlesOrder(o)) continue; // 画面内の個体層が実行中
    switch (o.kind) {
      case 'hunt': case 'attack': runHuntOrder(sim, c, o); break;
      case 'scout': case 'expedition': runScout(sim, c, o); break;
      case 'carry': {
        let got = 0;
        for (const pi of territoryAround(sim.w, o.x, o.y, o.r)) { const p = s.patches[pi]; const m = Math.min(p.carrion, 200); p.carrion -= m; got += m; }
        addFood(c.food, 'carrion', got, '運搬指示', ctx.now); c.stats.foodIn += got; c.day.foodIn += got;
        o.status = 'done'; o.note = `${got.toFixed(0)}mgを巣へ運んだ`; break;
      }
      case 'rescue': {
        const hurt = c.ants.filter((a) => a.health < 0.5 || a.injuries.body > 0.3);
        for (const a of hurt) { a.role = 'reserve'; a.fatigue = 0; a.health = Math.min(1, a.health + 0.1); }
        o.status = 'done'; o.note = `${hurt.length}匹を巣の中で休ませた`; break;
      }
      case 'retreat': {
        for (const x of s.orders) if (x.colony === c.id && x.status === 'active' && x !== o) { x.status = 'cancelled'; x.note = '撤退指示'; }
        o.status = 'done'; break;
      }
      case 'reinforce': o.status = 'done'; o.note = '進行中の狩りがないため増援は不要でした'; break;
      case 'move-nest': {
        const sp = speciesOf(c); const old = mainNest(c);
        if (groundAt(sim.w, o.x, o.y) === G.Water) { o.status = 'refused'; o.note = '水の上には巣を作れない'; break; }
        const n = createNest(ctx.newId(), sp, chooseNestType(sp, sim.w, o.x, o.y, sim.rng), o.x, o.y, sim.w, sim.rng, 'founding', counts(c).adults);
        c.nests.unshift(n); if (old) old.abandoned = true;
        c.territory = territoryAround(sim.w, o.x, o.y, 2);
        ctx.log({ kind: 'nest', text: '巣を移転しました。新しい巣を掘り始めています', colony: c.id, important: true });
        o.status = 'done'; break;
      }
      case 'dig': o.status = 'done'; break;
    }
  }
  if (s.orders.length > 200) s.orders.splice(0, s.orders.length - 150);
}

function runHuntOrder(sim: Sim, c: Colony, o: PlayerOrder) {
  const ctx = sim.ctx; const sp = speciesOf(c);
  const area = { x: o.x, y: o.y, r: o.r };
  const choice = pickPrey(c, sp, ctx, area, o.target ? [o.target] : undefined);
  if (!choice) { o.status = 'done'; o.note = '狩りの範囲に獲物が見つからなかった'; return; }
  const squad = o.squad ? c.squads.find((q) => q.id === o.squad)?.members : o.ants;
  const members = squad?.length ? c.ants.filter((a) => squad.includes(a.id)) : c.ants.filter((a) => a.role === 'hunter' || a.role === 'forager').slice(0, o.count ?? 10);
  if (!members.length) { o.status = 'refused'; o.note = '参加できる個体がいない'; return; }
  const est = estimateHunt(members.map((a) => fighterOf(a, ctx.now, sp)), ORG_BY_ID[choice.sp], choice.stage, sp, conditionsAt(ctx, sp, o.x, o.y, o.tactic ?? 'standard'), hashSeed(`${o.id}`), 16);
  // 推定で半分以上が死ぬ狩りは、指示の優先度が高くても拒否する（自律判断）
  if (est.loss / members.length > 0.5 + c.policy.orderPriority * 0.2) { o.status = 'refused'; o.note = `危険が大きすぎるため、アリが拒否した（推定被害${est.loss.toFixed(1)}匹・成功率${Math.round(est.success * 100)}%）`; ctx.log({ kind: 'player', text: o.note, colony: c.id }); return; }
  const rec = statisticalHunt(c, sp, choice.sp, choice.patch, choice.stage, ctx, { order: o.id, squad: members.map((a) => a.id), tactic: o.tactic });
  o.status = 'done';
  o.note = rec ? `${ORG_BY_ID[choice.sp].ja}：${rec.result === 'success' ? '成功' : rec.result === 'retreat' ? '撤退' : '失敗'}` : '獲物を見失った';
}

function runScout(sim: Sim, c: Colony, o: PlayerOrder) {
  const s = sim.s; const ctx = sim.ctx; const rng = sim.rng;
  const scouts = c.ants.filter((a) => a.role === 'scout' || a.role === 'forager').slice(0, o.count ?? 3);
  if (!scouts.length) { o.status = 'refused'; o.note = '偵察に出せる個体がいない'; return; }
  const far = o.kind === 'expedition';
  const ps = territoryAround(sim.w, o.x, o.y, o.r);
  let found = 0;
  for (const pi of ps) {
    const p = s.patches[pi]; p.explored = Math.min(1, p.explored + (far ? 0.5 : 0.8));
    const x = (pi % sim.w.pn) + 0.5, y = Math.floor(pi / sim.w.pn) + 0.5;
    const add = (kind: Discovery['kind'], label: string) => { if (!s.discoveries.some((d) => d.kind === kind && Math.hypot(d.x - x, d.y - y) < 1.5)) { s.discoveries.push({ id: ctx.newId(), t: ctx.now, x, y, label, kind }); found++; } };
    if (p.carrion > 50) add('food', `死骸（約${p.carrion.toFixed(0)}mg）`);
    if (p.honeydew > 20) add('aphid', 'アブラムシの群れ');
    if (p.seeds > 500) add('food', '種子の多い場所');
    if (p.water > 0.5) add('water', '水たまり');
    for (const [id, pop] of Object.entries(p.pop)) { const og = ORG_BY_ID[id]; if (og && og.eatsAnts > 0.3 && pop.a >= 1) add('danger', `天敵：${og.ja}`); }
    for (const oc of s.colonies) { const n = mainNest(oc); if (oc.alive && oc.id !== c.id && n && patchIndex(sim.w, n.x, n.y) === pi) add('colony', `${speciesOf(oc).ja}の巣`); }
  }
  for (const a of scouts) { a.exp[EXP_I.explore] += far ? 4 : 2; a.exp[EXP_I.terrain] += 1; a.activity.walkM += o.r * 4; }
  // 遠征は危険を伴う
  if (far && rng.chance(0.2 * ctx.mortalityScale)) { const a = scouts[rng.int(0, scouts.length - 1)]; a.health -= 0.3; }
  if (s.discoveries.length > 300) s.discoveries.splice(0, s.discoveries.length - 250);
  o.status = 'done'; o.note = `${ps.length}区画を探索し、${found}か所を発見した`;
  if (c.player) ctx.log({ kind: 'player', text: `${far ? '遠征' : '偵察'}：${o.note}`, colony: c.id });
}
