// 通常攻略での武具の入手数と、武具が出ない階の連続を測る（手動・CI 外。設計書 §10・§11.5）。
//   drop-budget は「全滅・全開封」の期待値。こちらは本物の階を霧つきで歩かせ、実際に倒した敵と開けた箱だけで loot.ts の抽選を引く。
//   歩き方は3つ。どれも「死なずに降りた」と仮定する（HP は数えない。倒しきれず逃げる・途中で帰るぶんは入らない）:
//     直行＝下り階段まで最短の道で降りる（場所を知っている前提の下限）。箱は見えて8歩以内のものだけ。道を塞ぐか隣へ来た敵とだけ戦う
//     普通＝下り階段が見つかるまで探索し、見えた箱は全部開け、起きて寄ってきた敵と戦う。関所と主は倒す
//     丁寧＝階の全部を見て回り、見えた敵を全部倒す
//   空振りの救済（1d）は、深度1から続けて降りたものとして数える（階へ入るたびに続いた階数が1増える）。
//   階の中で箱と敵のどちらが先かで救済の効き方が変わるので、両端を並べる。
//     箱が先＝箱を全部開けてから倒す／敵が先＝通常敵・中ボス・関所・主を全部倒してから箱を開ける（確定の品で数が 0 に戻ったあとの箱は救済にならない）
// 実行: node --experimental-strip-types tools/drop-play.ts [世界の数=20] [抽選の数=300]
import { bfsPath, computeFov, genFloor, isBossDepth, isGateDepth, mapIdx, planMonsters, resolveMonsters, type Floor, type Pos } from "../src/dungeon.ts";
import { loadContent } from "../src/content-node.ts";
import { DRY_FLOORS_MAX, rollBossGear, rollChest, rollKillGear, type GearTrail } from "../src/loot.ts";
import { meleeDmg } from "../src/progression.ts";
import { makeRng } from "../src/rng.ts";
import { rollChestOutcome } from "../src/storylets.ts";
import type { Character } from "../src/types.ts";
import { newWorld } from "../src/world.ts";

const WORLDS = Number(process.argv[2] ?? 20), DRAWS = Number(process.argv[3] ?? 300), LAST = 50;
type Style = "直行" | "普通" | "丁寧";
const STYLES: Style[] = ["直行", "普通", "丁寧"];
interface Trip { depth: number; spawned: number; tiers: number[]; boss: ("area" | "gate" | "elite")[]; chests: number; chestsAll: number; steps: number; stuck: boolean }
const cheb = (a: Pos, b: Pos) => Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));

function dmgAt(L: number): number { // sim-tension と同じ目安の強さ（Lv≈深度）
  const added = L - 1;
  return meleeDmg({ name: "Sim", level: L, stats: { body: 2 + Math.ceil(added / 2), power: 2 + Math.floor(added / 2), reason: 2, heart: 2 }, depth: L,
    equipment: { weapon: { dmg: Math.round(L * 0.3) + 3 }, armor: { reduce: Math.round(L * 0.12) }, relic: null, bag: null } } as unknown as Character);
}
/** いちばん近い「まだ見ていないマスに接した床」への道。無ければ null＝見られる所は全部見た。 */
function frontier(f: Floor, from: Pos): Pos[] | null {
  const W = f.w, H = f.h, prev = new Int32Array(W * H).fill(-1), start = mapIdx(f, from.x, from.y), q = [start];
  prev[start] = start;
  for (let h = 0; h < q.length; h++) {
    const c = q[h], x = c % W, y = (c - x) / W;
    let edge = false;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
      const nx = x + dx, ny = y + dy; if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
      const i = ny * W + nx;
      if (!f.explored[i]) edge = true;
      else if (prev[i] === -1 && f.tiles[i] === 1) { prev[i] = c; q.push(i); }
    }
    if (edge && c !== start) {
      const path: Pos[] = [];
      for (let i = c; i !== start; i = prev[i]) path.push({ x: i % W, y: Math.floor(i / W) });
      return path.reverse();
    }
  }
  return null;
}
function walk(f: Floor, style: Style, seed: number): Trip {
  const rng = makeRng(seed), dmg = dmgAt(f.depth), t: Trip = { depth: f.depth, spawned: f.spawned ?? 0, tiers: [], boss: [], chests: 0, chestsAll: f.chests.filter((c) => !c.relic).length, steps: 0, stuck: false };
  let me: Pos = { ...f.stairsUp }, path: Pos[] = [];
  let vis = computeFov(f, me);
  const known = (p: Pos) => f.explored[mapIdx(f, p.x, p.y)], open = { ...f, explored: f.explored.map(() => true) } as Floor;
  const keeper = () => f.monsters.some((m) => m.hp > 0 && (m.boss === "gate" || m.boss === "area"));
  for (; t.steps < 6000; t.steps++) {
    // 箱・階段
    const here = f.chests.findIndex((c) => !c.relic && cheb(c, me) === 0);
    if (here >= 0) { f.chests.splice(here, 1); t.chests++; path = []; }
    // 隣の敵（起きているもの）か、行く手を塞ぐ敵を殴る
    const live = f.monsters.filter((m) => m.hp > 0);
    const adj = live.filter((m) => cheb(m, me) === 1 && (m.awake || style === "丁寧")).sort((a, b) => a.hp - b.hp)[0];
    const hit = adj ?? (path[0] && live.find((m) => m.x === path[0].x && m.y === path[0].y));
    if (hit) {
      hit.hp -= dmg;
      if (hit.hp <= 0) { if (hit.boss) t.boss.push(hit.boss); else if (hit.native) t.tiers.push(hit.kind.tier); f.monsters = f.monsters.filter((m) => m !== hit); }
    } else {
      if (!path.length) {
        const to = (p: Pos) => bfsPath(f, me, p);
        const near = (ps: Pos[]) => ps.map(to).filter((p): p is Pos[] => !!p).sort((a, b) => a.length - b.length)[0];
        const down = known(f.stairsDown) ? to(f.stairsDown) : null;
        const chest = near(f.chests.filter((c) => !c.relic && known(c)));
        const foes = live.filter((m) => known(m) && (style === "丁寧" ? vis.has(mapIdx(f, m.x, m.y)) : style === "普通" && (m.boss === "gate" || m.boss === "area")));
        const foe = near(foes);
        if (style === "直行") path = (chest && chest.length <= 8 ? chest : null) ?? bfsPath(open, me, f.stairsDown)?.slice(0, 4) ?? [];
        else if (style === "普通") path = chest ?? (down ? foe ?? down : frontier(f, me)) ?? down ?? [];
        else path = foe ?? chest ?? frontier(f, me) ?? down ?? [];
        if (foe && path === foe) path = foe.slice(0, 3); // 動く相手は追い直す
        if (!path.length) { if (cheb(me, f.stairsDown) === 0) return t; t.stuck = true; return t; }
      }
      const next = path[0];
      if (!live.some((m) => m.x === next.x && m.y === next.y)) { me = path.shift()!; vis = computeFov(f, me); }
      if (cheb(me, f.stairsDown) === 0 && !path.length) {
        const rest = style === "直行" ? false : keeper() || f.chests.some((c) => !c.relic && known(c) && bfsPath(f, me, c)) || (style === "丁寧" && !!frontier(f, me));
        if (!rest) return t;
      }
    }
    resolveMonsters(f, me);
    planMonsters(f, me, rng);
  }
  t.stuck = true;
  return t;
}

// ---------- 歩く ----------
const trips = new Map<Style, Trip[][]>(); // [世界][深度-1]
for (const style of STYLES) {
  const all: Trip[][] = [];
  for (let s = 1; s <= WORLDS; s++) {
    const w = newWorld(s * 7919); w.difficulty = "normal";
    const run: Trip[] = [];
    for (let d = 1; d <= LAST; d++) run.push(walk(genFloor(w, d), style, s * 31 + d));
    all.push(run);
  }
  trips.set(style, all);
}

// ---------- 抽選（今の loot.ts と、公開中の v0.176.0 と同じ率。階と歩き方は同じものを使う） ----------
type Got = { kill: number; chest: number; elite: number; fixed: number; relic: number; pity: number }; // relic は宝箱と主の内数。pity は救済で武具に替わった箱（chest の内数）
const total = (g: Got) => g.kill + g.chest + g.elite + g.fixed;
type Roll = (t: Trip, rng: ReturnType<typeof makeRng>, trail: GearTrail) => Got;
/** 今の loot.ts。order が null なら救済なし（1c の率そのもの）。 */
const now = (order: "箱が先" | "敵が先" | null): Roll => (t, rng, kept) => {
  const g: Got = { kill: 0, chest: 0, elite: 0, fixed: 0, relic: 0, pity: 0 }, trail = order ? kept : { floors: 0 };
  const kills = () => { for (let i = 0; i < t.tiers.length; i++) if (rollKillGear(t, { native: true }, rng, trail)) g.kill++; };
  const chests = () => { for (let i = 0; i < t.chests; i++) { if (!order) trail.floors = 0; const due = trail.floors > DRY_FLOORS_MAX, l = rollChest(t.depth, rng, trail, { keepsake: () => 1, story: () => 1 }); if ("item" in l) { g.chest++; if (l.kind === "artifact") g.relic++; else if (due) g.pity++; } } };
  const bosses = () => { for (const b of t.boss) { const r = rollBossGear(t.depth, b, rng, trail), n = (r.gear ? 1 : 0) + (r.artifact ? 1 : 0); if (b === "elite") g.elite += n; else g.fixed += n; if (r.artifact) g.relic++; } };
  // 箱が先＝宝箱 → 通常敵 → 中ボス・関所・主。敵が先＝通常敵 → 中ボス・関所・主 → 宝箱。救済なしは前と同じ順（通常敵 → 宝箱 → 主など）
  if (order === "箱が先") chests();
  kills();
  if (order === "敵が先") bosses();
  if (order !== "箱が先") chests();
  if (order !== "敵が先") bosses();
  return g;
};
const before: Roll = (t, rng) => {
  const g: Got = { kill: 0, chest: 0, elite: 0, fixed: 0, relic: 0, pity: 0 }, rel = t.depth < 20 ? 0 : Math.min(0.18, 0.04 + (t.depth - 20) * 0.004);
  for (const tier of t.tiers) if (rng.next() < 0.125 + (tier - 1) * 0.03) g.kill++;
  for (const b of t.boss) if (b === "elite") { if (rng.next() < 0.7) g.elite++; } else { g.fixed++; if (b === "area" && t.depth >= 20 && rng.next() < 0.35 + (t.depth - 20) * 0.004) { g.fixed++; g.relic++; } }
  for (let i = 0; i < t.chests; i++) if (rng.next() < rel) { g.chest++; g.relic++; } else { const r = rng.next(); if (r >= 0.27 && r < 0.58) g.chest++; }
  return g;
};
const pct = (v: number) => `${(v * 100).toFixed(0)}%`.padStart(4);
const at = (xs: number[], q: number) => xs[Math.min(xs.length - 1, Math.floor(xs.length * q))];
const longest = (empty: boolean[]) => { let best = 0, cur = 0; for (const e of empty) { cur = e ? cur + 1 : 0; best = Math.max(best, cur); } return best; };
const BANDS: [number, number][] = [[1, 10], [11, 20], [21, 30], [31, 40], [41, 50]];

for (const style of STYLES) {
  const all = trips.get(style)!, flat = all.flat();
  const ratio = (f: (t: Trip) => number, g: (t: Trip) => number) => flat.reduce((a, t) => a + f(t), 0) / flat.reduce((a, t) => a + g(t), 0);
  console.log(`\n■ ${style}：倒した通常敵 ${pct(ratio((t) => t.tiers.length, (t) => t.spawned))}・開けた箱 ${pct(ratio((t) => t.chests, (t) => t.chestsAll))}・1階 ${Math.round(ratio((t) => t.steps, () => 1))} 手（歩ききれなかった階 ${flat.filter((t) => t.stuck).length}/${flat.length}）`);
  const bossy = flat.filter((t) => isBossDepth(t.depth) || isGateDepth(t.depth));
  console.log(`  関所・主を倒した階 ${pct(bossy.filter((t) => t.boss.some((b) => b !== "elite")).length / bossy.length)}`);
  for (const [name, roll] of [["救済あり・箱が先", now("箱が先")], ["救済あり・敵が先", now("敵が先")], ["救済なし（1c）", now(null)], ["前の率", before]] as [string, Roll][]) {
    const rng = makeRng(20261217), sum = BANDS.map(() => ({ n: 0, kill: 0, chest: 0, elite: 0, fixed: 0, relic: 0, pity: 0, empty: 0 })), streakAll: number[] = [], streakBand: number[][] = BANDS.map(() => []), tail = [0, 0, 0, 0, 0, 0, 0], firstGear: number[] = [];
    for (const run of all) for (let d = 0; d < DRAWS; d++) {
      const trail: GearTrail = { floors: 0 }, got = run.map((t) => (trail.floors++, roll(t, rng, trail))), empty = got.map((g) => total(g) === 0);
      got.forEach((g, i) => { const b = sum[Math.floor(i / 10)]; b.n++; b.kill += g.kill; b.chest += g.chest; b.elite += g.elite; b.fixed += g.fixed; b.relic += g.relic; b.pity += g.pity; if (empty[i]) b.empty++; });
      streakAll.push(longest(empty));
      BANDS.forEach(([a, z], i) => { const l = longest(empty.slice(a - 1, z)); streakBand[i].push(l); for (let k = 1; k <= 6; k++) if (l >= k) tail[k]++; });
      firstGear.push(empty.findIndex((e) => !e) + 1);
    }
    streakAll.sort((a, b) => a - b); firstGear.sort((a, b) => a - b);
    console.log(`  [${name}] 1階あたりの武具（討伐＋宝箱＋中ボス＋主・関所）、うち秘宝／武具が無い階／10階の中で最も長い空振り（平均・9割が収まる）`);
    BANDS.forEach(([a, z], i) => { const b = sum[i], s = streakBand[i].sort((x, y) => x - y); console.log(`    深度${String(a).padStart(2)}〜${z}   ${((b.kill + b.chest + b.elite + b.fixed) / b.n).toFixed(2)}（${[b.kill, b.chest, b.elite, b.fixed].map((v) => (v / b.n).toFixed(2)).join("＋")}）うち秘宝 ${(b.relic / b.n).toFixed(2)}  ${pct(b.empty / b.n)}  ${(s.reduce((x, y) => x + y, 0) / s.length).toFixed(1)}階・${at(s, 0.9)}階`); });
    const n = all.length * DRAWS * BANDS.length;
    console.log(`    10階の中で空振りが続く割合: 2階以上 ${pct(tail[2] / n)}・3階以上 ${pct(tail[3] / n)}・4階以上 ${pct(tail[4] / n)}・5階以上 ${pct(tail[5] / n)}／深度1〜50の最長: 平均 ${(streakAll.reduce((x, y) => x + y, 0) / streakAll.length).toFixed(1)}階・9割が ${at(streakAll, 0.9)}階以内・最大 ${streakAll.at(-1)}階`);
    console.log(`    最初の武具: 半数が深度${at(firstGear, 0.5)}まで・9割が深度${at(firstGear, 0.9)}まで／救済で武具に替わった箱: 10階あたり ${(sum.reduce((x, b) => x + b.pity, 0) / sum.reduce((x, b) => x + b.n, 0) * 10).toFixed(2)} 個`);
  }
}

// ---------- 宝箱を開けて何が出るか（所見は本物の抽選） ----------
console.log("\n■ 宝箱1つの中身（拾得品は付与できたとき）");
const db = loadContent();
for (const depth of [5, 15, 25, 35, 45, 50]) {
  const w = newWorld(depth), rng = makeRng(depth), n: Record<string, number> = {}, N = 3000;
  for (let i = 0; i < N; i++) { const k = rollChest(depth, rng, { floors: 0 }, { keepsake: () => 1, story: () => rollChestOutcome(db, depth, rng, w, depth) }).kind; n[k] = (n[k] ?? 0) + 1; }
  console.log(`  深度${String(depth).padStart(2)}: ` + [["gear", "武具"], ["artifact", "秘宝"], ["keepsake", "拾得品"], ["story", "所見（金貨・薬・ひとこと）"], ["gold", "代わりの金貨"], ["trap", "罠"]].map(([k, l]) => `${l} ${((n[k] ?? 0) / N * 100).toFixed(1)}%`).join("・"));
}
