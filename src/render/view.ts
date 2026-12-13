/**
 * 3D表示（Three.js を直接使う）。単位は m。世界の x→X、y→Z、高さ→Y。
 * 表示は計算結果を写すだけで、見る場所や画質で計算結果は変わらない。
 */
import * as THREE from 'three';
import type { World } from '../sim/world/gen';
import { heightAt, G } from '../sim/world/gen';
import { ANT_BY_ID } from '../sim/data/ants';
import { ORG_BY_ID } from '../sim/data/organisms';
import type { Frame, FrameAnt, FrameOrg } from '../worker/protocol';
import { antGeometry, organismGeometry, broodGeometry, type AntGeoms } from './models';

export type CamMode = 'overview' | 'underground' | 'free' | 'follow' | 'anteye' | 'macro' | 'hunt';
export const CAM_LABEL: Record<CamMode, string> = { overview: '斜め俯瞰', underground: '地下断面', free: '自由視点', follow: '個体追跡', anteye: 'アリ目線', macro: 'マクロ観察', hunt: '狩猟カメラ' };

export interface NestView { tunnelRcm?: number; foodMg?: number; wasteMg?: number; seedy?: boolean; nests: { id: number; type?: string; spoil?: number; x: number; y: number; abandoned: boolean; chambers: { id: number; kind: string; name?: string; x: number; y: number; z: number; r: number; dug: number; flooded: number; collapsed: boolean }[]; tunnels: { a: number; b: number; dug: number }[] }[]; brood: { stage: string; count: number }[] }

const QUALITY = { low: { dpr: 1, shadows: false, grass: 1200, aa: false }, standard: { dpr: 1.5, shadows: false, grass: 3000, aa: true }, high: { dpr: 2, shadows: true, grass: 6000, aa: true }, ultra: { dpr: 2.5, shadows: true, grass: 10000, aa: true } } as const;
type Q = keyof typeof QUALITY;

const GROUND_RGB: Record<number, [number, number, number]> = {
  [G.Litter]: [0.36, 0.29, 0.18], [G.Grass]: [0.3, 0.44, 0.21], [G.Water]: [0.2, 0.32, 0.38], [G.Sand]: [0.74, 0.66, 0.47], [G.Road]: [0.36, 0.36, 0.37],
  [G.Building]: [0.46, 0.43, 0.39], [G.Lawn]: [0.36, 0.52, 0.25], [G.Field]: [0.45, 0.37, 0.23], [G.Bare]: [0.5, 0.41, 0.29], [G.Rock]: [0.45, 0.44, 0.41],
};

interface AntMeshes { body: THREE.InstancedMesh; legsA: THREE.InstancedMesh; legsB: THREE.InstancedMesh; wings?: THREE.InstancedMesh }

export class WorldView {
  renderer: THREE.WebGLRenderer; scene = new THREE.Scene(); camera: THREE.PerspectiveCamera;
  w: World; sp: string = '';
  mode: CamMode = 'overview'; target = new THREE.Vector3(); yaw = 0.6; pitch = 0.8; dist = 1.2; followId = 0;
  private sun: THREE.DirectionalLight; private hemi: THREE.HemisphereLight;
  private terrain!: THREE.Mesh; private terrainMat!: THREE.MeshLambertMaterial; private clip = new THREE.Plane(new THREE.Vector3(0, 0, -1), 0);
  private ants = new Map<string, AntMeshes>(); private orgMeshes = new Map<string, AntMeshes>();
  private prev = new Map<number, { x: number; y: number; z: number; dir: number }>(); private cur = new Map<number, FrameAnt>(); private curOrg = new Map<number, FrameOrg>(); private prevOrg = new Map<number, { x: number; y: number; z: number }>();
  private frameAt = 0; private frameDt = 90; private phase = new Map<number, number>();
  private grass!: THREE.InstancedMesh; private grassCenter = new THREE.Vector2(1e9, 1e9); private grassMat!: THREE.MeshLambertMaterial; private time = { value: 0 };
  private rain!: THREE.Points; private weather = 'sunny';
  private nestGroup = new THREE.Group(); private spoil = new THREE.Group(); private soilFace!: THREE.Mesh; private brood: THREE.InstancedMesh[] = [];
  private env: Frame['env'] | null = null; private quality: Q = 'standard';
  private raf = 0; private disposed = false; private lastT = performance.now();
  frame: Frame | null = null;
  onPick: ((p: { kind: 'ant' | 'org' | 'ground'; id?: number; x: number; y: number }) => void) | null = null;
  private month = 6;
  slowmo = 1;

  constructor(private canvas: HTMLCanvasElement, w: World, quality: string) {
    this.w = w;
    this.quality = (quality === 'auto' ? autoQuality() : quality) as Q;
    const q = QUALITY[this.quality];
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: q.aa, logarithmicDepthBuffer: true, powerPreference: 'high-performance', preserveDrawingBuffer: false });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, q.dpr));
    this.renderer.localClippingEnabled = true;
    this.renderer.shadowMap.enabled = q.shadows;
    this.camera = new THREE.PerspectiveCamera(50, 1, 0.001, 400);
    this.hemi = new THREE.HemisphereLight(0xcfe3ff, 0x4a3a22, 0.9); this.scene.add(this.hemi);
    this.sun = new THREE.DirectionalLight(0xffffff, 1.6); this.scene.add(this.sun); this.scene.add(this.sun.target);
    if (q.shadows) { this.sun.castShadow = true; this.sun.shadow.mapSize.set(1024, 1024); const s = this.sun.shadow.camera as THREE.OrthographicCamera; s.left = -1; s.right = 1; s.top = 1; s.bottom = -1; s.near = 0.1; s.far = 30; }
    this.scene.fog = new THREE.Fog(0x9cc3d8, 20, 120);
    this.buildTerrain(); this.buildProps(); this.buildGrass(); this.buildRain();
    this.scene.add(this.nestGroup);
    this.target.set(w.sizeM / 2, 0, w.sizeM / 2);
    this.bindInput();
    this.resize();
    window.addEventListener('resize', this.resize);
    this.loop();
  }

  setSpecies(sp: string) { if (sp && sp !== this.sp) { this.sp = sp; for (const m of this.ants.values()) this.removeMeshes(m); this.ants.clear(); } }

  private removeMeshes(m: AntMeshes) { for (const x of [m.body, m.legsA, m.legsB, m.wings]) if (x) { this.scene.remove(x); x.geometry.dispose(); } }

  // ─── 地形と景観 ───
  private buildTerrain() {
    const w = this.w; const seg = Math.min(w.n - 1, 220);
    const g = new THREE.PlaneGeometry(w.sizeM, w.sizeM, seg, seg); g.rotateX(-Math.PI / 2); g.translate(w.sizeM / 2, 0, w.sizeM / 2);
    const pos = g.attributes.position; const col = new Float32Array(pos.count * 3);
    this.meshSeg = seg; this.meshHt = new Float32Array(pos.count);
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i), z = pos.getZ(i);
      const hy = heightAt(w, x, z) / 100; pos.setY(i, hy); this.meshHt[i] = hy;
      const gi = Math.max(0, Math.min(w.n - 1, Math.floor(z * w.res))) * w.n + Math.max(0, Math.min(w.n - 1, Math.floor(x * w.res)));
      const c = GROUND_RGB[w.ground[gi]] ?? [0.4, 0.35, 0.25];
      const n = 0.92 + 0.16 * fract(Math.sin(x * 127.1 + z * 311.7) * 43758.5);
      col[i * 3] = c[0] * n; col[i * 3 + 1] = c[1] * n; col[i * 3 + 2] = c[2] * n;
    }
    g.setAttribute('color', new THREE.BufferAttribute(col, 3)); g.computeVertexNormals();
    const det = groundDetail(); det.repeat.set(w.sizeM * 6, w.sizeM * 6);
    this.terrainMat = new THREE.MeshLambertMaterial({ vertexColors: true, map: det, clippingPlanes: [], side: THREE.DoubleSide });
    this.terrain = new THREE.Mesh(g, this.terrainMat); this.terrain.receiveShadow = true; this.scene.add(this.terrain);
    // 水面（川・池）
    const water = new THREE.MeshLambertMaterial({ color: 0x3d6f8a, transparent: true, opacity: 0.75 });
    if (w.pond) { const m = new THREE.Mesh(new THREE.CircleGeometry(w.pond.r, 32), water); m.rotation.x = -Math.PI / 2; m.position.set(w.pond.x, heightAt(w, w.pond.x, w.pond.y) / 100 + 0.01, w.pond.y); this.scene.add(m); }
    if (w.river) for (let i = 0; i < w.river.pts.length - 1; i++) {
      const [x0, y0] = w.river.pts[i], [x1, y1] = w.river.pts[i + 1]; const len = Math.hypot(x1 - x0, y1 - y0);
      const m = new THREE.Mesh(new THREE.PlaneGeometry(len + w.river.width * 0.6, w.river.width * 0.9), water); m.rotation.x = -Math.PI / 2; m.rotation.z = -Math.atan2(y1 - y0, x1 - x0);
      m.position.set((x0 + x1) / 2, Math.min(heightAt(w, x0, y0), heightAt(w, x1, y1)) / 100 + 0.015, (y0 + y1) / 2); this.scene.add(m);
    }
    // 地下断面の土の面
    const tex = soilTexture();
    this.soilFace = new THREE.Mesh(new THREE.PlaneGeometry(1.6, 2.2), new THREE.MeshBasicMaterial({ map: tex, side: THREE.DoubleSide }));
    this.soilFace.visible = false; this.scene.add(this.spoil); this.scene.add(this.soilFace);
  }

  private buildProps() {
    const w = this.w;
    const trunkG = new THREE.CylinderGeometry(0.8, 1, 1, 8); trunkG.translate(0, 0.5, 0);
    const leafG = new THREE.IcosahedronGeometry(1, 1);
    const trunks = new THREE.InstancedMesh(trunkG, new THREE.MeshLambertMaterial({ color: 0x5a4028 }), Math.max(1, w.trees.length));
    const leaves = new THREE.InstancedMesh(leafG, new THREE.MeshLambertMaterial({ color: 0x3d6b33 }), Math.max(1, w.trees.length));
    const m = new THREE.Matrix4();
    w.trees.forEach((t, i) => {
      const y = heightAt(w, t.x, t.y) / 100; const h = Math.max(0.6, t.h);
      m.compose(new THREE.Vector3(t.x, y, t.y), new THREE.Quaternion(), new THREE.Vector3(t.r, h, t.r)); trunks.setMatrixAt(i, m);
      const lr = Math.max(0.5, h * 0.35); m.compose(new THREE.Vector3(t.x, y + h, t.y), new THREE.Quaternion(), new THREE.Vector3(lr, lr * 0.8, lr)); leaves.setMatrixAt(i, m);
    });
    trunks.count = leaves.count = w.trees.length; trunks.castShadow = leaves.castShadow = true;
    this.leaves = leaves;
    this.props.add(trunks, leaves); this.scene.add(this.props);
    const rocks = new THREE.InstancedMesh(new THREE.DodecahedronGeometry(1, 0), new THREE.MeshLambertMaterial({ color: 0x8a867c }), Math.max(1, w.rocks.length));
    w.rocks.forEach((r, i) => { m.compose(new THREE.Vector3(r.x, heightAt(w, r.x, r.y) / 100, r.y), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, i, 0)), new THREE.Vector3(r.r, r.r * 0.55, r.r)); rocks.setMatrixAt(i, m); });
    rocks.count = w.rocks.length; this.props.add(rocks);
    const logs = new THREE.InstancedMesh(new THREE.CylinderGeometry(1, 1, 1, 10), new THREE.MeshLambertMaterial({ color: 0x6a4a2a }), Math.max(1, w.logs.length));
    w.logs.forEach((l, i) => { m.compose(new THREE.Vector3(l.x, heightAt(w, l.x, l.y) / 100 + l.r, l.y), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, -l.angle, Math.PI / 2)), new THREE.Vector3(l.r, l.len, l.r)); logs.setMatrixAt(i, m); });
    logs.count = w.logs.length; this.props.add(logs);
  }
  private leaves!: THREE.InstancedMesh; private props = new THREE.Group();

  /** 草：注目している場所の周りだけ細かく生やす（風で揺れる） */
  private buildGrass() {
    const n = QUALITY[this.quality].grass;
    const g = new THREE.PlaneGeometry(0.004, 0.06, 1, 3); g.translate(0, 0.03, 0);
    const p = g.attributes.position; for (let i = 0; i < p.count; i++) { const y = p.getY(i) / 0.06; p.setX(i, p.getX(i) * (1 - y)); }
    this.grassMat = new THREE.MeshLambertMaterial({ color: 0x5f8a3c, side: THREE.DoubleSide });
    const time = this.time;
    this.grassMat.onBeforeCompile = (sh) => {
      sh.uniforms.uTime = time;
      sh.vertexShader = 'uniform float uTime;\n' + sh.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
        float sway = sin(uTime * 1.7 + instanceMatrix[3].x * 9.0 + instanceMatrix[3].z * 7.0) * 0.012 * position.y / 0.06;
        transformed.x += sway;`);
    };
    this.grass = new THREE.InstancedMesh(g, this.grassMat, n); this.grass.count = 0; this.grass.frustumCulled = false;
    this.scene.add(this.grass);
  }
  private placeGrass() {
    const w = this.w; const c = new THREE.Vector2(this.target.x, this.target.z);
    if (c.distanceTo(this.grassCenter) < 0.5 || this.dist > 6) { if (this.dist > 6) this.grass.count = 0; return; }
    this.grassCenter.copy(c);
    const n = this.grass.instanceMatrix.count; const m = new THREE.Matrix4(); let k = 0;
    const R = 1.4;
    for (let i = 0; i < n * 3 && k < n; i++) {
      const a = hash(i * 1.37 + Math.floor(c.x * 2) * 17.1 + Math.floor(c.y * 2) * 31.7), b = hash(i * 7.31 + 3.3);
      const x = c.x + (a * 2 - 1) * R, z = c.y + (b * 2 - 1) * R;
      if (x < 0 || z < 0 || x > w.sizeM || z > w.sizeM) continue;
      const gi = Math.floor(z * w.res) * w.n + Math.floor(x * w.res); const gt = w.ground[gi];
      if (!(gt === G.Grass || gt === G.Lawn || (gt === G.Litter && a > 0.6) || (gt === G.Field && b > 0.5))) continue;
      const s = 0.6 + hash(i * 3.1) * 0.9;
      m.compose(new THREE.Vector3(x, this.surfAt(x, z), z), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, hash(i) * 6.28, (hash(i * 9.1) - 0.5) * 0.4)), new THREE.Vector3(1, gt === G.Lawn ? s * 0.5 : s, 1));
      this.grass.setMatrixAt(k++, m);
    }
    this.grass.count = k; this.grass.instanceMatrix.needsUpdate = true;
  }

  private buildRain() {
    const n = 1500; const pos = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) { pos[i * 3] = (hash(i) - 0.5) * 4; pos[i * 3 + 1] = hash(i * 2.1) * 3; pos[i * 3 + 2] = (hash(i * 3.7) - 0.5) * 4; }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    // 丸い水滴（四角い点にならないように、ぼかした円を貼る）
    const cv = document.createElement('canvas'); cv.width = cv.height = 32; const cx = cv.getContext('2d')!;
    const gr = cx.createRadialGradient(16, 16, 0, 16, 16, 16); gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.5, 'rgba(255,255,255,0.6)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
    cx.fillStyle = gr; cx.fillRect(0, 0, 32, 32);
    this.rain = new THREE.Points(g, new THREE.PointsMaterial({ color: 0xaac4d8, size: 0.012, transparent: true, opacity: 0.6, map: new THREE.CanvasTexture(cv), depthWrite: false }));
    this.rain.visible = false; this.rain.frustumCulled = false; this.scene.add(this.rain);
  }

  // ─── アリ・生物 ───
  private antMeshes(caste: string, sp: string): AntMeshes {
    const key = `${sp}|${caste}`;
    let m = this.ants.get(key);
    if (m) return m;
    const s = ANT_BY_ID[sp];
    const c = caste === 'gamergate' ? 'worker' : (caste as 'worker' | 'major' | 'queen' | 'male' | 'gyne');
    const g: AntGeoms = antGeometry(s, c);
    const mat = new THREE.MeshPhongMaterial({ vertexColors: true, shininess: 20 + s.morph.sheen * 80, specular: new THREE.Color(0.25, 0.25, 0.25) });
    const cap = caste === 'worker' ? 600 : caste === 'major' ? 200 : 60;
    const mk = (geo: THREE.BufferGeometry, mt: THREE.Material = mat) => { const im = new THREE.InstancedMesh(geo, mt, cap); im.count = 0; im.frustumCulled = false; im.castShadow = true; this.scene.add(im); return im; };
    m = { body: mk(g.body), legsA: mk(g.legsA), legsB: mk(g.legsB), wings: g.wings ? mk(g.wings, new THREE.MeshLambertMaterial({ vertexColors: true, transparent: true, opacity: 0.45, side: THREE.DoubleSide })) : undefined };
    this.ants.set(key, m);
    return m;
  }
  private orgMesh(sp: string): AntMeshes | null {
    let m = this.orgMeshes.get(sp);
    if (m) return m;
    const o = ORG_BY_ID[sp]; if (!o) return null;
    const g = organismGeometry(o);
    const mat = new THREE.MeshPhongMaterial({ vertexColors: true, shininess: 30, transparent: o.shape === 'fly' || o.shape === 'wasp' || o.shape === 'bee' || o.shape === 'cicada' || o.shape === 'mosquito' });
    const mk = (geo: THREE.BufferGeometry) => { const im = new THREE.InstancedMesh(geo, mat, 64); im.count = 0; im.frustumCulled = false; im.castShadow = true; this.scene.add(im); return im; };
    m = { body: mk(g.body), legsA: mk(g.legsA), legsB: mk(g.legsB) };
    this.orgMeshes.set(sp, m);
    return m;
  }

  /** Worker から届いた最新の位置 */
  setFrame(f: Frame) {
    const now = performance.now();
    this.frameDt = Math.min(400, Math.max(40, now - this.frameAt)); this.frameAt = now;
    for (const [id, a] of this.cur) this.prev.set(id, { x: a.x, y: a.y, z: a.z, dir: a.dir });
    for (const [id, o] of this.curOrg) this.prevOrg.set(id, { x: o.x, y: o.y, z: o.z });
    this.cur = new Map(f.ants.map((a) => [a.id, a])); this.curOrg = new Map(f.orgs.map((o) => [o.id, o]));
    this.frame = f; this.env = f.env;
    if (f.env.month !== this.month) { this.month = f.env.month; this.applySeason(); }
    this.weather = f.env.weather;
  }

  private applySeason() {
    const temperate = this.w.climate === 'temperate';
    const mth = this.month;
    const autumn = temperate && mth >= 10 && mth <= 11, winter = temperate && (mth === 12 || mth <= 2), dry = this.w.climate === 'desert' || (this.w.climate === 'tropical' && (mth <= 4 || mth >= 11));
    this.grassMat.color.set(winter ? 0x8a8a62 : autumn ? 0x9a8a44 : dry ? 0x8c9a4c : 0x5f8a3c);
    (this.leaves.material as THREE.MeshLambertMaterial).color.set(winter ? 0x5a5a40 : autumn ? 0xa8742c : 0x3d6b33);
  }

  setNest(nv: NestView | null) {
    this.nestGroup.traverse((o) => { if (o instanceof THREE.Mesh && o.geometry !== this.unitSph) o.geometry.dispose(); });
    this.nestGroup.clear();
    this.spoil.traverse((o) => { if (o instanceof THREE.Mesh && o.geometry !== this.unitSph) o.geometry.dispose(); });
    this.spoil.clear();
    for (const b of this.brood) { this.scene.remove(b); b.geometry.dispose(); }
    this.brood = [];
    if (!nv) return;
    const n = nv.nests.find((x) => !x.abandoned) ?? nv.nests[0]; if (!n) return;
    const surf = heightAt(this.w, n.x, n.y) / 100;
    this.nestY = n.y; this.nestSurf = surf;
    // 地下断面に切り替えた直後は、巣全体が収まる距離に寄る
    if (this.mode === 'underground' && !this.ugFramed) {
      const dug = n.chambers.filter((c) => c.dug > 0);
      if (dug.length) {
        const zs = dug.map((c) => c.z / 100), xs = dug.map((c) => c.x);
        const lo = Math.min(0, ...zs) - 0.02, hi = Math.max(0, ...zs) + 0.02, w = Math.max(...xs) - Math.min(...xs) + 0.04;
        this.target.set((Math.max(...xs) + Math.min(...xs)) / 2, surf + (lo + hi) / 2, n.y);
        this.dist = Math.max(0.05, Math.max(hi - lo, w) * 1.5);
        this.ugFramed = true;
      }
    }
    // 断面図は照明に左右されないように塗る（夜でも見やすく）。空洞は暗く、まわりの土は明るい
    const cav = this.mats.cav, water = this.mats.water, rim = this.mats.rim, ghost = this.mats.ghost, loose = this.mats.loose;
    const sph = this.unitSph;
    const byId = new Map(n.chambers.map((c) => [c.id, c]));
    const pos = (c: { x: number; z: number }) => new THREE.Vector3(c.x, surf + c.z / 100, n.y + 0.002);
    const ug = !n.type || ['soil', 'mound', 'under-stone', 'fungus', 'nomadic'].includes(n.type);
    for (const c of n.chambers) {
      if (c.collapsed) continue;
      const full = (c.r / 100);
      if (c.dug < 100) {
        // 予定（設計図）の部屋は薄い輪郭で見せる
        const g = new THREE.Mesh(sph, ghost); g.scale.set(full * 1.4, full * 0.6, 0.0006); g.position.copy(pos(c)).add(new THREE.Vector3(0, 0, -0.0004)); this.nestGroup.add(g);
      }
      if (c.dug <= 0) continue;
      // 掘った分だけ部屋が広がる（面積が掘った量に比例）
      const r = full * Math.max(0.18, Math.sqrt(Math.min(1, c.dug / 100)));
      if (c.dug < 100) {
        // 掘っている途中：掘り口のまわりに崩した土（明るい縁と土粒）
        const e = new THREE.Mesh(sph, rim); e.scale.set(r * 1.4 + 0.0015, r * 0.6 + 0.0012, 0.0008); e.position.copy(pos(c)).add(new THREE.Vector3(0, 0, -0.0002)); this.nestGroup.add(e);
        for (let i = 0; i < 6; i++) { const a = hash(c.id * 7 + i) * 6.28; const d = new THREE.Mesh(sph, loose); const s2 = full * 0.08; d.scale.set(s2, s2, 0.0005); d.position.copy(pos(c)).add(new THREE.Vector3(Math.cos(a) * r * 1.3, -r * 0.45 + hash(c.id + i) * r * 0.2, 0.0006)); this.nestGroup.add(d); }
      }
      const m = new THREE.Mesh(sph, cav); m.scale.set(r * 1.4, r * 0.6, 0.001); m.position.copy(pos(c)); this.nestGroup.add(m);
      if (c.flooded > 10) { const wm = new THREE.Mesh(sph, water); wm.scale.set(r * 1.4, r * 0.6 * c.flooded / 100, 0.0012); wm.position.copy(pos(c)).add(new THREE.Vector3(0, -r * 0.6 * (1 - c.flooded / 100), 0.0005)); this.nestGroup.add(wm); }
    }
    // 部屋の名前と中身（食料・種子・ごみ）
    const pile = (c: typeof n.chambers[0], cnt: number, mat: THREE.Material, size: number) => {
      const p = pos(c); const r = c.r / 100;
      for (let i = 0; i < cnt; i++) { const a = hash(i * 2.3 + c.id) * 2 - 1, b = hash(i * 4.1 + c.id); const d = new THREE.Mesh(sph, mat); d.scale.set(size, size * 0.8, 0.0006); d.position.set(p.x + a * r * 1.05, p.y - r * 0.45 + b * r * 0.25 * (1 - Math.abs(a)), p.z + 0.0008); this.nestGroup.add(d); }
    };
    for (const c of n.chambers) {
      if (c.collapsed || c.dug <= 0 || c.kind === 'entrance') continue;
      const r = c.r / 100;
      if (c.dug >= 100) {
        if ((c.kind === 'food' || c.kind === 'seed') && (nv.foodMg ?? 0) > 0) pile(c, Math.min(40, Math.ceil((nv.foodMg ?? 0) / 20)), c.kind === 'seed' || nv.seedy ? this.mats.seed : this.mats.food, r * 0.09);
        if (c.kind === 'waste' && (nv.wasteMg ?? 0) > 0) pile(c, Math.min(40, Math.ceil((nv.wasteMg ?? 0) / 10)), this.mats.waste, r * 0.08);
      }
      const label = this.label((c.name ?? c.kind) + (c.dug < 100 ? '（掘削中）' : ''));
      const h = Math.max(0.004, Math.min(0.012, r * 0.45));
      label.scale.set(h * label.userData.aspect, h, 1);
      label.position.copy(pos(c)).add(new THREE.Vector3(0, r * 0.6 + h * 0.7, 0.003));
      this.nestGroup.add(label);
    }
    // 朽ち木・樹上など地上の巣は、木の断面を背景に描く
    const above = n.chambers.filter((c) => c.z > 0 && c.dug > 0);
    if (above.length) {
      const top = Math.max(...above.map((c) => c.z / 100 + c.r / 100)) + 0.01;
      const xs = n.chambers.map((c) => c.x); const w = Math.max(...xs) - Math.min(...xs) + 0.06;
      const wood = new THREE.Mesh(new THREE.PlaneGeometry(w, top), new THREE.MeshBasicMaterial({ color: 0xa47a4c, side: THREE.DoubleSide }));
      wood.position.set((Math.max(...xs) + Math.min(...xs)) / 2, surf + top / 2, n.y + 0.001); this.nestGroup.add(wood);
    }
    // 通路：掘り終えた部屋から伸びていく（掘った長さだけ描く）
    const tr = Math.max(0.0012, (nv.tunnelRcm ?? 0.15) / 100);
    for (const t of n.tunnels) {
      const a = byId.get(t.a), b = byId.get(t.b); if (!a || !b || t.dug <= 0) continue;
      const pa = pos(a), pb = pos(b); const f = Math.min(1, t.dug / 100); const len = pa.distanceTo(pb) * f; if (len < 1e-5) continue;
      const m = new THREE.Mesh(new THREE.CylinderGeometry(tr, tr, len, 6), cav);
      m.position.copy(pa).lerp(pb, f / 2); m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), pb.clone().sub(pa).normalize()); this.nestGroup.add(m);
      if (f < 1) { const tip = new THREE.Mesh(sph, rim); tip.scale.set(tr * 2.2, tr * 2.2, 0.0008); tip.position.copy(pa).lerp(pb, f).add(new THREE.Vector3(0, 0, -0.0002)); this.nestGroup.add(tip); }
    }
    // 出入口のまわりの土の山（掘り出した土。地中の巣だけ。地上から見ても分かる）
    const ents = n.chambers.filter((c) => c.kind === 'entrance' && c.dug >= 100 && !c.collapsed);
    if (ug && ents.length && (n.spoil ?? 0) > 0.5) {
      const per = (n.spoil ?? 0) / ents.length; // cm³
      const rr = Math.min(25, Math.cbrt((3 * per) / (Math.PI * 0.35))) / 100; // 低い円すい（高さ＝半径×0.35）として
      for (const e of ents) {
        const gy = heightAt(this.w, e.x, e.y) / 100;
        const mound = new THREE.Mesh(this.unitCone, this.mats.spoil);
        mound.scale.set(rr, rr * 0.35, rr); mound.position.set(e.x, gy, e.y); this.spoil.add(mound);
        const hole = new THREE.Mesh(sph, this.mats.hole); const hr = Math.max(0.0015, tr * 1.4); hole.scale.set(hr, hr * 0.3, hr); hole.position.set(e.x, gy + rr * 0.35 - hr * 0.2, e.y); this.spoil.add(hole);
      }
    }
    // 卵・幼虫・蛹を育児室に置く（表示用。数が多い時は一部だけ）
    const sp = ANT_BY_ID[this.sp]; if (!sp) return;
    const L = (sp.lengthMm.worker[0] + sp.lengthMm.worker[1]) / 2000;
    for (const st of ['egg', 'larva', 'pupa'] as const) {
      const cnt = Math.min(80, nv.brood.filter((b) => b.stage === st).reduce((s, b) => s + b.count, 0)); if (!cnt) continue;
      const room = n.chambers.find((c) => c.kind === st && c.dug >= 100) ?? n.chambers.find((c) => c.kind === 'queen' && c.dug >= 100) ?? n.chambers.find((c) => c.dug >= 100);
      if (!room) continue;
      const im = new THREE.InstancedMesh(broodGeometry(st, sp.cocoon), new THREE.MeshLambertMaterial({ vertexColors: true }), cnt);
      const m = new THREE.Matrix4(); const p = pos(room); const r = room.r / 100;
      const sc = st === 'egg' ? L * 0.15 : L * (st === 'larva' ? 0.5 : 0.7);
      for (let i = 0; i < cnt; i++) { const a = hash(i * 1.7 + room.id) * 2 - 1; const b = hash(i * 3.1 + room.id); m.compose(new THREE.Vector3(p.x + a * r * 1.1, p.y - r * 0.5 + b * r * 0.3, p.z + 0.001), new THREE.Quaternion().setFromEuler(new THREE.Euler(Math.PI / 2, 0, hash(i) * 3)), new THREE.Vector3(sc, sc, sc)); im.setMatrixAt(i, m); }
      im.visible = this.mode === 'underground'; this.scene.add(im); this.brood.push(im);
    }
  }

  private ugFramed = false;
  private labelCache = new Map<string, { mat: THREE.SpriteMaterial; aspect: number }>();
  /** 部屋の名前の札（文字の画像はキャッシュして使い回す） */
  private label(text: string): THREE.Sprite {
    let e = this.labelCache.get(text);
    if (!e) {
      const cv = document.createElement('canvas'); const g = cv.getContext('2d')!;
      const fs = 40; g.font = `bold ${fs}px sans-serif`; const w = Math.ceil(g.measureText(text).width) + 24;
      cv.width = w; cv.height = fs + 20; g.font = `bold ${fs}px sans-serif`;
      g.fillStyle = 'rgba(20,12,6,0.72)'; g.beginPath(); g.roundRect(0, 0, w, cv.height, 14); g.fill();
      g.fillStyle = '#fff3d6'; g.textBaseline = 'middle'; g.fillText(text, 12, cv.height / 2 + 1);
      const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace;
      e = { mat: new THREE.SpriteMaterial({ map: t, depthTest: false, transparent: true }), aspect: w / cv.height };
      this.labelCache.set(text, e);
    }
    const s = new THREE.Sprite(e.mat); s.renderOrder = 10; s.userData.aspect = e.aspect; return s;
  }
  private unitSph = new THREE.SphereGeometry(1, 16, 10);
  private unitCone = (() => { const g = new THREE.ConeGeometry(1, 1, 20, 1, true); g.translate(0, 0.5, 0); return g; })();
  private mats = {
    cav: new THREE.MeshBasicMaterial({ color: 0x2b1a0c }),
    water: new THREE.MeshBasicMaterial({ color: 0x3d7fa0, transparent: true, opacity: 0.65 }),
    rim: new THREE.MeshBasicMaterial({ color: 0xead2a2 }),
    loose: new THREE.MeshBasicMaterial({ color: 0x9a7448 }),
    ghost: new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.22, depthWrite: false }),
    spoil: new THREE.MeshLambertMaterial({ color: 0xc9a571 }),
    hole: new THREE.MeshBasicMaterial({ color: 0x1a0f06 }),
    seed: new THREE.MeshBasicMaterial({ color: 0xd8b064 }),
    food: new THREE.MeshBasicMaterial({ color: 0xb8643c }),
    waste: new THREE.MeshBasicMaterial({ color: 0x6e6658 }),
  };
  setMode(m: CamMode, focus?: { x: number; y: number }) {
    this.mode = m; this.ugFramed = false;
    const n = focus ?? (this.frame ? { x: this.frame.region.x0 + this.frame.region.size / 2, y: this.frame.region.y0 + this.frame.region.size / 2 } : null);
    if (m === 'overview') { this.pitch = 0.9; this.dist = 0.45; if (n) this.target.set(n.x, heightAt(this.w, n.x, n.y) / 100, n.y); }
    if (m === 'underground') { this.pitch = 0.05; this.yaw = 0; this.dist = 0.9; if (n) this.target.set(n.x, heightAt(this.w, n.x, n.y) / 100 - 0.25, n.y); }
    if (m === 'free') { this.dist = Math.max(this.dist, 0.6); }
    const L = (this.cur.get(this.followId)?.size ?? 5) / 1000; // 選んだ個体の体長(m)に合わせて寄る
    if (m === 'macro') { this.dist = Math.max(0.01, L * 8); this.pitch = 0.5; }
    if (m === 'follow') { this.dist = Math.max(0.012, L * 12); this.pitch = 0.6; }
    if (m === 'anteye') { this.dist = Math.max(0.004, L * 2.5); this.pitch = 0.12; }
    if (m === 'hunt') { this.dist = 0.15; this.pitch = 0.6; }
    const ug = m === 'underground';
    this.terrainMat.clippingPlanes = ug ? [this.clip] : [];
    this.soilFace.visible = ug; this.nestGroup.visible = ug; this.props.visible = !ug; for (const b of this.brood) b.visible = ug;
    this.terrainMat.needsUpdate = true;
  }
  focus(x: number, y: number) { this.target.set(x, this.surfAt(x, y), y); }

  // ─── 毎フレーム ───
  private loop = () => {
    if (this.disposed) return;
    this.raf = requestAnimationFrame(this.loop);
    const now = performance.now(); const dt = Math.min(0.1, (now - this.lastT) / 1000); this.lastT = now;
    this.time.value += dt;
    this.updateCamera(dt);
    this.updateInstances(now);
    this.updateEnv(dt);
    this.placeGrass();
    this.renderer.render(this.scene, this.camera);
  };

  private updateInstances(now: number) {
    const f = this.frame; if (!f) return;
    const t = Math.min(1, (now - this.frameAt) / this.frameDt);
    const counts = new Map<AntMeshes, { b: number; a: number; c: number; w: number }>();
    const m = new THREE.Matrix4(); const q = new THREE.Quaternion(); const e = new THREE.Euler(); const s = new THREE.Vector3(); const p = new THREE.Vector3();
    const ug = this.mode === 'underground';
    const white = new THREE.Color(1, 1, 1), red = new THREE.Color(1, 0.55, 0.5), gold = new THREE.Color(1.15, 1.0, 0.6);
    const sp = this.sp;
    for (const a of this.cur.values()) {
      if (a.inside !== ug && !(ug && !a.inside)) continue; // 地下断面では外の個体も表示
      if (!sp) continue;
      const pr = this.prev.get(a.id) ?? a;
      const x = pr.x + (a.x - pr.x) * t, y = pr.y + (a.y - pr.y) * t, z = pr.z + (a.z - pr.z) * t;
      let dir = a.dir; if (pr !== a) { let d = a.dir - pr.dir; d = Math.atan2(Math.sin(d), Math.cos(d)); dir = pr.dir + d * t; }
      const moved = Math.hypot(a.x - pr.x, a.y - pr.y);
      const ph = ((this.phase.get(a.id) ?? 0) + moved * t * 400 / Math.max(1, a.size)) % 2; this.phase.set(a.id, ph);
      const caste = a.caste === 'gyne' ? 'gyne' : a.caste;
      const ms = this.antMeshes(caste, sp);
      const c = counts.get(ms) ?? { b: 0, a: 0, c: 0, w: 0 }; counts.set(ms, c);
      if (c.b >= ms.body.instanceMatrix.count) continue;
      const L = a.size / 1000 * this.exaggerate(a.size / 1000);
      // 巣の中の個体は断面の上に並べる（部屋の位置と同じ面）
      if (a.inside) p.set(x, z + this.nestSurf, this.nestY + 0.003); else p.set(x, this.lift(x, y, z), y);
      q.setFromEuler(e.set(0, -dir, 0));
      s.set(L, L, L); m.compose(p, q, s);
      ms.body.setMatrixAt(c.b, m); ms.body.setColorAt(c.b, a.legs || a.ant ? red : a.fav ? gold : white);
      const legs = Math.floor(ph) === 0 || moved < 1e-5 ? ms.legsA : ms.legsB;
      if (legs === ms.legsA) ms.legsA.setMatrixAt(c.a++, m); else ms.legsB.setMatrixAt(c.c++, m);
      if (ms.wings) ms.wings.setMatrixAt(c.w++, m);
      c.b++;
    }
    for (const [ms, c] of counts) { ms.body.count = c.b; ms.legsA.count = c.a; ms.legsB.count = c.c; if (ms.wings) ms.wings.count = c.w; ms.body.instanceMatrix.needsUpdate = ms.legsA.instanceMatrix.needsUpdate = ms.legsB.instanceMatrix.needsUpdate = true; if (ms.body.instanceColor) ms.body.instanceColor.needsUpdate = true; if (ms.wings) ms.wings.instanceMatrix.needsUpdate = true; }
    for (const ms of this.ants.values()) if (!counts.has(ms)) { ms.body.count = ms.legsA.count = ms.legsB.count = 0; if (ms.wings) ms.wings.count = 0; }
    // 生物
    const oc = new Map<AntMeshes, { b: number; a: number; c: number }>();
    for (const o of this.curOrg.values()) {
      const ms = this.orgMesh(o.sp); if (!ms) continue;
      const c = oc.get(ms) ?? { b: 0, a: 0, c: 0 }; oc.set(ms, c);
      if (c.b >= 64) continue;
      const pr = this.prevOrg.get(o.id) ?? o;
      const x = pr.x + (o.x - pr.x) * t, y = pr.y + (o.y - pr.y) * t, z = pr.z + (o.z - pr.z) * t;
      const og = ORG_BY_ID[o.sp]; const L0 = (og.lengthMm / 1000) * (o.stage === 'j' ? 0.5 : 1); const L = L0 * this.exaggerate(L0);
      const dead = o.st === 'carried' || o.st === 'dead';
      q.setFromEuler(e.set(dead ? Math.PI : 0, -o.dir, 0)); p.set(x, this.lift(x, y, z) + (dead ? L * 0.15 : 0), y); s.set(L, L, L); m.compose(p, q, s);
      ms.body.setMatrixAt(c.b++, m);
      const moving = Math.hypot(o.x - pr.x, o.y - pr.y) > 1e-5 && !dead;
      if (!moving || Math.floor(this.time.value * 6 + o.id) % 2 === 0) ms.legsA.setMatrixAt(c.a++, m); else ms.legsB.setMatrixAt(c.c++, m);
    }
    for (const [ms, c] of oc) { ms.body.count = c.b; ms.legsA.count = c.a; ms.legsB.count = c.c; ms.body.instanceMatrix.needsUpdate = ms.legsA.instanceMatrix.needsUpdate = ms.legsB.instanceMatrix.needsUpdate = true; }
    for (const ms of this.orgMeshes.values()) if (!oc.has(ms)) ms.body.count = ms.legsA.count = ms.legsB.count = 0;
  }
  /** 遠くから見る時だけ、小さな生き物を見える大きさまで拡大して描く（表示だけ。計算には影響しない）。
   *  マクロ観察・アリ目線・個体追跡では実寸で描く。 */
  showTrueSize = false;
  private exaggerate(L: number): number {
    if (this.showTrueSize || this.mode === 'macro' || this.mode === 'anteye' || this.mode === 'follow') return 1;
    const want = this.dist * 0.018; // 画面の高さの約1.5%以上に見えるように
    return Math.max(1, Math.min(12, want / Math.max(1e-4, L)));
  }
  private meshSeg = 1; private meshHt = new Float32Array(4);
  /** 描いている地面（三角形）の高さ。小さな生き物を地面に埋もれさせないため、計算上の高さではなくこちらに置く */
  private surfAt(x: number, y: number) {
    const n = this.meshSeg, cell = this.w.sizeM / n;
    const fx0 = Math.max(0, Math.min(n - 1e-6, x / cell)), fz0 = Math.max(0, Math.min(n - 1e-6, y / cell));
    const ix = Math.floor(fx0), iz = Math.floor(fz0), fx = fx0 - ix, fz = fz0 - iz, W = n + 1, H = this.meshHt;
    const ha = H[iz * W + ix], hb = H[(iz + 1) * W + ix], hc = H[(iz + 1) * W + ix + 1], hd = H[iz * W + ix + 1];
    return fx + fz <= 1 ? ha + (hd - ha) * fx + (hb - ha) * fz : hc + (hb - hc) * (1 - fx) + (hd - hc) * (1 - fz);
  }
  /** 計算上の高さ（m）を描画上の地面に合わせる（木に登っている・飛んでいる分の高さは残す） */
  private lift(x: number, y: number, z: number) { return z - heightAt(this.w, x, y) / 100 + this.surfAt(x, y) + 0.0004; }
  private nestY = 0; private nestSurf = 0;

  private updateEnv(dt: number) {
    const env = this.env; if (!env) return;
    const light = Math.max(0.06, env.light);
    const sunset = env.isDay && env.sunAngle < 0.35 ? 1 - env.sunAngle / 0.35 : 0;
    const night = new THREE.Color(0x0b1220), day = new THREE.Color(this.weather === 'rain' || this.weather === 'heavy' || this.weather === 'storm' ? 0x8a98a4 : 0x9cc3d8), dusk = new THREE.Color(0xd08a54);
    const sky = night.clone().lerp(day, Math.min(1, light * 1.2)).lerp(dusk, sunset * 0.6);
    this.scene.background = sky; (this.scene.fog as THREE.Fog).color.copy(sky);
    this.sun.intensity = 1.8 * light * (this.weather === 'sunny' ? 1 : 0.5); this.sun.color.set(sunset > 0 ? 0xffb070 : 0xffffff);
    this.hemi.intensity = 0.35 + 0.7 * light;
    const ang = Math.max(0.05, env.sunAngle);
    this.sun.position.set(this.target.x + Math.cos(ang) * 10, this.target.y + Math.sin(ang) * 10, this.target.z + 4);
    this.sun.target.position.copy(this.target);
    const s = this.sun.shadow.camera as THREE.OrthographicCamera; const r = Math.max(0.2, Math.min(4, this.dist)); if (s.right !== r) { s.left = -r; s.right = r; s.top = r; s.bottom = -r; s.updateProjectionMatrix(); }
    // 雨・雪
    const wet = this.weather === 'rain' || this.weather === 'heavy' || this.weather === 'storm' || this.weather === 'snow';
    this.rain.visible = wet && this.mode !== 'underground';
    if (this.rain.visible) {
      const snow = this.weather === 'snow';
      // 雨の範囲と粒の大きさは、カメラの距離に合わせる（近くで見ても粒が画面を覆わない）
      const rs = Math.max(0.01, Math.min(3, this.dist * 0.8));
      (this.rain.material as THREE.PointsMaterial).color.set(snow ? 0xffffff : 0xaac4d8); (this.rain.material as THREE.PointsMaterial).size = (snow ? 0.02 : 0.008) * rs;
      const pa = this.rain.geometry.attributes.position as THREE.BufferAttribute; const sp = (snow ? 0.6 : this.weather === 'heavy' || this.weather === 'storm' ? 6 : 4) * dt; // 箱の中での落ち方（箱ごと拡大縮小する）
      for (let i = 0; i < pa.count; i++) { let y = pa.getY(i) - sp; if (y < 0) y += 3; pa.setY(i, y); if (snow) pa.setX(i, pa.getX(i) + Math.sin(this.time.value + i) * 0.002); }
      pa.needsUpdate = true; this.rain.position.set(this.target.x, this.target.y, this.target.z); this.rain.scale.setScalar(rs);
    }
  }

  // ─── カメラ ───
  private updateCamera(dt: number) {
    const f = this.frame;
    if ((this.mode === 'follow' || this.mode === 'anteye') && this.followId) {
      const a = this.cur.get(this.followId);
      if (a) { const pr = this.prev.get(a.id) ?? a; const t = Math.min(1, (performance.now() - this.frameAt) / this.frameDt); const x = pr.x + (a.x - pr.x) * t, y = pr.y + (a.y - pr.y) * t; const z = a.inside ? pr.z + (a.z - pr.z) * t + this.nestSurf : this.lift(x, y, pr.z + (a.z - pr.z) * t); const goal = new THREE.Vector3(x, z + 0.0005, a.inside ? this.nestY + 0.003 : y); if (this.target.distanceTo(goal) > this.dist * 2) this.target.copy(goal); else this.target.lerp(goal, Math.min(1, dt * 8)); if (this.mode === 'anteye') this.yaw = -a.dir + Math.PI; }
    }
    if (this.mode === 'hunt' && f?.fights.length) { const fi = f.fights[0]; this.target.lerp(new THREE.Vector3(fi.x, this.surfAt(fi.x, fi.y) + 0.005, fi.y), Math.min(1, dt * 3)); }
    if (this.mode === 'underground') { this.clip.constant = this.target.z; this.soilFace.position.set(this.target.x, this.surfAt(this.target.x, this.target.z) - 1.1, this.target.z - 0.0005); }
    const cp = Math.cos(this.pitch);
    const off = new THREE.Vector3(Math.sin(this.yaw) * cp, Math.sin(this.pitch), Math.cos(this.yaw) * cp).multiplyScalar(this.dist);
    this.camera.position.copy(this.target).add(off);
    if (this.mode !== 'underground') { const gy = this.surfAt(this.camera.position.x, this.camera.position.z) + 0.003; if (this.camera.position.y < gy) this.camera.position.y = gy; }
    this.camera.fov = this.mode === 'macro' ? 30 : this.mode === 'anteye' ? 75 : 50;
    this.camera.near = Math.max(0.0005, this.dist * 0.02); this.camera.far = 400;
    this.camera.updateProjectionMatrix();
    this.camera.lookAt(this.target);
  }

  private pointers = new Map<number, { x: number; y: number }>(); private downAt = { x: 0, y: 0, t: 0 }; private pinch = 0;
  private bindInput() {
    const c = this.canvas;
    c.addEventListener('pointerdown', (e) => { c.setPointerCapture(e.pointerId); this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY }); if (this.pointers.size === 1) this.downAt = { x: e.clientX, y: e.clientY, t: performance.now() }; if (this.pointers.size === 2) this.pinch = this.pinchDist(); });
    c.addEventListener('pointermove', (e) => {
      const p = this.pointers.get(e.pointerId); if (!p) return;
      const dx = e.clientX - p.x, dy = e.clientY - p.y; p.x = e.clientX; p.y = e.clientY;
      if (this.pointers.size === 1 && !(e.buttons & 2)) { this.yaw -= dx * 0.006; this.pitch = Math.max(this.mode === 'underground' ? -0.4 : 0.02, Math.min(1.5, this.pitch + dy * 0.005)); if (this.mode === 'follow' || this.mode === 'anteye') return; }
      else if (this.pointers.size === 2 || e.buttons & 2) {
        if (this.pointers.size === 2) { const d = this.pinchDist(); if (this.pinch > 0) this.zoom(this.pinch / d); this.pinch = d; }
        this.pan(dx / 2, dy / 2);
      }
    });
    const up = (e: PointerEvent) => {
      const wasOne = this.pointers.size === 1; this.pointers.delete(e.pointerId); this.pinch = 0;
      if (wasOne && Math.hypot(e.clientX - this.downAt.x, e.clientY - this.downAt.y) < 8 && performance.now() - this.downAt.t < 400) this.pick(e.clientX, e.clientY);
    };
    c.addEventListener('pointerup', up); c.addEventListener('pointercancel', up);
    c.addEventListener('wheel', (e) => { e.preventDefault(); this.zoom(Math.exp(e.deltaY * 0.0015)); }, { passive: false });
    c.addEventListener('contextmenu', (e) => e.preventDefault());
  }
  private pinchDist() { const v = [...this.pointers.values()]; return v.length < 2 ? 0 : Math.hypot(v[0].x - v[1].x, v[0].y - v[1].y); }
  zoom(k: number) { this.dist = Math.max(0.006, Math.min(this.w.sizeM * 1.6, this.dist * k)); }
  private pan(dx: number, dy: number) {
    if (this.mode === 'follow' || this.mode === 'anteye' || this.mode === 'hunt') return;
    const s = this.dist * 0.0025;
    const right = new THREE.Vector3(Math.cos(this.yaw), 0, -Math.sin(this.yaw)), fwd = new THREE.Vector3(-Math.sin(this.yaw), 0, -Math.cos(this.yaw));
    if (this.mode === 'underground') { this.target.x -= dx * s; this.target.y += dy * s; return; }
    this.target.addScaledVector(right, -dx * s).addScaledVector(fwd, dy * s);
    this.target.x = Math.max(0, Math.min(this.w.sizeM, this.target.x)); this.target.z = Math.max(0, Math.min(this.w.sizeM, this.target.z));
    this.target.y = this.surfAt(this.target.x, this.target.z);
  }
  /** タップした所に一番近い個体（画面上の距離）を選ぶ */
  private pick(cx: number, cy: number) {
    const r = this.canvas.getBoundingClientRect(); const v = new THREE.Vector3();
    let best: { kind: 'ant' | 'org'; id: number; d: number; x: number; y: number } | null = null;
    const test = (kind: 'ant' | 'org', id: number, x: number, y: number, z: number) => {
      v.set(x, z, y).project(this.camera); if (v.z > 1) return;
      const sx = (v.x + 1) / 2 * r.width + r.left, sy = (1 - v.y) / 2 * r.height + r.top; const d = Math.hypot(sx - cx, sy - cy);
      if (d < 34 && (!best || d < best.d)) best = { kind, id, d, x, y };
    };
    const ug = this.mode === 'underground';
    for (const a of this.cur.values()) if (a.inside === ug || ug) test('ant', a.id, a.x, a.inside ? this.nestY + 0.003 : a.y, a.inside ? a.z + this.nestSurf : this.lift(a.x, a.y, a.z));
    if (!ug) for (const o of this.curOrg.values()) test('org', o.id, o.x, o.y, this.lift(o.x, o.y, o.z));
    const b = best as { kind: 'ant' | 'org'; id: number; x: number; y: number } | null;
    if (b) { this.onPick?.({ kind: b.kind, id: b.kind === 'org' ? Number(this.curOrg.get(b.id)?.sp ? b.id : 0) : b.id, x: b.x, y: b.y }); return; }
    // 地面
    const ray = new THREE.Raycaster(); ray.setFromCamera(new THREE.Vector2(((cx - r.left) / r.width) * 2 - 1, -((cy - r.top) / r.height) * 2 + 1), this.camera);
    const hit = ray.intersectObject(this.terrain)[0];
    if (hit) this.onPick?.({ kind: 'ground', x: hit.point.x, y: hit.point.z });
  }
  orgSpecies(id: number): string | undefined { return this.curOrg.get(id)?.sp; }

  resize = () => { const w = this.canvas.clientWidth, h = this.canvas.clientHeight; if (!w || !h) return; this.renderer.setSize(w, h, false); this.camera.aspect = w / h; this.camera.updateProjectionMatrix(); };

  /** 撮影：今の画面を PNG にする */
  snapshot(): Promise<Blob | null> { this.renderer.render(this.scene, this.camera); return new Promise((res) => this.canvas.toBlob((b) => res(b), 'image/png')); }

  dispose() {
    this.disposed = true; cancelAnimationFrame(this.raf); window.removeEventListener('resize', this.resize);
    this.scene.traverse((o) => { const m = o as THREE.Mesh; m.geometry?.dispose?.(); const mt = m.material as THREE.Material | THREE.Material[] | undefined; if (Array.isArray(mt)) mt.forEach((x) => x.dispose()); else mt?.dispose?.(); });
    this.renderer.dispose();
  }
}

function fract(x: number) { return x - Math.floor(x); }
function hash(x: number) { return fract(Math.sin(x * 12.9898 + 78.233) * 43758.5453); }
function autoQuality(): Q { const mem = (navigator as Navigator & { deviceMemory?: number }).deviceMemory ?? 4; const small = Math.min(screen.width, screen.height) < 500; return mem <= 2 ? 'low' : small || mem <= 4 ? 'standard' : 'high'; }
/** 地面の細かい粒（砂粒・小石・土くれ）。近づいた時に地面がのっぺりしないように */
function groundDetail(): THREE.Texture {
  const cv = document.createElement('canvas'); cv.width = cv.height = 256; const g = cv.getContext('2d')!;
  g.fillStyle = '#c8c8c8'; g.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 2600; i++) { const v = 150 + hash(i * 1.3) * 105; g.fillStyle = `rgb(${v},${v * 0.97},${v * 0.92})`; const r = 0.6 + hash(i * 2.7) * (hash(i * 5.1) > 0.97 ? 7 : 2.2); g.beginPath(); g.arc(hash(i * 3.3) * 256, hash(i * 4.9) * 256, r, 0, 6.3); g.fill(); }
  for (let i = 0; i < 140; i++) { g.fillStyle = `rgba(60,45,30,${0.15 + hash(i * 7.7) * 0.25})`; g.beginPath(); g.ellipse(hash(i * 8.1) * 256, hash(i * 9.3) * 256, 2 + hash(i) * 6, 1 + hash(i * 2) * 3, hash(i * 3) * 3, 0, 6.3); g.fill(); }
  const t = new THREE.CanvasTexture(cv); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; return t;
}
function soilTexture(): THREE.Texture {
  const cv = document.createElement('canvas'); cv.width = 128; cv.height = 256; const g = cv.getContext('2d')!;
  const grd = g.createLinearGradient(0, 0, 0, 256); grd.addColorStop(0, '#8d6c45'); grd.addColorStop(0.06, '#a8845a'); grd.addColorStop(0.2, '#c2a074'); grd.addColorStop(0.6, '#cfb085'); grd.addColorStop(1, '#d8bd94'); g.fillStyle = grd; g.fillRect(0, 0, 128, 256);
  for (let i = 0; i < 900; i++) { g.fillStyle = hash(i * 17) > 0.5 ? `rgba(${110 + hash(i) * 60},${80 + hash(i * 2) * 40},${50 + hash(i * 3) * 20},0.35)` : `rgba(240,225,195,${0.2 + hash(i * 19) * 0.25})`; g.fillRect(hash(i * 5) * 128, hash(i * 7) * 256, 1 + hash(i * 11) * 2, 1 + hash(i * 13) * 2); }
  for (let i = 0; i < 12; i++) { g.strokeStyle = 'rgba(110,80,50,0.55)'; g.lineWidth = 1; g.beginPath(); let x = hash(i * 17) * 128, y = hash(i * 19) * 60; g.moveTo(x, y); for (let k = 0; k < 6; k++) { x += (hash(i * 23 + k) - 0.5) * 20; y += hash(i * 29 + k) * 18; g.lineTo(x, y); } g.stroke(); }
  const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; return t;
}
