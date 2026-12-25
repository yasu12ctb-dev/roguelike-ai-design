// 容量確認の判定（設計書 §11.2 の 3 と 5）。記憶域の中身を、操作の前に決めた期待と比べる。画面に触れないので Node でも試験できる。
import { KEYS, checksum, decodeDive, openWorld } from "../../src/save-format.ts";
import { floorsOf } from "./fixture.ts";

/** 潜行か扉の記録に期待すること。turns は手番の数（normal では1手ごとに進む wanderTurns。出発点は 0）。 */
export type Rec = { depth: number; x: number; y: number; floors: number; print: string; turns?: number } | null;
/** id は世界の識別（名前/世代）、dives は乱数の種になる潜行回数、portal は世界が持つ扉の印の深度。 */
export type Expect = { dive: Rec; portal: Rec; world: { id: string; dives: number; portal: number | null } };
export type Get = (key: string) => string | null;

export const printOf = (s: string): string => checksum(0, "dive", s);

/** 記憶域のいまの値が期待と違う点。空なら期待どおり。 */
export function differs(get: Get, e: Expect, depth: number): string[] {
  const out: string[] = [];
  const o = openWorld(get(KEYS.world) ?? "");
  if (o.state !== "ok") out.push(`世界が読めない（${o.state}）`);
  else {
    const id = `${o.world.current?.name}/${o.world.generation}`, mark = o.world.town.returnPortal?.depth ?? null, dives = o.world.diveCount ?? 0;
    if (id !== e.world.id) out.push(`世界の識別 ${id}`);
    if (dives !== e.world.dives) out.push(`世界の潜行回数 ${dives}（期待 ${e.world.dives}）`);
    if (mark !== e.world.portal) out.push(`世界の扉の印 ${mark}（期待 ${e.world.portal}）`);
  }
  for (const kind of ["dive", "portal"] as const) {
    const want = e[kind], raw = get(KEYS[kind]), label = kind === "dive" ? "潜行" : "扉";
    if (!want) { if (raw !== null) out.push(`${label}の記録がある（期待は無し）`); continue; }
    if (raw === null) { out.push(`${label}の記録が無い`); continue; }
    const s = decodeDive(kind, raw);
    if (!s) { out.push(`${label}の記録が解けない`); continue; }
    if (s.depth !== want.depth) out.push(`${label}の深度 ${s.depth}`);
    if (s.player.x !== want.x || s.player.y !== want.y) out.push(`${label}の位置 ${s.player.x},${s.player.y}（期待 ${want.x},${want.y}）`);
    if (s.cache.length !== want.floors) out.push(`${label}の訪れた階 ${s.cache.length}`);
    if (printOf(floorsOf(s, depth)) !== want.print) out.push(`${label}の、現在の階を除く階の指紋が違う`);
    if (want.turns !== undefined && s.wanderTurns !== want.turns) out.push(`${label}の手番 ${s.wanderTurns}（期待 ${want.turns}）`);
    if (s.floor.monsters.some((m) => m.boss === "area")) out.push(`${label}の階に主が居る`);
  }
  return out;
}

export const LEGACY_KEYS = ["sekitsui.world.v0", "sekitsui.world.v0.bak", "sekitsui.dive.v0", "sekitsui.portal.v0"];
/** 旧キー4つのうち、入れたときの値と違うもの（消えた・増えたも含む）。 */
export const legacyChanged = (get: Get, kv: Record<string, string>): string[] => LEGACY_KEYS.filter((k) => (get(k) ?? null) !== (kv[k] ?? null));

/** 記憶域の全部のキーと値の写し。名前と値の組の並び（キーの名前が何であっても、そのまま持てる形）。 */
export type Copy = [string, string][];
/** 閉じる前の写しと、いまの記憶域の違い（設計書 §11.7 の P2）。1文字でも違えば出す。空なら全部同じ。 */
export function copyDiff(copy: Copy, now: Copy): string[] {
  const was = new Map(copy), is = new Map(now), out: string[] = [];
  for (const [k, v] of was) { if (!is.has(k)) out.push(`${k}（無くなった）`); else if (is.get(k) !== v) out.push(`${k}（値が違う）`); }
  for (const k of is.keys()) if (!was.has(k)) out.push(`${k}（増えた）`);
  if (!out.length && (copy.length !== was.size || now.length !== is.size)) out.push("同じ名前のキーが2つある");
  return out;
}
