// 容量確認のページ（設計書 docs/stage-1-foundation-design.md §11.2）。手元の配信でだけ使う。公開する中身には入れない。
//   同じ配信元の統合版（../new/）を枠の中で開き、画面の釦とキー入力で操作する。期待は IndexedDB に置く。
//   順番: この端末の上限を測る → 検査そのものの確認（詰め物で埋めてア・イ）→ 旧キー 大・中・小 のそれぞれでア・イ・ウ。
//   最後の「小」のイのあとで止まり、アプリを閉じて開き直したあとにウを行う。
import { KEYS, decodeDive, encodeDive, encodeWorld } from "../../src/save-format.ts";
import { AT, deepDive, filler, floorsOf, legacyOf, worldOf, type LegacySize } from "./fixture.ts";
import { differs as differsIn, legacyChanged as legacyChangedIn, printOf, type Expect, type Rec } from "./judge.ts";

const DEPTH = 50, SEED = 1000, NAME = "容量の者", GENERATION = 100, DIVES = 1;
const PAD = "capacity.pad", MARK = "capacity.owner"; // MARK は「この配信元の記録はこの道具が置いた」の目印
const SETUP: Record<string, string> = { "sekitsui.dbg": "1", "sekitsui.bgm": "0", "sekitsui.mute": "1" };
const $ = (id: string) => document.getElementById(id)!;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const say = (s: string) => { $("log").textContent += s + "\n"; };
/** 条件が成り立つまで待つ（決め打ちの時間で待たない。端末が遅くても同じ結果にする）。 */
const until = async (cond: () => boolean, ms: number) => { for (const t0 = Date.now(); Date.now() - t0 < ms; await sleep(150)) { try { if (cond()) return true; } catch { /* 読み込みの途中 */ } } return false; };
const turnsNow = () => decodeDive("dive", localStorage.getItem(KEYS.dive) ?? "")?.wanderTurns ?? -1;

// ---------- 期待の置き場（IndexedDB） ----------
type Result = { name: string; ok: boolean; detail: string };
type Saved = { stage: "idle" | "await-reopen" | "done"; results: Result[]; limit: number; print: string; id: string; size?: LegacySize };
const db = () => new Promise<IDBDatabase>((res, rej) => { const q = indexedDB.open("capacity-check", 1); q.onupgradeneeded = () => q.result.createObjectStore("kv"); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); });
const idb = async <T>(mode: IDBTransactionMode, f: (s: IDBObjectStore) => IDBRequest<T>) => { const d = await db(); return new Promise<T>((res, rej) => { const q = f(d.transaction("kv", mode).objectStore("kv")); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); }); };
const load = () => idb<Saved | undefined>("readonly", (s) => s.get("state"));
const store = (v: Saved) => idb("readwrite", (s) => s.put(v, "state"));

// ---------- 統合版の操作（枠の中） ----------
const frame = $("game") as HTMLIFrameElement;
const gw = () => frame.contentWindow as any, gd = () => frame.contentDocument!;
async function openGame() { // 開き直しも同じ
  await new Promise<void>((r) => { frame.onload = () => r(); frame.src = "about:blank"; });
  await new Promise<void>((r) => { frame.onload = () => r(); frame.src = `../new/index.html?t=${Date.now()}`; });
  await sleep(500);
}
const view = () => { const d = gd(); return {
  title: !!d.querySelector("#title")?.classList.contains("show"), items: [...d.querySelectorAll("#titleMenu button")].map((b) => (b.textContent || "").trim()),
  shown: !!d.querySelector("#overlay")?.classList.contains("show"), input: !!d.querySelector("#sheetInputRow")?.classList.contains("show"),
  head: d.querySelector("#sheetHead")?.textContent || "", text: d.querySelector("#sheetText")?.textContent || "", btns: [...d.querySelectorAll("#sheetButtons button")].map((b) => (b.textContent || "").trim()),
  st: gw().__hazTest?.state?.() ?? null,
}; };
const click = (sel: string, k: number) => (gd().querySelectorAll(sel)[k] as HTMLElement | undefined)?.click();
async function press(re: RegExp) { // 窓の釦（出たての 300ms は効かないので待つ）
  for (let i = 0; i < 25; i++) { const v = view(), k = v.shown ? v.btns.findIndex((t) => re.test(t)) : -1; if (k >= 0) { await sleep(340); click("#sheetButtons button", k); await sleep(140); return true; } await sleep(80); }
  return false;
}
async function resume() { // タイトルの「続きから」で遊べる状態まで
  for (let i = 0; i < 120; i++) {
    const v = view();
    if (!v.title && !v.shown && (v.st?.mode === "town" || v.st?.mode === "dive")) return v.st;
    if (v.title) { const k = v.items.findIndex((t) => /続き/.test(t)); if (k < 0) throw new Error("「続きから」が無い: " + v.items.join("・")); click("#titleMenu button", k); }
    else if (v.shown) { await sleep(340); click("#sheetButtons button", 0); }
    await sleep(140);
  }
  throw new Error("遊べる状態に着かない");
}
const CODE: Record<string, string> = { ".": "Period", y: "KeyY", u: "KeyU", b: "KeyB", n: "KeyN" };
async function step(key: string) { const W = gw(); W.dispatchEvent(new W.KeyboardEvent("keydown", { key, code: CODE[key] ?? key, bubbles: true, cancelable: true })); await sleep(200); }
/** キーを送り、効き目（eff）が見えるまで待つ。見えなければ false。待ち時間を決め打ちにしない。 */
async function stepUntil(key: string, eff: () => boolean, ms = 600): Promise<boolean> {
  const W = gw(); W.dispatchEvent(new W.KeyboardEvent("keydown", { key, code: CODE[key] ?? key, bubbles: true, cancelable: true }));
  for (const t0 = Date.now(); Date.now() - t0 < ms; await sleep(40)) { try { if (eff()) { await sleep(60); return true; } } catch { /* 読み込みの途中 */ } }
  return false;
}
/** 効かなければ、もう一度だけ送る（直前の窓が閉じきっていないと、キーが捨てられることがある）。 */
const stepSure = async (key: string, eff: () => boolean) => (await stepUntil(key, eff)) || (await stepUntil(key, eff));
async function doorToTown() { // 帰還の扉まで歩いて、窓で「くぐる」を選ぶ
  for (let i = 0; i < 8 && !view().shown; i++) { const x = view().st.px; await stepSure("ArrowRight", () => view().shown || view().st.px !== x); }
  if (!(await press(/扉をくぐる/))) return false;
  for (let i = 0; i < 60; i++) { const v = view(); if (v.st?.mode === "town" && !v.shown) { await until(() => localStorage.getItem(KEYS.dive) === null, 5000); return true; } if (v.shown) { await sleep(340); click("#sheetButtons button", 0); } await sleep(100); }
  return false;
}
/** 街の慰霊碑の傍の扉まで歩く。扉の窓が開いたら、その見出しと本文を返す（開いたまま）。 */
async function walkToTownDoor(): Promise<string | null> {
  const D: [number, number, string][] = [[0, -1, "ArrowUp"], [0, 1, "ArrowDown"], [-1, 0, "ArrowLeft"], [1, 0, "ArrowRight"], [-1, -1, "y"], [1, -1, "u"], [-1, 1, "b"], [1, 1, "n"]];
  const blocked = new Set<string>(), k = (x: number, y: number) => `${x},${y}`;
  const g0 = gw().__dbg().grid, goal = ([[28, 30], [28, 32], [27, 31], [29, 31], [27, 32], [29, 32]] as [number, number][]).find(([x, y]) => g0[y]?.[x] === "floor");
  if (!goal) { say("街の扉: 慰霊碑の傍に床が無い"); return null; }
  const trace: string[] = [];
  for (let i = 0; i < 260; i++) {
    const v = view();
    trace.push(v.shown ? `窓「${v.head.slice(0, 14)}」釦${v.btns.length}` : `${gw().__dbg().townPlayer.x},${gw().__dbg().townPlayer.y}`); if (trace.length > 14) trace.shift();
    if (v.shown) { if (/あの階へ戻る/.test(v.head)) return `${v.head} ${v.text}`; await sleep(340); click("#sheetButtons button", v.btns.length - 1); await until(() => !view().shown, 1500); continue; }
    const s = gw().__dbg(), at = s.townPlayer, prev = new Map<string, [number, number, string] | null>([[k(at.x, at.y), null]]), q: [number, number][] = [[at.x, at.y]];
    while (q.length && !prev.has(k(...goal))) { const [x, y] = q.shift()!; for (const [dx, dy, key] of D) { const nx = x + dx, ny = y + dy; if (prev.has(k(nx, ny)) || blocked.has(k(nx, ny)) || !["floor", "noble", "ngate"].includes(s.grid[ny]?.[nx])) continue; prev.set(k(nx, ny), [x, y, key]); q.push([nx, ny]); } }
    let cur = goal, mv: { key: string; to: [number, number] } | null = null;
    while (prev.get(k(...cur))) { const pr = prev.get(k(...cur))!; mv = { key: pr[2], to: cur }; cur = [pr[0], pr[1]]; }
    if (!mv) { if (!blocked.size) { say(`街の扉: 道が無い（${i}回目・いま ${at.x},${at.y}・行き先 ${goal}・場面 ${v.st?.mode}・扉の記録 ${localStorage.getItem(KEYS.portal) === null ? "無し" : "有り"}）`); return null; } blocked.clear(); continue; }
    await stepSure(mv.key, () => { const n = gw().__dbg().townPlayer; return n.x !== at.x || n.y !== at.y || view().shown; });
    const now = gw().__dbg().townPlayer;
    if (now.x === at.x && now.y === at.y && !/あの階へ戻る/.test(view().head)) blocked.add(k(...mv.to));
  }
  say(`街の扉: 260手かけても着かない（最後の14手: ${trace.join(" → ")}・避けた升 ${[...blocked].join(" ")}）`);
  return null;
}

// ---------- 記憶域と期待の比べ方（判定は judge.ts） ----------
const LS = localStorage;
const get = (k: string) => LS.getItem(k);
const differs = (e: Expect) => differsIn(get, e, DEPTH);
const legacyChanged = (kv: Record<string, string>) => legacyChangedIn(get, kv);

// ---------- この配信元の記録に触れてよいか ----------
const OWN = (k: string) => k.startsWith("sekitsui.") || k.startsWith("capacity.");
const keys = () => Array.from({ length: LS.length }, (_, i) => LS.key(i)!);
let claimed = false;
/** 確認を始めてよいか。だめなら理由を返し、何も消さない。
 *  消してよいのは、この道具が置いた記録だけ＝目印（MARK）か IndexedDB の途中経過がある配信元の、sekitsui. と capacity. で始まるキー。 */
async function claim(): Promise<string | null> {
  const ks = keys(), foreign = ks.filter((k) => !OWN(k));
  const list = (xs: string[]) => xs.slice(0, 3).join("、") + (xs.length > 3 ? ` ほか${xs.length - 3}件` : "");
  if (foreign.length) return `この配信元に、確認用でない記録があります（${list(foreign)}）。何も消さずに止めました。`;
  const owned = LS.getItem(MARK) !== null || !!(await load());
  if (!owned && ks.length) return `この配信元に、この道具が置いた目印の無い記録があります（${list(ks)}）。何も消さずに止めました。`;
  try { LS.setItem(MARK, "1"); } catch { /* 1文字も書けない端末。消す物も無い */ }
  claimed = true;
  return null;
}
/** この道具が置いた記録だけを消す（目印は残す）。 */
function wipe(mark = false) {
  if (!claimed) throw new Error("確認用と確かめる前に消そうとした");
  for (const k of keys()) if (OWN(k) && (mark || k !== MARK)) LS.removeItem(k);
}

/** 確認用の記録を消して、旧キーと出発点を入れる。入らなければ理由を返す。 */
function setup(size: LegacySize, start: Record<string, string>): string | null {
  wipe();
  try { for (const [k, v] of Object.entries(SETUP)) LS.setItem(k, v); } catch { return "設定の値が入らない"; }
  try { for (const [k, v] of Object.entries(legacyOf(size))) LS.setItem(k, v); } catch { return "旧キーが入らない"; }
  try { for (const [k, v] of Object.entries(start)) LS.setItem(k, v); } catch { return "出発点の記録が入らない"; }
  return null;
}
/** 詰め物で埋める。入った文字数を返す。 */
function padFull(): number {
  let size = 0;
  for (let chunk = 1 << 23; chunk >= 1; chunk >>= 1) { try { LS.setItem(PAD, filler(size + chunk, "詰め物")); size += chunk; } catch { /* 入らない大きさ */ } }
  if (size === 0) LS.removeItem(PAD);
  return size;
}

// ---------- 3つの経路 ----------
type Ctx = { size: LegacySize; legacy: Record<string, string>; print: string; id: string; results: Result[]; tag: string };
/** 操作が届いたか（reached）と、届かなかった理由。届かないのは「保存が入らない」とは別の失敗として扱う。 */
type Op = { reached: boolean; note: string };
const rec = (c: Ctx, name: string, ok: boolean, detail = "") => { c.results.push({ name: `${c.tag}${name}`, ok, detail }); say(`${ok ? "✅" : "❌"} ${c.tag}${name}${detail ? "  " + detail : ""}`); };
/** 1〜5 を見る。3 と、5 の1回目は操作の直後。4 のあとに 5 をもう一度見る（開き直しの間に旧キーが変わっても気づく）。 */
async function check(c: Ctx, route: string, before: string[], op: Op, e: Expect, running: () => Promise<string[]>) {
  const d3 = differs(e), d5a = legacyChanged(c.legacy);
  let d4: string[]; try { await openGame(); d4 = await running(); } catch (err) { d4 = [`操作できない: ${(err as Error).message}`]; }
  const d5b = legacyChanged(c.legacy);
  rec(c, `${route} 1 操作の前は期待と違う`, before.length > 0, before.length ? "" : "古い値のままでも合格になってしまう");
  rec(c, `${route} 2 操作が届いた`, op.reached, op.reached ? "" : op.note);
  rec(c, `${route} 3 記憶域が期待どおり`, d3.length === 0, d3.join("／"));
  rec(c, `${route} 4 開き直した画面が期待どおり`, d4.length === 0, d4.join("／"));
  rec(c, `${route} 5 旧キーが変わらない（操作の直後と、開き直したあと）`, d5a.length + d5b.length === 0, [d5a.length ? `操作の直後: ${d5a.join("・")}` : "", d5b.length ? `開き直したあと: ${d5b.join("・")}` : ""].filter(Boolean).join("／"));
  return { reached: op.reached, d3 };
}
const at = (st: any, mode: string, x?: number, y?: number) => { const out: string[] = []; if (st?.mode !== mode) out.push(`場面 ${st?.mode}`); if (mode === "dive") { if (st?.depth !== DEPTH) out.push(`深度 ${st?.depth}`); if (st?.px !== x || st?.py !== y) out.push(`位置 ${st?.px},${st?.py}（期待 ${x},${y}）`); } return out; };
/** 動いている潜行が訪れた階を持っているか。1手待たせて、書かれた記録で見る。 */
async function visited(c: Ctx, x: number, y: number): Promise<string[]> {
  const before = turnsNow();
  await step("."); if (!(await until(() => turnsNow() !== before, 3000))) { await step("."); await until(() => turnsNow() !== before, 3000); }
  if (view().shown) { const v = view(); await sleep(340); click("#sheetButtons button", v.btns.length - 1); await sleep(140); }
  const s = decodeDive("dive", LS.getItem(KEYS.dive) ?? "");
  if (!s) return ["1手待ったあとの潜行の記録が解けない"];
  const out: string[] = [];
  if (s.wanderTurns === before) out.push("1手待っても潜行の記録が書き換わらない");
  if (s.cache.length !== DEPTH) out.push(`動いている潜行の訪れた階 ${s.cache.length}`);
  if (printOf(floorsOf(s, DEPTH)) !== c.print) out.push("動いている潜行の49階の指紋が違う");
  if (s.player.x !== x || s.player.y !== y) out.push(`1手待ったあとの位置 ${s.player.x},${s.player.y}`);
  return out;
}
const R = (c: Ctx, x: number, y: number, turns?: number): Rec => ({ depth: DEPTH, x, y, floors: DEPTH, print: c.print, turns });
const W = (c: Ctx, portal: number | null) => ({ id: c.id, dives: DIVES, portal });
/** 操作をして、届いたかを返す。届いたかは、動いている画面の状態で見る（記憶域では見ない）。 */
async function operate(f: () => Promise<string[]>): Promise<Op> {
  try { const miss = await f(); return { reached: miss.length === 0, note: miss.join("／") }; }
  catch (err) { return { reached: false, note: `操作が止まった: ${(err as Error).message}` }; }
}

async function routeA(c: Ctx) { // ア 潜行の継続
  const e: Expect = { dive: R(c, AT.x, AT.y + 1, 1), portal: null, world: W(c, null) };
  const before = differs(e);
  const op = await operate(async () => { await openGame(); await resume(); const t = turnsNow(); await stepSure("ArrowDown", () => view().st?.py === AT.y + 1); await until(() => turnsNow() !== t, 5000); return at(view().st, "dive", AT.x, AT.y + 1); });
  return check(c, "ア", before, op, e, async () => { const st = await resume(), out = at(st, "dive", AT.x, AT.y + 1); return out.length ? out : visited(c, AT.x, AT.y + 1); });
}
const expectB = (c: Ctx): Expect => ({ dive: null, portal: R(c, AT.x + 2, AT.y), world: W(c, DEPTH) });
async function routeB(c: Ctx) { // イ 扉で街へ戻る
  const e = expectB(c), before = differs(e);
  const op = await operate(async () => { await openGame(); await resume(); return (await doorToTown()) ? at(view().st, "town") : ["扉で街へ戻れない"]; });
  return check(c, "イ", before, op, e, async () => { // 街に居て、慰霊碑の傍に深度50への扉がある（くぐらずに閉じる）
    const out = at(await resume(), "town"); if (out.length) return out;
    const door = await walkToTownDoor(); if (!door) return ["街に扉が無い"];
    const v = view(); await sleep(340); click("#sheetButtons button", v.btns.length - 1); await sleep(140);
    return door.includes(`深度${DEPTH}`) ? [] : [`扉の行き先が違う: ${door.slice(0, 40)}`];
  });
}
async function routeC(c: Ctx) { // ウ 開き直して扉をくぐる
  const e: Expect = { dive: R(c, AT.x + 2, AT.y), portal: null, world: W(c, null) };
  const before = differs(e);
  const op = await operate(async () => {
    await openGame(); await resume();
    if (!(await walkToTownDoor())) return ["街の扉に着けない"];
    await press(/扉をくぐる/);
    if (!(await until(() => view().st?.mode === "dive" && !view().shown, 20000))) return ["扉をくぐっても潜行にならない"];
    await until(() => LS.getItem(KEYS.dive) !== null && LS.getItem(KEYS.portal) === null, 5000);
    return at(view().st, "dive", AT.x + 2, AT.y);
  });
  return check(c, "ウ", before, op, e, async () => { const st = await resume(), out = at(st, "dive", AT.x + 2, AT.y); return out.length ? out : visited(c, AT.x + 2, AT.y); });
}

// ---------- 全体 ----------
function material() {
  const w = worldOf(SEED, NAME, GENERATION), snap = deepDive(w, DEPTH);
  if (w.diveCount !== DIVES) throw new Error("材料の潜行回数が想定と違う");
  const start = { [KEYS.world]: encodeWorld(w), [KEYS.worldBak]: filler(encodeWorld(w).length, "退避の目印"), [KEYS.dive]: encodeDive("dive", snap) };
  return { start, print: printOf(floorsOf(snap, DEPTH)), id: `${w.current?.name}/${w.generation}` };
}
const sum = (kv: Record<string, string>) => Object.values(kv).reduce((a, s) => a + s.length, 0);
const where = () => `${(navigator as any).standalone || matchMedia("(display-mode: standalone)").matches ? "ホーム画面版" : "ブラウザ"}／${navigator.userAgent.replace(/^.*?\((.*?)\).*?(Version\/[\d.]+|Chrome\/[\d.]+)?.*$/, "$1 $2").slice(0, 80)}`;
function finish(s: Saved) {
  const bad = s.results.filter((r) => !r.ok);
  $("result").textContent = `容量確認: ${bad.length ? "不合格" : "合格"}（${s.results.length - bad.length}/${s.results.length}）\nこの端末の上限: ${s.limit.toLocaleString("en-US")} 文字（日本語まじり）\n${where()}` + (bad.length ? `\n不合格: ${bad.map((r) => r.name).join("、")}` : "");
  (window as any).__capacity = { stage: s.stage, results: s.results, limit: s.limit };
}
const halt = (stage: "blocked" | "error", text: string) => { $("result").textContent = text; (window as any).__capacity = { stage, error: text }; };
/** 試験のときだけ、確かめる旧キーの状態を絞る（?sizes=小 や ?sizes=無し）。指定が無ければ 大・中・小。 */
const SIZES = ((): LegacySize[] => { const q = new URLSearchParams(location.search).get("sizes"); return q === null ? ["大", "中", "小"] : (["大", "中", "小"] as const).filter((x) => q.includes(x)); })();

async function run() {
  ($("go") as HTMLButtonElement).disabled = true; $("log").textContent = "";
  const why0 = await claim(); if (why0) return halt("blocked", why0);
  $("result").textContent = "確認しています。終わるまで触らないでください。";
  const m = material(), results: Result[] = [];
  wipe(); const limit = padFull(); wipe();
  say(`この端末の上限: ${limit.toLocaleString("en-US")} 文字（詰め物と目印の名前のぶんを除く）／出発点 ${sum(m.start).toLocaleString("en-US")} 文字（世界 ${m.start[KEYS.world].length.toLocaleString("en-US")}・退避 同じ・潜行 ${m.start[KEYS.dive].length.toLocaleString("en-US")}）`);
  const ctx = (size: LegacySize, tag: string): Ctx => ({ size, legacy: legacyOf(size), print: m.print, id: m.id, results, tag });

  // 検査そのものの確認: 書き込みが入らない状態で操作し、操作は届いたのに 3 が不合格を出すこと。操作が届かなければ、確認できなかったとして不合格にする。
  for (const route of ["ア", "イ"] as const) {
    const name = `検査の確認 ${route}: 詰め物で埋めると、操作は届くのに 3 が不合格を出す`;
    const probe: Result[] = [], c = { ...ctx("小", `詰め物・${route} `), results: probe };
    const why = setup("小", m.start); if (why) { results.push({ name, ok: false, detail: `確認できない（${why}）` }); say(`→ ${name}: 確認できない（${why}）`); continue; }
    const pad = padFull();
    const r = await (route === "ア" ? routeA(c) : routeB(c));
    const kept = route === "ア" ? (LS.getItem(KEYS.dive) === null ? "潜行の記録は無くなった" : "潜行の記録は古いまま残った") : (LS.getItem(KEYS.portal) === null ? "扉の記録は書かれなかった" : "扉の記録がある");
    const good = pad > 0 && r.reached && r.d3.length > 0;
    const detail = !pad ? "詰め物が1文字も入らない" : !r.reached ? "操作が届かなかったので、保存が入らないことを確かめられない" : r.d3.length ? `${kept}／${r.d3.join("／")}` : "3 が不合格を出さない";
    results.push({ name, ok: good, detail }); say(`→ ${good ? "✅" : "❌"} ${name}  ${detail}`);
  }
  for (const size of SIZES) {
    const c = ctx(size, `旧キー${size}・`), last = size === SIZES[SIZES.length - 1];
    say(`── 旧キー ${size}（${sum(c.legacy).toLocaleString("en-US")} 文字）`);
    let why = setup(size, m.start);
    if (why) { for (const r of ["ア", "イ", "ウ"]) rec(c, `${r} 出発点`, false, why); continue; }
    await routeA(c);
    why = setup(size, m.start); if (why) { for (const r of ["イ", "ウ"]) rec(c, `${r} 出発点`, false, why); continue; }
    await routeB(c);
    if (last) { // ここで止まり、アプリを閉じて開き直したあとにウを行う
      await store({ stage: "await-reopen", results, limit, print: m.print, id: m.id, size });
      frame.src = "about:blank";
      $("result").textContent = "ここまで終わりました。アプリを完全に閉じて、もう一度このページを開いてください。";
      (window as any).__capacity = { stage: "await-reopen" };
      return;
    }
    await routeC(c);
  }
  // 閉じて開き直す手前まで進めなかった（最後の状態の出発点が入らない・確かめる状態が無い）。ここで結果を出して終える。
  const done: Saved = { stage: "done", results, limit, print: m.print, id: m.id };
  frame.src = "about:blank";
  try { await store(done); } catch { /* 結果の保存に失敗しても、画面には出す */ }
  finish(done);
}
async function afterReopen(s: Saved) {
  ($("go") as HTMLButtonElement).disabled = true; $("result").textContent = "開き直したあとの確認をしています。";
  claimed = true; // 途中経過が IndexedDB にある＝この道具が置いた記録
  for (const r of s.results) say(`${r.ok ? "✅" : "❌"} ${r.name}${r.detail ? "  " + r.detail : ""}`);
  const c: Ctx = { size: s.size!, legacy: legacyOf(s.size!), print: s.print, id: s.id, results: s.results, tag: `旧キー${s.size}・` };
  const kept = [...differs(expectB(c)), ...legacyChanged(c.legacy).map((k) => `旧キー ${k}`)];
  rec(c, "イ 6 閉じて開き直しても記憶域が同じ", kept.length === 0, kept.join("／"));
  await routeC(c);
  const done: Saved = { ...s, stage: "done", results: c.results }; await store(done); frame.src = "about:blank"; finish(done);
}

const guard = (p: Promise<void>) => p.catch((e) => halt("error", `途中で止まりました: ${e.message}`));
$("go").addEventListener("click", () => { guard(run()); });
$("reset").addEventListener("click", async () => { // この道具が置いた記録だけを消す。確認用と確かめられない記録には触れない
  const why = await claim();
  if (why) return halt("blocked", why);
  wipe(true); await idb("readwrite", (s) => s.delete("state")); location.reload();
});
load().then((s) => { if (s?.stage === "await-reopen") guard(afterReopen(s)); else if (s?.stage === "done") { for (const r of s.results) say(`${r.ok ? "✅" : "❌"} ${r.name}${r.detail ? "  " + r.detail : ""}`); finish(s); } });
