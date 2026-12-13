/**
 * 生物の3Dモデルをコードで組み立てる（外部の素材・写真は使わない）。
 * アリは種ごとの形の数値（頭の大きさ・顎の形・腹柄節・棘・腹部の形・色）から作る。
 * 脚は「三脚歩行」の2つの姿勢（A/B）を別に作り、歩く時に交互に表示して6本脚の歩行を表す。
 * 単位：体長 1 = 1（描画時に体長[m]で拡大縮小）。前が +X、上が +Y。
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { AntSpecies, Organism } from '../sim/data/types';

type V3 = [number, number, number];
const tmpC = new THREE.Color();

function colored(g: THREE.BufferGeometry, color: string | THREE.Color): THREE.BufferGeometry {
  const c = typeof color === 'string' ? tmpC.set(color) : color;
  const n = g.attributes.position.count; const arr = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { arr[i * 3] = c.r; arr[i * 3 + 1] = c.g; arr[i * 3 + 2] = c.b; }
  g.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  return g.index ? g.toNonIndexed() : g;
}
function ell(c: V3, r: V3, color: string, seg = 10): THREE.BufferGeometry {
  const g = new THREE.SphereGeometry(1, seg, Math.max(6, seg - 3)); g.scale(r[0], r[1], r[2]); g.translate(c[0], c[1], c[2]);
  return colored(g, color);
}
/** a から b への細い円柱（脚・触角・顎） */
function rod(a: V3, b: V3, r: number, color: string, seg = 5): THREE.BufferGeometry {
  const va = new THREE.Vector3(...a), vb = new THREE.Vector3(...b);
  const len = va.distanceTo(vb) || 1e-4;
  const g = new THREE.CylinderGeometry(r * 0.8, r, len, seg, 1, true);
  g.translate(0, len / 2, 0);
  const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), vb.clone().sub(va).normalize());
  g.applyQuaternion(q); g.translate(a[0], a[1], a[2]);
  return colored(g, color);
}
function polyline(pts: V3[], r: number, color: string): THREE.BufferGeometry[] { const out: THREE.BufferGeometry[] = []; for (let i = 0; i < pts.length - 1; i++) out.push(rod(pts[i], pts[i + 1], r * (1 - i * 0.15), color)); return out; }
function merge(parts: THREE.BufferGeometry[]): THREE.BufferGeometry { const g = mergeGeometries(parts.map((p) => { p.deleteAttribute('uv'); return p; }), false)!; g.computeVertexNormals(); return g; }

export interface AntGeoms { body: THREE.BufferGeometry; legsA: THREE.BufferGeometry; legsB: THREE.BufferGeometry; wings?: THREE.BufferGeometry }

/** アリ（階級別） */
export function antGeometry(sp: AntSpecies, caste: 'worker' | 'major' | 'queen' | 'male' | 'gyne'): AntGeoms {
  const m = sp.morph; const col = m.color;
  const queen = caste === 'queen' || caste === 'gyne'; const male = caste === 'male'; const major = caste === 'major';
  const headW = 0.1 * m.head * (major ? m.majorHead : 1) * (male ? 0.7 : 1);
  const mesoL = queen ? 0.3 : male ? 0.3 : 0.26;
  const gasterL = (m.gaster === 'elongate' ? 0.36 : m.gaster === 'replete' ? 0.34 : 0.3) * (queen ? 1.3 : 1);
  const gasterW = (m.gaster === 'heart' ? 0.13 : m.gaster === 'elongate' ? 0.09 : m.gaster === 'replete' ? 0.15 : 0.11) * (queen ? 1.25 : 1);
  // 体の並び（後ろから）：腹部 → 腹柄節 → 胸 → 頭
  const gx = -0.5 + gasterL / 2;
  const p1 = gx + gasterL / 2 + 0.03;
  const p2 = m.nodes === 2 ? p1 + 0.05 : p1;
  const mx = p2 + 0.03 + mesoL / 2;
  const hx = mx + mesoL / 2 + headW * 0.8;
  const h = 0.12; // 体の高さ
  const parts: THREE.BufferGeometry[] = [];
  parts.push(ell([gx, h + (m.gaster === 'heart' ? 0.03 : 0), 0], [gasterL / 2, gasterW * (m.gaster === 'heart' ? 1.05 : 0.95), gasterW], col.gaster, 12));
  parts.push(ell([p1, h + 0.01, 0], [0.025, 0.04, 0.025], col.meso, 7));
  if (m.nodes === 2) parts.push(ell([p2, h + 0.01, 0], [0.025, 0.035, 0.028], col.meso, 7));
  parts.push(ell([mx, h + 0.01, 0], [mesoL / 2, queen ? 0.07 : 0.055, queen ? 0.07 : 0.05], col.meso, 10));
  if (m.spines > 0) { parts.push(rod([mx - mesoL / 2 + 0.02, h + 0.04, 0.02], [mx - mesoL / 2 - 0.03, h + 0.04 + 0.08 * m.spines, 0.05], 0.008, col.meso)); parts.push(rod([mx - mesoL / 2 + 0.02, h + 0.04, -0.02], [mx - mesoL / 2 - 0.03, h + 0.04 + 0.08 * m.spines, -0.05], 0.008, col.meso)); }
  if (m.sting) parts.push(rod([gx - gasterL / 2 + 0.01, h, 0], [gx - gasterL / 2 - 0.04, h - 0.01, 0], 0.006, col.gaster));
  // 頭
  const hl = headW * (major ? 1.1 : 1);
  parts.push(ell([hx, h + 0.02, 0], [hl * 0.85, headW * 0.75, headW], col.head, 10));
  const eyeR = 0.012 + m.eye * 0.03 * (male ? 1.6 : 1);
  parts.push(ell([hx + hl * 0.2, h + 0.04, headW * 0.85], [eyeR, eyeR, eyeR * 0.7], '#101010', 6));
  parts.push(ell([hx + hl * 0.2, h + 0.04, -headW * 0.85], [eyeR, eyeR, eyeR * 0.7], '#101010', 6));
  // 顎
  const ml = hl * 2 * m.mandLen;
  const mx0 = hx + hl * 0.8;
  for (const s of [1, -1]) {
    if (m.mand === 'trap' || m.mand === 'long') parts.push(rod([mx0, h + 0.01, s * headW * 0.4], [mx0 + ml, h + 0.0, s * headW * 0.35], 0.012, col.head));
    else if (m.mand === 'sickle') parts.push(...polyline([[mx0, h + 0.01, s * headW * 0.45], [mx0 + ml * 0.6, h, s * headW * 0.6], [mx0 + ml, h, s * headW * 0.15]], 0.01, col.head));
    else parts.push(rod([mx0, h + 0.01, s * headW * 0.45], [mx0 + ml * 0.7, h, s * headW * 0.1], m.mand === 'crusher' || m.mand === 'leafcut' ? 0.02 : 0.013, col.head));
  }
  // 触角（くの字）
  const al = m.antenna * 0.5;
  for (const s of [1, -1]) parts.push(...polyline([[hx + hl * 0.5, h + 0.06, s * headW * 0.4], [hx + hl * 0.6 + al * 0.3, h + 0.06 + al * 0.45, s * (headW * 0.5 + al * 0.15)], [hx + hl * 0.6 + al * 0.7, h + 0.06 + al * 0.25, s * (headW * 0.5 + al * 0.45)]], 0.008, col.leg));
  // 翅（新女王・雄）
  let wings: THREE.BufferGeometry | undefined;
  if (male || caste === 'gyne') {
    const wg: THREE.BufferGeometry[] = [];
    for (const s of [1, -1]) { const g = new THREE.PlaneGeometry(0.55, 0.16); g.rotateX(-Math.PI / 2); g.rotateY(s * 0.15); g.translate(mx - 0.25, h + 0.075, s * 0.08); wg.push(colored(g, '#d8e0e6')); }
    wings = merge(wg);
  }
  // 脚：三脚歩行の2姿勢
  const legLen = m.leg * 0.55;
  const legs = (phase: number) => {
    const lp: THREE.BufferGeometry[] = [];
    const roots = [mx + mesoL * 0.3, mx, mx - mesoL * 0.3];
    for (let i = 0; i < 3; i++) for (const s of [1, -1]) {
      // 三脚：左前・右中・左後 と 右前・左中・右後 が交互に動く
      const group = (i + (s > 0 ? 0 : 1)) % 2;
      const swing = (group === phase ? 1 : -1) * 0.07;
      const ang = (i - 1) * 0.65;
      const r0: V3 = [roots[i], h - 0.01, s * 0.04];
      const knee: V3 = [roots[i] + Math.sin(ang) * legLen * 0.45 + swing, h + 0.09, s * (0.04 + legLen * 0.45)];
      const foot: V3 = [roots[i] + Math.sin(ang) * legLen * 0.95 + swing * 1.6, 0, s * (0.06 + legLen * 0.8)];
      lp.push(rod(r0, knee, 0.011, col.leg), rod(knee, foot, 0.008, col.leg));
    }
    return merge(lp);
  };
  return { body: merge(parts), legsA: legs(0), legsB: legs(1), wings };
}

/** 卵・幼虫・蛹（巣の中の表示用） */
export function broodGeometry(stage: 'egg' | 'larva' | 'pupa', cocoon: boolean): THREE.BufferGeometry {
  if (stage === 'egg') return merge([ell([0, 0.15, 0], [0.25, 0.15, 0.15], '#f4f0e2', 8)]);
  if (stage === 'larva') return merge([ell([0, 0.2, 0], [0.4, 0.2, 0.2], '#efe6cf', 10), ell([0.32, 0.22, 0], [0.12, 0.1, 0.1], '#e8dcc0', 6)]);
  return merge([ell([0, 0.2, 0], [0.45, 0.2, 0.2], cocoon ? '#c8a06a' : '#f0e8d8', 10)]);
}

/** その他の生物（体の作りの型ごと）。色は個体ごとに乗せる */
export function organismGeometry(o: Organism): { body: THREE.BufferGeometry; legsA: THREE.BufferGeometry; legsB: THREE.BufferGeometry } {
  const c1 = o.color, c2 = o.color2 ?? o.color;
  const P: THREE.BufferGeometry[] = [];
  let legPairs = 3, legL = 0.4, legY = 0.1, span: [number, number] = [0.15, -0.15], legR = 0.015;
  const wing = (x: number, len: number, w: number, color = '#e8eef2', y = 0.2) => { for (const s of [1, -1]) { const g = new THREE.PlaneGeometry(len, w); g.rotateX(-Math.PI / 2); g.rotateY(s * 0.35); g.translate(x, y, s * w * 0.7); P.push(colored(g, color)); } };
  switch (o.shape) {
    case 'beetle': P.push(ell([-0.1, 0.16, 0], [0.38, 0.16, 0.26], c1, 12), ell([0.3, 0.13, 0], [0.12, 0.09, 0.15], c2), ell([0.45, 0.12, 0], [0.08, 0.06, 0.09], c2)); legL = 0.45; break;
    case 'bug': case 'cicada': P.push(ell([-0.05, 0.14, 0], [0.42, 0.12, 0.22], c1, 10), ell([0.4, 0.13, 0], [0.08, 0.07, 0.1], c2)); if (o.shape === 'cicada') wing(-0.1, 0.9, 0.3, '#cfe0e0aa', 0.27); legL = 0.4; break;
    case 'aphid': P.push(ell([0, 0.18, 0], [0.42, 0.3, 0.32], c1, 10), ell([0.4, 0.15, 0], [0.1, 0.1, 0.12], c2), rod([-0.3, 0.3, 0.1], [-0.5, 0.35, 0.18], 0.025, c2), rod([-0.3, 0.3, -0.1], [-0.5, 0.35, -0.18], 0.025, c2)); legL = 0.45; legR = 0.01; break;
    case 'roach': case 'earwig': P.push(ell([0, 0.1, 0], [0.48, 0.09, 0.24], c1, 10), ell([0.46, 0.09, 0], [0.07, 0.06, 0.09], c2)); if (o.shape === 'earwig') { P.push(rod([-0.48, 0.08, 0.05], [-0.65, 0.08, 0.02], 0.02, c2), rod([-0.48, 0.08, -0.05], [-0.65, 0.08, -0.02], 0.02, c2)); } legL = 0.5; break;
    case 'grasshopper': case 'cricket': P.push(ell([-0.1, 0.17, 0], [0.42, 0.12, 0.12], c1, 10), ell([0.35, 0.2, 0], [0.12, 0.13, 0.1], c2)); P.push(...polyline([[0, 0.18, 0.1], [-0.2, 0.38, 0.2], [-0.45, 0.02, 0.22]], 0.025, c2), ...polyline([[0, 0.18, -0.1], [-0.2, 0.38, -0.2], [-0.45, 0.02, -0.22]], 0.025, c2)); legPairs = 2; legL = 0.3; break;
    case 'mantis': P.push(ell([-0.15, 0.15, 0], [0.4, 0.07, 0.08], c1, 8), rod([0.2, 0.15, 0], [0.45, 0.32, 0], 0.035, c1), ell([0.48, 0.35, 0], [0.06, 0.05, 0.08], c2), ...polyline([[0.4, 0.28, 0.05], [0.55, 0.25, 0.12], [0.6, 0.12, 0.1]], 0.02, c2), ...polyline([[0.4, 0.28, -0.05], [0.55, 0.25, -0.12], [0.6, 0.12, -0.1]], 0.02, c2)); legPairs = 2; legL = 0.45; span = [0.1, -0.3]; break;
    case 'fly': case 'mosquito': P.push(ell([-0.15, 0.2, 0], [0.28, 0.14, 0.15], c1, 10), ell([0.15, 0.22, 0], [0.16, 0.14, 0.15], c2), ell([0.33, 0.2, 0], [0.1, 0.11, 0.13], '#7a2020')); wing(-0.1, 0.6, 0.22, '#dfe8eecc', 0.33); legL = o.shape === 'mosquito' ? 0.8 : 0.35; legR = 0.01; break;
    case 'wasp': case 'bee': P.push(ell([-0.25, 0.18, 0], [0.25, 0.14, 0.14], c1, 10), ell([0.08, 0.2, 0], [0.14, 0.13, 0.13], c2), ell([0.3, 0.2, 0], [0.08, 0.09, 0.11], c2)); wing(-0.05, 0.5, 0.16, '#e0e6eccc', 0.33); legL = 0.4; break;
    case 'moth': case 'butterfly': P.push(ell([0, 0.12, 0], [0.4, 0.07, 0.07], c1, 8)); wing(0.05, 0.6, o.shape === 'butterfly' ? 0.8 : 0.55, c2, 0.16); legL = 0.25; legR = 0.008; break;
    case 'caterpillar': case 'larva': case 'antlion': { const n = o.shape === 'antlion' ? 3 : 8; for (let i = 0; i < n; i++) P.push(ell([0.45 - i * (0.9 / n), 0.1, 0], [0.07 + (o.shape === 'antlion' ? 0.12 : 0), 0.1, 0.1 + (o.shape === 'antlion' ? 0.1 : 0)], i % 2 ? c1 : c2, 8)); if (o.shape === 'antlion') P.push(rod([0.5, 0.1, 0.05], [0.7, 0.1, 0.15], 0.02, c2), rod([0.5, 0.1, -0.05], [0.7, 0.1, -0.15], 0.02, c2)); legL = 0.15; break; }
    case 'termite': P.push(ell([-0.15, 0.1, 0], [0.32, 0.1, 0.12], c1, 10), ell([0.2, 0.1, 0], [0.12, 0.09, 0.1], c1), ell([0.38, 0.11, 0], [0.12, 0.1, 0.11], c2)); legL = 0.35; break;
    case 'springtail': P.push(ell([0, 0.1, 0], [0.45, 0.1, 0.12], c1, 8), rod([-0.4, 0.05, 0], [-0.1, 0.0, 0], 0.03, c2), rod([0.4, 0.12, 0.05], [0.6, 0.22, 0.12], 0.02, c2), rod([0.4, 0.12, -0.05], [0.6, 0.22, -0.12], 0.02, c2)); legL = 0.25; break;
    case 'woodlouse': case 'mite': for (let i = 0; i < 7; i++) P.push(ell([0.4 - i * 0.13, 0.1, 0], [0.08, 0.1, 0.28 - Math.abs(i - 3) * 0.03], i % 2 ? c1 : c2, 8)); legPairs = o.shape === 'mite' ? 4 : 7; legL = 0.22; span = [0.35, -0.35]; break;
    case 'spider': case 'scorpion': P.push(ell([-0.2, 0.14, 0], [0.28, 0.17, 0.24], c1, 12), ell([0.15, 0.12, 0], [0.16, 0.1, 0.15], c2)); if (o.shape === 'scorpion') { P.push(...polyline([[-0.45, 0.1, 0], [-0.7, 0.25, 0], [-0.75, 0.45, 0], [-0.6, 0.55, 0]], 0.04, c1), rod([0.25, 0.1, 0.1], [0.5, 0.1, 0.25], 0.04, c2), rod([0.25, 0.1, -0.1], [0.5, 0.1, -0.25], 0.04, c2)); } legPairs = 4; legL = o.shape === 'spider' ? 0.7 : 0.4; span = [0.22, 0.05]; break;
    case 'centipede': case 'millipede': { const n = 12; for (let i = 0; i < n; i++) P.push(ell([0.5 - i * (1 / n), 0.06, 0], [0.05, 0.05, 0.07], i % 2 ? c1 : c2, 6)); legPairs = 10; legL = o.shape === 'centipede' ? 0.18 : 0.08; span = [0.45, -0.45]; legY = 0.05; break; }
    case 'worm': case 'snake': { const n = 14; for (let i = 0; i < n; i++) P.push(ell([0.5 - i * (1 / n), 0.05, Math.sin(i * 0.6) * 0.05], [0.05, 0.04, 0.04], c1, 6)); legPairs = 0; break; }
    case 'snail': case 'slug': P.push(ell([0, 0.06, 0], [0.48, 0.06, 0.13], c2, 10)); if (o.shape === 'snail') P.push(ell([-0.1, 0.25, 0], [0.24, 0.24, 0.18], c1, 12)); P.push(rod([0.4, 0.08, 0.04], [0.55, 0.22, 0.07], 0.015, c2), rod([0.4, 0.08, -0.04], [0.55, 0.22, -0.07], 0.015, c2)); legPairs = 0; break;
    case 'bird': P.push(ell([0, 0.35, 0], [0.32, 0.2, 0.17], c1, 12), ell([0.3, 0.5, 0], [0.12, 0.11, 0.1], c2), rod([0.4, 0.5, 0], [0.52, 0.47, 0], 0.025, '#d8a040'), ell([-0.35, 0.38, 0], [0.18, 0.03, 0.1], c1, 6), rod([0, 0.2, 0.06], [0, 0, 0.06], 0.012, '#8a6a3a'), rod([0, 0.2, -0.06], [0, 0, -0.06], 0.012, '#8a6a3a')); legPairs = 0; break;
    case 'lizard': case 'salamander': P.push(ell([0, 0.06, 0], [0.3, 0.06, 0.09], c1, 10), ell([0.33, 0.07, 0], [0.1, 0.05, 0.07], c2), ...polyline([[-0.28, 0.05, 0], [-0.45, 0.04, 0.03], [-0.6, 0.03, 0]], 0.035, c1)); legPairs = 2; legL = 0.2; span = [0.18, -0.15]; legR = 0.02; legY = 0.06; break;
    case 'frog': case 'toad': P.push(ell([0, 0.15, 0], [0.32, 0.15, 0.24], c1, 12), ell([0.25, 0.22, 0], [0.15, 0.1, 0.17], c2), ell([0.3, 0.3, 0.1], [0.04, 0.04, 0.04], '#202010', 6), ell([0.3, 0.3, -0.1], [0.04, 0.04, 0.04], '#202010', 6)); legPairs = 2; legL = 0.28; span = [0.15, -0.2]; legR = 0.03; break;
    default: P.push(ell([0, 0.12, 0], [0.45, 0.12, 0.18], c1, 10)); break;
  }
  const legs = (phase: number) => {
    const L: THREE.BufferGeometry[] = [];
    for (let i = 0; i < legPairs; i++) for (const s of [1, -1]) {
      const x = legPairs === 1 ? span[0] : span[0] + (span[1] - span[0]) * (i / (legPairs - 1));
      const sw = (((i + (s > 0 ? 0 : 1)) % 2) === phase ? 1 : -1) * 0.05;
      L.push(rod([x, legY, s * 0.08], [x + sw, legY + legL * 0.4, s * (0.08 + legL * 0.45)], legR, c2, 4), rod([x + sw, legY + legL * 0.4, s * (0.08 + legL * 0.45)], [x + sw * 1.5, 0, s * (0.1 + legL * 0.85)], legR * 0.8, c2, 4));
    }
    if (!L.length) L.push(ell([0, -0.5, 0], [0.001, 0.001, 0.001], c1, 3));
    return merge(L);
  };
  return { body: merge(P), legsA: legs(0), legsB: legs(1) };
}
