// 実ブラウザ E2E：亡骸の遺品と来歴（段階2の 2d／docs/stage-2-items-design.md §3.2.1・§4.0・§4.3・§11 の G15・G17〜G19）。engine の分は src/item-check.ts。
//   ①2つの入口（亡骸の場面・守り手のマス）から、受け取る・見送る。もう一方は、その場で閉じる。②盤面の値の6通り×入口。
//   ②b 番人の案内（眠り・目覚め・なし × 鎮魂）。②c 満杯で装備して、外した武器を入れ替える・置いていく。②d 鍛冶の話が、受け取れるときだけ「取り戻せる」と言う。
//   ③落ちる地点：窓の途中・世界だけ保存できない・潜行だけ古い。④襲名を2代続ける。⑤主を討つと来歴と刻銘が付く。⑥375×812 の収まり（--shots=フォルダ で画面を撮る）。
//   実行: cd proto && npm run build:web && PW_CHROMIUM="..." node --experimental-strip-types tools/e2e-heirloom.ts   （--only=文字列 で場面を絞る）
import { equipItem, markLordSlain, stowGear } from "../src/armory.ts";
import { genFloor, mapIdx, type Floor } from "../src/dungeon.ts";
import { forgeItem } from "../src/items.ts";
import { maxHp } from "../src/progression.ts";
import { encodeDive, encodeWorld } from "../src/save-format.ts";
import { createCharacter, fossilizeCurrent, newWorld } from "../src/world.ts";
import { ok, pool, start, type Records, type Scene, type Sheet } from "./e2e-inject.ts";

const NAME = "押しの長剣+2", HOLD = "ガレス";
type Ward = "asleep" | "awake" | "none";
type Row = { name: string; base: string; affix: string | null; enchant: number; history: unknown[] | null };
type FossilRow = { id: string; inherited: boolean; heirlooms: Row[] | null };
/** 先代ガレスが、主を1度討って銘を刻んだ長剣+2 を握って斃れた世界と、その亡骸のある階。@の右が遺品のマス・左が番人・上が亡骸。 */
function board(o: { ward?: Ward; resolved?: boolean; echo?: boolean; requiem?: boolean; inherited?: boolean; bag?: number; heirlooms?: boolean; lines?: number; held?: string} = {}): Records {
  const depth = 7, w = newWorld(20261230);
  w.difficulty = "normal"; w.homeUnlocked = true; w.flags.push("intro_seen");
  createCharacter(w, HOLD, "wanderer", { relation: "none" });
  equipItem(w, forgeItem("長剣", null, 2)!);
  for (let i = 0; i < (o.lines ?? 1); i++) { w.diveCount = i + 1; markLordSlain(w, 1, "沈黙のヴァイス"); }
  w.current!.depth = depth;
  const f = fossilizeCurrent(w, "grievous", { choice: "guard_relic" });
  if (o.heirlooms === false) delete f.heirlooms; // 名前（gearTags）だけが残った、旧い亡骸
  if (o.requiem) f.interventions.push({ type: "requiem", generation: 1 });
  if (o.inherited) f.interventions.push({ type: "inherit", generation: 1 });
  const ch = createCharacter(w, "ミラ", "wanderer", { relation: "none" });
  ch.level = 40; ch.depth = depth; ch.stats = { body: 16, power: 12, reason: 8, heart: 8 };
  equipItem(w, forgeItem(o.held ?? "短刀", null, 0)!); if (o.held === "崩し鶴嘴") w.lordGifts = ["mw_pick"]; // 主の名品を持つ世界には、受け取りの印がある
  for (let i = 0; i < (o.bag ?? 0); i++) stowGear(w, forgeItem("短刀", null, 1)!);
  const floor = genFloor(w, depth), x = Math.floor(floor.w / 2), y = Math.floor(floor.h / 2);
  for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) { const i = mapIdx(floor, x + dx, y + dy); floor.tiles[i] = Math.max(Math.abs(dx), Math.abs(dy)) < 4 ? 1 : 0; floor.explored[i] = true; }
  floor.monsters = []; floor.chests = []; floor.shrines = []; floor.hazards = [];
  floor.fossils = [{ id: "fe_h", fossilId: f.id, resolved: !!o.resolved, x, y: y - 1 }];
  const ward = o.ward ?? "asleep";
  floor.echo = o.echo === false ? null : { fossilId: f.id, x, y: y - 1, kind: "guard", loot: { x: x + 1, y }, ...(ward === "none" ? {} : { ward: { x: x - 1, y, awake: ward === "awake" } }) } as Floor["echo"];
  return { world: encodeWorld(w), dive: encodeDive("dive", { depth, hp: maxHp(ch), inAbyss: false, player: { x, y }, floor, cache: [[depth, floor]], pursuerCount: 0, turnsSinceFloor: 0 }) };
}

const at = (s: Sheet, re: RegExp) => { const i = s.buttons.findIndex((b) => re.test(b)); return i < 0 ? null : i; };
const HOW = { wear: /^装備する/, stow: /^荷物にしまう/, leave: /^見送る/ };
type How = keyof typeof HOW;
const INHERIT = /^(遺志を継ぐ|遺されたものを継ぐ)/;
const rule = (how: How, full?: RegExp) => (s: Sheet) => /拾い物/.test(s.head) ? at(s, HOW[how]) : /満杯/.test(s.head) && full ? at(s, full) : at(s, INHERIT) ?? at(s, /^奪う|^静かに受け取る|^受け取る/);
const takes = (saw: Sheet[]) => saw.filter((s) => /拾い物/.test(s.head) && s.text.includes("長剣")).length;
/** 守り手のマスを踏む。 */
const tile = async (p: Scene, how: How, stop?: (s: Sheet) => boolean, full?: RegExp) => { await p.T("bump", 1, 0); return p.drive(rule(how, full), stop); };
/** 亡骸の場面に入る。 */
const body = async (p: Scene, how: How, stop?: (s: Sheet) => boolean, full?: RegExp) => { await p.T("bump", 0, -1); return p.drive(rule(how, full), stop); };
const fossil = async (p: Scene): Promise<FossilRow> => ((await p.T("idState")) as { fossils: FossilRow[] }).fossils.find((f) => f.heirlooms || f.inherited)!;
/** 世界の中の、先代の長剣の数（手元・保管庫・亡骸）。 */
const swords = async (p: Scene) => { const s = await p.T("idState"), n = (r: Row[]) => r.filter((x) => x.base === "長剣").length; return { hand: n([...s.equipped, ...s.bag, ...s.stash]), body: n(s.fossils.flatMap((f: FossilRow) => f.heirlooms ?? [])) }; };
const is = async (p: Scene, label: string, hand: number, left: number) => { const n = await swords(p); ok(label, n.hand === hand && n.body === left, `手元${n.hand}・亡骸${n.body}`); };
/** 画面に見えているもの：描かれた「遺」「番」・覗いた文・試験用の盤面の読み取り。 */
const seen = async (p: Scene) => {
  const g = await p.page.evaluate(() => [...document.querySelectorAll("#grid .cell")].map((c) => c.textContent ?? ""));
  const loot: string = await p.T("peekAt", 1, 0), ward: string = await p.T("peekAt", -1, 0), b = await p.T("echoBoard");
  return { 遺: g.filter((c) => c === "遺").length, 番: g.filter((c) => c === "番").length, loot: /守り手の遺品/.test(loot), ward: /眠りの番人/.test(ward), board: { loot: b ? b.loot && !b.loot.taken : false, ward: b?.ward ? (b.ward.awake ? "awake" : "asleep") : "none", inMons: !!b?.wardInMons } };
};
const open = async (p: Scene, label: string, sleeper: boolean) => { const v = await seen(p); ok(`${label}: マスが描かれ、覗ける${sleeper ? "。眠る番人も" : "。眠る番人はいない"}`, v.遺 === 1 && v.loot && v.board.loot && v.ward === sleeper && v.番 === (sleeper ? 1 : 0), JSON.stringify(v)); };
/** マスも眠る番人も、描かれず・覗けず・踏んでも窓が出ず・番人のいた位置を通れる。 */
const shut = async (p: Scene, label: string) => {
  const v = await seen(p);
  ok(`${label}: マスも眠る番人も、描かれず、覗いても出ない`, v.遺 === 0 && v.番 === 0 && !v.loot && !v.ward && !v.board.loot && v.board.ward !== "asleep", JSON.stringify(v));
  const at0 = await p.T("playerAt");
  await p.T("bump", 1, 0); await p.wait(); const s1 = await p.sheet(), at1 = await p.T("playerAt");
  ok(`${label}: マスのあった所を踏んでも、窓が出ない`, !s1.shown && at1.x === at0.x + 1, `${s1.head}`);
  await p.T("bump", -1, 0); await p.wait(150); await p.T("bump", -1, 0); await p.wait(150);
  const at2 = await p.T("playerAt"); ok(`${label}: 番人のいた所を通れる`, at2.x === at0.x - 1, `${at0.x} → ${at2.x}`);
  await p.T("bump", 1, 0); await p.wait(150);
};
const crumbled = async (p: Scene) => (await p.logs()).filter((l) => /番人は(、)?静かに崩れ落ちた/.test(l)).length;
const clearLog = (p: Scene) => p.page.evaluate(() => document.querySelector("#log")!.replaceChildren());

const { scene, finish } = await start();
const shots = process.argv.find((a) => a.startsWith("--shots="))?.slice(8);
const jobs: [string, () => Promise<void>][] = [];
const job = (name: string, r: Records, f: (p: Scene) => Promise<void>, viewport?: { width: number; height: number }) => jobs.push([name, async () => { const p = await scene(viewport); await p.boot(r); await f(p); await p.ctx.close(); }]);

// ① 再起動なし：2つの入口 × 受け取る・見送る
for (const how of ["wear", "stow", "leave"] as How[]) {
  const hand = how === "leave" ? 0 : 1;
  job(`マスから ${how}`, board(), async (p) => {
    await open(p, `マスから ${how}`, true);
    await p.T("bump", -1, 0); await p.wait(150);
    ok(`マスから ${how}: 眠る番人が、道を塞いでいる`, (await p.logs()).some((l) => /眠ったまま道を塞いでいる/.test(l)));
    const saw = await tile(p, how), w = saw.find((s) => /拾い物/.test(s.head));
    ok(`マスから ${how}: 拾い物の窓に、来歴が出る`, !!w?.text.includes(`――第1代${HOLD}、深度10の主（沈黙のヴァイスの成れの果て）を討つ`), w?.text);
    await is(p, `マスから ${how}: 長剣は世界に1つ`, hand, 1 - hand);
    const f = await fossil(p), v = await seen(p);
    ok(`マスから ${how}: 継承の記録が付き、番人が目覚めている`, f.inherited && v.board.ward === "awake" && v.board.inMons && !v.board.loot && v.遺 === 0, JSON.stringify(v.board));
    if (how !== "leave") {
      const s = await p.st(), it = [...s.equipped, ...s.bag].find((x) => x.base === "長剣")!;
      ok(`マスから ${how}: 銘・強化・来歴がそのまま`, it.name === NAME && it.affix === "push" && it.enchant === 2 && it.history?.length === 1 && it.history[0].bearer === HOLD && s.equipped.some((x) => x.base === "長剣") === (how === "wear"), JSON.stringify(it));
    }
    await clearLog(p);
    const b = await body(p, "wear");
    ok(`マスから ${how}: そのあと亡骸の場面に入っても、継承は出ない`, b.length > 0 && !b.some((s) => at(s, INHERIT) !== null) && !takes(b), b[0]?.buttons.join("¦"));
    ok(`マスから ${how}: 目覚めた番人は残り、崩れ落ちた一行は出ない`, (await seen(p)).board.inMons && (await crumbled(p)) === 0);
    await is(p, `マスから ${how}: 増えない`, hand, 1 - hand);
  });
  job(`亡骸から ${how}`, board(), async (p) => {
    const saw = await body(p, how);
    ok(`亡骸から ${how}: 拾い物の窓が1回`, takes(saw) === 1, saw.map((s) => s.head).join(" → "));
    await is(p, `亡骸から ${how}: 長剣は世界に1つ`, hand, 1 - hand);
    ok(`亡骸から ${how}: 継承の記録が付き、番人の崩れ落ちた一行が1回`, (await fossil(p)).inherited && (await crumbled(p)) === 1);
    await shut(p, `亡骸から ${how}`);
    ok(`亡骸から ${how}: 番人は目覚めていない`, !(await seen(p)).board.inMons);
    await p.T("gotoDepth", 6); await p.drive(); await p.T("gotoDepth", 7); await p.drive();
    const v = await seen(p); ok(`亡骸から ${how}: 別の階へ行って戻っても、出ない`, !!(await p.T("echoBoard")) && !v.board.loot && v.board.ward === "none" && v.遺 === 0 && v.番 === 0, JSON.stringify(v));
    await p.T("idOpen", "door"); await p.tap(/扉をくぐる/); await p.drive(); await p.T("restorePortalNow"); await p.drive();
    const q = await seen(p); ok(`亡骸から ${how}: 帰還の扉で街へ行って戻っても、出ない`, !!(await p.T("echoBoard")) && !q.board.loot && q.board.ward === "none" && q.遺 === 0 && q.番 === 0, JSON.stringify(q));
    await is(p, `亡骸から ${how}: 増えない`, hand, 1 - hand);
  });
}
job("鎮めた亡骸", board({ requiem: true }), async (p) => {
  await tile(p, "stow");
  await is(p, "鎮めた亡骸のマスから: 長剣は手元に1つ", 1, 0);
  ok("鎮めた亡骸のマスから: 番人は目覚めず、崩れ落ちた一行が1回", !(await seen(p)).board.inMons && (await crumbled(p)) === 1);
  await shut(p, "鎮めた亡骸のマスから");
});
job("やめておく", board(), async (p) => {
  await p.T("bump", 1, 0); await p.drive();
  await is(p, "マスで「やめておく」: 亡骸に残る", 0, 1);
  ok("マスで「やめておく」: 継承の記録も付かない", !(await fossil(p)).inherited);
  await open(p, "マスで「やめておく」", true);
});

// ② 盤面の値の6通り（世界が古く、潜行が新しい）。受け取れるのは、どの組でも1回
for (const resolved of [false, true]) for (const ward of ["asleep", "awake", "none"] as Ward[]) for (const first of ["body", "tile"] as const) {
  if (resolved && first === "body") continue;
  const tag = `盤面〈亡骸の場面 ${resolved ? "解決済み" : "未解決"}・番人 ${{ asleep: "眠り", awake: "目覚め", none: "なし" }[ward]}〉${first === "body" ? "亡骸から" : "マスから"}`;
  job(tag, board({ ward, resolved }), async (p) => {
    await open(p, tag, ward === "asleep");
    if (resolved) { await p.T("bump", 0, -1); await p.wait(); ok(`${tag}: 亡骸の場面は開かない`, !(await p.sheet()).shown); await p.T("bump", 0, 1); await p.wait(150); }
    const saw = first === "body" ? await body(p, "stow") : await tile(p, "stow");
    ok(`${tag}: 受け取れる`, takes(saw) === 1);
    await is(p, `${tag}: 長剣は手元に1つ`, 1, 0);
    const v = await seen(p);
    ok(`${tag}: 番人が新しく目覚めるのは、眠る番人のいるマスから奪ったときだけ`, v.board.inMons === (first === "tile" && ward === "asleep"), JSON.stringify(v.board));
    ok(`${tag}: 崩れ落ちた一行は、眠る番人がいて亡骸から継いだときだけ`, (await crumbled(p)) === (first === "body" && ward === "asleep" ? 1 : 0));
    if (first === "body") await shut(p, tag);
    else if (!resolved) { const b = await body(p, "stow"); ok(`${tag}: もう片方（亡骸の場面）は、継承を出さない`, b.length > 0 && !b.some((s) => at(s, INHERIT) !== null)); }
    await is(p, `${tag}: 増えない`, 1, 0);
  });
}
for (const o of [{ inherited: true }, { heirlooms: false }] as const) {
  const tag = "inherited" in o ? "世界に継承の記録があり、潜行が古い（見送ったあと）" : "名前だけの亡骸";
  job(tag, board(o), async (p) => {
    await shut(p, tag);
    const b = await body(p, "stow");
    ok(`${tag}: 亡骸の場面から、品は出ない`, b.length > 0 && !takes(b) && ("heirlooms" in o || !b.some((s) => at(s, INHERIT) !== null)));
    await is(p, `${tag}: 長剣は手元に無い`, 0, "inherited" in o ? 1 : 0);
  });
}
job("残響を置く条件", board({ echo: false }), async (p) => {
  await p.T("clearEchoFossils"); const id = await p.T("injectEchoFossil", "guard_relic", 2, 0, { gear: "長剣" });
  ok("実物の遺品を持つ亡骸には、守り手の残響が置かれる", (await p.T("runEchoSelection")) === id);
  await p.T("clearEchoFossils"); await p.T("injectEchoFossil", "guard_relic", 2, 0, { gear: "長剣", nameOnly: true });
  ok("対照: 品の名前だけの亡骸には、置かれない", (await p.T("runEchoSelection")) === null);
});

// ②b 番人の案内：眠る番人がいて、鎮めていないときだけ「目を覚ます」と言う（起きない目覚めを予告しない。#434 P2-01）
for (const ward of ["asleep", "awake", "none"] as Ward[]) for (const requiem of [false, true]) {
  const tag = `案内〈番人 ${{ asleep: "眠り", awake: "目覚め", none: "なし" }[ward]}・${requiem ? "鎮めた" : "鎮めていない"}〉`, sleeps = ward === "asleep", warns = sleeps && !requiem;
  job(tag, board({ ward, requiem }), async (p) => {
    const loot: string = await p.T("peekAt", 1, 0), who: string = await p.T("peekAt", -1, 0), body0: string = await p.T("peekAt", 0, -1);
    ok(`${tag}: マスを覗いた文が、起きることと合う`, /守り手の遺品/.test(loot) && /目を覚ます/.test(loot) === warns && /眠る番人は、いない/.test(loot) === (!sleeps && !requiem) && /静かに受け取れる/.test(loot) === requiem, loot);
    ok(`${tag}: 番人を覗いた文が、起きることと合う`, /眠りの番人/.test(who) === sleeps && /目を覚ます/.test(who) === warns, who);
    ok(`${tag}: 亡骸を覗いた文が、いない番人を眠っていると言わない`, /守り手の残響/.test(body0) && /番人が眠る/.test(body0) === sleeps, body0);
    await p.T("bump", 1, 0); await p.wait(); const w = await p.sheet();
    ok(`${tag}: 窓と選択肢が、起きることと合う`, /守り手の残響/.test(w.head) && /目を覚ます/.test(w.text) === warns && /眠る番人が守っている/.test(w.text) === warns && w.buttons[0] === (requiem ? "静かに受け取る" : sleeps ? "奪う（番人が目を覚ます）" : "受け取る"), `${w.text}¦${w.buttons.join("¦")}`);
    await p.drive(rule("stow"));
    ok(`${tag}: 番人が目覚めるのは、そう案内したときだけ`, (await seen(p)).board.inMons === warns);
    await is(p, `${tag}: 受け取れる`, 1, 0);
    const after: string = await p.T("peekAt", 0, -1); ok(`${tag}: 受け取ったあと、亡骸を覗いた文は遺品が無いと言う`, /もうここには無い/.test(after) && !/番人が眠る/.test(after), after);
  });
}

// ②c 満杯で「装備する」：着ける品と外す品の名を出し、外した品を入れ替える・置いていく（#434 P1-01）
const WORN = { 短刀: "短刀", 名品: "崩し鶴嘴", 未鑑定の荷物: "短刀" } as const;
for (const [from, go] of [["マス", tile], ["亡骸", body], ["拾い物", null]] as const) for (const [kind, old] of Object.entries(WORN)) for (const act of ["入れ替える", "置いていく"] as const) {
  const tag = `満杯で装備 ${from}・${kind}・${act}`, got = go ? "長剣" : "刺突槍", hidden = kind === "未鑑定の荷物";
  job(tag, board({ bag: hidden ? 22 : 23, held: old }), async (p) => {
    if (hidden) await p.T("idStow", "戦斧", "push", 0);
    const s0 = await p.st(), stop = (s: Sheet) => /満杯/.test(s.head);
    ok(`${tag}: 初めは満杯で、${old}を握っている`, s0.used === s0.cap && s0.equipped.some((x) => x.base === old), `${s0.used}/${s0.cap}`);
    let saw: Sheet[]; if (go) saw = await go(p, "wear", stop); else { await p.T("idPickup", got, null, 0); await p.wait(); saw = await p.drive(rule("wear"), stop); }
    const pick = saw.find((s) => /拾い物/.test(s.head))!, wear = pick.buttons.find((b) => HOW.wear.test(b)) ?? "";
    ok(`${tag}: 装備の選択肢が、外す品の名と、荷物がいっぱいなことを言う`, wear.includes(old) && /いっぱい/.test(wear) && !/は荷物へ/.test(wear), wear);
    const w = await p.sheet(), last = w.buttons.at(-1)!;
    ok(`${tag}: 満杯の窓に、着ける品と外す品の名が出る`, stop(w) && new RegExp(`装備する：[^\\n]*${got}`).test(w.text) && w.text.includes(`外す：${old}`), w.text);
    ok(`${tag}: どの選択肢も、外した${old}がどうなるかを名で言い、「これ」と言わない`, w.buttons.every((b) => b.includes(`外した「${old}」`) && !b.includes("これ")) && last === `外した「${old}」を置いていく（失う）`, `${w.buttons[0]} … ${last}`);
    if (hidden) { const b = w.buttons.find((x) => /未鑑定/.test(x)) ?? ""; ok(`${tag}: 荷物の未鑑定の品は、銘を伏せたまま並ぶ`, /戦斧/.test(b) && !/押しの|押し出し/.test(b), b); }
    const mid = await p.st();
    if (go) ok(`${tag}: 選ぶ前には、装備も荷物も継承の記録も変わらない`, JSON.stringify([mid.equipped, mid.bag]) === JSON.stringify([s0.equipped, s0.bag]) && !(await fossil(p)).inherited);
    await p.drive((s) => stop(s) ? (act === "置いていく" ? s.buttons.length - 1 : 0) : null);
    const check = async (when: string) => {
      const s1 = await p.st(), n = (r: { base: string }[], b: string) => r.filter((x) => x.base === b).length, kept = act === "入れ替える";
      const dropped = s0.bag[0].base; // 入れ替えで置いたのは、荷物の先頭
      ok(`${tag}${when}: ${got}を装備し、外した${old}は${kept ? "荷物にある" : "どこにも無い"}`, s1.equipped.some((x) => x.base === got) && !s1.equipped.some((x) => x.base === old) && n(s1.bag, old) === n(s0.bag, old) + (kept ? 1 : 0) - (kept && dropped === old ? 1 : 0) && s1.bag.length === s0.bag.length, `荷物${s1.bag.length}・${old}${n(s1.bag, old)}`);
      if (go) { await is(p, `${tag}${when}: 長剣は世界に1つ`, 1, 0); ok(`${tag}${when}: 継承の記録が付く`, (await fossil(p)).inherited); }
      ok(`${tag}${when}: 主の名品の印は変わらない`, JSON.stringify(s1.gifts) === JSON.stringify(s0.gifts), JSON.stringify(s1.gifts));
    };
    await check(""); if (act === "置いていく") ok(`${tag}: 置いていった品の名が、ログに出る`, (await p.logs()).some((l) => l.includes(`${old} は置いていった`)));
    await p.T("step"); await p.drive(); await p.boot(); await check(" → 再起動");
  });
}
job("空きがあれば装備", board(), async (p) => {
  const saw = await tile(p, "wear"), s = await p.st();
  ok("対照: 荷物に空きがあれば、「今の武器は荷物へ」と言い、満杯の窓は出ず、短刀は荷物に入る", saw.some((x) => x.buttons.includes("装備する（今の武器は荷物へ）")) && !saw.some((x) => /満杯/.test(x.head)) && s.bag.some((x) => x.base === "短刀"), saw.map((x) => x.head).join(" → "));
});

// ②d 鍛冶の話：「取り戻せる」と言うのは、受け取れるとき（heirloomOpen）だけ（#434 P2-02）
const smith = (o: { heirlooms?: "none" | "unset"; inherited?: boolean; retired?: boolean }): Records => {
  const w = newWorld(20261230); w.difficulty = "normal"; w.homeUnlocked = true; w.flags.push("intro_seen");
  createCharacter(w, HOLD, "wanderer", { relation: "none" }); equipItem(w, forgeItem("長剣", null, 2)!); w.current!.depth = 7;
  const f = fossilizeCurrent(w, "grievous", { choice: "guard_relic" });
  if (o.heirlooms === "unset") delete f.heirlooms; else if (o.heirlooms === "none") f.heirlooms = [];
  if (o.inherited) f.interventions.push({ type: "inherit", generation: 1 });
  createCharacter(w, "ミラ", "wanderer", { relation: "blood", ancestorFossilId: f.id });
  return { world: encodeWorld(w), dive: null };
};
for (const [what, o, can] of [["取り戻せる", {}, true], ["もう取り戻した", { heirlooms: "none", inherited: true }, false], ["見送った", { inherited: true }, false], ["遺品が未設定", { heirlooms: "unset" }, false]] as const) job(`鍛冶の話 ${what}`, smith(o), async (p) => {
  await p.T("idOpen", "smithLore"); await p.wait(); const t = (await p.sheet()).text;
  ok(`鍛冶の話〈${what}〉: ${can ? "取り戻せると言う" : "思い出だけを言い、取り戻せるとは言わない"}`, t.includes("長剣+2") && /取り戻せる/.test(t) === can && /血の中へ戻ってくる/.test(t) === can, t);
});
job("鍛冶の話 襲名のあと", board({ echo: false }), async (p) => {
  await p.boot(heirs); await p.T("idOpen", "retire"); await p.drive((s) => /退隠/.test(s.head) ? 0 : at(s, new RegExp(`^${HOLD}の家督を襲名`)));
  await p.T("idOpen", "smithLore"); await p.wait(); const t = (await p.sheet()).text;
  ok("鍛冶の話〈襲名で受け継いだあと〉: 取り戻せるとは言わない", t.includes(HOLD) && t.includes("長剣") && !/取り戻せる|戻ってくる/.test(t), t);
});

// ③ 落ちる地点
for (const [from, go] of [["マス", tile], ["亡骸", body]] as const) {
  job(`窓の途中 ${from}`, board({ bag: 23 }), async (p) => {
    await go(p, "stow", (s) => /拾い物/.test(s.head));
    ok(`${from}: 窓の途中では、継承の記録が無い`, !(await fossil(p)).inherited);
    await p.boot(await p.records());
    ok(`${from}: 拾い物の窓の途中で再起動しても、継承の記録が無い`, !(await fossil(p)).inherited);
    await is(p, `${from}: 拾い物の窓の途中で再起動: 亡骸にある`, 0, 1);
    await go(p, "stow", (s) => /満杯/.test(s.head));
    ok(`${from}: 満杯の窓でも、まだ何も書かれていない`, /満杯/.test((await p.sheet()).head) && !(await fossil(p)).inherited && (await p.st()).bag.length === 23);
    await p.boot(await p.records());
    await is(p, `${from}: 満杯の窓の途中で再起動: 亡骸にある`, 0, 1);
    await go(p, "stow", undefined, /を置いて入れ替える/);
    await is(p, `${from}: もう一度受け取れて、1つだけ`, 1, 0);
    ok(`${from}: 入れ替えで置いた短刀が1つ減った`, (await p.st()).bag.filter((x) => x.base === "短刀").length === 22);
  });
  job(`潜行だけ古い ${from}`, board(), async (p) => {
    for (const how of ["stow", "leave"] as How[]) {
      const tag = `${from}から${how === "stow" ? "受け取った" : "見送った"}あと、潜行だけ古い`;
      await p.boot(board()); const old = await p.records();
      await go(p, how); await p.T("step"); await p.drive();
      await p.boot({ world: (await p.records()).world, dive: old.dive });
      await shut(p, tag);
      const b = await body(p, "stow"); ok(`${tag}: 亡骸の場面は、継承を出さない`, b.length > 0 && !b.some((s) => at(s, INHERIT) !== null));
      await is(p, `${tag}: 増えない`, how === "stow" ? 1 : 0, how === "stow" ? 0 : 1);
    }
  });
}
job("世界だけ保存できない マス", board(), async (p) => {
  await p.failSave("world"); await tile(p, "stow"); await p.T("clearMons"); await p.T("step"); await p.drive();
  await is(p, "世界だけ保存できない（マス）: メモリでは手元に1つ", 1, 0);
  await p.boot();
  await is(p, "世界だけ保存できない（マス）→ 再起動: 受け取る前に戻る", 0, 1);
  const v = await seen(p); ok("世界だけ保存できない（マス）→ 再起動: マスが出て、番人は目覚めた扱い（眠っていない）", v.board.loot && v.遺 === 1 && !v.ward && v.board.ward === "awake", JSON.stringify(v));
  const words: string = await p.T("peekAt", 1, 0); ok("世界だけ保存できない（マス）→ 再起動: 覗いた文が、もう起きない目覚めを予告しない", /守り手の遺品/.test(words) && !/目を覚ます/.test(words), words);
  await tile(p, "stow");
  await is(p, "世界だけ保存できない（マス）: 同じ潜行で、1回だけ受け取れる", 1, 0);
  ok("世界だけ保存できない（マス）: 番人は、もう一度は目覚めない", !(await seen(p)).board.inMons);
  await shut(p, "世界だけ保存できない（マス）: 受け取り直したあと");
});
job("世界だけ保存できない 亡骸", board(), async (p) => {
  await p.failSave("world"); await body(p, "stow"); await p.T("step"); await p.drive();
  await is(p, "世界だけ保存できない（亡骸）: メモリでは手元に1つ", 1, 0);
  await p.boot();
  await is(p, "世界だけ保存できない（亡骸）→ 再起動: 品は亡骸にある", 0, 1);
  await open(p, "世界だけ保存できない（亡骸）→ 再起動", true);
  await tile(p, "stow");
  await is(p, "世界だけ保存できない（亡骸）: 同じ階のマスから、1回だけ受け取れる", 1, 0);
});
job("世界だけ保存できない 残響なし", board({ echo: false }), async (p) => {
  const first = (await p.records()).dive; // 同じ世界の、受け取る前の盤面＝次にその亡骸と会ったとき
  await p.failSave("world"); await body(p, "stow"); await p.T("step"); await p.drive(); await p.boot();
  await is(p, "世界だけ保存できない（残響なし）→ 再起動: 品は亡骸にある", 0, 1);
  await p.T("bump", 0, -1); await p.wait(); ok("世界だけ保存できない（残響なし）: その階では、場面はもう開かない", !(await p.sheet()).shown);
  await p.boot({ world: (await p.records()).world, dive: first }); await body(p, "stow");
  await is(p, "世界だけ保存できない（残響なし）: 次に会ったとき、1回だけ受け取れる", 1, 0);
});

// ④ 襲名を2代続ける
const heirs = (() => { const w = newWorld(20261230); w.difficulty = "normal"; w.homeUnlocked = true; w.flags.push("intro_seen");
  createCharacter(w, HOLD, "wanderer", { relation: "none" }).level = 20; for (const it of [forgeItem("長剣", "hunt", 2)!, forgeItem("革鎧", null, 3)!]) equipItem(w, it);
  return { world: encodeWorld(w), dive: null }; })();
job("襲名2代", heirs, async (p) => {
  const heir = async () => { let list: string[] = []; await p.T("idOpen", "retire"); await p.drive((s) => { if (/退隠/.test(s.head)) return 0; const i = at(s, new RegExp(`^${HOLD}の家督を襲名`)); if (i !== null) list = s.buttons; return i; }); return list.find((b) => b.startsWith(HOLD)) ?? ""; };
  const one = await heir(), a = await p.st();
  ok("襲名1代目: 選択肢が、装備の相続を言う", /遺された装備を相続/.test(one), one);
  ok("襲名1代目: 先代の武器と防具を身につけている", a.equipped.some((x) => x.base === "長剣" && x.affix === "hunt" && x.enchant === 2) && a.equipped.some((x) => x.enchant === 3), a.equipped.map((x) => x.name).join("・"));
  await is(p, "襲名1代目: 長剣は世界に1つ", 1, 0);
  await clearLog(p);
  const two = await heir(), b = await p.st();
  ok("襲名2代目（同じ先代）: 選択肢が、装備の相続を言わない", !!two && !/装備/.test(two), two);
  ok("襲名2代目: 支給の短刀と革鎧だけ。装備を受け継いだログも出ない", b.equipped.map((x) => x.name).sort().join() === ["短刀", "革鎧"].sort().join() && !(await p.logs()).some((l) => /装備を受け継いだ/.test(l)), b.equipped.map((x) => x.name).join("・"));
  await is(p, "襲名2代目: 長剣は、1代目の遺品にある1つだけ", 0, 1);
});

// ⑤ 主を討つ：来歴と刻銘（討つ・鎮める・名を呼ぶ）
const lord = (() => { const w = newWorld(20261229); w.difficulty = "normal"; w.homeUnlocked = true; w.flags.push("intro_seen");
  const ch = createCharacter(w, "ミラ", "wanderer", { relation: "none" }); ch.level = 40; ch.depth = 10; ch.stats = { body: 16, power: 12, reason: 8, heart: 8 }; equipItem(w, forgeItem("長剣", null, 1)!);
  const floor = genFloor(w, 10), boss = floor.monsters.find((m) => m.boss === "area")!; floor.monsters = [boss]; floor.fossils = []; floor.chests = []; floor.shrines = [];
  if (boss.fossilId) ch.bonds.push({ entityRef: boss.fossilId, value: 1, unfinished: false });
  return { world: encodeWorld(w), dive: encodeDive("dive", { depth: 10, hp: maxHp(ch), inAbyss: false, player: { ...floor.stairsUp }, floor, cache: [], pursuerCount: 0, turnsSinceFloor: 0 }) }; })();
for (const how of ["討つ", "鎮める", "名を呼ぶ"]) job(`主を${how}`, lord, async (p) => {
  await p.T("killAreaBoss"); await p.T("step"); await p.drive((s) => /決着/.test(s.head) ? at(s, new RegExp("^" + how)) : null);
  const it = (await p.st()).equipped.find((x) => x.base === "長剣")!, h = it.history?.[0];
  if (how === "討つ") {
    ok("主を討つ: 握っていた長剣に、来歴1行と「押しの」が刻まれる", it.name === "押しの長剣+1" && it.history?.length === 1 && h?.kind === "slew" && h.bearer === "ミラ" && !!h.host, JSON.stringify(it));
    ok("主を討つ: 刻まれたことがログに出る", (await p.logs()).some((l) => /押しの/.test(l)), (await p.logs()).slice(-4).join(" / "));
    await p.boot(); ok("主を討つ → 再起動: 来歴と刻銘が残る", (await p.st()).equipped.some((x) => x.name === "押しの長剣+1" && x.history?.length === 1));
  } else ok(`主を${how}: 来歴も刻銘も付かない（討っていない）`, it.name === "長剣+1" && !it.history, JSON.stringify(it));
});

// ⑥ 375×812：いちばん長い名前と、来歴8行
job("375×812", board({ lines: 9 }), async (p) => {
  const fit = () => p.page.evaluate(() => { const o = document.querySelector("#sheetButtons")!, sh = o.parentElement!; return sh.scrollWidth <= sh.clientWidth + 1 && [...o.querySelectorAll("button")].every((b) => { const r = b.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth + 0.5; }); });
  const reach = () => p.page.evaluate(() => { const b = [...document.querySelectorAll("#sheetButtons button")].at(-1)!; b.scrollIntoView({ block: "end" }); const r = b.getBoundingClientRect(); return r.bottom <= innerHeight + 0.5; });
  const shot = async (n: string) => { if (shots) await p.page.screenshot({ path: `${shots}/${n}.png` }); };
  await shot("guard-board");
  await tile(p, "stow", (s) => /拾い物/.test(s.head));
  const s = await p.sheet(); ok("375×812: 来歴8行の拾い物の窓が、横にはみ出さず、最後の選択肢まで届く", s.text.split("――第").length === 9 && (await fit()) && (await reach()), `${s.text.split("――第").length - 1}行`);
  await shot("history-pickup"); await p.drive(rule("stow"));
  await p.T("idOpen", "gear"); await p.tap(/長剣/); const g = await p.sheet();
  ok("375×812: 荷物の中の品の窓にも、来歴が出て収まる", g.text.split("――第").length === 9 && (await fit()) && (await reach())); await shot("history-bag");
  await p.boot(board({ lines: 9, bag: 23 })); await tile(p, "wear", (x) => /拾い物/.test(x.head));
  ok("375×812: 満杯のときの拾い物の窓が、横にはみ出さず、最後の選択肢まで届く", (await fit()) && (await reach())); await shot("full-pickup");
  await p.drive(rule("wear"), (x) => /満杯/.test(x.head));
  ok("375×812: 外す装備の行き先の窓が、横にはみ出さず、最後の選択肢まで届く", /満杯/.test((await p.sheet()).head) && (await fit()) && (await reach())); await shot("full-worn");
}, { width: 375, height: 812 });

const only = process.argv.find((a) => a.startsWith("--only="))?.slice(7);
await pool(only ? jobs.filter(([n]) => n.includes(only)) : jobs, 10);
await finish("e2e-heirloom");
