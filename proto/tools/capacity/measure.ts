// 容量確認の「先に測るもの」（設計書 §11.2）。統合版の記録の文字数と、旧版 v0.176.0 の記録の文字数を測る。
//   潜行と扉は別に測る（扉は見出しの種類の名前が2文字長い）。世界は「第1世代」と「第100世代」（先代が99人）。
//   最後に、確認のページが旧キーの偽の中身に使う大きさ（fixture.ts の LEGACY）が、ここの実測の最大と同じことを確かめる。
// 実行: node --experimental-strip-types --no-warnings tools/capacity/measure.ts [seed…]
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { encodeDive, encodeWorld } from "../../src/save-format.ts";
import { LEGACY, deepDive, worldOf } from "./fixture.ts";

const ROOT = decodeURIComponent(new URL("../..", import.meta.url).pathname);
const OLD_REF = process.env.OLD_REF || "2f7c515"; // v0.176.0 を配信した main
const LIMIT = 2_621_434; // iOS 26.5 のシミュレータの Safari とホーム画面版で、確認のページが測った値（設計書 §11.6）
const seeds = process.argv.slice(2).map(Number).filter(Number.isFinite); if (!seeds.length) seeds.push(1000, 1001, 1002);
const DEPTHS = [10, 20, 30, 40, 50], OLD_DEPTHS = [10, 16, 17, 18, 19, 20, 30, 40, 50], GEN = 100;
const n = (x: number) => x.toLocaleString("en-US");
const range = (xs: number[]) => { const a = Math.min(...xs), b = Math.max(...xs); return a === b ? n(a) : `${n(a)}〜${n(b)}`; };
const mx = (xs: number[]) => Math.max(...xs);

// ---------- 統合版 ----------
const dive: Record<number, number[]> = {}, portal: Record<number, number[]> = {}, w1: number[] = [], wN: number[] = [];
for (const seed of seeds) {
  w1.push(encodeWorld(worldOf(seed, "計測者", 1)).length);
  wN.push(encodeWorld(worldOf(seed, "計測者", GEN)).length);
  for (const d of DEPTHS) {
    const s = deepDive(worldOf(seed, "計測者", 1), d);
    (dive[d] ??= []).push(encodeDive("dive", s).length);
    (portal[d] ??= []).push(encodeDive("portal", { ...s, player: { ...s.floor.returnDoor! } }).length); // 扉の記録は、扉の位置に立った形で書かれる（main.ts parkPortal）
  }
}

// ---------- 旧版（v0.176.0 のコードで、同じ組み方をする。旧版は潜行も扉も見出しの無い JSON で、同じ大きさ） ----------
const TMP = mkdtempSync(join(tmpdir(), "capacity-old-"));
let old: { dive: Record<string, number[]>; wN: number[] };
try {
  execFileSync("tar", ["-x", "-C", TMP], { input: execFileSync("git", ["-C", join(ROOT, ".."), "archive", OLD_REF, "proto/src", "proto/content"], { maxBuffer: 1 << 28 }) });
  writeFileSync(join(TMP, "proto", "package.json"), '{"type":"module"}');
  writeFileSync(join(TMP, "proto", "gen.ts"), `
import { awardSeal, createCharacter, fossilizeCurrent, newWorld } from "./src/world.ts";
import { genFloor } from "./src/dungeon.ts";
const seeds = ${JSON.stringify(seeds)}, DEPTHS = ${JSON.stringify(OLD_DEPTHS)}, out = { dive: {}, wN: [] };
const worldOf = (seed, generation) => { const w = newWorld(seed); w.difficulty = "normal"; w.flags = ["intro_seen"];
  for (let g = 0; g < generation - 1; g++) { createCharacter(w, "先代" + g, "wanderer", { relation: "none" }).depth = 5 + (g % 40); fossilizeCurrent(w, "grievous", { choice: "accept" }); }
  const ch = createCharacter(w, "計測者", "wanderer", { relation: "none" }); ch.level = 60; w.diveCount = 1; awardSeal(w, "abyss_boss");
  if (w.generation !== generation) throw new Error("世代が想定と違う"); return w; };
for (const seed of seeds) {
  out.wN.push(JSON.stringify(worldOf(seed, ${GEN})).length);
  for (const d of DEPTHS) { const w = worldOf(seed, 1), cache = []; for (let i = 1; i <= d; i++) cache.push([i, genFloor(w, i)]);
    (out.dive[d] ??= []).push(JSON.stringify({ depth: d, hp: 1, inAbyss: false, player: { x: 12, y: 12 }, floor: cache[d - 1][1], cache, pursuerCount: 0, turnsSinceFloor: 1, setPieceCooldown: 0, quietDescents: 0, wanderTurns: 0, wanderCount: 0 }).length); }
}
process.stdout.write(JSON.stringify(out));`);
  old = JSON.parse(execFileSync(process.execPath, ["--experimental-strip-types", "--no-warnings", join(TMP, "proto", "gen.ts")], { encoding: "utf8", maxBuffer: 1 << 26 }));
} finally { rmSync(TMP, { recursive: true, force: true }); }

// ---------- 表 ----------
console.log(`seed ${seeds.join("・")}／normal／上限 ${n(LIMIT)} 文字（日本語まじり）\n`);
console.log("| その深度まで全階を訪れた記録 | 統合版の潜行 | 統合版の扉 | 旧版 v0.176.0（潜行・扉とも） |\n|---|---|---|---|");
for (const d of DEPTHS) console.log(`| ${d} | ${range(dive[d])} | ${range(portal[d])} | ${range(old.dive[d])} |`);
console.log(`\n旧版の潜行（表に無い深度）: ${OLD_DEPTHS.filter((d) => !DEPTHS.includes(d)).map((d) => `深度${d} ${range(old.dive[d])}`).join("／")}`);
console.log(`世界: 第1世代 ${range(w1)}／第${GEN}世代（先代${GEN - 1}人） ${range(wN)}（旧版の第${GEN}世代 ${range(old.wN)}）。退避は、読めなかった世界の生の文字列なので世界と同じ大きさ。\n`);
const W = mx(wN), D50 = mx(dive[50]), P50 = mx(portal[50]), OW = mx(old.wN);
const legacy = { 小: OW * 2, 中: OW * 2 + mx(old.dive[20]), 大: OW * 2 + mx(old.dive[50]) };
const routine = W + W + D50, peak = routine + P50; // 世界＋退避＋潜行／扉で戻る瞬間はさらに扉
console.log("| 旧キーの状態 | 旧キーの合計 | ふだん（世界＋退避＋深度50の潜行） | 扉で戻る瞬間（さらに深度50の扉） |\n|---|---|---|---|");
const pct = (x: number) => `${n(x)}（${(x / LIMIT * 100).toFixed(1)}%${x > LIMIT ? "・超える" : ""}）`;
console.log(`| 無し | 0 | ${pct(routine)} | ${pct(peak)} |`);
for (const [k, v] of Object.entries(legacy)) console.log(`| ${k} | ${n(v)} | ${pct(v + routine)} | ${pct(v + peak)} |`);
const room = LIMIT - peak, forDive = room - OW * 2;
const fits = OLD_DEPTHS.filter((d) => mx(old.dive[d]) <= forDive), over = OLD_DEPTHS.filter((d) => mx(old.dive[d]) > forDive);
console.log(`\n概算（キーの名前と、ゲームが書くほかの小さな値は数えていない）: 扉で戻る瞬間に旧キーへ残せるのは 約${n(room)} 文字、ふだんは 約${n(LIMIT - routine)} 文字。`);
console.log(`旧い世界と退避（${n(OW * 2)}）を引くと、旧い潜行か扉に残せるのは 約${n(forDive)} 文字。この例では、旧版の深度${Math.max(...fits)}まで（${n(mx(old.dive[Math.max(...fits)]))}）は収まり、深度${Math.min(...over)}（${n(mx(old.dive[Math.min(...over)]))}）から超える。`);

// ---------- 確認のページが使う定数との照合 ----------
const want = { world: OW, dive20: mx(old.dive[20]), dive50: mx(old.dive[50]) };
const same = (Object.keys(want) as (keyof typeof want)[]).every((k) => LEGACY[k] === want[k]);
console.log(`\n${same ? "✅" : "❌"} fixture.ts の LEGACY（${JSON.stringify(LEGACY)}）は、旧版の実測の最大（${JSON.stringify(want)}）と${same ? "同じ" : "違う"}`);
if (!same && seeds.join() === "1000,1001,1002") process.exit(1);
