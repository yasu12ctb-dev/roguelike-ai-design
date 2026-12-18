// 保存の形式（段階1・1a）。正本＝docs/stage-1-foundation-design.md §2〜§6。
//   DOM に触らない純粋な層＝Node で検査できる（tools/save-format-check.ts）。web・CLI・道具はここだけを通して保存データを作り、読む。
//   ★ここに無い保存の弱点（世界と盤面が別々に書かれる・2つの画面で後勝ち、ほか §8.1）は 1a では変えない。
import type { Floor, Pos } from "./dungeon.ts";
import type { World } from "./types.ts";
import { DIFFICULTY } from "./difficulty.ts";
import { migrateWorld, SAVE_VERSION } from "./world.ts";

// ---------- 版とキー（I1・I3） ----------
/** キーの世代。World の版（SAVE_VERSION）と1対1。互換なしに形を変える配信は、この2つを必ず同時に上げる＝同じキーに別の版を書かない。 */
export const SAVE_GEN = "v1";
/** 自分の世代のキー。書く・消す・中身を読むのはこの4つだけ。 */
export const KEYS = {
  world: `sekitsui.world.${SAVE_GEN}`,
  worldBak: `sekitsui.world.${SAVE_GEN}.bak`,
  dive: `sekitsui.dive.${SAVE_GEN}`,
  portal: `sekitsui.portal.${SAVE_GEN}`,
} as const;
export type SaveKey = (typeof KEYS)[keyof typeof KEYS];
/** 旧形式の世界のキー。見るのは「有るか無いか」だけ（書かない・消さない・中身を解釈しない）。 */
export const LEGACY_WORLD_KEY = "sekitsui.world.v0";

// ---------- 見出しと検査値（§2） ----------
export type RecordKind = "world" | "dive" | "portal";
const MAGIC = "sekitsui-save";
const HEAD = /^sekitsui-save (0|[1-9]\d{0,8}) (world|dive|portal) ([0-9a-f]{16}) /;

/** 版・種類・本文を並べた文字列の検査値（16進16桁）。暗号ではなく、書き換わりに気づくためのもの。
 *  出所や中身の正しさは保証しない（§2「検査値が保証すること・しないこと」）。 */
export function checksum(version: number, kind: RecordKind, json: string): string {
  let a = 0xdeadbeef, b = 0x41c6ce57;
  for (const part of [`${version} ${kind} `, json]) {
    for (let i = 0; i < part.length; i++) {
      const c = part.charCodeAt(i);
      a = Math.imul(a ^ c, 2654435761);
      b = Math.imul(b ^ c, 1597334677);
    }
  }
  const x = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  const y = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(x ^ (x >>> 13), 3266489909);
  return (x >>> 0).toString(16).padStart(8, "0") + (y >>> 0).toString(16).padStart(8, "0");
}

/** 本文に見出しを付けて1つの記録にする。 */
export function seal(kind: RecordKind, json: string, version: number = SAVE_VERSION): string {
  return `${MAGIC} ${version} ${kind} ${checksum(version, kind, json)} ${json}`;
}

export type Unsealed =
  | { state: "ok"; version: number; json: string }
  | { state: "newer" }
  | { state: "unreadable" };
/** 見出しと検査値を確かめて本文を取り出す。未来の版は検査値を見る前に「新しい」と返す（§6 の 3-3）。 */
export function unseal(raw: string, kind: RecordKind): Unsealed {
  const m = HEAD.exec(raw);
  if (!m || m[2] !== kind) return { state: "unreadable" };
  const version = Number(m[1]);
  if (version > SAVE_VERSION) return { state: "newer" };
  if (version < SAVE_VERSION) return { state: "unreadable" };
  const json = raw.slice(m[0].length);
  if (checksum(version, kind, json) !== m[3]) return { state: "unreadable" };
  return { state: "ok", version, json };
}

// ---------- 世界（I2・I8） ----------
const isObject = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);

/** 補ったあとの世界が、そのまま遊べない形になっていないか（補完が直さないと分かっている3項目だけ。§6 の 3-7）。
 *  全項目を調べる方式にはしない＝守る範囲の線引きは §2。 */
function playable(w: World): boolean {
  if (typeof w.difficulty !== "string" || !Object.hasOwn(DIFFICULTY, w.difficulty)) return false; // 継承の名前（toString 等）も落とす
  for (const f of w.fossils as unknown[]) {
    if (!isObject(f) || !isObject(f.origin) || typeof f.origin.name !== "string") return false;
  }
  return w.current === null || isObject(w.current);
}

export const encodeWorld = (world: World): string => seal("world", JSON.stringify(world));

export type OpenedWorld = { state: "ok"; world: World } | { state: "newer" } | { state: "unreadable" };
/** 世界の記録を開く。起動も取り込みも CLI も必ずここを通す。例外は外へ出さない。 */
export function openWorld(raw: string): OpenedWorld {
  try {
    const u = unseal(raw, "world");
    if (u.state !== "ok") return u;
    const body: unknown = JSON.parse(u.json);
    // ★補完の前に見る：migrateWorld は最後に version を現行の値で上書きするので、後で見ても必ず一致してしまう。
    if (!isObject(body) || body.version !== u.version) return { state: "unreadable" };
    const world = migrateWorld(body as unknown as World);
    return playable(world) ? { state: "ok", world } : { state: "unreadable" };
  } catch {
    return { state: "unreadable" };
  }
}

// ---------- 階の詰め替え（I6・I7） ----------
type PackedFloor = Omit<Floor, "tiles" | "explored"> & { tiles: string; explored: string };

/** 階を詰める。tiles は数字を並べた文字列、explored は 0/1 を並べた文字列。戻せない値があれば例外（黙って別の値にしない）。 */
export function packFloor(f: Floor): PackedFloor {
  const size = f.w * f.h;
  if (f.tiles.length !== size || f.explored.length !== size) throw new Error("packFloor: 寸法と配列の長さが違う");
  let tiles = "", explored = "";
  for (let i = 0; i < size; i++) {
    const t: number = f.tiles[i], e: unknown = f.explored[i];
    if (!Number.isInteger(t) || t < 0 || t > 9) throw new Error(`packFloor: 1桁で書けないタイル ${t}`);
    if (typeof e !== "boolean") throw new Error("packFloor: explored が真偽値でない");
    tiles += t; explored += e ? "1" : "0";
  }
  return { ...f, tiles, explored };
}

export function unpackFloor(p: PackedFloor): Floor {
  const size = p.w * p.h;
  if (typeof p.tiles !== "string" || typeof p.explored !== "string" || p.tiles.length !== size || p.explored.length !== size
    || !/^\d*$/.test(p.tiles) || !/^[01]*$/.test(p.explored)) throw new Error("unpackFloor: 階の形が違う");
  return {
    ...p,
    tiles: Array.from(p.tiles, Number) as Floor["tiles"],
    explored: Array.from(p.explored, (c) => c === "1"),
  };
}

// ---------- 潜行と帰還の扉の記録（I5） ----------
export interface DiveSnapshot {
  depth: number; hp: number; inAbyss: boolean; player: Pos; floor: Floor; cache: [number, Floor][];
  pursuerCount: number; turnsSinceFloor: number; setPieceCooldown?: number; quietDescents?: number; wanderTurns?: number; wanderCount?: number;
  dryFloors?: number; // 最後に武具が出てから初めて入った階の数（空振りの救済）。無い記録は 0 として読む
}

export function encodeDive(kind: "dive" | "portal", snap: DiveSnapshot): string {
  return seal(kind, JSON.stringify({ ...snap, floor: packFloor(snap.floor), cache: snap.cache.map(([d, f]) => [d, packFloor(f)]) }));
}

/** 潜行か扉の記録を解く。合わなければ null（＝無いものとして扱う）。例外は外へ出さない。 */
export function decodeDive(kind: "dive" | "portal", raw: string): DiveSnapshot | null {
  try {
    const u = unseal(raw, kind);
    if (u.state !== "ok") return null;
    const s = JSON.parse(u.json);
    if (!(s && s.floor && s.player && typeof s.hp === "number" && Array.isArray(s.cache))) return null;
    return { ...s, floor: unpackFloor(s.floor), cache: s.cache.map(([d, f]: [number, PackedFloor]) => [d, unpackFloor(f)]) };
  } catch {
    return null;
  }
}

// ---------- 記憶域の窓口（I1・I3・I4） ----------
export interface StorageLike { getItem(k: string): string | null; setItem(k: string, v: string): void; removeItem(k: string): void; }
export interface SaveStore { get(k: SaveKey): string | null; set(k: SaveKey, v: string): void; remove(k: SaveKey): void; block(): void; }

/** 記憶域への唯一の出入口。自分の世代の4つのキー以外は例外。block() の後は書かない・消さない（戻す手段は無い）。 */
export function makeStore(storage: StorageLike): SaveStore {
  const own = new Set<string>(Object.values(KEYS));
  const check = (k: string) => { if (!own.has(k)) throw new Error(`自分の世代でないキー: ${k}`); };
  let blocked = false;
  return {
    get: (k) => { check(k); return storage.getItem(k); },
    set: (k, v) => { check(k); if (!blocked) storage.setItem(k, v); },
    remove: (k) => { check(k); if (!blocked) storage.removeItem(k); },
    block: () => { blocked = true; },
  };
}

// ---------- 起動の判定（§4・§6） ----------
export type BootResult =
  | { state: "none" }                       // 世界が無い＝新しい世界で始める
  | { state: "ok"; world: World }           // 続きから
  | { state: "recovered" }                  // 読めないので退避した＝新しい世界で始める
  | { state: "halt-newer" }                 // 新しい版の世界＝保存を止めた
  | { state: "halt-backup"; raw: string };  // 読めず、退避もできない＝保存を止めた

/** 世界を読む。ゲームを始めてはいけない2つの場合は、返す前に窓口を止める。 */
export function bootWorld(store: SaveStore): BootResult {
  const raw = store.get(KEYS.world); // ここの例外は捕まえない（現行どおり＝起動しない）
  if (raw === null) return { state: "none" };
  const opened = openWorld(raw);
  if (opened.state === "ok") return opened;
  if (opened.state === "newer") { store.block(); return { state: "halt-newer" }; }
  try { store.set(KEYS.worldBak, raw); } catch { store.block(); return { state: "halt-backup", raw }; }
  return { state: "recovered" };
}
