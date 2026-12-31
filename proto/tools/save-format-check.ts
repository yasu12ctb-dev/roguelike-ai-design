// 保存形式の検査（段階1・1a）。設計書 docs/stage-1-foundation-design.md §1 の I1〜I8 と §11 の表に1対1で対応する。
//   記憶域は偽物（n 回目の書き込みを失敗させられる）。DOM もブラウザも使わない＝npm run check に入る。
//   「壊すと落ちること」の確認は tools/save-format-mutation.ts（CI 外・手動）。
// 実行: node --experimental-strip-types tools/save-format-check.ts
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, mkdirSync, readdirSync, readFileSync, writeFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { isDeepStrictEqual } from "node:util";
import {
  KEYS, LEGACY_WORLD_KEY, SAVE_GEN, bootWorld, checksum, decodeDive, encodeDive, encodeWorld, makeStore, openWorld, packFloor, seal, unpackFloor, unseal,
  type DiveSnapshot, type SaveStore, type StorageLike,
} from "../src/save-format.ts";
import { SAVE_VERSION, advanceArcs, createCharacter, fossilizeCurrent, migrateWorld, newWorld } from "../src/world.ts";
import { genFloor, type Floor } from "../src/dungeon.ts";
import type { World } from "../src/types.ts";

const SRC = join(dirname(fileURLToPath(import.meta.url)), "..", "src");
let CHECKS = 0, worst = 0;
const problems: string[] = [];
let FAILS = 0;
const perTag = new Map<string, number>();
/** 失敗の表示は不変条件ごとに8件まで＝1つの条件の大量の失敗が、ほかの条件の失敗を隠さないように。 */
const ok = (c: boolean, m: string) => {
  CHECKS++; if (c) return;
  FAILS++;
  const tag = m.split(" ")[0], n = (perTag.get(tag) ?? 0) + 1; perTag.set(tag, n);
  if (n <= 8) problems.push(m);
};
const report = () => {
  console.log(`save-format-check: ${CHECKS} checks / ${FAILS} fail（詰め替えの比の最大 ${worst.toFixed(3)}）`);
  for (const p of problems) console.log("  ❌ " + p);
};
process.on("uncaughtException", (e) => { FAILS++; report(); console.log(`  ❌ 検査の途中で例外: ${e.message}`); process.exit(1); });
const throws = (f: () => unknown) => { try { f(); return false; } catch { return true; } };
/** openWorld は例外を外へ出さない約束。破られたら "例外" として数える。 */
const stateOf = (raw: string): string => { try { return openWorld(raw).state; } catch { return "例外"; } };
const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T;

// ---------- 偽の記憶域 ----------
class FakeStorage implements StorageLike {
  m = new Map<string, string>(); writes = 0;
  failSet: (k: string) => boolean = () => false;
  constructor(init: Record<string, string> = {}) { for (const [k, v] of Object.entries(init)) this.m.set(k, v); }
  getItem(k: string) { return this.m.get(k) ?? null; }
  setItem(k: string, v: string) { this.writes++; if (this.failSet(k)) throw new Error("QuotaExceededError"); this.m.set(k, v); }
  removeItem(k: string) { this.writes++; this.m.delete(k); }
  dump() { return JSON.stringify([...this.m.entries()].sort()); }
}

// ---------- 材料 ----------
const DIFFS = [undefined, "easy", "normal", "hard", "death"] as const;
function buildWorld(seed: number, gens = 5): World {
  const w = newWorld(seed);
  const d = DIFFS[seed % DIFFS.length]; if (d) w.difficulty = d;
  for (let g = 1; g <= gens; g++) {
    const anc = w.fossils.filter((f) => f.kind === "character").slice(-1)[0];
    const ch = createCharacter(w, `者${g}`, "wanderer", anc ? { relation: g % 2 ? "pupil" : "blood", ancestorFossilId: anc.id } : { relation: "none" });
    ch.depth = 2 + ((seed + g * 5) % 40); ch.exposure = (seed % 5) * 0.4; ch.level = 3 + g; ch.gold = 10 * g;
    if (g === gens && seed % 2) break; // 生きている当代で終わる世界と、死んだ直後の世界の両方を作る
    fossilizeCurrent(w, (["combat", "exposure", "fall", "mercy"] as const)[g % 4] as never, { choice: (["accept", "guard_relic", "curse_dungeon", "leave_will"] as const)[g % 4] } as never);
    advanceArcs(w);
  }
  return w;
}
const explore = (f: Floor, how: "none" | "all" | "part"): Floor => ({ ...f, explored: f.explored.map((_, i) => how === "all" || (how === "part" && (i * 7) % 11 < 5)) });
const snapOf = (f: Floor, cache: [number, Floor][] = []): DiveSnapshot => ({ depth: f.depth, hp: 9, inAbyss: false, player: { ...f.stairsUp }, floor: f, cache, pursuerCount: 0, turnsSinceFloor: 3, wanderTurns: 1, wanderCount: 0 });

const goodWorld = buildWorld(7);
const good = encodeWorld(goodWorld);
const goodJson = good.slice(good.indexOf("{"));
/** 中身を替えて、正しい検査値を付け直した記録。 */
const resealed = (mut: (w: Record<string, unknown>) => void, version = SAVE_VERSION): string => {
  const w = JSON.parse(goodJson) as Record<string, unknown>; mut(w); return seal("world", JSON.stringify(w), version);
};
const floor7 = genFloor(goodWorld, 7), floor6 = genFloor(goodWorld, 6);
const goodSnap = snapOf(explore(floor7, "part"), [[6, explore(floor6, "all")], [7, explore(floor7, "part")]]);
const goodDive = encodeDive("dive", goodSnap), goodPortal = encodeDive("portal", goodSnap);

/** 次の世代の版：世代と版の組だけを v2 と 11 に替えて src を組み立て直し、実際に動かす（I2④・I3）。 */
async function nextGeneration(): Promise<{ KEYS: Record<string, string>; encodeWorld: (w: World) => string; encodeDive: typeof encodeDive; newWorld: typeof newWorld; createCharacter: typeof createCharacter }> {
  const dir = mkdtempSync(join(tmpdir(), "save-next-gen-"));
  try {
    mkdirSync(join(dir, "src"));
    for (const n of readdirSync(SRC)) if (n.endsWith(".ts")) {
      let t = readFileSync(join(SRC, n), "utf-8");
      if (n === "world.ts") t = t.replace(/export const SAVE_VERSION = 10;/, "export const SAVE_VERSION = 11;");
      if (n === "save-format.ts") t = t.replace(/export const SAVE_GEN = "v1";/, 'export const SAVE_GEN = "v2";');
      writeFileSync(join(dir, "src", n), t);
    }
    writeFileSync(join(dir, "package.json"), '{"type":"module"}');
    const f = await import(pathToFileURL(join(dir, "src", "save-format.ts")).href);
    const w = await import(pathToFileURL(join(dir, "src", "world.ts")).href);
    return { KEYS: f.KEYS, encodeWorld: f.encodeWorld, encodeDive: f.encodeDive, newWorld: w.newWorld, createCharacter: w.createCharacter };
  } finally { rmSync(dir, { recursive: true, force: true }); }
}
const next = await nextGeneration();
const nextWorld = next.newWorld(7); nextWorld.difficulty = "normal"; next.createCharacter(nextWorld, "次の版の者", "wanderer", { relation: "none" });
const nextRaw = next.encodeWorld(nextWorld);

// ---------- I2：世界の採用 ----------
for (let seed = 1; seed <= 60; seed++) { // ① 書いて読み戻す
  const w = buildWorld(seed, 1 + (seed % 6));
  const o = openWorld(encodeWorld(w));
  ok(o.state === "ok", `I2① seed${seed}: 正しい世界が読めない`);
  if (o.state !== "ok") continue;
  ok(JSON.stringify(o.world) === JSON.stringify(migrateWorld(clone(w))), `I2① seed${seed}: migrateWorld を直接通した結果と違う`);
  ok(!throws(() => { genFloor(o.world, 1 + (seed % 50)); for (const f of o.world.fossils) f.origin.name.trim(); }), `I2① seed${seed}: 読んだ世界が動かない`);
}
{ // 段階2c（G21）：主の名品の受け取りの印と、名品の来歴が、書き出し → 読み込みで残る。印の無い記録は空で補う
  const w = buildWorld(4), born = { kind: "born", gen: 3, dive: 9, section: 1, bearer: "ミラ", host: "ガレス" } as const;
  w.lordGifts = ["mw_pick"];
  w.stashGear = [{ id: "it_g", slot: "weapon", name: "ただならぬ気配の武器", baseName: "崩し鶴嘴", dmg: 2, unique: "mw_pick", unidentified: true, history: [born] }];
  const o = openWorld(encodeWorld(w)), bare = clone(w); delete bare.lordGifts;
  const p = openWorld(encodeWorld(bare));
  ok(o.state === "ok" && isDeepStrictEqual(o.world.lordGifts, ["mw_pick"]) && isDeepStrictEqual(o.world.stashGear, w.stashGear), "G21 受け取りの印か、名品の中身が、読み戻しで変わった");
  ok(p.state === "ok" && isDeepStrictEqual(p.world.lordGifts, []), "G21 印の無い記録が、空で補われない");
}
{ // 段階2d（G21）：図鑑・亡骸の遺品（刻銘と来歴つき）が、書き出し → 読み込みで残る。図鑑の無い記録は空で補う。遺品の無い亡骸には足さない
  const w = buildWorld(5), slew = { kind: "slew", gen: 2, dive: 7, section: 1, bearer: "ミラ", host: "ガレス" } as const;
  w.armory = { bases: ["短刀"], affixes: ["push"], uniques: ["mw_pick"] };
  w.fossils[0].heirlooms = [{ id: "it_h", slot: "weapon", name: "押しの短刀+2", baseName: "短刀", dmg: 3, affix: "push", enchant: 2, engraved: true, history: [slew] }];
  const o = openWorld(encodeWorld(w)), bare = clone(w); delete bare.armory; delete bare.fossils[0].heirlooms;
  const p = openWorld(encodeWorld(bare));
  ok(o.state === "ok" && isDeepStrictEqual(o.world.armory, w.armory) && isDeepStrictEqual(o.world.fossils.map((f) => f.heirlooms), w.fossils.map((f) => f.heirlooms)), "G21 図鑑か、亡骸の遺品が、読み戻しで変わった");
  ok(p.state === "ok" && isDeepStrictEqual(p.world.armory, { bases: [], affixes: [], uniques: [] }) && !("heirlooms" in p.world.fossils[0]), "G21 図鑑の無い記録が空で補われない・遺品の無い亡骸に遺品が足された");
}
const noSum: [string, string][] = [ // ② 検査値の無いもの
  ["{version:10}", '{"version":10}'], ["version 9", JSON.stringify({ ...goodWorld, version: 9 })],
  ["version なし", JSON.stringify({ ...goodWorld, version: undefined })], ["壊れた JSON", goodJson.slice(0, 300)],
  ["配列", "[]"], ["null", "null"], ["空", ""], ["旧形式の完全な世界", goodJson],
];
for (const [n, raw] of noSum) ok(stateOf(raw) === "unreadable", `I2② ${n}（${stateOf(raw)}）`);
const damaged: [string, string][] = []; // ③ 書き換えたもの
for (let k = 0; k < 200; k++) {
  const i = k < 60 ? k : 60 + Math.floor(((k - 60) / 140) * (good.length - 61));
  damaged.push([`位置${i}`, good.slice(0, i) + (good[i] === "1" ? "2" : "1") + good.slice(i + 1)]);
}
for (const cut of [1, 2, 50, Math.floor(good.length / 2), good.length - 30]) damaged.push([`末尾を${cut}文字`, good.slice(0, good.length - cut)]);
for (const k of ["dive", "portal"]) damaged.push([`種類だけ ${k}`, good.replace(" world ", ` ${k} `)]);
damaged.push(["潜行の記録を世界として", goodDive], ["潜行の記録の種類だけ world", goodDive.replace(" dive ", " world ")]);
for (const [n, raw] of damaged) ok(openWorld(raw).state !== "ok", `I2③ ${n} が「合う」になった`);
// ④ 次の世代の出力
const nextAs10 = nextRaw.replace("sekitsui-save 11 ", "sekitsui-save 10 ");
const nextResealed = seal("world", nextRaw.slice(nextRaw.indexOf("{")), 10);
ok(nextRaw.startsWith("sekitsui-save 11 world ") && nextRaw.includes('"version":11') && next.KEYS.world === "sekitsui.world.v2", "I2④ 次の世代の版の組み立てが 11／v2 になっていない");
ok(openWorld(nextRaw).state === "newer", "I2④ 次の世代の出力が「新しい」にならない");
ok(openWorld(nextAs10).state === "unreadable", "I2④ 見出しだけ 10 にした次の世代の出力が読めてしまう");
ok(openWorld(nextResealed).state === "unreadable", "I2④ 検査値も計算し直した次の世代の出力が読めてしまう（本文の版の照合）");
// ⑤ 検査値を計算し直した破綻例
const broken: [string, string][] = [
  ["difficulty bogus", resealed((w) => { w.difficulty = "bogus"; })], ["difficulty toString", resealed((w) => { w.difficulty = "toString"; })],
  ["fossils [{}]", resealed((w) => { w.fossils = [{}]; })], ["fossils [42]", resealed((w) => { w.fossils = [42]; })], ["fossils [null]", resealed((w) => { w.fossils = [null]; })],
  ["current bad", resealed((w) => { w.current = "bad"; })], ["current []", resealed((w) => { w.current = []; })], ["current 欠落", resealed((w) => { delete w.current; })],
  ["town bad", resealed((w) => { w.town = "bad"; })], ["tracked [null]", resealed((w) => { w.tracked = [null]; })],
  ["{version:10} だけ", seal("world", '{"version":10}')], ["配列", seal("world", "[]")], ["null", seal("world", "null")], ["JSON でない", seal("world", "{oops")],
];
for (const [n, raw] of broken) ok(stateOf(raw) === "unreadable", `I2⑤ ${n} が「読めない」にならない（${stateOf(raw)}）`);
// ⑥ 検査値の対象（種類の確認が先に落とすので、検査値そのものを比べる）
ok(checksum(10, "world", goodJson) !== checksum(11, "world", goodJson), "I2⑥ 版だけを替えても検査値が変わらない");
ok(new Set((["world", "dive", "portal"] as const).map((k) => checksum(10, k, goodJson))).size === 3, "I2⑥ 種類だけを替えても検査値が変わらない");
ok(/^[0-9a-f]{16}$/.test(checksum(10, "world", goodJson)), "I2⑥ 検査値が16桁でない");

// ---------- I3：版と世代・保存を止める ----------
ok(SAVE_GEN === "v1" && SAVE_VERSION === 10, `I3 世代と版の組が v1 と 10 でない（${SAVE_GEN}／${SAVE_VERSION}）＝片方だけ上げていないか`);
ok(openWorld("sekitsui-save 11 world 0000000000000000 {}").state === "newer", "I3 検査値の合わない版 11 が「新しい」にならない");
{
  const st = new FakeStorage({ [KEYS.world]: nextRaw, [KEYS.dive]: goodDive, [KEYS.portal]: goodPortal }); const before = st.dump();
  const store = makeStore(st); const b = bootWorld(store);
  ok(b.state === "halt-newer", `I3 新しい版で起動が止まらない（${b.state}）`);
  for (const k of Object.values(KEYS)) { store.set(k, "x"); store.remove(k); }
  ok(st.dump() === before, "I3 止めた後に記憶域が変わった");
}

// ---------- I4：退避 ----------
const unreadable: [string, string][] = [["検査値が合わない", good.replace('"seed"', '"sEed"')], ["補完が例外", broken.find(([n]) => n === "town bad")![1]], ["3項目の破綻", broken[0][1]], ["見出しなし", goodJson], ["空文字", ""]];
for (const [n, raw] of unreadable) {
  const st = new FakeStorage({ [KEYS.world]: raw }); const b = bootWorld(makeStore(st));
  ok(b.state === "recovered" && st.getItem(KEYS.worldBak) === raw && st.getItem(KEYS.world) === raw, `I4 ${n}: 生の文字列のまま退避されていない（${b.state}）`);
  const st2 = new FakeStorage({ [KEYS.world]: raw }); st2.failSet = (k) => k === KEYS.worldBak; const before = st2.dump();
  const store2 = makeStore(st2); const b2 = bootWorld(store2);
  ok(b2.state === "halt-backup" && b2.raw === raw, `I4 ${n}: 退避に失敗しても止まらない（${b2.state}）`);
  store2.set(KEYS.world, "x"); store2.remove(KEYS.world);
  ok(st2.dump() === before, `I4 ${n}: 退避に失敗した後に world が変わった`);
}
ok(bootWorld(makeStore(new FakeStorage())).state === "none", "I4 世界が無いとき none にならない");
{ const b = bootWorld(makeStore(new FakeStorage({ [KEYS.world]: good }))); ok(b.state === "ok", "I4 正しい世界で続きからにならない"); }

// ---------- I5：潜行と扉 ----------
const norm = (s: DiveSnapshot) => clone(s);
for (const [kind, raw] of [["dive", goodDive], ["portal", goodPortal]] as const) {
  const s = decodeDive(kind, raw);
  ok(!!s && isDeepStrictEqual(clone(s), norm(goodSnap)), `I5 ${kind}: 書いて読み戻すと違う`);
  // 空振りの救済（1d・D5）：続いた階数が盤面と同じ記録で往復し、項目の無い記録もそのまま開く（読む側が 0 として扱う）
  for (const n of [0, 3, 12]) ok(decodeDive(kind, encodeDive(kind, { ...goodSnap, dryFloors: n }))?.dryFloors === n, `D5 ${kind}: 続いた階数 ${n} が往復しない`);
  ok(!!s && !("dryFloors" in s), `D5 ${kind}: 項目の無い記録に、続いた階数が勝手に付いた`);
  const other = kind === "dive" ? "portal" : "dive";
  const body = raw.slice(raw.indexOf("{"));
  const bad: [string, string][] = [
    ["版 9", seal(kind, body, 9)], ["版 11", seal(kind, body, 11)], ["見出しなし", body], ["別の種類", seal(other, body)], ["種類だけ替え", raw.replace(` ${kind} `, ` ${other} `)],
    ["floor を {}", raw.slice(0, raw.indexOf("{")) + JSON.stringify({ ...JSON.parse(body), floor: {} })],
    ["cache の1件を null", raw.slice(0, raw.indexOf("{")) + JSON.stringify({ ...JSON.parse(body), cache: [null] })],
    ["1文字替え", raw.slice(0, -40) + (raw.at(-40) === "1" ? "2" : "1") + raw.slice(-39)], ["壊れた JSON", raw.slice(0, 400)], ["空", ""],
    ["正しい検査値で floor を {}", seal(kind, JSON.stringify({ ...JSON.parse(body), floor: {} }))], ["正しい検査値で cache が null 入り", seal(kind, JSON.stringify({ ...JSON.parse(body), cache: [null] }))],
  ];
  for (const [n, r] of bad) ok(!throws(() => decodeDive(kind, r)) && decodeDive(kind, r) === null, `I5 ${kind} ${n}: 使えてしまう`);
}

// ---------- I6・I7：詰め替え ----------
for (const seed of [1000, 1001, 1002]) {
  const w = newWorld(seed); w.difficulty = "normal";
  for (let d = 1; d <= 50; d++) {
    const f0 = genFloor(w, d);
    for (const how of ["none", "all", "part"] as const) {
      const f = explore(f0, how), raw = JSON.stringify(f), packed = JSON.stringify(packFloor(f));
      ok(isDeepStrictEqual(clone(unpackFloor(JSON.parse(packed))), clone(f)), `I6 seed${seed} 深度${d} ${how}: 往復で変わる`);
      if (how !== "part") { const r = packed.length / raw.length; worst = Math.max(worst, r); ok(r <= 0.6, `I7 seed${seed} 深度${d} ${how}: 比 ${r.toFixed(3)} が 0.60 を超える`); }
    }
  }
}
ok(throws(() => packFloor({ ...floor7, tiles: floor7.tiles.map((t, i) => (i === 5 ? 12 : t)) as never })), "I6 2桁のタイルを詰めてしまう");
ok(throws(() => packFloor({ ...floor7, explored: floor7.explored.slice(1) })), "I6 長さの違う explored を詰めてしまう");

// ---------- I8：取り込み ----------
/** main.ts の importSave と同じ順番（判定 → 世界を書く → 潜行を消す → 扉を消す）。実物の順番は下の照合と実ブラウザの試験で見る。 */
function importText(store: SaveStore, text: string): boolean {
  const o = openWorld(text.trim()); if (o.state !== "ok") return false;
  try { store.set(KEYS.world, encodeWorld(o.world)); store.remove(KEYS.dive); store.remove(KEYS.portal); } catch { /* 現行どおり無視 */ }
  return true;
}
const full = () => new FakeStorage({ [KEYS.world]: good, [KEYS.worldBak]: "mark", [KEYS.dive]: goodDive, [KEYS.portal]: goodPortal });
const damagedReal = damaged.filter(([, raw]) => openWorld(raw).state !== "ok");
for (const [n, raw] of [...noSum, ...damagedReal, ["次の世代", nextRaw], ["次の世代の見出しだけ 10", nextAs10], ["次の世代の検査値も計算し直し", nextResealed], ...broken] as [string, string][]) {
  const st = full(), before = st.dump(), b = bootWorld(makeStore(new FakeStorage({ [KEYS.world]: raw })));
  ok(!importText(makeStore(st), raw), `I8 ${n}: 取り込めてしまう`);
  ok(b.state !== "ok", `I8 ${n}: 起動と取り込みで結果が違う`);
  ok(st.writes === 0 && st.dump() === before, `I8 ${n}: 断ったのに書いた`);
}
{
  const other = encodeWorld(buildWorld(12));
  const st = full(); ok(importText(makeStore(st), `\n  ${other} \n`), "I8 正しい文字列（前後に空白）が取り込めない");
  ok(st.getItem(KEYS.dive) === null && st.getItem(KEYS.portal) === null && st.getItem(KEYS.worldBak) === "mark" && openWorld(st.getItem(KEYS.world)!).state === "ok", "I8 取り込み後の4つのキーが期待と違う");
  const st2 = full(), before = st2.dump(); st2.failSet = (k) => k === KEYS.world;
  importText(makeStore(st2), other); ok(st2.dump() === before, "I8 世界を書けなかったのに元のデータが変わった");
}

// ---------- I1：自分の世代でないキー ----------
const foreign = [LEGACY_WORLD_KEY, `${LEGACY_WORLD_KEY}.bak`, "sekitsui.dive.v0", "sekitsui.portal.v0", next.KEYS.world, next.KEYS.worldBak, next.KEYS.dive, next.KEYS.portal];
{
  const init = Object.fromEntries(foreign.map((k, i) => [k, `foreign-${i}`]));
  const st = new FakeStorage(init), store = makeStore(st), wide = store as unknown as { get(k: string): unknown; set(k: string, v: string): void; remove(k: string): void };
  for (const k of [...foreign, "sekitsui.dpad"]) ok(throws(() => wide.get(k)) && throws(() => wide.set(k, "x")) && throws(() => wide.remove(k)), `I1 窓口が ${k} を受け付ける`);
  bootWorld(store); store.set(KEYS.world, good); store.set(KEYS.dive, goodDive); store.set(KEYS.portal, goodPortal); bootWorld(store);
  importText(store, encodeWorld(buildWorld(12))); store.set(KEYS.world, "broken"); bootWorld(store);
  store.remove(KEYS.world); store.remove(KEYS.portal); store.remove(KEYS.dive); // 世界を消す
  ok(foreign.every((k, i) => st.getItem(k) === `foreign-${i}`), "I1 ほかの世代の値が変わった");
  ok(new Set([...Object.values(KEYS), ...foreign]).size === 12, "I1 世代の違うキーの名前が重なっている");
}
// 自己点検：保存データに触れうる書き方の全出現を許可リストと照合する（0件ではなく、数が一致することを求める）。
function srcFiles(dir: string): string[] { return readdirSync(dir).flatMap((n) => { const p = join(dir, n); return statSync(p).isDirectory() ? srcFiles(p) : /\.ts$/.test(n) ? [p] : []; }); }
const SCAN: [string, RegExp, Record<string, number>][] = [
  ["保存キーの名前", /sekitsui\.(world|dive|portal)/g, { "save-format.ts": 5 }],
  ["migrateWorld の呼び出し", /migrateWorld\s*\(/g, { "save-format.ts": 1, "world.ts": 1, "demo.ts": 1, "echo-check.ts": 7 }],
  ["JSON.parse", /JSON\.parse\s*\(/g, { "save-format.ts": 2, "demo.ts": 1, "content-node.ts": 4 }],
  ["makeStore の呼び出し", /makeStore\s*\(/g, { "save-format.ts": 1, "web/main.ts": 1 }],
  // 定義1・import 1・有無を見る1だけ。別名を作ると数が増える
  ["旧キーの定数", /\bLEGACY_WORLD_KEY\b/g, { "save-format.ts": 1, "web/main.ts": 2 }],
];
for (const [name, re, allow] of SCAN) for (const p of srcFiles(SRC)) {
  const rel = relative(SRC, p).replaceAll("\\", "/"), n = [...readFileSync(p, "utf-8").matchAll(re)].length;
  ok(n === (allow[rel] ?? 0), `自己点検 ${rel}: ${name} が ${n} 件（許可は ${allow[rel] ?? 0} 件）`);
}
// localStorage：出現を1つずつ「ファイル・操作・引数」に読み、実在するものの件数と照合する。表に無い書き方は、形によらず落ちる。
const rw = (...keys: string[]) => Object.fromEntries(keys.flatMap((k) => [[`getItem(${k})`, 1], [`setItem(${k})`, 1]]));
const STORAGE_USES: Record<string, Record<string, number>> = {
  "web/main.ts": {
    "makeStore(localStorage)": 1, "typeof localStorage": 3, 'getItem("sekitsui.dbg")': 3, "getItem(LEGACY_WORLD_KEY)": 1,
    ...rw("DPAD_KEY", "DPAD_POS_KEY", "DPAD_SIZE_KEY", "DPAD_AUTORUN_KEY", "LUNGE_KEY", "GUARD_KEY", "LOG_SIZE_KEY"),
  },
  "web/audio.ts": rw("MUTE_KEY", "BGM_KEY", "BGMVOL_KEY", "SFXVOL_KEY"),
};
/** 設定のキーの定義。値を保存のキーへ替えると、上の表の件数が合ったまま別のデータに触れるので、定義も固定する。 */
const SETTING_DEFS: Record<string, Record<string, string>> = {
  "web/main.ts": {
    DPAD_KEY: "sekitsui.dpad", DPAD_POS_KEY: "sekitsui.dpad.pos", DPAD_SIZE_KEY: "sekitsui.dpad.size", DPAD_AUTORUN_KEY: "sekitsui.dpad.autorun",
    LUNGE_KEY: "sekitsui.lunge", GUARD_KEY: "sekitsui.guard", LOG_SIZE_KEY: "sekitsui.logsize",
  },
  "web/audio.ts": { MUTE_KEY: "sekitsui.muted", BGM_KEY: "sekitsui.bgm", BGMVOL_KEY: "sekitsui.bgmvol", SFXVOL_KEY: "sekitsui.sfxvol" },
};
for (const p of srcFiles(SRC)) {
  const rel = relative(SRC, p).replaceAll("\\", "/");
  const code = readFileSync(p, "utf-8").split("\n").filter((l) => !/^\s*\/\//.test(l)).join("\n"); // 行頭からの // だけ外す
  const seen: Record<string, number> = {};
  for (const h of code.matchAll(/\b(?:localStorage|sessionStorage)\b/g)) {
    const before = code.slice(0, h.index), after = code.slice(h.index + h[0].length);
    const call = /^\.(\w+)\(([^,()]*)/.exec(after);
    const use = h[0] !== "localStorage" ? h[0]
      : call ? `${call[1]}(${call[2].trim()})`
      : /\btypeof $/.test(before) ? "typeof localStorage"
      : /\bmakeStore\($/.test(before) && after.startsWith(")") ? "makeStore(localStorage)"
      : `読めない書き方「${code.slice(h.index, h.index + 40).split("\n")[0]}」`;
    seen[use] = (seen[use] ?? 0) + 1;
  }
  const allow = STORAGE_USES[rel] ?? {};
  for (const use of new Set([...Object.keys(allow), ...Object.keys(seen)])) ok((seen[use] ?? 0) === (allow[use] ?? 0), `自己点検 ${rel}: localStorage の ${use} が ${seen[use] ?? 0} 件（許可は ${allow[use] ?? 0} 件）`);
  for (const [name, value] of Object.entries(SETTING_DEFS[rel] ?? {})) ok(code.split(`const ${name} = "${value}";`).length === 2, `自己点検 ${rel}: 設定のキー ${name} の定義が "${value}" でない`);
}
{ // 取り込みの実物の順番：判定より前に store へ触れない
  const main = readFileSync(join(SRC, "web", "main.ts"), "utf-8"), i = main.indexOf("async function importSave"), body = main.slice(i, main.indexOf("\n}\n", i));
  const at = ["openWorld(text)", 'if (opened.state !== "ok") {', "return; }", "store.", "clearDive()", "store.remove(KEYS.portal)"].map((x) => body.indexOf(x));
  ok(i > 0 && at.every((x, k) => x >= 0 && (k === 0 || x > at[k - 1])) && body.indexOf("store.set(KEYS.world, encodeWorld(w))") === at[3], "I8 importSave の順番が「判定 → 世界を書く → 潜行と扉を消す」でない");
}
ok(unseal(good, "world").state === "ok", "見出しと検査値の往復");

// ---------- デモは CLI の保存先に触れない（§2） ----------
// 写しの中で実物のデモを動かす＝もし触れる形に戻っていても、手元の save/ は変わらない。
{
  const dir = mkdtempSync(join(tmpdir(), "save-demo-"));
  try {
    for (const d of ["src", "content"]) cpSync(join(SRC, "..", d), join(dir, d), { recursive: true });
    writeFileSync(join(dir, "package.json"), '{"type":"module"}');
    const save = join(dir, "save"), temp = join(dir, "temp");
    const ls = () => (existsSync(save) ? JSON.stringify(readdirSync(save).sort().map((n) => [n, readFileSync(join(save, n), "utf-8")])) : "フォルダなし");
    const cases: [string, string | null][] = [["正常な世界", good], ["壊れた世界", good.slice(0, -2)], ["新しい版の世界", nextRaw], ["保存先が無い", null]];
    ok(stateOf(good) === "ok" && stateOf(good.slice(0, -2)) === "unreadable" && stateOf(nextRaw) === "newer", "デモ 用意した3つの世界が、正常・破損・新しい版になっていない");
    for (const [label, raw] of cases) {
      for (const d of [save, temp]) rmSync(d, { recursive: true, force: true });
      mkdirSync(temp);
      if (raw !== null) {
        mkdirSync(save);
        for (const [n, v] of [["world.v1.txt", raw], ["world.v1.bak-1.txt", "退避1"], ["world.v1.bak-2.txt", "退避2"], ["world.json", "旧形式"]]) writeFileSync(join(save, n), v);
      }
      const before = ls(), r = spawnSync(process.execPath, ["--experimental-strip-types", "--no-warnings", join(dir, "src", "demo.ts")], { encoding: "utf8", cwd: dir, env: { ...process.env, TMPDIR: temp, TMP: temp, TEMP: temp } });
      ok(r.status === 0 && /一致=true/.test(r.stdout), `デモ ${label}: 往復が通らない（${r.status} ${r.stderr.slice(0, 120)}）`);
      ok(ls() === before, `デモ ${label}: CLI の保存先が変わった`);
      ok(readdirSync(temp).length === 0, `デモ ${label}: 一時フォルダが残った`);
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

report();
process.exit(FAILS ? 1 : 0);
