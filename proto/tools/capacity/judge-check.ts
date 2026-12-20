// 容量確認の判定（judge.ts）が、期待と違う記憶域を見逃さないことの試験。1項目ずつ変えて、違いを出すことを見る。
// 実行: node --experimental-strip-types --no-warnings tools/capacity/judge-check.ts
import { KEYS, encodeDive, encodeWorld, seal, type DiveSnapshot } from "../../src/save-format.ts";
import type { World } from "../../src/types.ts";
import { AT, deepDive, floorsOf, legacyOf, worldOf } from "./fixture.ts";
import { LEGACY_KEYS, differs, legacyChanged, printOf, type Expect } from "./judge.ts";

const DEPTH = 4;
let pass = 0; const fails: string[] = [];
const ok = (name: string, cond: boolean, extra = "") => { if (cond) pass++; else fails.push(name); console.log(`${cond ? "✅" : "❌"} ${name}${!cond && extra ? "  " + extra : ""}`); };
const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x));

const w0 = worldOf(1000, "判定の者", 3), s0 = deepDive(w0, DEPTH);
s0.wanderTurns = 1;
const print = printOf(floorsOf(s0, DEPTH)), id = `${w0.current!.name}/${w0.generation}`;
type Store = Record<string, string>;
const get = (st: Store) => (k: string) => st[k] ?? null;
const build = (w: World, dive: DiveSnapshot | null, portal: DiveSnapshot | null): Store => ({ [KEYS.world]: encodeWorld(w), ...(dive ? { [KEYS.dive]: encodeDive("dive", dive) } : {}), ...(portal ? { [KEYS.portal]: encodeDive("portal", portal) } : {}) });
const rec = { depth: DEPTH, x: AT.x, y: AT.y, floors: DEPTH, print, turns: 1 };

// ---------- 潜行がある・扉が無い（ア・ウの形） ----------
const eDive: Expect = { dive: rec, portal: null, world: { id, dives: 1, portal: null } };
ok("潜行の形: そのままなら違い無し", differs(get(build(w0, s0, null)), eDive, DEPTH).length === 0, differs(get(build(w0, s0, null)), eDive, DEPTH).join("／"));
const caseW = (name: string, f: (w: World) => void, re: RegExp) => { const w = clone(w0); f(w); const d = differs(get(build(w, s0, null)), eDive, DEPTH); ok(`世界: ${name}`, d.some((x) => re.test(x)), d.join("／") || "違い無し"); };
caseW("潜行回数を 1 から 2 にすると違いを出す", (w) => { w.diveCount = 2; }, /潜行回数/);
caseW("名前を変えると違いを出す", (w) => { w.current!.name = "別の者"; }, /識別/);
caseW("世代を変えると違いを出す", (w) => { w.generation += 1; }, /識別/);
caseW("扉の印が付くと違いを出す", (w) => { w.town.returnPortal = { depth: DEPTH }; }, /扉の印/);
const caseS = (name: string, f: (s: DiveSnapshot) => void, re: RegExp) => { const s = clone(s0); f(s); const d = differs(get(build(w0, s, null)), eDive, DEPTH); ok(`潜行: ${name}`, d.some((x) => re.test(x)), d.join("／") || "違い無し"); };
caseS("深度が違うと違いを出す", (s) => { s.depth = DEPTH - 1; }, /深度/);
caseS("位置が1マス違うと違いを出す", (s) => { s.player.y += 1; }, /位置/);
caseS("訪れた階が1つ欠けると違いを出す", (s) => { s.cache.splice(1, 1); }, /訪れた階/);
caseS("ほかの階の地形が1マス違うと違いを出す", (s) => { const f = s.cache[0][1]; f.tiles[0] = f.tiles[0] === 1 ? 0 : 1; }, /指紋/);
caseS("ほかの階の敵が1体減ると違いを出す", (s) => { s.cache[1][1].monsters.pop(); }, /指紋/);
caseS("手番が進んでいないと違いを出す", (s) => { s.wanderTurns = 0; }, /手番/);
caseS("階に主が居ると違いを出す", (s) => { const src = s.cache.flatMap(([, f]) => f.monsters)[0]; s.floor.monsters.push({ ...src, boss: "area" }); }, /主が居る/);
{ const st = build(w0, s0, null); delete st[KEYS.dive]; ok("潜行: 記録が無いと違いを出す", differs(get(st), eDive, DEPTH).some((x) => /潜行の記録が無い/.test(x))); }
{ const st = build(w0, s0, s0); ok("扉: 無いはずの記録があると違いを出す", differs(get(st), eDive, DEPTH).some((x) => /扉の記録がある/.test(x))); }
{ const st = build(w0, s0, null); st[KEYS.dive] = st[KEYS.dive].replace("sekitsui-save 10 dive", "sekitsui-save 10 dove"); ok("潜行: 解けない記録は違いを出す", differs(get(st), eDive, DEPTH).some((x) => /解けない/.test(x))); }
{ const st = build(w0, s0, null); st[KEYS.world] = seal("world", st[KEYS.world].slice(st[KEYS.world].indexOf("{")), 11); ok("世界: 読めない世界は違いを出す", differs(get(st), eDive, DEPTH).some((x) => /世界が読めない/.test(x))); }

// ---------- 扉がある・潜行が無い（イの形） ----------
const wB = clone(w0); wB.town.returnPortal = { depth: DEPTH };
const sB = clone(s0); sB.player = { x: AT.x + 2, y: AT.y };
const eDoor: Expect = { dive: null, portal: { depth: DEPTH, x: AT.x + 2, y: AT.y, floors: DEPTH, print }, world: { id, dives: 1, portal: DEPTH } };
ok("扉の形: そのままなら違い無し", differs(get(build(wB, null, sB)), eDoor, DEPTH).length === 0, differs(get(build(wB, null, sB)), eDoor, DEPTH).join("／"));
ok("扉の形: 扉の記録が無いと違いを出す", differs(get(build(wB, null, null)), eDoor, DEPTH).some((x) => /扉の記録が無い/.test(x)));
ok("扉の形: 世界の印が無いと違いを出す", differs(get(build(w0, null, sB)), eDoor, DEPTH).some((x) => /扉の印/.test(x)));
ok("扉の形: 潜行が残っていると違いを出す", differs(get(build(wB, s0, sB)), eDoor, DEPTH).some((x) => /潜行の記録がある/.test(x)));
ok("操作の前の記憶域（潜行の形）は、扉の形の期待と違う", differs(get(build(w0, s0, null)), eDoor, DEPTH).length > 0);

// ---------- 旧キー ----------
const legacy = legacyOf("中");
ok("旧キー: そのままなら変化無し", legacyChanged(get(legacy), legacy).length === 0);
for (const k of LEGACY_KEYS.filter((x) => x in legacy)) {
  ok(`旧キー: ${k} が1文字変わると気づく`, legacyChanged(get({ ...legacy, [k]: legacy[k].slice(0, -1) + "x" }), legacy).join() === k);
  const gone = { ...legacy }; delete gone[k]; ok(`旧キー: ${k} が消えると気づく`, legacyChanged(get(gone), legacy).join() === k);
}
ok("旧キー: 無かったキーが増えると気づく", legacyChanged(get({ ...legacy, "sekitsui.portal.v0": "x" }), legacy).join() === "sekitsui.portal.v0");

console.log(`\n=== judge-check：${pass}/${pass + fails.length} pass ===`);
process.exit(fails.length ? 1 : 0);
