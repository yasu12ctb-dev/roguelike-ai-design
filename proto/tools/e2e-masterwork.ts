// 実ブラウザ E2E：名品（段階2の 2c／docs/stage-2-items-design.md §5・§9.4・§11 の G14）。engine の分は src/item-check.ts。
//   ①主を越える3つの決着（討つ・鎮める・名を呼ぶ）で、主の名品が1回だけ出る。見送れば次にまた出る。奉献の深度50・深度20の主では出ない。
//   ②§5 の落ちる地点：記録の差し替えで6つ、保存を失敗させて5つ。③保存が通っている死亡・退隠でも、同じ結果になる。
//   ④崩し鶴嘴の壁ぎわ ×1.3・行商の天秤の枠。⑤未鑑定の名品どうしの見え方・375×812 の収まり。
//   実行: cd proto && npm run build:web && PW_CHROMIUM="..." node --experimental-strip-types tools/e2e-masterwork.ts   （--only=文字列 で場面を絞る）
import { genFloor } from "../src/dungeon.ts";
import { forgeItem } from "../src/items.ts";
import { maxHp } from "../src/progression.ts";
import { encodeDive, encodeWorld } from "../src/save-format.ts";
import { createCharacter, newWorld } from "../src/world.ts";
import { ok, pool, start, type Records, type Scene, type Sheet } from "./e2e-inject.ts";

const PICK = "mw_pick";
/** 主が1体だけいる階の記録。人物は強く、昇級しない（窓を減らす）。bond＝主に宿る者と縁がある（「名を呼ぶ」が出る）。 */
function board(o: { depth?: number; abyss?: boolean; bond?: boolean; bag?: number } = {}): Records {
  const depth = o.depth ?? 10, w = newWorld(20261229);
  w.difficulty = "normal"; w.homeUnlocked = true; w.flags.push("intro_seen");
  const ch = createCharacter(w, "ミラ", "wanderer", { relation: "none" });
  ch.level = 40; ch.gold = 500; ch.depth = depth; ch.stats = { body: 16, power: 12, reason: 8, heart: 8 };
  ch.gearBag = Array.from({ length: o.bag ?? 0 }, () => forgeItem("短刀", null, 1)!);
  const floor = genFloor(w, depth, o.abyss ? { abyss: true } : undefined);
  const boss = floor.monsters.find((m) => m.boss === "area")!;
  floor.monsters = [boss]; floor.fossils = []; floor.chests = []; floor.shrines = [];
  if (o.bond && boss.fossilId) ch.bonds.push({ entityRef: boss.fossilId, value: 1, unfinished: false });
  return { world: encodeWorld(w), dive: encodeDive("dive", { depth, hp: maxHp(ch), inAbyss: !!o.abyss, player: { ...floor.stairsUp }, floor, cache: [], pursuerCount: 0, turnsSinceFloor: 0 }) };
}

type How = "討つ" | "鎮める" | "名を呼ぶ";
const isGift = (s: Sheet) => /拾い物/.test(s.head) && /ただならぬ気配の武器/.test(s.text);
const at = (s: Sheet, re: RegExp) => { const i = s.buttons.findIndex((b) => re.test(b)); return i < 0 ? null : i; };
/** 主を倒して手番を終え、出た窓を進める。take＝名品を荷物にしまう。戻り値＝名品の窓を見たか。 */
async function cross(p: Scene, o: { how?: How; take?: boolean; stop?: (s: Sheet) => boolean; full?: RegExp } = {}): Promise<{ offered: boolean; saw: Sheet[] }> {
  if (!(await p.T("killAreaBoss"))) return { offered: false, saw: [] };
  await p.T("step");
  const saw = await p.drive((s) => /決着/.test(s.head) ? at(s, new RegExp("^" + (o.how ?? "討つ"))) : isGift(s) && o.take !== false ? at(s, /荷物にしまう/) : /満杯/.test(s.head) && o.full ? at(s, o.full) : null, o.stop);
  return { offered: saw.some(isGift), saw };
}
const uniq = async (p: Scene) => { const s = await p.st(); return { gifts: s.gifts.filter((g) => g === PICK).length, n: [...s.bag, ...s.equipped, ...s.stash].filter((x) => x.unique === PICK).length }; };
const is = async (p: Scene, label: string, gifts: number, n: number) => { const u = await uniq(p); ok(label, u.gifts === gifts && u.n === n, `印${u.gifts}・品${u.n}`); };
/** 新しい潜行で、深度10の主のところへ行く。 */
async function again(p: Scene) {
  await p.T("forceDive"); await p.drive();
  await p.T("gotoDepth", 10); await p.drive();
  await p.T("setHp", 60);
}
/** 荷物の画面から、名品を置いていく。 */
async function drop(p: Scene) { await p.T("idOpen", "gear"); await p.tap(/ただならぬ気配の武器/); await p.tap(/置いていく/); await p.drive(); }
/** いまの人物が死んで、次の世代が街に立つまで。 */
async function die(p: Scene) { await p.T("setHp", 0); await p.T("step"); await p.drive((s) => /最後に、何を為す/.test(s.text) ? 3 : /継|血|弟子|系譜/.test(s.head + s.text) ? null : 0, undefined); }
/** 街へ戻って退隠し、次の世代が街に立つまで。 */
async function retire(p: Scene) { await p.T("idOpen", "surface"); await p.drive(); await p.T("idOpen", "retire"); await p.drive((s) => /退隠/.test(s.head) ? 0 : null); }

const { scene, finish } = await start();
const B = board();
const jobs: [string, () => Promise<void>][] = [];
const job = (name: string, r: Records, f: (p: Scene) => Promise<void>, viewport?: { width: number; height: number }) => jobs.push([name, async () => { const p = await scene(viewport); await p.boot(r); await f(p); await p.ctx.close(); }]);

// ① 3つの決着・見送り・出ない主
for (const how of ["討つ", "鎮める", "名を呼ぶ"] as How[]) job(`決着 ${how}`, board({ bond: true }), async (p) => {
  await is(p, `${how}: 越える前は、印も品も無い`, 0, 0);
  const r = await cross(p, { how });
  const g = r.saw.filter(isGift)[0];
  ok(`${how}: 主の名品の窓が1回出て、「装備する」は無い`, r.saw.filter(isGift).length === 1 && !!g && !g.buttons.some((b) => /装備する/.test(b)), g?.buttons.join("¦") ?? r.saw.map((s) => s.head).join(","));
  await is(p, `${how}: 荷物にしまうと、印と品が1つずつ`, 1, 1);
  const it = (await p.st()).bag.find((x) => x.unique === PICK);
  ok(`${how}: 未鑑定で、来歴に born の1行（越えた者と、宿っていた者の名）`, it?.hidden && it.history?.length === 1 && it.history[0].kind === "born" && it.history[0].bearer === "ミラ" && !!it.history[0].host && it.history[0].section === 1, JSON.stringify(it?.history));
});
job("見送り", B, async (p) => {
  ok("見送り: 1回目に出る", (await cross(p, { take: false })).offered);
  await is(p, "見送り: 印も品も無いまま", 0, 0);
  await again(p);
  ok("見送り: 次の潜行で越えると、また出る", (await cross(p)).offered);
  await is(p, "見送り: 受け取ると、印と品が1つずつ", 1, 1);
  await again(p);
  ok("受け取ったあとは、次の潜行で越えても出ない", !(await cross(p)).offered);
  await is(p, "受け取ったあとは、増えない", 1, 1);
});
job("深度20", board({ depth: 20 }), async (p) => { const r = await cross(p); await is(p, "深度20の主では、主の名品は出ない", 0, 0); ok("深度20の主は越えている", r.saw.length > 0); });
job("奉献の深度50", board({ depth: 50, abyss: true }), async (p) => { const r = await cross(p); await is(p, "奉献の潜行の主では、主の名品は出ない", 0, 0); ok("奉献の潜行の主は倒れている", r.saw.length > 0); });

// ② 記録の差し替え（§5）
job("地点1 待ち行列", B, async (p) => {
  await p.T("killAreaBoss"); // 縁の無い決着の窓の前＝手番の途中。何も保存されていない
  await p.boot();
  await is(p, "地点1 主を越えた直後に落ちる: 印も品も無い", 0, 0);
  ok("地点1: もう一度越えると出る", (await cross(p)).offered);
  await is(p, "地点1: 1つだけ", 1, 1);
});
job("地点2 窓", board({ bag: 23 }), async (p) => {
  const r = await cross(p, { stop: isGift });
  ok("地点2: 名品の窓で止めた", r.offered);
  const mid = await p.records(); // 窓が開いている間に保存された記録
  await p.boot(mid);
  await is(p, "地点2 窓の途中で落ちる: 印も品も無い", 0, 0);
  if (!(await p.T("bossPhaseA")).bossAlive) await again(p);
  const full = await cross(p, { stop: (s) => /満杯/.test(s.head) });
  ok("地点2: 荷物が満杯なので、入れ替えの窓が出る", /満杯/.test(full.saw.at(-1)?.head ?? ""), full.saw.map((s) => s.head).join(" → "));
  await p.boot(await p.records());
  await is(p, "地点2 満杯の入れ替えの窓の途中で落ちる: 印も品も無い", 0, 0);
  await again(p);
  ok("地点2: 次に越えると出る", (await cross(p, { full: /を置いて入れ替える/ })).offered);
  await is(p, "地点2: 1つだけ", 1, 1);
  ok("地点2: 入れ替えで置いた短刀が1つ減った", (await p.st()).bag.filter((x) => x.base === "短刀").length === 22);
});
job("地点3〜6 差し替え", B, async (p) => {
  const B0 = await p.records();
  await cross(p); await p.T("step"); await p.drive();
  await is(p, "受け取って保存した", 1, 1);
  const A = await p.records();
  await p.boot({ world: B0.world, dive: B0.dive });
  await is(p, "地点3・6 どちらの記録も古い: 受け取る前に戻る", 0, 0);
  ok("地点3・6: 越えると出る", (await cross(p)).offered);
  await is(p, "地点3・6: 1つだけ", 1, 1);
  await p.boot({ world: A.world, dive: B0.dive });
  await is(p, "地点4 世界が新しい: 印と品が残っている", 1, 1);
  ok("地点4: 盤面では主が生きている", (await p.T("bossPhaseA")).bossAlive);
  ok("地点4: 主を越え直しても、出ない", !(await cross(p)).offered);
  await is(p, "地点4: 増えない", 1, 1);
  await p.boot({ world: B0.world, dive: A.dive });
  await is(p, "地点5 潜行が新しい: 印も品も無い", 0, 0);
  ok("地点5: 盤面では主が倒れている", !(await p.T("bossPhaseA")).bossAlive);
  await again(p);
  ok("地点5: 次の潜行で越えると出る", (await cross(p)).offered);
  await is(p, "地点5: 1つだけ", 1, 1);
});

// ② 保存の失敗（§5）
job("失敗1 そのまま再起動", board({ bag: 23 }), async (p) => {
  await p.failSave("world"); // 世界の記録だけが書けない＝潜行の記録だけが新しくなる
  ok("失敗1: 名品が出る", (await cross(p, { full: /を置いて入れ替える/ })).offered);
  await is(p, "失敗1: メモリでは、印と品が1つずつ", 1, 1);
  ok("失敗1: 満杯の入れ替えで、短刀を1つ置いた", (await p.st()).bag.filter((x) => x.base === "短刀").length === 22);
  await p.boot();
  await is(p, "失敗1 再起動すると、印も品も無い", 0, 0);
  ok("失敗1: 置いた短刀が、荷物に戻っている", (await p.st()).bag.filter((x) => x.base === "短刀").length === 23);
  await again(p);
  ok("失敗1: 次の潜行で越えると出る", (await cross(p, { full: /を置いて入れ替える/ })).offered);
  await is(p, "失敗1: 1つだけ", 1, 1);
});
/** 受け取ったあとの失い方ごとに、保存が失敗していた場合と、通っていた場合で、同じ結果になる。 */
const after: [string, ((p: Scene) => Promise<void>) | null, number][] = [["失敗2 復旧する", null, 1], ["失敗3 名品を置く", drop, 0], ["失敗4 装備せずに死ぬ", die, 0], ["失敗5 退隠する", retire, 0]];
for (const [name, lose, left] of after) for (const fail of lose ? [true, false] : [true]) job(`${name}${fail ? "" : "（保存は通っている）"}`, B, async (p) => {
  const tag = `${name}${fail ? "" : "（保存は通っている）"}`;
  if (fail) await p.failSave("all");
  ok(`${tag}: 名品を受け取る`, (await cross(p)).offered);
  await is(p, `${tag}: 印と品が1つずつ`, 1, 1);
  if (fail) await p.failSave(name.startsWith("失敗2") || name.startsWith("失敗3") ? "all" : null); // 死ぬ・退隠するときの保存は通る
  if (lose) await lose(p);
  await p.failSave(null);
  if (!lose || lose === drop) { await p.T("step"); await p.drive(); await p.T("idOpen", "surface"); await p.drive(); } // 復旧したあとの保存（街へ戻る）
  if (lose && lose !== drop) ok(`${tag}: 代が替わった`, (await p.st()).gen === 2, `第${(await p.st()).gen}世代`);
  await p.boot();
  await is(p, `${tag} → 再起動: 印は残り、品は${left ? "ある" : "無い"}`, 1, left);
  await again(p);
  const r = await cross(p);
  ok(`${tag}: 主を越え直しても、出ない`, r.saw.length > 0 && !r.offered);
  await is(p, `${tag}: 越え直しても、印と品の数は変わらない`, 1, left);
});

// ④ 挙動
job("崩し鶴嘴と天秤", B, async (p) => {
  await p.T("clearMons");
  /** 隣の敵へ1回斬って、与えた傷を返す。r＝床の広さ（1なら、隣の敵の向こうが壁）。 */
  const hit = async (base: string, r: number) => {
    await p.T("afxArena", r);
    await p.T("afxWear", base, null, 3);
    const id = await p.T("afxSpawn", 1, 0, { hp: 400, maxHp: 1000, dmg: 0 });
    await p.T("afxDir", 1, 0); await p.wait(120);
    return 400 - ((await p.T("afxMons")) as { id: string; hp: number }[]).find((m) => m.id === id)!.hp;
  };
  const wallPick = await hit("崩し鶴嘴", 1), wallSword = await hit("長剣", 1), openPick = await hit("崩し鶴嘴", 4), openSword = await hit("長剣", 4);
  ok("壁ぎわの敵へは、崩し鶴嘴が ×1.3", wallPick === Math.round(wallSword * 1.3) && wallSword > 0, `${wallPick} と ${wallSword}`);
  ok("開けた場所の敵へは、同じ攻撃の長剣と同じ", openPick === openSword && openSword === wallSword, `${openPick} と ${openSword}`);
  await p.T("afxArena", 1); await p.T("afxWear", "長剣", null, 3); await p.T("afxStow", "崩し鶴嘴", null, 3);
  const id = await p.T("afxSpawn", 1, 0, { hp: 400, maxHp: 1000, dmg: 0 }); await p.T("afxDir", 1, 0); await p.wait(120);
  ok("荷物の中の崩し鶴嘴は効かない", 400 - (await p.T("afxMons")).find((m: { id: string }) => m.id === id).hp === wallSword);
  // 行商の天秤
  await p.T("idReset", 500, 0); await p.T("afxWear", "行商の天秤", null, 0);
  await p.T("idFill", "短刀", null, 1);
  const s0 = await p.st();
  await p.T("idPickup", "雷鳴の魔剣", "?", 1); await p.wait();
  await p.tap(/荷物にしまう/);
  const s1 = await p.st();
  ok("天秤: 満杯でも、未鑑定の品を1つ、入れ替えなしで持てる", s0.used === s0.cap && s1.used === s1.cap && s1.bag.length === s0.bag.length + 1 && !(await p.sheet()).shown, `${s1.used}/${s1.cap}・${s1.bag.length}点`);
  await p.T("idPickup", "業炎の魔刀", "?", 1); await p.tap(/荷物にしまう/);
  const full = await p.sheet();
  ok("天秤: 2つめは、入れ替えの窓になる", /満杯/.test(full.head), full.head);
  await p.drive();
  await p.T("idPickup", "長剣", null, 1); await p.tap(/荷物にしまう/);
  const f2 = await p.sheet();
  ok("天秤: 枠を使っていない品は、置く候補に出ない", /満杯/.test(f2.head) && !f2.buttons.some((b) => /ただならぬ気配/.test(b)) && f2.buttons.some((b) => /短刀/.test(b)), `${f2.buttons.length}択`);
  await p.drive();
  await p.T("idReset", 500, 0); await p.T("afxWear", "革袋", null, 0); await p.T("idFill", "短刀", null, 1);
  await p.T("idPickup", "雷鳴の魔剣", "?", 1); await p.tap(/荷物にしまう/);
  ok("革袋なら、1つめから入れ替えの窓になる", /満杯/.test((await p.sheet()).head));
});
// ⑤ 見え方：同じ枠の未鑑定の名品を、同じ初期状態から同じ手順で歩き、窓・一覧・ログの文字を全部比べる（G6）
const HID = "ただならぬ気配の武器";
/** 1つの名品で歩く。out＝見えた文字。bad＝成り立たなかった操作（1つでもあれば、文字が同じでも合格にしない）。 */
async function walk(p: Scene, base: string): Promise<{ out: string[]; bad: string[] }> {
  const out: string[] = [], bad: string[] = [];
  const must = (what: string, cond: unknown) => { if (!cond) bad.push(what); };
  const snap = async (n: string, head: RegExp) => { const s = await p.sheet(); out.push(`【${n}】${s.head}｜${s.text}｜${s.list}｜${s.buttons.join("¦")}`); must(`${n}の窓が開く`, s.shown && head.test(s.head + s.text)); };
  /** 操作の間に出たログだけを取る（先に画面のログを空にする＝40行の上限と、前と同じ文に影響されない）。 */
  const logged = async (n: string, want: RegExp | null, act: () => Promise<boolean>) => {
    await p.page.evaluate(() => document.querySelector("#log")!.replaceChildren());
    must(`${n}を押せる`, await act()); await p.wait();
    const l = await p.logs(); out.push(`【${n}のログ】${l.join(" / ")}`);
    must(`${n}のログが出る`, want ? l.some((x) => want.test(x)) : l.length === 0);
  };
  const count = async (n: string, bag: number, stash = 0) => { const s = await p.st(), c = (r: { unique: string | null; base: string; hidden: boolean }[]) => r.filter((x) => x.unique && x.base === base && x.hidden).length; must(`${n}: 名品が荷物に${bag}・保管庫に${stash}`, c(s.bag) === bag && c(s.stash) === stash); };
  /** 同じ記録から起動し直す。崩し鶴嘴は1度しまうと世界に印が付き、次は拾えない＝続けて歩くと操作が成り立たない。 */
  const fresh = async () => { await p.boot(B); await p.T("clearMons"); await p.T("idReset", 500, 1); const s = await p.st(); out.push(`【初期状態】${JSON.stringify(s)}`); must("初期状態: 印も荷物も無い", !s.gifts.length && !s.bag.length && !s.stash.length); };
  const pickup = async (n: string, b = base, a: string | null = "?") => { must(`${n}: 拾える`, await p.T("idPickup", b, a, b === base ? 1 : 0)); await p.wait(); };
  // 拾い物の窓 → 見送る・しまう
  await fresh();
  await pickup("見送り"); await snap("拾い物", /拾い物/);
  await logged("見送る", null, () => p.tap(/^見送る/)); await count("見送る", 0);
  await pickup("しまう"); await logged("しまう", /荷物にしまった/, () => p.tap(/荷物にしまう/)); await count("しまう", 1);
  // 満杯：名品を拾って見送る・入れ替える
  await fresh(); await p.T("idFill", "短刀", null, 1);
  await pickup("満杯で見送り"); await p.tap(/荷物にしまう/); await snap("満杯（名品を拾う）", /満杯/);
  await logged("満杯で見送る", /置いていった/, () => p.tap(/これを見送る/)); await count("満杯で見送る", 0);
  await pickup("満杯で入れ替え"); await p.tap(/荷物にしまう/);
  await logged("名品を入れる", /「短刀\+1.*」を置き/, () => p.tap(/「短刀\+1.*」を置いて入れ替える/)); await count("名品を入れる", 1);
  // 満杯：名品のほうを置く
  await p.T("idReset", 500, 1); await p.T("idFill", base, "?", 1);
  const full = (await p.st()).bag.length;
  await pickup("名品を置く", "短刀", null); await p.tap(/荷物にしまう/); await snap("満杯（名品を置く）", /満杯/);
  await logged("名品を置く", /短刀 を荷物に入れた/, () => p.tap(/を置いて入れ替える/)); await count("名品を置く", full - 1);
  // 荷物の画面 → 置いていく
  await p.T("idReset", 500, 1); await p.T("idStow", base, "?", 1);
  await p.T("idOpen", "gear"); await p.wait(); await snap("荷物", /装備・荷物/);
  await p.tap(/^武具\(/); await snap("荷物の中の名品", /未鑑定の品/);
  await logged("置いていく", /置いていった/, () => p.tap(/置いていく/)); await p.drive(); await count("置いていく", 0);
  // 武具屋：一覧 → 確認 → 売却
  await p.T("idStow", base, "?", 1);
  await p.T("idOpen", "smithSell"); await p.wait(); await snap("売る一覧", /武具屋/);
  await p.tap(/金貨）/); await snap("売る前の確認", /装備を売る/);
  await logged("売る", /武具屋に売った/, () => p.tap(/^売る$/)); await p.drive(); await count("売る", 0);
  must("売る: 金貨が増える", (await p.st()).gold > 500); out.push(`【売ったあとの所持】${(await p.st()).gold}`);
  // 自宅：預ける → 保管庫の中身 → 引き出す
  await p.T("idStow", base, "?", 1);
  await p.T("idOpen", "homeDeposit"); await p.wait(); await snap("預ける一覧", /預ける/);
  await logged("預ける", /武具庫に納めた/, () => p.tap(/^荷物の武具：/)); await p.drive(); await count("預ける", 0, 1);
  await p.T("idOpen", "homeView"); await p.wait(); await snap("保管庫の中身", /保管/); await p.drive();
  await p.T("idOpen", "homeWithdraw"); await p.wait(); await snap("引き出す一覧", /引き出す/);
  await logged("引き出す", /荷物に移した/, () => p.tap(/^装備：/)); await p.drive(); await count("引き出す", 1);
  // 奇物堂の一覧
  await p.T("idOpen", "appraise"); await p.wait(); await snap("鑑定の一覧", /鑑定/); await p.drive();
  return { out, bad };
}
job("見え方", B, async (p) => {
  const BASES = ["崩し鶴嘴", "雷鳴の魔剣", "天照の大御槍"], walks: Awaited<ReturnType<typeof walk>>[] = [];
  await Promise.all(BASES.map(async (b, i) => { const q = await scene(); walks[i] = await walk(q, b); await q.ctx.close(); }));
  walks.forEach((w, i) => ok(`見え方 ${BASES[i]}: どの操作も成り立ち、窓とログが出た（${w.out.length} 場面）`, !w.bad.length, w.bad.join("、")));
  for (let i = 1; i < walks.length; i++) {
    const j = walks[0].out.findIndex((l, k) => l !== walks[i].out[k]);
    ok(`G6 未鑑定の「${BASES[0]}」と「${BASES[i]}」で、見える文字が全部同じ`, j < 0 && walks[0].out.length === walks[i].out.length, j < 0 ? "" : `${walks[0].out[j]}  ≠  ${walks[i].out[j]}`);
  }
  const all = walks.flatMap((w) => w.out.filter((l) => !l.startsWith("【初期状態】"))).join("\n");
  ok("G6 どの場面にも、名品の本当の名前が出ない（伏せた名前は出る）", !BASES.some((b) => all.includes(b)) && all.includes(HID));
  await p.T("clearMons");
  await p.T("idReset", 500, 0); await p.T("idStow", "崩し鶴嘴", "?", 0);
  await p.T("idOpen", "appraise"); await p.wait();
  const s = await p.sheet();
  ok("奇物堂の鑑定料は 30", s.buttons.some((b) => /ただならぬ気配の武器/.test(b) && /30/.test(b)), s.buttons.join("¦"));
  await p.tap(/ただならぬ気配の武器/); await p.drive();
  const st = await p.st();
  ok("鑑定すると「崩し鶴嘴」になり、30金減る", st.bag[0].name === "崩し鶴嘴" && !st.bag[0].hidden && st.gold === 470, `${st.bag[0].name}・${st.gold}金`);
});
job("375×812", board({ bag: 23 }), async (p) => {
  await cross(p, { stop: isGift });
  const fit = () => p.page.evaluate(() => { const o = document.querySelector("#sheetButtons")!, sh = o.parentElement!; return sh.scrollWidth <= sh.clientWidth + 1 && [...o.querySelectorAll("button")].every((b) => { const r = b.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth + 0.5; }); });
  ok("375×812: 名品の窓が、横にはみ出さない", await fit());
  await p.tap(/荷物にしまう/);
  ok("375×812: 満杯の入れ替えの窓が、横にはみ出さない", /満杯/.test((await p.sheet()).head) && (await fit()));
}, { width: 375, height: 812 });

const only = process.argv.find((a) => a.startsWith("--only="))?.slice(7);
await pool(only ? jobs.filter(([n]) => n.includes(only)) : jobs);
await finish("e2e-masterwork");
