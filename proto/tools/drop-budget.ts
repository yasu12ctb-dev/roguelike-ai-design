// 武具の落ちる量の検査（段階1・1c）。設計書 docs/stage-1-foundation-design.md §1 の I16・I17 と §10 の表に対応する。npm run check に入る。
//   「壊すと落ちること」の確認は tools/drop-mutation.ts、通常攻略での入手数と空振りの連続は tools/drop-play.ts（どちらも CI 外・手動）。
// 実行: node --experimental-strip-types tools/drop-budget.ts（--table で深度ごとの表を出す）
import { readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { MONSTER_KINDS, genFloor, isBossDepth, isGateDepth, planMonsters, spawnPursuer, spawnWanderer, type Monster } from "../src/dungeon.ts";
import { artifactBaseNames } from "../src/items.ts";
import { chestRelicBudget, rollBossGear, rollChest, rollKillGear } from "../src/loot.ts";
import { makeRng, type Rng } from "../src/rng.ts";
import { packFloor, unpackFloor } from "../src/save-format.ts";
import { newWorld } from "../src/world.ts";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
let checks = 0, fails = 0;
const ok = (c: boolean, m: string) => { checks++; if (!c) { fails++; if (fails <= 30) console.log(`❌ ${m}`); } };
const near = (v: number, want: number, tol: number) => Math.abs(v - want) <= tol;
const ARTIFACTS = new Set(artifactBaseNames());
const worldAt = (seed: number) => { const w = newWorld(seed); w.difficulty = "normal"; return w; };

// ---------- I16：全滅・全開封で、返ってきた品を数える ----------
// 拾得品は付与できたとき・できないときを半々、所見はいつも引けない形にする＝武具へ回る抜け道があれば数に出る。
const SEEDS = 20, DRAWS = 200, LO = 0.8, HI = 1.5;
type Row = { depth: number; kill: number; chestGear: number; chestRelic: number; elite: number; total: number; fixed: number; fixedRelic: number };
const rows: Row[] = [];
for (let depth = 1; depth <= 50; depth++) {
  const n = { kill: 0, chestGear: 0, chestRelic: 0, elite: 0, fixed: 0, fixedRelic: 0 };
  for (let s = 1; s <= SEEDS; s++) {
    const f = genFloor(worldAt(s * 7919 + depth), depth), rng = makeRng(s * 104729 + depth);
    const chests = f.chests.filter((c) => !c.relic).length;
    for (let d = 0; d < DRAWS; d++) {
      for (const m of f.monsters) {
        if (!m.boss) { if (rollKillGear(f, m, rng)) n.kill++; continue; }
        const { gear, artifact } = rollBossGear(depth, m.boss, rng);
        if (m.boss === "elite") { n.elite += (gear ? 1 : 0) + (artifact ? 1 : 0); continue; }
        if (gear) n.fixed++;
        if (artifact) n.fixedRelic++;
      }
      for (let c = 0; c < chests; c++) {
        const loot = rollChest(depth, rng, { keepsake: () => (d % 2 ? "k" : null), story: () => null });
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
  ok(count(4000, () => rollKillGear(few, {}, rng)) === 0, "I17 印の無い個体が武具を落とした");
  for (const boss of ["area", "gate", "elite"] as const) ok(count(4000, () => rollKillGear(few, { native: true, boss }, rng)) === 0, `I17 ${boss} が通常敵の抽選を受けた`);
  ok(count(4000, () => rollKillGear({ depth: 10, spawned: 0 }, { native: true }, rng)) === 0 && count(4000, () => rollKillGear({ depth: 10 }, { native: true }, rng)) === 0, "I17 生成時の数が無い階で武具が落ちた");
  const cap = count(20000, () => rollKillGear(few, { native: true }, rng)) / 20000;
  ok(near(cap, 0.25, 0.015), `I17 敵が1体の階の上限が ${cap.toFixed(3)}（0.25 のはず）`);
}
// 後から湧いた個体を実際に足し、印が付かないこと（追手・徘徊・増殖の子・主の眷属）
const added = new Map<string, number>();
function grow(kind: string, depth: number, seed: number, act: (f: ReturnType<typeof genFloor>, rng: Rng) => void): void {
  const f = genFloor(worldAt(seed), depth), rng = makeRng(seed), before = new Set(f.monsters.map((m) => m.id)), spawned = f.spawned;
  act(f, rng);
  const fresh = f.monsters.filter((m) => !before.has(m.id));
  added.set(kind, (added.get(kind) ?? 0) + fresh.length);
  ok(fresh.every((m) => !m.native) && fresh.every((m) => count(200, () => rollKillGear({ depth, spawned: 1 }, m, rng)) === 0), `I17 ${kind}（深度${depth}）: 後から湧いた個体が武具を落とす`);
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
  const drops = (x: typeof f) => { const rng = makeRng(9); return JSON.stringify(Array.from({ length: 40 }, () => x.monsters.map((m) => rollKillGear(x, m, rng)?.name ?? "")).flat()); };
  ok(drops(f) === drops(g), `I17 深度${depth}: 保存して開き直すと落ち方が変わる`);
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
function markKind(n: ts.Node): string | null { // native という名前の出現なら、その種類
  const named = (ts.isIdentifier(n) || ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) && n.text === "native";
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
for (const path of files(join(ROOT, "src"))) {
  const name = relative(ROOT, path).split("\\").join("/"), sf = ts.createSourceFile(path, readFileSync(path, "utf-8"), ts.ScriptTarget.Latest, true);
  const owner = (n: ts.Node): string => { for (let p = n.parent; p; p = p.parent) if (ts.isFunctionDeclaration(p) && p.name) return p.name.text; return "（関数の外）"; };
  const add = (t: Record<string, number>, n: ts.Node, what = "") => { const k = `${name} ${owner(n)}${what}`; t[k] = (t[k] ?? 0) + 1; };
  const visit = (n: ts.Node): void => {
    const mk = markKind(n);
    if (mk) add(marks, n, ` ${mk}`);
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
  "src/web/main.ts （関数の外） 読む": 2, // E2E の口 killGearCount（印のある個体を探す・印を外した写しを作る）
};
ok(same(marks, MARKS), `I17 native の出現が表と違う: ${JSON.stringify(marks)}`);
const ROLLS = {
  "src/loot.ts rollKillGear rollItem": 1, "src/loot.ts rollBossGear rollItem": 1, "src/loot.ts rollBossGear rollArtifact": 1, "src/loot.ts rollChest rollArtifact": 1, "src/loot.ts rollChest rollItem": 1,
  "src/web/main.ts questBoard rollArtifact": 1, // 大命の褒賞
  "src/web/main.ts oddmentsBuy rollItem": 3,    // 奇物堂の品
  "src/web/main.ts raidKill rollItem": 1,     // 街の防衛戦
  "src/golden.ts gItems rollItem": 1, "src/item-check.ts （関数の外） rollItem": 1, // 検査
};
ok(same(rolls, ROLLS), `I16 武具を抽選する箇所が表と違う: ${JSON.stringify(rolls)}`);

if (process.argv.includes("--table")) for (const r of rows) console.log(`深度${String(r.depth).padStart(2)} 合計 ${r.total.toFixed(2)}（討伐 ${r.kill.toFixed(2)} 宝箱 ${r.chestGear.toFixed(2)} 秘宝 ${r.chestRelic.toFixed(2)} 中ボス ${r.elite.toFixed(2)}）／別枠 ${r.fixed} ＋秘宝 ${r.fixedRelic.toFixed(2)}`);
const lo = rows.reduce((a, b) => (b.total < a.total ? b : a)), hi = rows.reduce((a, b) => (b.total > a.total ? b : a));
console.log(`drop-budget: ${checks} 件中 ${fails} 件が不合格（1階あたり 最小 ${lo.total.toFixed(2)}＝深度${lo.depth}／最大 ${hi.total.toFixed(2)}＝深度${hi.depth}。後から湧いた個体 ${[...added].map(([k, n]) => `${k} ${n}`).join("・")}）`);
process.exit(fails ? 1 : 0);
