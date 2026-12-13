/**
 * セーブ（端末内の IndexedDB）。手動セーブはなく、自動保存のみ。
 * - 1つのスロットにつき、最新と1つ前の2世代を保存する（破損時は1つ前から復元）
 * - 中身は gzip で圧縮した JSON。チェックサムで破損を検出する
 * - データの版が古ければ移行（migrate）してから読み込む
 * クラウド保存・ログインはない（仕様）。
 */
import Dexie, { type Table } from 'dexie';
import type { GameState } from '../sim/state';
import { SAVE_VERSION } from '../sim/state';

export interface SlotRow {
  id: string; name: string; savedReal: number; createdReal: number;
  species: string; speciesJa: string; mode: string; start: string; minute: number; startDoy: number;
  population: number; alive: boolean; seedText: string; mapSize: string; climate: string; version: number;
}
export interface SnapshotRow { key?: number; slotId: string; savedReal: number; checksum: string; version: number; size: number; data: Uint8Array; }
export interface SettingRow { key: string; value: unknown }

class AntDB extends Dexie {
  slots!: Table<SlotRow, string>;
  snapshots!: Table<SnapshotRow, number>;
  settings!: Table<SettingRow, string>;
  constructor() {
    super('ant-world');
    this.version(1).stores({ slots: 'id, savedReal', snapshots: '++key, slotId, savedReal', settings: 'key' });
  }
}

let _db: AntDB | null = null;
export function db(): AntDB { return (_db ??= new AntDB()); }

/** FNV-1a（32bit）を2本並べた64bitのチェックサム（破損検出用。暗号用途ではない） */
export function checksum(s: string): string {
  let h1 = 0x811c9dc5, h2 = 0x01000193 ^ s.length;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193);
    h2 = Math.imul(h2 ^ c ^ (i & 0xff), 0x5bd1e995);
  }
  return (h1 >>> 0).toString(16).padStart(8, '0') + (h2 >>> 0).toString(16).padStart(8, '0');
}

async function streamBytes(stream: ReadableStream<Uint8Array>): Promise<Uint8Array> {
  const buf = await new Response(stream).arrayBuffer();
  return new Uint8Array(buf);
}
export async function gzip(text: string): Promise<Uint8Array> {
  if (typeof CompressionStream === 'undefined') return new TextEncoder().encode(text);
  return streamBytes(new Blob([text]).stream().pipeThrough(new CompressionStream('gzip')));
}
export async function gunzip(bytes: Uint8Array): Promise<string> {
  // gzip の先頭は 1f 8b。圧縮に対応していない環境で保存したものはそのまま文字列
  if (bytes[0] !== 0x1f || bytes[1] !== 0x8b) return new TextDecoder().decode(bytes);
  const out = await streamBytes(new Blob([bytes as BlobPart]).stream().pipeThrough(new DecompressionStream('gzip')));
  return new TextDecoder().decode(out);
}

/** 保存データの版を最新へ移す（版を上げたら、ここに変換を足す） */
export function migrate(raw: Record<string, unknown>): GameState {
  let v = Number(raw.version ?? 0);
  if (!Number.isFinite(v) || v < 1) throw new Error('保存データの形式が分かりません');
  // 例：if (v === 1) { raw.newField = 既定値; v = 2; }
  if (v > SAVE_VERSION) throw new Error(`新しい版（${v}）で保存されたデータです。アプリを更新してください`);
  raw.version = v = SAVE_VERSION;
  return raw as unknown as GameState;
}

export function slotRowOf(s: GameState, speciesJa: string, population: number, alive: boolean, species: string): SlotRow {
  return { id: s.slotId, name: s.slotName, savedReal: s.savedReal, createdReal: s.createdReal, species, speciesJa, mode: s.mode, start: s.start, minute: s.minute, startDoy: s.startDoy, population, alive, seedText: s.seedText, mapSize: s.mapSize, climate: s.climate, version: s.version };
}

/** 保存（自動保存から呼ぶ）。新しい世代を書いてから、3世代目以降を消す */
export async function saveState(s: GameState, row: SlotRow): Promise<{ bytes: number }> {
  s.savedReal = Date.now(); row.savedReal = s.savedReal;
  const json = JSON.stringify(s);
  const sum = checksum(json);
  const data = await gzip(json);
  const d = db();
  await d.transaction('rw', d.slots, d.snapshots, async () => {
    await d.snapshots.add({ slotId: s.slotId, savedReal: s.savedReal, checksum: sum, version: s.version, size: json.length, data });
    await d.slots.put(row);
    const all = await d.snapshots.where('slotId').equals(s.slotId).sortBy('savedReal');
    const old = all.slice(0, Math.max(0, all.length - 2));
    if (old.length) await d.snapshots.bulkDelete(old.map((o) => o.key!));
  });
  return { bytes: data.length };
}

export interface LoadResult { state: GameState; restoredFromBackup: boolean; problem?: string }

/** 読み込み。最新が壊れていたら1つ前の世代から復元する */
export async function loadState(slotId: string): Promise<LoadResult> {
  const all = (await db().snapshots.where('slotId').equals(slotId).sortBy('savedReal')).reverse();
  if (!all.length) throw new Error('保存データがありません');
  let problem: string | undefined;
  for (let i = 0; i < all.length; i++) {
    try {
      const json = await gunzip(all[i].data);
      if (checksum(json) !== all[i].checksum) throw new Error('チェックサムが一致しません（データが壊れています）');
      const state = migrate(JSON.parse(json));
      const row = await db().slots.get(slotId);
      if (row?.name) state.slotName = row.name; // タイトル画面で付けた名前を優先
      return { state, restoredFromBackup: i > 0, problem };
    } catch (e) {
      problem = (problem ? problem + ' / ' : '') + `${i === 0 ? '最新' : '1つ前'}の保存：${(e as Error).message}`;
    }
  }
  throw new Error(`読み込めませんでした（${problem}）`);
}

export async function listSlots(): Promise<SlotRow[]> { return (await db().slots.toArray()).sort((a, b) => b.savedReal - a.savedReal); }

export async function deleteSlot(slotId: string) {
  const d = db();
  await d.transaction('rw', d.slots, d.snapshots, async () => { await d.snapshots.where('slotId').equals(slotId).delete(); await d.slots.delete(slotId); });
}
export async function renameSlot(slotId: string, name: string) { await db().slots.update(slotId, { name }); }

/** 既存のスロットを複製する（新しいID・最新の保存だけ） */
export async function duplicateSlot(slotId: string, newId: string, newName: string) {
  const { state } = await loadState(slotId);
  const row = await db().slots.get(slotId);
  state.slotId = newId; state.slotName = newName; state.createdReal = Date.now();
  await saveState(state, { ...(row as SlotRow), id: newId, name: newName, createdReal: state.createdReal });
}

// ─── バックアップファイル（端末に書き出し・読み込み） ───
export const BACKUP_MAGIC = 'ANT-WORLD-BACKUP';
export interface BackupFile { magic: string; app: string; exportedAt: number; checksum: string; state: string }

export async function exportBackup(slotId: string): Promise<{ blob: Blob; filename: string }> {
  const { state } = await loadState(slotId);
  const json = JSON.stringify(state);
  const file: BackupFile = { magic: BACKUP_MAGIC, app: __APP_VERSION__, exportedAt: Date.now(), checksum: checksum(json), state: json };
  const bytes = await gzip(JSON.stringify(file));
  const d = new Date();
  const stamp = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}-${String(d.getHours()).padStart(2, '0')}${String(d.getMinutes()).padStart(2, '0')}`;
  const safe = state.slotName.replace(/[\\/:*?"<>|]/g, '_').slice(0, 30);
  return { blob: new Blob([bytes as BlobPart], { type: 'application/gzip' }), filename: `antworld-${safe}-${stamp}.antworld` };
}

/** バックアップを読み込み、新しいスロットとして保存する（元のスロットは上書きしない） */
export async function importBackup(bytes: Uint8Array, newId: string): Promise<GameState> {
  const text = await gunzip(bytes);
  let file: BackupFile;
  try { file = JSON.parse(text); } catch { throw new Error('バックアップファイルとして読めません'); }
  if (file.magic !== BACKUP_MAGIC) throw new Error('蟻界のバックアップファイルではありません');
  if (checksum(file.state) !== file.checksum) throw new Error('バックアップファイルが壊れています（チェックサム不一致）');
  const state = migrate(JSON.parse(file.state));
  state.slotId = newId;
  state.slotName = state.slotName + '（復元）';
  return state;
}

export async function getSetting<T>(key: string, def: T): Promise<T> { const r = await db().settings.get(key); return (r?.value as T) ?? def; }
export async function setSetting(key: string, value: unknown) { await db().settings.put({ key, value }); }

/** 保存領域の使用量（対応ブラウザのみ） */
export async function storageEstimate(): Promise<{ usage: number; quota: number } | null> {
  if (typeof navigator === 'undefined' || !navigator.storage?.estimate) return null;
  const e = await navigator.storage.estimate();
  return { usage: e.usage ?? 0, quota: e.quota ?? 0 };
}
/** 端末に保存を残してもらう（消されにくくする）要求 */
export async function requestPersist(): Promise<boolean> {
  if (typeof navigator === 'undefined' || !navigator.storage?.persist) return false;
  try { return await navigator.storage.persist(); } catch { return false; }
}
