// 武具の落ちる量の検査（段階1・1c と 1d）。設計書 docs/stage-1-foundation-design.md §1 の I16・I17 と §10 の表、
//   docs/stage-1d-dry-floors-design.md §1 の D1〜D9（空振りの救済）に対応する。npm run check に入る。
//   「壊すと落ちること」の確認は tools/drop-mutation.ts、通常攻略での入手数と空振りの連続は tools/drop-play.ts（どちらも CI 外・手動）。
// 実行: node --experimental-strip-types tools/drop-budget.ts（--table で深度ごとの表を出す）
import { readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { MONSTER_KINDS, genFloor, isBossDepth, isGateDepth, planMonsters, spawnPursuer, spawnWanderer, type Monster } from "../src/dungeon.ts";
import { AFFIX_AMOUNT_NAMES } from "../src/gear-effects.ts";
import { artifactBaseNames } from "../src/items.ts";
import { CHEST_GEAR_BUDGET, DRY_FLOORS_MAX, chestRelicBudget, expectedChests, rollArtifact, rollBossGear, rollChest, rollKillGear, type GearTrail } from "../src/loot.ts";
import { rollItem } from "../src/items.ts";
import { makeRng, type Rng } from "../src/rng.ts";
import { packFloor, unpackFloor } from "../src/save-format.ts";
import { newWorld } from "../src/world.ts";
import type { Item } from "../src/types.ts";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
let checks = 0, fails = 0;
const ok = (c: boolean, m: string) => { checks++; if (!c) { fails++; if (fails <= 30) console.log(`❌ ${m}`); } };
const near = (v: number, want: number, tol: number) => Math.abs(v - want) <= tol;
const ARTIFACTS = new Set(artifactBaseNames());
const worldAt = (seed: number) => { const w = newWorld(seed); w.difficulty = "normal"; return w; };
const fresh = (): GearTrail => ({ floors: 0 }); // 救済の効かない入れ物＝1c の率そのものを測る
type Tally = { depth: number; spawned: number; natives: number; boss: NonNullable<Monster["boss"]>[]; chests: number };
const fixedRng = (v: number): Rng => ({ next: () => v, pick: (a) => a[Math.floor(v * a.length)], int: (m) => Math.floor(v * m) }); // いつも同じ値を返す乱数
const tallyOf = (f: ReturnType<typeof genFloor>): Tally => ({ depth: f.depth, spawned: f.spawned ?? 0, natives: f.monsters.filter((m) => m.native).length, boss: f.monsters.filter((m) => m.boss).map((m) => m.boss!), chests: f.chests.filter((c) => !c.relic).length });

// ---------- I16：全滅・全開封で、返ってきた品を数える ----------
// 拾得品は付与できたとき・できないときを半々、所見はいつも引けない形にする＝武具へ回る抜け道があれば数に出る。
const SEEDS = 20, DRAWS = 200, LO = 0.8, HI = 1.5;
const D7_DRAWS = DRAWS * 5; // D7（続けて潜る）だけ回数を増やす。理由は D7 の節
type Row = { depth: number; kill: number; chestGear: number; chestRelic: number; elite: number; total: number; fixed: number; fixedRelic: number };
const rows: Row[] = [];
for (let depth = 1; depth <= 50; depth++) {
  const n = { kill: 0, chestGear: 0, chestRelic: 0, elite: 0, fixed: 0, fixedRelic: 0 };
  for (let s = 1; s <= SEEDS; s++) {
    const f = genFloor(worldAt(s * 7919 + depth), depth), rng = makeRng(s * 104729 + depth);
    const chests = f.chests.filter((c) => !c.relic).length;
    for (let d = 0; d < DRAWS; d++) {
      for (const m of f.monsters) {
        if (!m.boss) { if (rollKillGear(f, m, rng, fresh())) n.kill++; continue; }
        const { gear, artifact } = rollBossGear(depth, m.boss, rng, fresh());
        if (m.boss === "elite") { n.elite += (gear ? 1 : 0) + (artifact ? 1 : 0); continue; }
        if (gear) n.fixed++;
        if (artifact) n.fixedRelic++;
      }
      for (let c = 0; c < chests; c++) {
        const loot = rollChest(depth, rng, fresh(), { keepsake: () => (d % 2 ? "k" : null), story: () => null });
        if (!("item" in loot)) continue;
        ok((loot.kind === "artifact") === ARTIFACTS.has(loot.item.baseName ?? loot.item.name), `I16 深度${depth}: 宝箱の品の種類が合わない（${loot.kind}・${loot.item.name}）`);
        if (loot.kind === "artifact") n.chestRelic++; else n.chestGear++;
      }
    }
  }
  const per = (v: number) => v / (SEEDS * DRAWS);
  const r: Row = { depth, kill: per(n.kill), chestGear: per(n.chestGear), chestRelic: per(n.chestRelic), elite: per(n.elite), total: per(n.kill + n.chestGear + n.chestRelic + n.elite), fixed: per(n.fixed), fixedRelic: per(n.fixedRelic) };
  rows.push(r);
  ok(r.total >= LO && r.total <= HI, `I16 深度${depth}: 1階あたり ${r.total.toFixed(2)} 個（討伐 ${r.kill.toFixed(2)}・宝箱 ${r.chestGear.toFixed(2)}・秘宝 ${r.chestRelic.toFixed(2)}・中ボス ${r.elite.toFixed(2)}）が ${LO}〜${HI} に入らない`);
  ok(r.fixed === (isBossDepth(depth) || isGateDepth(depth) ? 1 : 0), `I16 深度${depth}: 主・関所の確定の武具が ${r.fixed} 個`);
  if (depth < 20) ok(r.chestRelic === 0 && r.fixedRelic === 0, `I16 深度${depth}: 深度20より浅い階で秘宝が出た`);
  if (isGateDepth(depth)) ok(r.fixedRelic === 0, `I16 深度${depth}: 関所が秘宝を落とした`);
  if (isBossDepth(depth) && depth >= 20) ok(near(r.fixedRelic, Math.min(0.6, 0.35 + (depth - 20) * 0.004), 0.03), `I16 深度${depth}: 主の秘宝が ${r.fixedRelic.toFixed(3)}（現行から変えない）`);
}
const mean = (from: number, to: number, f: (r: Row) => number) => { const xs = rows.filter((r) => r.depth >= from && r.depth <= to).map(f); return xs.reduce((a, b) => a + b, 0) / xs.length; };
for (const [from, to, want] of [[20, 29, 0.10], [30, 39, 0.15], [40, 49, 0.20], [50, 50, 0.25]] as const) {
  ok(chestRelicBudget(from) === want && chestRelicBudget(to) === want, `I16 深度${from}〜${to}: 宝箱の秘宝の目安が ${want} でない`);
  const v = mean(from, to, (r) => r.chestRelic);
  ok(near(v, want, want * (from === to ? 0.2 : 0.1)), `I16 深度${from}〜${to}: 宝箱の秘宝が1階あたり ${v.toFixed(3)}（目安 ${want}）`);
}

// ---------- I17：武具を落とすのは、階の生成時に置かれた通常敵だけ ----------
const count = (n: number, f: () => unknown) => { let c = 0; for (let i = 0; i < n; i++) if (f()) c++; return c; };
{
  const rng = makeRng(17), few = { depth: 10, spawned: 1 };
  ok(count(4000, () => rollKillGear(few, {}, rng, fresh())) === 0, "I17 印の無い個体が武具を落とした");
  for (const boss of ["area", "gate", "elite"] as const) ok(count(4000, () => rollKillGear(few, { native: true, boss }, rng, fresh())) === 0, `I17 ${boss} が通常敵の抽選を受けた`);
  ok(count(4000, () => rollKillGear({ depth: 10, spawned: 0 }, { native: true }, rng, fresh())) === 0 && count(4000, () => rollKillGear({ depth: 10 }, { native: true }, rng, fresh())) === 0, "I17 生成時の数が無い階で武具が落ちた");
  const cap = count(20000, () => rollKillGear(few, { native: true }, rng, fresh())) / 20000;
  ok(near(cap, 0.25, 0.015), `I17 敵が1体の階の上限が ${cap.toFixed(3)}（0.25 のはず）`);
}
// 後から湧いた個体を実際に足し、印が付かないこと（追手・徘徊・増殖の子・主の眷属）
const added = new Map<string, number>();
function grow(kind: string, depth: number, seed: number, act: (f: ReturnType<typeof genFloor>, rng: Rng) => void): void {
  const f = genFloor(worldAt(seed), depth), rng = makeRng(seed), before = new Set(f.monsters.map((m) => m.id)), spawned = f.spawned;
  act(f, rng);
  const fresh = f.monsters.filter((m) => !before.has(m.id));
  added.set(kind, (added.get(kind) ?? 0) + fresh.length);
  ok(fresh.every((m) => !m.native) && fresh.every((m) => count(200, () => rollKillGear({ depth, spawned: 1 }, m, rng, { floors: 9 })) === 0), `I17 ${kind}（深度${depth}）: 後から湧いた個体が武具を落とす`);
  ok(f.spawned === spawned, `I17 ${kind}（深度${depth}）: 生成時の数が変わった`);
}
for (let s = 1; s <= 12; s++) {
  grow("追手", 50, s, (f, rng) => { spawnPursuer(f, rng, f.stairsUp, 50, s); });
  grow("徘徊", 12, s, (f, rng) => { spawnWanderer(f, rng, f.stairsUp, 12, s); });
  const turns = (f: ReturnType<typeof genFloor>, rng: Rng) => { for (let t = 0; t < 60; t++) planMonsters(f, f.stairsUp, rng); };
  grow("増殖の子", 14, s, (f, rng) => {
    const kind = MONSTER_KINDS.find((k) => k.ability === "breeder")!, m: Monster = { ...f.monsters.find((x) => x.native)!, kind, hp: kind.hp, awake: true };
    f.monsters = [m]; turns(f, rng);
  });
  grow("主の眷属", 20, s, (f, rng) => { const lord = f.monsters.find((m) => m.boss === "area")!; lord.enraged = true; lord.hp = 1; f.monsters = [lord]; turns(f, rng); });
}
for (const [kind, n] of added) ok(n > 0, `I17 ${kind}: 1体も湧かず、確かめられていない`);
// 詰めて解いても、落ち方が変わらない
for (const depth of [3, 14, 30, 50]) {
  const f = genFloor(worldAt(depth), depth), g = unpackFloor(JSON.parse(JSON.stringify(packFloor(f))));
  const drops = (x: typeof f) => { const rng = makeRng(9); return JSON.stringify(Array.from({ length: 40 }, () => x.monsters.map((m) => rollKillGear(x, m, rng, fresh())?.name ?? "")).flat()); };
  ok(drops(f) === drops(g), `I17 深度${depth}: 保存して開き直すと落ち方が変わる`);
}
// ---------- 段階2（2a）G3：loot.ts の3関数から出る武器と防具は、必ず銘か強化を持つ（秘宝は別枠） ----------
{
  let seenGear = 0, bare = "";
  const look = (it: Item | null | undefined, where: string) => {
    if (!it || (it.slot !== "weapon" && it.slot !== "armor")) return;
    seenGear++;
    if (!it.affix && !it.enchant && !bare) bare = `${where}: ${it.name}`;
  };
  for (let depth = 1; depth <= 50; depth++) {
    const rng = makeRng(0x63000000 + depth), trail = fresh();
    for (let i = 0; i < 300; i++) {
      look(rollKillGear({ depth, spawned: 3 }, { native: true }, rng, trail), `討伐 深度${depth}`);
      for (const boss of ["area", "gate", "elite"] as const) look(rollBossGear(depth, boss, rng, trail).gear, `${boss} 深度${depth}`);
      trail.floors = 3; // 救済の箱（必ず武具）も通す
      const c = rollChest<string, string>(depth, rng, trail, { keepsake: () => null, story: () => null });
      if (c.kind === "gear") look(c.item, `宝箱 深度${depth}`);
    }
  }
  ok(seenGear > 20000 && !bare, `G3 落ちる武器と防具に、無銘・無強化の品がある（${seenGear} 個を検査）: ${bare}`);
}
// ---------- 空振りの救済（1d）：D1〜D8 ----------
const BOSSES = ["area", "gate", "elite"] as const;
/** 1c の宝箱の式の写し（救済なし）。floors が小さいとき、本物がこれと同じ中身を返すことを見る。 */
function chest1c(depth: number, rng: Rng, draw: { keepsake: () => unknown; story: () => unknown }): string {
  const chests = expectedChests(depth), relic = chestRelicBudget(depth) / chests;
  if (relic > 0 && rng.next() < relic) { const it = rollArtifact(depth, rng); if (it) return `artifact ${it.name}`; }
  const roll = rng.next();
  if (roll < 0.15) return "trap";
  if (roll < 0.27) { if (draw.keepsake()) return "keepsake"; }
  else if (roll < 0.27 + CHEST_GEAR_BUDGET / chests) return `gear ${rollItem(depth, rng).name}`;
  return draw.story() ? "story" : `gold ${5 + Math.round(depth * 0.35) + rng.int(4)}`;
}
const chestKey = (l: ReturnType<typeof rollChest<string, string>>) => l.kind === "artifact" || l.kind === "gear" ? `${l.kind} ${l.item.name}` : l.kind === "gold" ? `gold ${l.gold}` : l.kind;
for (const depth of [1, 15, 20, 35, 50]) for (let start = 0; start <= 6; start++) {
  const rng = makeRng(depth * 100 + start), N = 2000, floorOf = { depth, spawned: 2 };
  // D1：品が返ったときだけ 0 に戻り、返らなければ変わらない（討伐・中ボス・関所・主・宝箱）
  let bad = 0, any = 0;
  for (let i = 0; i < N; i++) { const t = { floors: start }, it = rollKillGear(floorOf, { native: true }, rng, t); if (it) any++; if (t.floors !== (it ? 0 : start)) bad++; }
  ok(bad === 0 && any > 0, `D1 討伐（深度${depth}・続いた階 ${start}）: 品が出たのに数が戻らない、または出ていないのに変わった（${bad} 回）`);
  { const t = { floors: start }; ok(count(N, () => rollKillGear(floorOf, {}, rng, t)) === 0 && t.floors === start, `D8 印の無い個体（深度${depth}・続いた階 ${start}）: 武具を落とした、または数が変わった`); }
  for (const boss of BOSSES) {
    bad = 0;
    for (let i = 0; i < N; i++) { const t = { floors: start }, r = rollBossGear(depth, boss, rng, t); if (t.floors !== (r.gear || r.artifact ? 0 : start)) bad++; }
    ok(bad === 0, `D1 ${boss}（深度${depth}・続いた階 ${start}）: 品と数の戻り方が合わない（${bad} 回）`);
  }
  // D3・D4：3 以上なら必ず武具か秘宝で、拾得品と所見を引かない。2 以下なら 1c と同じ中身
  let drawn = 0, items = 0, diff = 0; bad = 0;
  const ref = makeRng(depth * 100 + start + 7), live = makeRng(depth * 100 + start + 7);
  for (let i = 0; i < N; i++) {
    const t = { floors: start }, draw = { keepsake: () => (drawn++, i % 2 ? "k" : null), story: () => (drawn++, i % 3 ? "s" : null) };
    const l = rollChest(depth, live, t, draw), isItem = "item" in l;
    if (isItem) items++;
    if (t.floors !== (isItem ? 0 : start)) bad++;
    if (start <= DRY_FLOORS_MAX && chestKey(l) !== chest1c(depth, ref, { keepsake: () => (i % 2 ? "k" : null), story: () => (i % 3 ? "s" : null) })) diff++;
  }
  ok(bad === 0, `D1 宝箱（深度${depth}・続いた階 ${start}）: 品と数の戻り方が合わない（${bad} 回）`);
  if (start > DRY_FLOORS_MAX) {
    ok(items === N, `D3 深度${depth}・続いた階 ${start}: 宝箱 ${N} 個のうち武具・秘宝は ${items} 個（必ず出るはず）`);
    ok(drawn === 0, `D4 深度${depth}・続いた階 ${start}: 救済の箱で拾得品か所見を ${drawn} 回引いた`);
  } else ok(diff === 0, `D3 深度${depth}・続いた階 ${start}: 救済が効かないはずの箱が、1c の式と ${diff} 回ちがう`);
}
// D8：通常敵の率は、続いた階数によらない（同じ乱数の列で同じ結果）
for (const depth of [3, 22, 47]) {
  const run = (floorsAt: number) => { const rng = makeRng(depth); return Array.from({ length: 3000 }, () => rollKillGear({ depth, spawned: 6 }, { native: true }, rng, { floors: floorsAt })?.name ?? "").join("|"); };
  ok(run(0) === run(6), `D8 深度${depth}: 続いた階数で通常敵の落ち方が変わった`);
}
// D3（固定の乱数）：秘宝の抽選は救済より先。深度44・続いた階 3・乱数 0.001 で秘宝が返り、数は 0 に戻る
{ const t = { floors: 3 }, l = rollChest(44, fixedRng(0.001), t, { keepsake: () => "k", story: () => "s" }); ok(l.kind === "artifact" && t.floors === 0, `D3 深度44・続いた階 3・乱数 0.001: 秘宝が先に返らない、または数が戻らない（${l.kind}・${t.floors}）`); }
// D7：深度1〜50を続けて潜っても、全滅・全開封の武具（主・関所を除く）がどの階も 0.8〜1.5。
//   世界を seed ごとに1つ決め、その同じ世界を深度1から50まで通す（I16 の標本は階ごとに別の世界なので、ここでは使わない）。
//   回数は I16 の5倍（D7_DRAWS）。I16 と同じ回数（4,000 回）だと、1階あたりの個数の揺れが ±0.014 あり、深度1（標本を25倍にした実測で 0.83）が
//   下限 0.8 を揺れだけで割ることがある（段階2b で基の表を変えて乱数の並びがずれたとき、0.7993 になった）。5倍で揺れは ±0.006。
//   箱が先＝宝箱を全部開けてから倒す。敵が先＝通常敵・中ボス・関所・主を全部倒してから開ける（主などの確定の品で数が 0 に戻ったあとの箱は、救済にならない）。
//   「救済なし」は 1c の率そのもの（毎階 0 に戻す）での比較で、--table で出す。
const sameWorld: Tally[][] = Array.from({ length: SEEDS }, (_, s) => { const w = worldAt((s + 1) * 7919); return Array.from({ length: 50 }, (_, i) => tallyOf(genFloor(w, i + 1))); });
for (const order of ["箱が先", "敵が先", "救済なし"] as const) {
  const per = Array<number>(50).fill(0), rng = makeRng(order.length * 31 + 5); let runs = 0;
  for (const run of sameWorld) for (let d = 0; d < D7_DRAWS; d++) {
    runs++;
    const trail: GearTrail = { floors: 0 };
    run.forEach((x, i) => {
      trail.floors = order === "救済なし" ? 0 : trail.floors + 1;
      const kills = () => { for (let k = 0; k < x.natives; k++) if (rollKillGear(x, { native: true }, rng, trail)) per[i]++; };
      const chests = () => { for (let k = 0; k < x.chests; k++) if ("item" in rollChest(x.depth, rng, trail, { keepsake: () => (k % 2 ? "k" : null), story: () => null })) per[i]++; };
      const bosses = () => { for (const b of x.boss) { const r = rollBossGear(x.depth, b, rng, trail); if (b === "elite") per[i] += (r.gear ? 1 : 0) + (r.artifact ? 1 : 0); } };
      if (order === "箱が先") chests();
      kills();
      if (order === "敵が先") bosses();
      if (order !== "箱が先") chests();
      if (order !== "敵が先") bosses();
    });
  }
  const v = per.map((n, i) => ({ depth: i + 1, v: n / runs })), lo7 = v.reduce((a, b) => (b.v < a.v ? b : a)), hi7 = v.reduce((a, b) => (b.v > a.v ? b : a));
  if (order !== "救済なし") ok(lo7.v >= LO && hi7.v <= HI, `D7 続けて潜ったとき（${order}）: 最小 ${lo7.v.toFixed(2)}＝深度${lo7.depth}／最大 ${hi7.v.toFixed(2)}＝深度${hi7.depth} が ${LO}〜${HI} に入らない`);
  if (process.argv.includes("--table")) console.log(`続けて潜る（${order}）: 平均 ${(v.reduce((a, b) => a + b.v, 0) / 50).toFixed(3)}／最小 ${lo7.v.toFixed(2)}＝深度${lo7.depth}／最大 ${hi7.v.toFixed(2)}＝深度${hi7.depth}／最大の階とその前の2階: ${v.slice(Math.max(0, hi7.depth - 3), hi7.depth).map((x) => x.v.toFixed(2)).join("・")}`);
}

// 印（native）の全出現と、武具を直に抽選する箇所を、構文木から読んで表と照合する（コメントは読まない）。
//   印は「書いている箇所を探す」のでなく、名前の出現をぜんぶ拾って 型・読む・書く・文字列・その他 に分ける。
//   読むと言い切れる形（値を取り出すだけ）と型の宣言のほかは、書き方によらず「書く」か「文字列」「その他」に落ちて表と合わなくなる。
//   見えないのは、名前を実行時に組み立てる添字（"nat" + "ive" など）だけ。
const ASSIGN = (k: ts.SyntaxKind) => k >= ts.SyntaxKind.FirstAssignment && k <= ts.SyntaxKind.LastAssignment;
function writes(n: ts.Node): boolean { // その式が、代入や増減の書き込み先（分割代入の中を含む）にあるか
  for (let c = n, p = n.parent; p; c = p, p = p.parent) {
    if (ts.isBinaryExpression(p) && ASSIGN(p.operatorToken.kind)) { if (p.left === c) return true; break; }
    if ((ts.isPrefixUnaryExpression(p) || ts.isPostfixUnaryExpression(p)) && (p.operator === ts.SyntaxKind.PlusPlusToken || p.operator === ts.SyntaxKind.MinusMinusToken)) return true;
    if (ts.isDeleteExpression(p)) return true;
    if ((ts.isForOfStatement(p) || ts.isForInStatement(p)) && p.initializer === c) return true;
    if (ts.isStatement(p) || ts.isFunctionLike(p)) break;
  }
  return false;
}
function nameKind(n: ts.Node, name: string): string | null { // その名前の出現なら、その種類
  const named = (ts.isIdentifier(n) || ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) && n.text === name;
  if (!named) return null;
  let p = n.parent;
  if (ts.isComputedPropertyName(p)) p = p.parent; // { ["native"]: … }
  if (ts.isPropertySignature(p) || ts.isLiteralTypeNode(p)) return "型";
  if (ts.isPropertyAssignment(p) || ts.isShorthandPropertyAssignment(p)) return "書く"; // 個体を作る箇所（分割代入の左辺に出ても、書く扱いにする）
  if (ts.isBindingElement(p)) return "読む"; // const { native } = m
  if ((ts.isPropertyAccessExpression(p) && p.name === n) || (ts.isElementAccessExpression(p) && p.argumentExpression === n)) return writes(p) ? "書く" : "読む";
  return ts.isIdentifier(n) ? "その他" : "文字列"; // 変数や引数の名前、どこかへ渡す文字列（添字に使える）
}
const files = (d: string): string[] => readdirSync(d).flatMap((n) => { const p = join(d, n); return statSync(p).isDirectory() ? files(p) : /\.ts$/.test(n) ? [p] : []; });
const marks: Record<string, number> = {}, rolls: Record<string, number> = {};
// 空振りの救済（1d）：数の入れ物と、保存する項目と、階の記憶の作り直しも、出現をぜんぶ拾って表と照合する
const floorsAt: Record<string, number> = {}, dryAt: Record<string, number> = {}, trails: Record<string, number> = {}, passes: Record<string, number> = {}, caches: Record<string, number> = {};
// 段階2（2a）の G5：装備へ書く箇所と、未鑑定の旗へ書く箇所も、出現をぜんぶ拾って表と照合する（docs/stage-2-items-design.md §3.4）
const heirlooms: Record<string, number> = {}, armoryAt: Record<string, number> = {}, echoBoardAt: Record<string, number> = {}, lootFields: Record<string, number> = {}, heirCalls: Record<string, number> = {}; // 段階2（2d）
const equips: Record<string, number> = {}, unids: Record<string, number> = {}, byNames: Record<string, number> = {};
const TRAIL_ARG: Record<string, number> = { rollKillGear: 3, rollBossGear: 3, rollChest: 2, rollKillLoot: 1 }; // 入れ物を受け取る引数の位置
// 段階2（2b）の G10・G11：銘の量と判定が engine にだけあること（docs/stage-2-items-design.md §3.4）。画面側（web/main.ts）の出現をぜんぶ拾って表と照合する。
//   gearCalls＝engine の関数を呼ぶ箇所（どの関数の中で・効いている銘の引数に何を渡し・どの発動源の名前を渡すか）。
//   amountReads＝量の名前を読む箇所。counterSets＝反撃の好機へ代入する箇所と右辺。wearCalls＝装備の付け外しを呼ぶ箇所。
//   amountDecls＝量と同じ名前の宣言（あってはならない）。affixNumbers＝銘の処理の関数の中の数値（量の直書きを見つける）。
const gearCalls: Record<string, number> = {}, amountReads: Record<string, number> = {}, counterSets: Record<string, number> = {}, wearCalls: Record<string, number> = {}, exposureCalls: Record<string, number> = {};
const amountDecls: Record<string, number> = {}, affixNumbers: Record<string, number> = {}, windowNames: Record<string, number> = {};
const MODS_ARG: Record<string, number> = { gearMods: 0, affixEffect: 0, counterWindow: 0, parryAffix: 0, parryDivisor: 0, meleeAffix: 0, lungeCritGrant: 0, nimbleGrant: 0, nimbleCooldown: 0, onGearChanged: 1 }; // 効いている銘（gearMods は装備）を受け取る引数の位置
const AMOUNT_NAMES = new Set<string>(AFFIX_AMOUNT_NAMES), plain = (x: string) => x.replace(/_/g, "").toLowerCase(), AMOUNT_PLAIN = new Set([...AMOUNT_NAMES].map(plain));
const AFFIX_FNS = new Set(["curMods", "inMelee", "gearChanged", "wear", "doff", "meleeHitAffix", "meleeCritAffix", "meleeKillAffix", "hurtAffix", "naginataJab", "stepTo", "plainFloor", "chaseStepPrompt"]);
let stepIn = "";
// 段階2（2c）の G14：荷物へ入れるのは stowGear だけ・受け取りの印を書くのも stowGear だけ・依頼の品を数える選ぶのは quests.ts の3関数だけ（設計書 §3.4）
//   bagAdds＝荷物の配列（gearBag か、その別名 bag）へ足す呼び出し。bagSets＝gearBag への代入と右辺。giftMarks＝lordGifts の出現。
//   uniqueCalls＝名品を作る・出す・荷物へ入れる関数を呼ぶ箇所。questCalls＝依頼の3関数の出現。questKinds＝依頼の種類の文字列の出現。slotCompares＝品の枠を依頼の枠と比べる式。condBag＝条件の一行の中の荷物。
const bagAdds: Record<string, number> = {}, bagSets: Record<string, number> = {}, giftMarks: Record<string, number> = {}, uniqueCalls: Record<string, number> = {};
const questCalls: Record<string, number> = {}, questKinds: Record<string, number> = {}, slotCompares: Record<string, number> = {}, condBag: Record<string, number> = {}, uniqueSets: Record<string, number> = {};
for (const path of files(join(ROOT, "src"))) {
  const name = relative(ROOT, path).split("\\").join("/"), sf = ts.createSourceFile(path, readFileSync(path, "utf-8"), ts.ScriptTarget.Latest, true);
  const owner = (n: ts.Node): string => { for (let p = n.parent; p; p = p.parent) if (ts.isFunctionDeclaration(p) && p.name) return p.name.text; return "（関数の外）"; };
  const add = (t: Record<string, number>, n: ts.Node, what = "") => { const k = `${name} ${owner(n)}${what}`; t[k] = (t[k] ?? 0) + 1; };
  const visit = (n: ts.Node): void => {
    for (const [nm, table] of [["native", marks], ["floors", floorsAt], ["dryFloors", dryAt]] as const) { const k = nameKind(n, nm); if (k) add(table, n, ` ${k}`); }
    if (ts.isIdentifier(n) && n.text === "gearTrail") { // 本体の入れ物：許す形は 宣言・抽選への引数・floors の読み書き だけ
      const p = n.parent;
      const k = ts.isVariableDeclaration(p) && p.name === n ? "宣言"
        : ts.isCallExpression(p) && p.arguments.includes(n) ? `引数 ${p.expression.getText(sf)}`
        : ts.isPropertyAccessExpression(p) && p.expression === n && p.name.text === "floors" ? (writes(p) ? "floors を書く" : "floors を読む") : "その他";
      add(trails, n, ` ${k}`);
      if (k === "floors を書く" && owner(n) === "enterFloor") { // 増やすのは、初めて入った通常の階の分岐の中だけ
        let q: ts.Node = n; while (q.parent && !ts.isIfStatement(q.parent)) q = q.parent;
        stepIn = q.parent && ts.isIfStatement(q.parent) && q.parent.thenStatement === q ? q.parent.expression.getText(sf) : "（分岐の外）";
      }
    }
    if (ts.isIdentifier(n) && n.text === "floorCache" && writes(n)) add(caches, n);
    if (ts.isIdentifier(n) && n.text === "COUNTER_WINDOW") add(windowNames, n); // 好機の素の長さの名前（engine と検査のほかに出てはならない）
    if (name === "src/web/main.ts") {
      if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && n.expression.text in MODS_ARG) { // engine の関数を呼ぶ箇所
        // 効いている銘の引数と、「何が起きたか」を渡す引数（発動源の名前・出来事の種類・入れ替わった枠）を記録する。状況の記録（{…}）は見ない。
        const a = n.arguments[MODS_ARG[n.expression.text]];
        const what = n.arguments.filter((x) => x !== a && !ts.isObjectLiteralExpression(x)).map((x) => `, ${x.getText(sf)}`).join("");
        add(gearCalls, n, ` ${n.expression.text}(${a ? a.getText(sf) : "なし"}${what})`);
      }
      if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && /^(equipItem|unequipItem|wear|doff)$/.test(n.expression.text)) add(wearCalls, n, ` ${n.expression.text}`);
      if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === "equipExposure") add(exposureCalls, n); // 装備の深蝕（蝕の銘を含む）を課す箇所
      if (ts.isPropertyAccessExpression(n) && AMOUNT_NAMES.has(n.name.text)) add(amountReads, n, ` .${n.name.text}${writes(n) ? "（書く）" : ""}`);
      if (ts.isIdentifier(n) && AMOUNT_PLAIN.has(plain(n.text)) && !(ts.isPropertyAccessExpression(n.parent) && n.parent.name === n)) add(amountDecls, n, ` ${n.text}`); // 読む形（.名前）以外の出現＝宣言・項目・変数
      if (ts.isIdentifier(n) && n.text === "counterTurns" && writes(n)) { // 反撃の好機へ代入する箇所と、最後に入る値
        let rhs = "（増減）";
        if (ts.isBinaryExpression(n.parent) && n.parent.left === n) { let r: ts.Expression = n.parent.right; while (ts.isBinaryExpression(r) && r.operatorToken.kind === ts.SyntaxKind.EqualsToken) r = r.right; rhs = r.getText(sf).replace(/\s+/g, " "); }
        else if (ts.isPrefixUnaryExpression(n.parent) || ts.isPostfixUnaryExpression(n.parent)) rhs = n.parent.operator === ts.SyntaxKind.MinusMinusToken ? "--" : "++";
        add(counterSets, n, ` ← ${rhs}`);
      }
      if (ts.isNumericLiteral(n) && AFFIX_FNS.has(owner(n))) add(affixNumbers, n, ` ${n.text}`); // 銘の処理の関数の中の数値
    }
    if (name !== "src/item-check.ts") { // 検査そのものは対象外
      if (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression) && /^(push|unshift|splice)$/.test(n.expression.name.text)) {
        const to = n.expression.expression.getText(sf), adds = n.expression.name.text !== "splice" || n.arguments.length > 2;
        if (adds && (/\bgearBag\b/.test(to) || /^\(*bag\b/.test(to))) add(bagAdds, n, ` ${n.expression.name.text}`);
      }
      if (ts.isIdentifier(n) && n.text === "gearBag") {
        const k = nameKind(n, "gearBag");
        if (k === "書く" && ts.isPropertyAccessExpression(n.parent)) { let p: ts.Node = n.parent; while (p.parent && !ts.isBinaryExpression(p)) p = p.parent; add(bagSets, n, ` ${p.getText(sf).replace(/\s+/g, " ").replace(/^.*?gearBag/, "gearBag")}`); }
        if (owner(n) === "questConditionLine") add(condBag, n);
      }
      { const k = nameKind(n, "lordGifts"); if (k) add(giftMarks, n, ` ${k}`); }
      { const k = nameKind(n, "heirlooms"); if (k) add(heirlooms, n, ` ${k}`); }
      { const k = nameKind(n, "armory"); if (k) add(armoryAt, n, ` ${k}`); }
      // 守り手の残響の盤面（§3.2.1）：遺品のマス loot と番人 ward・その目覚め awake を、盤面から直接読み書きする箇所。分割代入も拾う
      if (ts.isPropertyAccessExpression(n) && /^(loot|ward)$/.test(n.name.text)) add(echoBoardAt, n, ` ${/^(guard|g|guardView\(.*\))$/.test(n.expression.getText(sf)) ? "導いた" : "盤面の"}${n.name.text}${ts.isBinaryExpression(n.parent) && n.parent.left === n && n.parent.operatorToken.kind === ts.SyntaxKind.EqualsToken ? "（書く）" : ""}`);
      if (ts.isBindingElement(n) && /^(loot|ward)$/.test((n.propertyName ?? n.name).getText(sf))) add(echoBoardAt, n, ` { ${(n.propertyName ?? n.name).getText(sf)} }`);
      if (ts.isPropertyAccessExpression(n) && n.name.text === "awake" && /\bward\b/.test(n.expression.getText(sf))) add(echoBoardAt, n, ` ward.awake${writes(n) ? "（書く）" : ""}`);
      if (ts.isPropertyAccessExpression(n) && /^(taken|gear)$/.test(n.name.text) && /loot/.test(n.expression.getText(sf))) add(lootFields, n, ` loot.${n.name.text}`);
      if (ts.isObjectLiteralExpression(n) && /\bloot$/.test((ts.isBinaryExpression(n.parent) ? n.parent.left : ts.isPropertyAssignment(n.parent) ? n.parent.name : ts.isConditionalExpression(n.parent) && ts.isPropertyAssignment(n.parent.parent) ? n.parent.parent.name : n).getText(sf)))
        for (const x of n.properties) if (x.name && /^(taken|gear)$/.test(x.name.getText(sf))) add(lootFields, n, ` loot: { ${x.name.getText(sf)} }`);
      if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && /^(heirloomOpen|guardView|takeHeirloom|takeHeirAll|reclaimHeirloom|markLordSlain|engrave|recordArmory|armoryPages)$/.test(n.expression.text)) add(heirCalls, n, ` ${n.expression.text}`);
      { const k = nameKind(n, "unique"); if (k === "書く" || k === "文字列" || k === "その他") add(uniqueSets, n, ` ${k}`); }
      if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && /^(lordGift|stowGear|forgeUnidentifiedUnique|bossCrossed|lordSection)$/.test(n.expression.text)) add(uniqueCalls, n, ` ${n.expression.text}`);
      if (ts.isIdentifier(n) && /^quest(ItemMatch|Have|Pick)$/.test(n.text)) add(questCalls, n, ` ${n.text}`);
      if (ts.isStringLiteral(n) && (n.text === "fetch" || n.text === "contraband")) questKinds[name] = (questKinds[name] ?? 0) + 1;
      if (ts.isBinaryExpression(n) && /slot$/.test(n.left.getText(sf)) && /targetKind$/.test(n.right.getText(sf))) add(slotCompares, n);
    }
    { const k = nameKind(n, "unidentified"); if (k && k !== "読む") add(unids, n, ` ${k}`); }
    // 装備の入れ物：ドット記法（ch.equipment）と、文字列のキー（ch["equipment"]・ch[`equipment`]）の両方を拾う。
    // 追えないもの＝別名の先・分割代入・式で組み立てたキー（自動では追っていない。別名は数だけ表に載せる）。
    const viaKey = ts.isElementAccessExpression(n) && (ts.isStringLiteral(n.argumentExpression) || ts.isNoSubstitutionTemplateLiteral(n.argumentExpression)) && n.argumentExpression.text === "equipment";
    if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === "itemByName") add(byNames, n); // 名前から品を作り直す箇所（亡骸の品の経路だけ）
    if ((ts.isPropertyAccessExpression(n) && n.name.text === "equipment") || viaKey) { // 枠への書き込み・入れ物ごとの差し替え・別名（別名の先は追えないので、別名そのものを数える）
      const p = n.parent, slot = (ts.isPropertyAccessExpression(p) || ts.isElementAccessExpression(p)) && p.expression === n;
      if (slot && writes(p)) add(equips, n, " 枠へ書く");
      else if (!slot && writes(n)) add(equips, n, " 入れ物ごと書く");
      else if (ts.isVariableDeclaration(p) && p.initializer === n) add(equips, n, " 別名");
      else if (ts.isCallExpression(p) && p.arguments.includes(n) && /^Object\.assign$/.test(p.expression.getText(sf))) add(equips, n, " Object.assign");
    }
    if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && n.expression.text in TRAIL_ARG) {
      const a = n.arguments[TRAIL_ARG[n.expression.text]];
      const form = !a ? "なし" : ts.isIdentifier(a) ? a.text : ts.isObjectLiteralExpression(a) && a.properties.every((x) => ts.isPropertyAssignment(x) && ts.isNumericLiteral(x.initializer)) ? "その場で作った入れ物" : "その他";
      add(passes, n, ` ${n.expression.text} ← ${form}`);
    }
    if (ts.isCallExpression(n) && /^(rollItem|rollArtifact)$/.test(n.expression.getText(sf))) add(rolls, n, ` ${n.expression.getText(sf)}`);
    ts.forEachChild(n, visit);
  };
  visit(sf);
}
const same = (a: Record<string, number>, b: Record<string, number>) => JSON.stringify(Object.entries(a).sort()) === JSON.stringify(Object.entries(b).sort());
const MARKS = {
  "src/dungeon.ts （関数の外） 型": 1,   // Monster の項目の宣言
  "src/dungeon.ts genFloor 書く": 4,     // 通常の配置・群れの増量・取り巻き（2か所）
  "src/dungeon.ts genFloor 読む": 1,     // spawned を数える
  "src/loot.ts rollKillGear 型": 1, "src/loot.ts rollKillGear 読む": 1,
  "src/web/main.ts （関数の外） 読む": 3, // E2E の口 killGearCount（印のある個体を探す・印を外した写しを作る）と killNativeWith（印のある個体を探す）
  "src/golden.ts gLoot 書く": 1, "src/item-check.ts （関数の外） 書く": 1, // 検査（量の指紋と、抽選の品の検査が、印のある個体を渡す）
};
ok(same(marks, MARKS), `I17 native の出現が表と違う: ${JSON.stringify(marks)}`);
const ROLLS = {
  "src/loot.ts rollKillGear rollItem": 1, "src/loot.ts rollBossGear rollItem": 1, "src/loot.ts rollBossGear rollArtifact": 1, "src/loot.ts rollChest rollArtifact": 1, "src/loot.ts rollChest rollItem": 2, // 宝箱の武具と、空振りの救済
  "src/web/main.ts questBoard rollArtifact": 1, // 大命の褒賞
  "src/web/main.ts oddmentsBuy rollItem": 1,    // 奇物堂の品（3つを1つの式で引く）
  "src/web/main.ts raidKill rollItem": 1,     // 街の防衛戦
  "src/web/main.ts idTestGear rollItem": 1,   // 鑑定 E2E の口（未鑑定の品を、本物の抽選から引く）
  "src/golden.ts gItems rollItem": 2, "src/item-check.ts （関数の外） rollItem": 10, "src/item-check.ts （関数の外） rollArtifact": 2, // 検査
};
ok(same(rolls, ROLLS), `I16 武具を抽選する箇所が表と違う: ${JSON.stringify(rolls)}`);
// D1・D9：本体の入れ物は、本物の経路の抽選へそのまま渡す。floors に書くのは resetFloorMemory と enterFloor だけ
const TRAILS = {
  "src/web/main.ts （関数の外） 宣言": 1,
  "src/web/main.ts chestScene 引数 rollChest": 1, "src/web/main.ts rewardKill 引数 rollBossGear": 1, "src/web/main.ts rewardKill 引数 rollKillLoot": 1,
  "src/web/main.ts resetFloorMemory floors を書く": 1, "src/web/main.ts enterFloor floors を書く": 1,
  "src/web/main.ts saveDive floors を読む": 1, "src/web/main.ts parkPortal floors を読む": 1,
  "src/web/main.ts （関数の外） floors を読む": 1, // E2E の口 dryCount
};
ok(same(trails, TRAILS), `D9 入れ物 gearTrail の出現が表と違う: ${JSON.stringify(trails)}`);
const PASSES = {
  "src/web/main.ts chestScene rollChest ← gearTrail": 1, "src/web/main.ts rewardKill rollBossGear ← gearTrail": 1, "src/web/main.ts rewardKill rollKillLoot ← gearTrail": 1,
  "src/web/main.ts rollKillLoot rollKillGear ← trail": 1,                 // 受け取った入れ物をそのまま渡す
  "src/web/main.ts （関数の外） rollKillLoot ← その場で作った入れ物": 1, // E2E の口 killGearCount（率を測るだけ。本体に触れない）
  "src/golden.ts gLoot rollKillGear ← trail": 1, "src/golden.ts gLoot rollBossGear ← trail": 1, "src/golden.ts gLoot rollChest ← trail": 1, // 検査（自前の入れ物）
  "src/item-check.ts （関数の外） rollKillGear ← trail": 1, "src/item-check.ts （関数の外） rollBossGear ← trail": 1, "src/item-check.ts （関数の外） rollChest ← trail": 1,
};
ok(same(passes, PASSES), `D9 抽選へ渡す入れ物の形が表と違う: ${JSON.stringify(passes)}`);
const FLOORS = {
  "src/loot.ts （関数の外） 型": 1, "src/loot.ts found 書く": 1, "src/loot.ts rollChest 読む": 1,
  "src/web/main.ts （関数の外） 書く": 2, // 入れ物の宣言と、E2E の口がその場で作る入れ物
  "src/web/main.ts resetFloorMemory 書く": 1, "src/web/main.ts enterFloor 書く": 1,
  "src/web/main.ts saveDive 読む": 1, "src/web/main.ts parkPortal 読む": 1, "src/web/main.ts （関数の外） 読む": 1,
  "src/golden.ts gLoot 書く": 2, "src/golden.ts gLoot 読む": 2, "src/item-check.ts （関数の外） 書く": 2, // 検査（自前の入れ物）
};
ok(same(floorsAt, FLOORS), `D9 floors の出現が表と違う: ${JSON.stringify(floorsAt)}`);
ok(stepIn === "!cached && !abyss", `D2 続いた階数を増やす箇所が、初めて入った通常の階の分岐の中にない: ${stepIn}`);
// D5：保存する項目。潜行と扉の両方へ書き、再開で読む
const DRY = { "src/save-format.ts （関数の外） 型": 1, "src/web/main.ts saveDive 書く": 1, "src/web/main.ts parkPortal 書く": 1, "src/web/main.ts resumeDive 読む": 1 };
ok(same(dryAt, DRY), `D5 dryFloors の出現が表と違う: ${JSON.stringify(dryAt)}`);
// D6：階の記憶を作り直すのは resetFloorMemory だけ（数も必ず一緒に決まる）
// ---------- 段階2（2a）G5：装備へ書くのは armory.ts だけ。未鑑定の旗を立てるのは抽選だけ・下ろすのは鑑定だけ ----------
// 名前から品を作り直す（itemByName）のは、先代の武器の種類を読むだけの1か所と、旧い記録の穴埋めと、検査だけ（亡骸の品は、実物を移す。G15）。試験用の入口は forgeItem だけを使う
// ＝「長剣+1」のような合成名を渡しても、強化つきの品を作れない（強化は引数で渡す）。
const BYNAMES = {
  "src/item-check.ts （関数の外）": 2,            // 検査（合成名の往復一致・未知の名前は null）
  "src/items.ts backfillWeaponClass": 1,         // 旧い記録の品に、基の間合い・薙ぎを引き当てる（baseName が無いときだけ）
  "src/web/main.ts foreWeaponClass": 1, // 先代の武器の種類（読むだけ。作った品は捨てる）。亡骸の品の経路には無い（G15）
};
ok(same(byNames, BYNAMES), `G7 名前から品を作り直す箇所が表と違う: ${JSON.stringify(byNames)}`);
const EQUIPS = {
  "src/armory.ts equipItem 枠へ書く": 1, "src/armory.ts unequipItem 枠へ書く": 1,
  "src/world.ts migrateWorld 入れ物ごと書く": 1, // 装備の入れ物が無い旧い記録の穴埋め（空の枠）
  "src/web/main.ts enterFloor 別名": 1,         // 階へ入ったときの秘宝の効果を読むだけ（eq?.relic／eq?.armor）
};
ok(same(equips, EQUIPS), `G5 装備へ書く箇所が表と違う: ${JSON.stringify(equips)}`);
const UNIDS = {
  "src/types.ts （関数の外） 型": 1,
  "src/items.ts conceal 書く": 1,     // 抽選だけが立てる
  "src/items.ts identify 書く": 1,    // 鑑定だけが下ろす
  "src/items.ts visiblePart 書く": 2, // 表示用の写し（見えている部分だけの品）。世界へは入らない
  "src/item-check.ts （関数の外） 書く": 5, // 検査（知らない銘・知らない基の品 2／未鑑定の品を装備の枠へ置いても銘・名品・天秤が効かないこと 3）
  "src/item-check.ts （関数の外） 文字列": 2, // 検査（密売の依頼の targetKind）
  "src/quests.ts generateOffers 書く": 1,   // 密売の依頼が求める品の条件（品そのものではない）
  "src/golden.ts gLoot 型": 1,             // 検査（量の指紋が読む項目の型）
};
ok(same(unids, UNIDS), `G5 未鑑定の旗へ書く箇所が表と違う: ${JSON.stringify(unids)}`);

// ---------- 段階2（2c）G14：荷物・受け取りの印・依頼の品（設計書 §3.4） ----------
const BAG_ADDS = { "src/armory.ts stowGear push": 1, "src/web/main.ts recordBestiary push": 1 }; // 後ろは敵図鑑の配列（変数の名前が同じだけ）
ok(same(bagAdds, BAG_ADDS), `G14 荷物の配列へ足す箇所が表と違う（足すのは stowGear だけ）: ${JSON.stringify(bagAdds)}`);
const BAG_SETS = { // 荷物の差し替え。右辺は、空・品を減らしたもの・試験用の入口の控えだけ（品を足す式は無い）
  "src/armory.ts stowGear gearBag ??= []": 1, "src/world.ts migrateWorld gearBag = []": 1,
  "src/web/main.ts questBoard gearBag = (ch.gearBag ?? []).filter((it) => !give.includes(it))": 1, // 納品
  "src/web/main.ts swapForReward gearBag = (ch.gearBag ?? []).filter((x) => x !== it)": 1,         // 薬と入れ替える
  "src/web/main.ts homeDeposit gearBag = bag.filter((g) => g !== it)": 1,                          // 保管庫へ
  "src/web/main.ts dedupeGearBag gearBag = cleaned": 1,
  "src/web/main.ts putInBag gearBag = (ch.gearBag ?? []).filter((g) => g !== room.drop)": 1, // 満杯の入れ替えで置く
  "src/web/main.ts swapSlot gearBag ??= []": 1,
  "src/web/main.ts （関数の外） gearBag = []": 2, "src/web/main.ts （関数の外） gearBag = bag": 1, "src/web/main.ts （関数の外） gearBag ??= []": 1, // 試験用の入口
  'src/web/main.ts （関数の外） gearBag = (["sword", "spear", "naginata"].filter((c) => c !== weapon).map((c) => trialForge(c)).filter(Boolean) as Item[])': 1, // 試験用の入口（試技の控え）
};
ok(same(bagSets, BAG_SETS), `G14 荷物を差し替える箇所が表と違う: ${JSON.stringify(bagSets)}`);
const GIFT_MARKS = {
  "src/types.ts （関数の外） 型": 1, "src/armory.ts stowGear 書く": 1, "src/armory.ts （関数の外） 読む": 1, // 後ろは lordGiftOpen
  "src/world.ts newWorld 書く": 1, "src/world.ts migrateWorld 読む": 1, "src/world.ts migrateWorld 書く": 1,  // 空で始める・空で補う
  "src/web/main.ts （関数の外） 読む": 1, // 試験用の入口 idState
};
ok(same(giftMarks, GIFT_MARKS), `G14 受け取りの印 lordGifts の出現が表と違う: ${JSON.stringify(giftMarks)}`);
const UNIQUE_CALLS = {
  "src/loot.ts rollArtifact forgeUnidentifiedUnique": 1, "src/armory.ts lordGift forgeUnidentifiedUnique": 1, "src/web/main.ts idTestGear forgeUnidentifiedUnique": 1, // 未鑑定の名品を作る（最後は試験用）
  "src/web/main.ts bossCrossed lordGift": 1, "src/web/main.ts bossCrossed lordSection": 1, // 主の名品を出すのは、主を越えた処理の1か所
  "src/web/main.ts rewardKill bossCrossed": 1, "src/web/main.ts handleBossResolve bossCrossed": 2, // 討つ・名を呼ぶ・鎮める
  "src/web/main.ts lordSlain lordSection": 1, // 来歴と刻銘
  "src/web/main.ts putInBag stowGear": 2, "src/web/main.ts reclaimHeirloom stowGear": 1, "src/web/main.ts characterCreation stowGear": 1, // 拾い物と遺品・襲名の相続
  "src/web/main.ts rollKillLoot stowGear": 1, "src/web/main.ts questBoard stowGear": 1, "src/web/main.ts smithBuyKind stowGear": 1,
  "src/web/main.ts homeWithdraw stowGear": 1, "src/web/main.ts manageBagGear stowGear": 1, "src/web/main.ts swapSlot stowGear": 2,
  "src/web/main.ts （関数の外） stowGear": 4, // 試験用の入口（控えとの交換・idStow・idFill・afxStow）
};
ok(same(uniqueCalls, UNIQUE_CALLS), `G14 名品を作る・出す・荷物へ入れる箇所が表と違う: ${JSON.stringify(uniqueCalls)}`);
ok(same(uniqueSets, { "src/items.ts （関数の外） 書く": 20, "src/items.ts fromTemplate 書く": 1, "src/items.ts baseList 書く": 1, "src/items.ts enchantUp 書く": 1, "src/web/main.ts （関数の外） 書く": 1 }), // 表の20点・作る・一覧・打ち直し・試験用の入口が返す記録
  `G14 名品の id を書く箇所が表と違う: ${JSON.stringify(uniqueSets)}`);
const QUEST_CALLS = {
  "src/quests.ts questItemMatch questItemMatch": 1, "src/quests.ts questHave questHave": 1, "src/quests.ts questHave questItemMatch": 1, "src/quests.ts questPick questPick": 1, "src/quests.ts questPick questItemMatch": 1,
  "src/web/main.ts （関数の外） questHave": 1, "src/web/main.ts （関数の外） questPick": 1, // 取り込み
  "src/web/main.ts questBoard questHave": 1, "src/web/main.ts questBoard questPick": 1,      // 達成の判定・受け取りの選出
  "src/web/main.ts questProgress questHave": 1,                                              // 進捗の一行
};
ok(same(questCalls, QUEST_CALLS), `G14 依頼の品を数える・選ぶ関数の出現が表と違う: ${JSON.stringify(questCalls)}`);
ok(same(slotCompares, { "src/quests.ts （関数の外）": 1 }), `G14 品の枠を依頼の枠と比べる式が quests.ts の1か所だけでない: ${JSON.stringify(slotCompares)}`); // questShape（questItemMatch と questHave の材料）
ok(same(condBag, {}), `G14 依頼の条件の一行（questConditionLine）が、荷物を自分で数えている: ${JSON.stringify(condBag)}`);
ok(Object.keys(questKinds).sort().join() === "src/quests.ts,src/types.ts,src/web/main.ts", `G14 納品・密売の種類の名前が、決まった3ファイルの外に出ている: ${JSON.stringify(questKinds)}`);

// ---------- 段階2（2d）G15〜G21：亡骸の遺品・守り手の残響の盤面・来歴・図鑑（設計書 §3.2.1・§3.4） ----------
const HEIRLOOMS = {
  "src/types.ts （関数の外） 型": 1,
  "src/world.ts fossilizeCurrent 書く": 1, "src/world.ts retireCurrent 書く": 1,                                         // 亡骸に残す（値の写し）
  "src/armory.ts heirloomOpen 読む": 1, "src/armory.ts takeHeirAll 読む": 1, "src/armory.ts takeHeirAll 書く": 1,       // 可否・外して返す（空にするのはここだけ）
  "src/web/main.ts reclaimHeirloom 読む": 1, "src/web/main.ts characterCreation 読む": 1,                               // 窓に出す品（heirloomOpen が真のときだけ）・襲名の選択肢の文面
  "src/web/main.ts testHeirlooms 型": 1, "src/web/main.ts testHeirlooms 書く": 1, "src/web/main.ts （関数の外） 書く": 1, "src/web/main.ts （関数の外） 読む": 2, // 試験用の入口（亡骸を作る・idState）
  "src/golden.ts gWorldLifecycle 読む": 1, // 検査
};
ok(same(heirlooms, HEIRLOOMS), `G15 遺品 heirlooms の出現が表と違う: ${JSON.stringify(heirlooms)}`);
const HEIR_CALLS = {
  "src/armory.ts equipItem recordArmory": 1, "src/armory.ts identifyOwned recordArmory": 1, "src/armory.ts stowGear recordArmory": 1, "src/armory.ts markLordSlain recordArmory": 1, // 手に入れた・鑑定した・刻んだ時点
  "src/persist-node.ts saveWorld recordArmory": 1, "src/web/main.ts （関数の外） recordArmory": 1, // 保存の直前（CLI・save）
  "src/armory.ts markLordSlain engrave": 1, "src/web/main.ts lordSlain markLordSlain": 1,
  "src/armory.ts guardView heirloomOpen": 1, "src/armory.ts takeHeirloom heirloomOpen": 1, "src/armory.ts takeHeirloom takeHeirAll": 1,
  "src/web/main.ts setupEchoBoard heirloomOpen": 1, "src/web/main.ts pickFloorEcho heirloomOpen": 1, // 守り手の残響を置く条件
  "src/web/main.ts showPeek guardView": 2, "src/web/main.ts smithLore heirloomOpen": 1, "src/web/main.ts draw guardView": 1, "src/web/main.ts plainFloor guardView": 1, "src/web/main.ts moveOrInteract guardView": 1, "src/web/main.ts echoGuardTake guardView": 1, // 覗く・描く・追いの一歩・踏む・取る入口
  "src/web/main.ts （関数の外） guardView": 1, // 試験用の echoBoard
  "src/web/main.ts reclaimHeirloom heirloomOpen": 1, "src/web/main.ts reclaimHeirloom guardView": 1, "src/web/main.ts reclaimHeirloom takeHeirloom": 1, // 窓に出すか・確定の区間（眠る番人がいたか・受け取り）
  "src/web/main.ts echoGuardTake reclaimHeirloom": 1, "src/web/main.ts inheritFrom reclaimHeirloom": 1, // 2つの入口（マス・亡骸の場面）
  "src/web/main.ts characterCreation takeHeirAll": 1, "src/web/main.ts armoryScreen armoryPages": 1,
  "src/golden.ts gWorldLifecycle heirloomOpen": 1, "src/golden.ts gWorldLifecycle takeHeirloom": 1, "src/golden.ts gWorldLifecycle markLordSlain": 1, // 検査
};
ok(same(heirCalls, HEIR_CALLS), `G15・G17〜G20 遺品・来歴・図鑑の関数を呼ぶ箇所が表と違う: ${JSON.stringify(heirCalls)}`);
const ECHO_BOARD = {
  "src/armory.ts guardView 盤面のloot": 1, "src/armory.ts guardView { loot }": 1, "src/armory.ts guardView { ward }": 1, "src/armory.ts guardView ward.awake": 1,
  "src/web/main.ts setupEchoBoard 盤面のloot（書く）": 1, "src/web/main.ts setupEchoBoard 盤面のward（書く）": 1,   // 残響を置く
  "src/web/main.ts echoGuardTake 盤面のward": 4, "src/web/main.ts echoGuardTake ward.awake（書く）": 1,             // 番人を目覚めさせる確定の区間（位置と awake）
  "src/web/main.ts showPeek 導いたloot": 2, "src/web/main.ts echoPeekLine 導いたloot": 1, "src/web/main.ts draw 導いたloot": 2, "src/web/main.ts plainFloor 導いたloot": 1, "src/web/main.ts moveOrInteract 導いたloot": 2, "src/web/main.ts echoGuardTake 導いたloot": 1,
  "src/web/main.ts （関数の外） 盤面のloot": 3, "src/web/main.ts （関数の外） 導いたloot": 1, "src/web/main.ts （関数の外） 盤面のward": 6, "src/web/main.ts （関数の外） ward.awake": 2, // 試験用の echoBoard
};
ok(same(echoBoardAt, ECHO_BOARD), `G19 守り手の残響の盤面を直接読み書きする箇所が表と違う: ${JSON.stringify(echoBoardAt)}`);
const LOOT_FIELDS = { "src/web/main.ts （関数の外） loot: { taken }": 1 }; // 試験用の echoBoard が返す、その場で導いた値（盤面には保存しない）
ok(same(lootFields, LOOT_FIELDS), `G19 盤面の遺品のマスの taken・gear を読む・書く箇所がある: ${JSON.stringify(lootFields)}`);
const ARMORY_AT = {
  "src/types.ts （関数の外） 型": 1, "src/world.ts newWorld 書く": 1, "src/world.ts migrateWorld 型": 1, "src/world.ts migrateWorld 読む": 1, "src/world.ts migrateWorld 書く": 1, // 空で始める・空で補う
  "src/armory.ts recordArmory 書く": 1, "src/armory.ts armoryPages 読む": 1, "src/web/main.ts （関数の外） 読む": 1, // 足す・画面の中身・試験用の idState
  "src/golden.ts gWorldLifecycle 読む": 3, // 検査
};
ok(same(armoryAt, ARMORY_AT), `G20 図鑑 armory の出現が表と違う: ${JSON.stringify(armoryAt)}`);

// ---------- 段階2（2b）G10・G11：銘の量と判定は engine（gear-effects.ts）にだけある ----------
// 効いている銘は curMods() からだけ取る（＝装備の枠だけを読み、場面で切る）。荷物の品を読む経路・場面を見ない経路を足すと、ここで落ちる。
const GEAR_CALLS = {
  "src/web/main.ts curMods gearMods(world.current?.equipment, scene)": 1,         // 場面（潜行・防衛戦・街）を渡す
  "src/web/main.ts gearChanged onGearChanged(curMods(), replaced)": 1,             // 入れ替わった枠を伝える（同じ銘の別の品へ替えても、前の品が作った状態は消える）
  "src/web/main.ts meleeWithPositioning meleeAffix(curMods())": 1,                 // 近接が当たった（倍率・挟撃・会心）
  'src/web/main.ts meleeHitAffix affixEffect(curMods(), "melee_hit")': 1,          // 近接が当たった（呪詛の）
  'src/web/main.ts meleeCritAffix affixEffect(curMods(), "melee_crit")': 1,        // 近接が会心だった（崩しの・業火の）
  'src/web/main.ts （関数の外） affixEffect(curMods(), "melee_crit")': 1,          // 近接が会心だった（押しの＝critPushCells）
  'src/web/main.ts meleeKillAffix affixEffect(curMods(), "melee_kill")': 1,        // 近接で倒した（追いの・飢えた・祓いの）
  'src/web/main.ts hurtAffix affixEffect(mods, "hurt")': 1,                        // 傷を受けた（聖別の）
  "src/web/main.ts hurtAffix nimbleGrant(mods, nimbleCd)": 1,                                // 傷を受けた（身軽な）
  'src/web/main.ts hurtAffix affixEffect(mods, "melee_hurt")': 1,                  // 近接の傷を受けた（棘の・喰らう）
  "src/web/main.ts hurtAffix parryAffix(mods, parried)": 1,                        // 受け流しが成功した（返しの。受け流した一撃の種類を渡す＝突進に効くかは engine）
  "src/web/main.ts lungeThrough lungeCritGrant(curMods())": 1,                     // 踏み込みで貫いた（踏みの）
  'src/web/main.ts spearStrike affixEffect(curMods(), "passive")': 1,              // 常時（懐の・槍）
  'src/web/main.ts moveOrInteract affixEffect(curMods(), "passive")': 1,           // 常時（懐の・薙刀）
  'src/web/main.ts addExp affixEffect(curMods(), "passive")': 1,                   // 常時（静謐な）
  'src/web/main.ts castSpell affixEffect(curMods(), "passive")': 1,                // 常時（澄みの）
  "src/web/main.ts endTurn nimbleCooldown(curMods())": 1,                          // 身軽なの効かない間
  'src/web/main.ts endTurn counterWindow(curMods(), "parry")': 1,                  // 潜行の受け流し
  'src/web/main.ts endTurn counterWindow(curMods(), res.dodgedMelee ? "dodge" : "ranged_dodge")': 1, // 潜行の見切り（遠隔の攻撃だけを見切ったかは engine の結果）
  "src/web/main.ts endTurn parryDivisor(curMods(), parried)": 2,                   // 潜行の受け流しの傷（ログの文面2）
  'src/web/main.ts endTurn parryDivisor(curMods(), parried ?? "plain")': 1,        // 潜行の受け流しの傷（計算1）
  'src/web/main.ts raidEndTurn counterWindow(curMods(), "parry")': 1, 'src/web/main.ts raidEndTurn counterWindow(curMods(), "dodge")': 1, // 防衛戦の受け流し・見切り（効いている銘が無いので2手）
  'src/web/main.ts raidEndTurn parryDivisor(curMods(), h.effect === "charge" ? "charge" : "plain")': 1, // 防衛戦の受け流しの傷（いつも半分）
};
ok(same(gearCalls, GEAR_CALLS), `G10 engine の銘の関数を呼ぶ箇所が表と違う: ${JSON.stringify(gearCalls)}`);
// 量を読む箇所。ここに無い関数が量を読むか、同じ量を別の発動源の処理で読むと落ちる。
const AMOUNT_READS = {
  "src/web/main.ts meleeHitAffix .weakTurns": 1,
  "src/web/main.ts meleeCritAffix .staggerTurns": 2, "src/web/main.ts meleeCritAffix .splashFrac": 2, "src/web/main.ts （関数の外） .pushCells": 1,
  "src/web/main.ts meleeKillAffix .chaseStep": 1, "src/web/main.ts meleeKillAffix .killHealFrac": 2, "src/web/main.ts meleeKillAffix .killCleanse": 2,
  "src/web/main.ts meleeWithPositioning .flankMul": 1, // engine が返した挟撃の倍率（挟みの。無ければ素の倍率）
  "src/web/main.ts hurtAffix .hurtCleanse": 2, "src/web/main.ts hurtAffix .thornFrac": 2, "src/web/main.ts hurtAffix .leechFrac": 2, "src/web/main.ts hurtAffix .riposteMul": 1,
  "src/web/main.ts spearStrike .closeSpearMul": 1, "src/web/main.ts moveOrInteract .closeSweepMul": 1,
  "src/web/main.ts addExp .exposureMul": 1, "src/web/main.ts castSpell .spellCostMul": 1,
};
ok(same(amountReads, AMOUNT_READS), `G10 銘の量を読む箇所が表と違う: ${JSON.stringify(amountReads)}`);
ok(same(amountDecls, {}), `G10 画面側に、銘の量と同じ名前の宣言・項目がある: ${JSON.stringify(amountDecls)}`);
// 銘の処理の関数の中の数値。0・1 のほかは、理由を添えて表へ足す（量を直書きすると、ここで落ちる）。
const AFFIX_NUMBERS = {
  "src/web/main.ts meleeHitAffix 0": 2,                                   // 生きているか・手数の下限
  "src/web/main.ts meleeCritAffix 0": 4, "src/web/main.ts meleeCritAffix 1": 2, // 生死・隣接（1マス）・傷の下限 1
  "src/web/main.ts meleeKillAffix 0": 2, "src/web/main.ts meleeKillAffix 1": 1, // 死戸・体力・回復の下限 1
  "src/web/main.ts hurtAffix 0": 11, "src/web/main.ts hurtAffix 1": 4,     // 生死・隣接（1マス）・傷の下限 1
  "src/web/main.ts naginataJab 0": 4, "src/web/main.ts naginataJab 1": 2,  // 生死・傷の下限 1
  "src/web/main.ts plainFloor 0": 1, "src/web/main.ts plainFloor 1": 1,    // 生死・床のタイル
  "src/web/main.ts chaseStepPrompt 0": 2,                                  // 待機（0,0）
};
ok(same(affixNumbers, AFFIX_NUMBERS), `G10 銘の処理の関数の中の数値が表と違う: ${JSON.stringify(affixNumbers)}`);
// 反撃の好機へ入る値。長さは engine の counterWindow が返す値だけ（直接の数は 0 と、試験用の入口だけ）。
const COUNTER_SETS = {
  'src/web/main.ts endTurn ← Math.max(counterTurns, counterWindow(curMods(), "parry"))': 1, 'src/web/main.ts endTurn ← Math.max(counterTurns, counterWindow(curMods(), res.dodgedMelee ? "dodge" : "ranged_dodge"))': 1,
  'src/web/main.ts raidEndTurn ← Math.max(counterTurns, counterWindow(curMods(), "parry"))': 1, 'src/web/main.ts raidEndTurn ← Math.max(counterTurns, counterWindow(curMods(), "dodge"))': 1,
  "src/web/main.ts endTurn ← --": 1, "src/web/main.ts raidEndTurn ← --": 1,           // 手番ごとに1減る
  "src/web/main.ts meleeWithPositioning ← 0": 1,                                       // 会心で使い切る
  "src/web/main.ts clearRaidBoard ← 0": 1, "src/web/main.ts raidDefeat ← 0": 1, "src/web/main.ts enterFloor ← 0": 1, // 場面・階をまたがない
  "src/web/main.ts gearChanged ← t.counterTurns": 1,                                   // 装備を替えたあと（engine が切り詰めた値）
  "src/web/main.ts （関数の外） ← n": 1, "src/web/main.ts （関数の外） ← o.counter": 1, "src/web/main.ts （関数の外） ← 0": 1, // 試験用の入口（setCounter・afxSet・afxArena）
};
ok(same(counterSets, COUNTER_SETS), `G10 反撃の好機へ代入する箇所が表と違う: ${JSON.stringify(counterSets)}`);
ok(same(windowNames, { "src/gear-effects.ts （関数の外）": 1, "src/gear-effects.ts counterWindow": 2, "src/gear-effects.ts onGearChanged": 1, "src/item-check.ts （関数の外）": 2 }), // 定義・engine の2関数・検査
  `G10 好機の素の長さ（COUNTER_WINDOW）の出現が表と違う: ${JSON.stringify(windowNames)}`);
// 装備の付け外し：画面側は wear・doff だけを呼ぶ（＝替えたあと必ず gearChanged が走る。G11）。armory.ts の関数を直接呼ぶのは、その2つの中だけ。
const EXPOSURE_CALLS = { "src/web/main.ts stairsPrompt": 1 }; // 下り階段を降りるとき（潜行だけ）
const WEAR_CALLS = {
  "src/web/main.ts wear equipItem": 1, "src/web/main.ts doff unequipItem": 1, // armory.ts を直接呼ぶのは、この2つの中だけ
  "src/web/main.ts characterCreation wear": 3,                                 // 人物を作る（支給の武器・防具・先代の品）
  "src/web/main.ts equipPrompt wear": 1, "src/web/main.ts reclaimHeirloom wear": 1, "src/web/main.ts ascendWithRelic wear": 1, // 拾い物の窓・亡骸の遺品・聖遺物の佩用
  "src/web/main.ts manageBagGear wear": 1, "src/web/main.ts swapSlot wear": 1, "src/web/main.ts swapSlot doff": 1, // 装備・持ち物の窓
  "src/web/main.ts smithReforge wear": 1, "src/web/main.ts homeDeposit doff": 1,   // 打ち直し・自宅へ預ける
  "src/web/main.ts （関数の外） wear": 7, "src/web/main.ts （関数の外） doff": 1,  // 試験用の入口

};
ok(same(wearCalls, WEAR_CALLS), `G11 装備の付け外しを呼ぶ箇所が表と違う: ${JSON.stringify(wearCalls)}`);
// 装備の深蝕（蝕の銘の深蝕を含む。§9.3.1 の「常時」）を課すのは、潜行の下り階段だけ＝街の防衛戦には、課す箇所が無い（G11）。
ok(same(exposureCalls, EXPOSURE_CALLS), `G11 装備の深蝕を課す箇所が表と違う: ${JSON.stringify(exposureCalls)}`);
ok(same(caches, { "src/web/main.ts resetFloorMemory": 1 }), `D6 階の記憶 floorCache へ代入する箇所が表と違う: ${JSON.stringify(caches)}`);

if (process.argv.includes("--table")) for (const r of rows) console.log(`深度${String(r.depth).padStart(2)} 合計 ${r.total.toFixed(2)}（討伐 ${r.kill.toFixed(2)} 宝箱 ${r.chestGear.toFixed(2)} 秘宝 ${r.chestRelic.toFixed(2)} 中ボス ${r.elite.toFixed(2)}）／別枠 ${r.fixed} ＋秘宝 ${r.fixedRelic.toFixed(2)}`);
const lo = rows.reduce((a, b) => (b.total < a.total ? b : a)), hi = rows.reduce((a, b) => (b.total > a.total ? b : a));
console.log(`drop-budget: ${checks} 件中 ${fails} 件が不合格（1階あたり 最小 ${lo.total.toFixed(2)}＝深度${lo.depth}／最大 ${hi.total.toFixed(2)}＝深度${hi.depth}。後から湧いた個体 ${[...added].map(([k, n]) => `${k} ${n}`).join("・")}）`);
process.exit(fails ? 1 : 0);
