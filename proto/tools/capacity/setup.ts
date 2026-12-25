// 確認用の記録の支度（設計書 docs/stage-1-foundation-design.md §11.7 の 2・3）。確認のページと、歩く操作を繰り返す道具が使う。
//   触ってよいキーは、下の NAMES の名前だけ（名前の完全な一致）。clear() も、名前の先頭での一致も使わない。
import { KEYS, encodeDive, encodeWorld } from "../../src/save-format.ts";
import { deepDive, filler, floorsOf, legacyOf, worldOf, type LegacySize } from "./fixture.ts";
import { LEGACY_KEYS, printOf, type Copy } from "./judge.ts";

export const DEPTH = 50, SEED = 1000, NAME = "容量の者", GENERATION = 100, DIVES = 1;
export const PAD = "capacity.pad";
/** 試験用の読み出し口を開け、音を切る。 */
export const SETTINGS: Record<string, string> = { "sekitsui.dbg": "1", "sekitsui.bgm": "0", "sekitsui.muted": "1" };
/** 確認のページが置く・消すキーの名前の全部（§11.7 の 2 の表）。 */
export const NAMES: readonly string[] = [PAD, ...Object.keys(SETTINGS), ...LEGACY_KEYS, KEYS.world, KEYS.worldBak, KEYS.dive, KEYS.portal];

/** 表に無い名前のキーがあって、支度を止めた（項目の結果ではなく、回の中断）。 */
export class Foreign extends Error {}

const LS = globalThis.localStorage; // Node から名前の表だけを読むときは undefined
export const keysNow = () => Array.from({ length: LS.length }, (_, i) => LS.key(i)!);
/** 記憶域の全部のキーと値。 */
export const copyNow = (): Copy => keysNow().map((k) => [k, LS.getItem(k) ?? ""]);

/** 出発点の材料（世界・退避・深度50まで全階を訪れた潜行）。 */
export function material() {
  const w = worldOf(SEED, NAME, GENERATION), snap = deepDive(w, DEPTH);
  if (w.diveCount !== DIVES) throw new Error("材料の潜行回数が想定と違う");
  const start: Record<string, string> = { [KEYS.world]: encodeWorld(w), [KEYS.worldBak]: filler(encodeWorld(w).length, "退避の目印"), [KEYS.dive]: encodeDive("dive", snap) };
  return { start, print: printOf(floorsOf(snap, DEPTH)), id: `${w.current?.name}/${w.generation}` };
}

/** 確認用の記録を消す。表に無い名前のキーが1つでもあれば、何も消さずに止まる。 */
export function clean() {
  const unknown = keysNow().filter((k) => !NAMES.includes(k));
  if (unknown.length) throw new Foreign(`表に無い名前のキーがあります（${unknown.slice(0, 3).join("、")}${unknown.length > 3 ? ` ほか${unknown.length - 3}件` : ""}）。何も消さずに止めました。`);
  for (const k of NAMES) LS.removeItem(k);
}
/** 確認用の記録を消して、設定・旧キー・出発点を入れる。入らなければ理由を返す（書き込みを拒まれた）。 */
export function setup(size: LegacySize, start: Record<string, string>): string | null {
  clean();
  try { for (const [k, v] of Object.entries(SETTINGS)) LS.setItem(k, v); } catch { return "設定の値が入らない"; }
  try { for (const [k, v] of Object.entries(legacyOf(size))) LS.setItem(k, v); } catch { return "旧キーが入らない"; }
  try { for (const [k, v] of Object.entries(start)) LS.setItem(k, v); } catch { return "出発点の記録が入らない"; }
  return null;
}
/** 詰め物で埋める。入った文字数を返す。 */
export function padFull(): number {
  let size = 0;
  for (let chunk = 1 << 23; chunk >= 1; chunk >>= 1) { try { LS.setItem(PAD, filler(size + chunk, "詰め物")); size += chunk; } catch { /* 入らない大きさ */ } }
  if (size === 0) LS.removeItem(PAD);
  return size;
}
