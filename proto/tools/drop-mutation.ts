// 武具の落ちる量の検査そのものの検査（手動・CI 外）。設計書 §11 の I16・I17 と、救済の設計書 §9 の D1〜D9 の「壊して確かめること」を写しの中で起こし、
// tools/drop-budget.ts が狙った不変条件で落ちることを確かめる。作業ツリーは変えない。
// 実行: node --experimental-strip-types tools/drop-mutation.ts
import { cpSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const L = "src/loot.ts", D = "src/dungeon.ts", M = "src/web/main.ts";
type Mut = { id: string; what: string; expect: RegExp; edits: [string, string, string][] };
const MUTS: Mut[] = [
  { id: "I16-a", what: "討伐の量を2個にする", expect: /❌ I16 深度\d+: 1階あたり/, edits: [[L, "KILL_GEAR_BUDGET = 0.5;", "KILL_GEAR_BUDGET = 2;"]] },
  { id: "I16-b", what: "所見が無いときの代わりの武具を戻す", expect: /❌ I16 深度\d+: 1階あたり/, edits: [[L, '{ kind: "gold", gold: 5 + Math.round(depth * 0.35) + rng.int(4) }', '{ kind: "gear", item: rollItem(depth, rng) }']] },
  { id: "I16-c", what: "宝箱の武具を1箱ごとの定数へ戻す", expect: /❌ I16 深度\d+: 1階あたり/, edits: [[L, "gearFrom + CHEST_GEAR_BUDGET / chests", "gearFrom + 0.31"]] },
  { id: "I16-d", what: "宝箱の秘宝を前の式へ戻す", expect: /❌ I16 深度\d+〜\d+: 宝箱の秘宝が/, edits: [[L, "relic = chestRelicBudget(depth) / chests", "relic = depth < 20 ? 0 : Math.min(0.18, 0.04 + (depth - 20) * 0.004)"]] },
  { id: "I16-e", what: "秘宝の段階を平らにする", expect: /❌ I16 深度40〜49: 宝箱の秘宝の目安/, edits: [[L, "depth < 50 ? 0.20 : 0.25", "0.15"]] },
  { id: "I16-f", what: "関所の武具を確定でなくする", expect: /❌ I16 深度5: 主・関所の確定の武具/, edits: [[L, 'boss !== "elite" || rng', 'boss === "area" || rng']] },
  { id: "I16-g", what: "関所にも秘宝を落とさせる", expect: /❌ I16 深度25: 関所が秘宝/, edits: [[L, 'boss !== "area" || depth < ARTIFACT_MIN_DEPTH', 'boss === "elite" || depth < ARTIFACT_MIN_DEPTH']] },
  { id: "I16-h", what: "主の秘宝を減らす", expect: /❌ I16 深度20: 主の秘宝/, edits: [[L, "Math.min(0.6, 0.35 +", "Math.min(0.6, 0.15 +"]] },
  { id: "I16-i", what: "画面側で武具を直に抽選する", expect: /❌ I16 武具を抽選する箇所/, edits: [[M, "    if (gear) pendingDrops.push(gear);", "    if (gear) pendingDrops.push(gear, rollItem(floor!.depth, rng));"]] },
  { id: "I17-a", what: "印の判定を外す", expect: /❌ I17 印の無い個体/, edits: [[L, "!mon.native || mon.boss", "mon.boss"]] },
  { id: "I17-b", what: "増殖の子に印を付ける", expect: /❌ I17 増殖の子/, edits: [[D, "hp: k.hp, x: b.x, y: b.y, awake: true, intent: null }", "hp: k.hp, x: b.x, y: b.y, awake: true, intent: null, native: true }"]] },
  { id: "I17-c", what: "残響の影に印を付ける（画面側）", expect: /❌ I17 native の出現.*setupEchoBoard 書く\":1/, edits: [[M, "floor.monsters.push({ id, kind, hp: kind.hp, x: t[0].x, y: t[0].y, awake: true, intent: null });", "floor.monsters.push({ id, kind, hp: kind.hp, x: t[0].x, y: t[0].y, awake: true, intent: null, native: true });"]] },
  { id: "I17-f", what: "残響の影に、単引用符の添字で印を付ける", expect: /❌ I17 native の出現.*setupEchoBoard 書く\":1/, edits: [[M, "floor.monsters.push({ id, kind, hp: kind.hp, x: t[0].x, y: t[0].y, awake: true, intent: null });", "floor.monsters.push({ id, kind, hp: kind.hp, x: t[0].x, y: t[0].y, awake: true, intent: null }); floor.monsters.at(-1)!['native'] = true;"]] },
  { id: "I17-g", what: "残響の影に、複合代入で印を付ける", expect: /❌ I17 native の出現.*setupEchoBoard 書く\":1/, edits: [[M, "floor.monsters.push({ id, kind, hp: kind.hp, x: t[0].x, y: t[0].y, awake: true, intent: null });", "floor.monsters.push({ id, kind, hp: kind.hp, x: t[0].x, y: t[0].y, awake: true, intent: null }); floor.monsters.at(-1)!.native ||= true;"]] },
  { id: "I17-h", what: "残響の影に、変数に入れた名前の添字で印を付ける", expect: /❌ I17 native の出現.*setupEchoBoard 文字列\":1/, edits: [[M, "floor.monsters.push({ id, kind, hp: kind.hp, x: t[0].x, y: t[0].y, awake: true, intent: null });", "floor.monsters.push({ id, kind, hp: kind.hp, x: t[0].x, y: t[0].y, awake: true, intent: null }); { const key = \"native\"; floor.monsters.at(-1)![key] = true; }"]] },
  { id: "I17-i", what: "残響の影に、置換なしのテンプレート文字列の添字で印を付ける", expect: /❌ I17 native の出現.*setupEchoBoard 書く\":1/, edits: [[M, "floor.monsters.push({ id, kind, hp: kind.hp, x: t[0].x, y: t[0].y, awake: true, intent: null });", "floor.monsters.push({ id, kind, hp: kind.hp, x: t[0].x, y: t[0].y, awake: true, intent: null }); floor.monsters.at(-1)![`native`] = true;"]] },
  { id: "I17-j", what: "残響の影に、分割代入で印を付ける", expect: /❌ I17 native の出現.*setupEchoBoard 書く\":1/, edits: [[M, "floor.monsters.push({ id, kind, hp: kind.hp, x: t[0].x, y: t[0].y, awake: true, intent: null });", "floor.monsters.push({ id, kind, hp: kind.hp, x: t[0].x, y: t[0].y, awake: true, intent: null }); [floor.monsters.at(-1)!.native] = [true];"]] },
  { id: "I17-k", what: "残響の影に、Object.assign と引用符つきの名前で印を付ける", expect: /❌ I17 native の出現.*setupEchoBoard 書く\":1/, edits: [[M, "floor.monsters.push({ id, kind, hp: kind.hp, x: t[0].x, y: t[0].y, awake: true, intent: null });", "floor.monsters.push({ id, kind, hp: kind.hp, x: t[0].x, y: t[0].y, awake: true, intent: null }); Object.assign(floor.monsters.at(-1)!, { 'native': true });"]] },
  { id: "I17-l", what: "native という名前の変数を作る（表に無い出現）", expect: /❌ I17 native の出現.*setupEchoBoard その他\":2/, edits: [[M, "floor.monsters.push({ id, kind, hp: kind.hp, x: t[0].x, y: t[0].y, awake: true, intent: null });", "floor.monsters.push({ id, kind, hp: kind.hp, x: t[0].x, y: t[0].y, awake: true, intent: null }); { const native = true; floor.monsters.at(-1)!.awake = native; }"]] },
  { id: "I17-d", what: "1体あたりの上限を外す", expect: /❌ I17 敵が1体の階の上限/, edits: [[L, "Math.min(KILL_GEAR_CAP, KILL_GEAR_BUDGET / floor.spawned)", "KILL_GEAR_BUDGET / floor.spawned"]] },
  { id: "I17-e", what: "生成時の数でなく今いる敵の数で割る", expect: /❌ I17 生成時の数が無い階/, edits: [[L, "|| !floor.spawned) return null;", ") return null;"], [L, "KILL_GEAR_BUDGET / floor.spawned)", "KILL_GEAR_BUDGET / (floor.spawned || 1))"]] },
  // ---------- 空振りの救済（1d） ----------
  { id: "D1-a", what: "討伐で品が出ても、続いた階数を戻さない", expect: /❌ D1 討伐/, edits: [[L, "return found(trail, item, !!item);", "return item;"]] },
  { id: "D1-b", what: "中ボス・関所・主で戻さない", expect: /❌ D1 (area|gate|elite)/, edits: [[L, "return found(trail, { gear, artifact }, !!(gear || artifact));", "return { gear, artifact };"]] },
  { id: "D1-c", what: "宝箱の武具で戻さない", expect: /❌ D1 宝箱/, edits: [[L, 'CHEST_GEAR_BUDGET / chests) return found(trail, { kind: "gear", item: rollItem(depth, rng) }, true);', 'CHEST_GEAR_BUDGET / chests) return { kind: "gear", item: rollItem(depth, rng) };']] },
  { id: "D1-d", what: "品が無くても戻す", expect: /❌ D1 /, edits: [[L, "if (any) trail.floors = 0;", "trail.floors = 0;"]] },
  { id: "D1-e", what: "宝箱の抽選へ、入れ物の写しを渡す", expect: /❌ D9 入れ物 gearTrail の出現/, edits: [[M, "rollChest(depth, rng, gearTrail, {", "rollChest(depth, rng, { ...gearTrail }, {"]] },
  { id: "D1-f", what: "主の抽選へ、入れ物の写しを渡す", expect: /❌ D9 入れ物 gearTrail の出現/, edits: [[M, "rollBossGear(floor!.depth, mon.boss, rng, gearTrail)", "rollBossGear(floor!.depth, mon.boss, rng, { ...gearTrail })"]] },
  { id: "D1-g", what: "討伐の抽選へ、入れ物の写しを渡す", expect: /❌ D9 入れ物 gearTrail の出現/, edits: [[M, "rollKillLoot(mon, gearTrail);", "rollKillLoot(mon, { ...gearTrail });"]] },
  { id: "D1-h", what: "討伐の包みが、受け取った入れ物でなく新しい入れ物を渡す", expect: /❌ D9 抽選へ渡す入れ物の形/, edits: [[M, "rollKillGear(floor, mon, rng, trail)", "rollKillGear(floor, mon, rng, { floors: trail.floors })"]] },
  { id: "D2-a", what: "続いた階数を、初めて入った階の分岐の外で増やす", expect: /❌ D2 続いた階数を増やす箇所/, edits: [[M, "{ floorCache.set(depth, floor); gearTrail.floors++; }", "floorCache.set(depth, floor); gearTrail.floors++;"]] },
  { id: "D2-b", what: "扉の盤面が無いときの作り直しで、0 に戻さない", expect: /❌ D9 入れ物 gearTrail の出現/, edits: [[M, "seenThisDive = []; resetFloorMemory(new Map(), 0);", "seenThisDive = []; resetFloorMemory(new Map(), gearTrail.floors);"]] },
  { id: "D3-a", what: "救済のしきい値を1つ早める", expect: /❌ D3 深度\d+・続いた階 2: 救済が効かないはずの箱/, edits: [[L, "trail.floors > DRY_FLOORS_MAX) return found", "trail.floors >= DRY_FLOORS_MAX) return found"]] },
  { id: "D3-b", what: "救済のしきい値を1つ遅らせる", expect: /❌ D3 深度\d+・続いた階 3: 宝箱 \d+ 個のうち/, edits: [[L, "trail.floors > DRY_FLOORS_MAX) return found", "trail.floors > DRY_FLOORS_MAX + 1) return found"]] },
  { id: "D3-c", what: "救済を罠の判定の後ろへ置く", expect: /❌ D3 深度\d+・続いた階 3: 宝箱 \d+ 個のうち/, edits: [[L, '  if (trail.floors > DRY_FLOORS_MAX) return found(trail, { kind: "gear", item: rollItem(depth, rng) }, true);\n', ""], [L, '  if (roll < CHEST_TRAP) return { kind: "trap" };', '  if (roll < CHEST_TRAP) return { kind: "trap" };\n  if (trail.floors > DRY_FLOORS_MAX) return found(trail, { kind: "gear", item: rollItem(depth, rng) }, true);']] },
  { id: "D3-d", what: "救済を秘宝の抽選より前へ置く", expect: /❌ D3 深度44・続いた階 3・乱数 0\.001/, edits: [[L, `  if (trail.floors > DRY_FLOORS_MAX) return found(trail, { kind: "gear", item: rollItem(depth, rng) }, true);\n`, ""], [L, "  if (relic > 0 && rng.next() < relic) {", `  if (trail.floors > DRY_FLOORS_MAX) return found(trail, { kind: "gear", item: rollItem(depth, rng) }, true);\n  if (relic > 0 && rng.next() < relic) {`]] },
  { id: "D4-a", what: "救済の箱で、拾得品を引いてから武具に替える", expect: /❌ D4 /, edits: [[L, "  if (trail.floors > DRY_FLOORS_MAX) return found(", "  if (trail.floors > DRY_FLOORS_MAX && (draw.keepsake(), true)) return found("]] },
  { id: "D5-a", what: "扉の記録に、続いた階数を書き忘れる", expect: /❌ D5 dryFloors の出現/, edits: [[M, "player: floor.returnDoor ? { ...floor.returnDoor } : player, floor, cache: [...floorCache.entries()], pursuerCount, turnsSinceFloor, setPieceCooldown, quietDescents, wanderTurns, wanderCount, dryFloors: gearTrail.floors };", "player: floor.returnDoor ? { ...floor.returnDoor } : player, floor, cache: [...floorCache.entries()], pursuerCount, turnsSinceFloor, setPieceCooldown, quietDescents, wanderTurns, wanderCount };"]] },
  { id: "D5-b", what: "再開で、続いた階数を読まない", expect: /❌ D5 dryFloors の出現/, edits: [[M, "resetFloorMemory(new Map(snap.cache), snap.dryFloors ?? 0);", "resetFloorMemory(new Map(snap.cache), 0);"]] },
  { id: "D6-a", what: "新しい潜行で、階の記憶だけを作り直す（数を 0 にしない）", expect: /❌ D6 階の記憶 floorCache へ代入する箇所/, edits: [[M, "resetFloorMemory(new Map(), 0); // 新しい潜行", "floorCache = new Map(); // 新しい潜行"]] },
  { id: "D7-a", what: "毎階、最初の箱から必ず出す", expect: /❌ D7 続けて潜ったとき/, edits: [[L, "DRY_FLOORS_MAX = 2;", "DRY_FLOORS_MAX = 0;"]] },
  { id: "D8-a", what: "討伐にも救済を入れる", expect: /❌ D8 深度\d+: 続いた階数で通常敵の落ち方が変わった/, edits: [[L, "const item = rng.next() < Math.min(KILL_GEAR_CAP, KILL_GEAR_BUDGET / floor.spawned) ?", "const item = trail.floors > DRY_FLOORS_MAX || rng.next() < Math.min(KILL_GEAR_CAP, KILL_GEAR_BUDGET / floor.spawned) ?"]] },
  { id: "D9-a", what: "率を測る口が、本体の入れ物を渡す", expect: /❌ D9 入れ物 gearTrail の出現/, edits: [[M, "rollKillLoot(placed ? m : late, { floors: 0 });", "rollKillLoot(placed ? m : late, gearTrail);"]] },
  { id: "D9-b", what: "率を測る口が、終わりに本体の数を書き戻す", expect: /❌ D9 入れ物 gearTrail の出現/, edits: [[M, "ch.gearBag = bag; pendingDrops = drops; ch.gold = gold; ch.inventory = used;", "ch.gearBag = bag; pendingDrops = drops; ch.gold = gold; ch.inventory = used; gearTrail.floors = 0;"]] },
];
function run(edits: Mut["edits"]): { code: number | null; out: string } {
  const dir = mkdtempSync(join(tmpdir(), "drop-mut-"));
  try {
    for (const d of ["src", "tools"]) cpSync(join(ROOT, d), join(dir, d), { recursive: true, filter: (p) => !/\/shots\d*(\/|$)/.test(p) });
    writeFileSync(join(dir, "package.json"), '{"type":"module"}');
    symlinkSync(join(ROOT, "node_modules"), join(dir, "node_modules"));
    for (const [file, a, b] of edits) {
      const p = join(dir, file), s = readFileSync(p, "utf-8");
      if (s.split(a).length !== 2) throw new Error(`置換先が1か所でない: ${file}: ${a}`);
      writeFileSync(p, s.replace(a, () => b));
    }
    const r = spawnSync(process.execPath, ["--experimental-strip-types", "--no-warnings", join(dir, "tools", "drop-budget.ts")], { encoding: "utf8" });
    return { code: r.status, out: r.stdout + r.stderr };
  } finally { rmSync(dir, { recursive: true, force: true }); }
}
const base = run([]);
let hits = 0;
console.log(`${base.code === 0 ? "✅" : "❌"} 無改変の写しは通る`);
for (const m of MUTS) {
  const r = run(m.edits), hit = r.code !== 0 && m.expect.test(r.out);
  if (hit) hits++;
  const line = r.out.split("\n").find((l) => m.expect.test(l))?.trim() ?? r.out.trim().split("\n").slice(0, 3).join(" / ");
  console.log(`${hit ? "✅" : "❌"} ${m.id} ${m.what} → ${line.length > 130 ? `${line.slice(0, 60)}…${line.slice(-68)}` : line}`);
}
console.log(`drop-mutation: ${MUTS.length} 件中 ${hits} 件を検出`);
process.exit(base.code === 0 && hits === MUTS.length ? 0 : 1);
