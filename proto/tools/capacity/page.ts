// 容量確認のページ（設計書 docs/stage-1-foundation-design.md §11.2）。手元の配信でだけ使う。公開する中身には入れない。
//   同じ配信元の統合版（../new/）を枠の中で開き、画面の釦とキー入力で操作する。期待は IndexedDB に置く。
//   順番: この端末の上限を測る → 検査そのものの確認（詰め物で埋めてア・イ）→ 旧キー 大・中・小 のそれぞれでア・イ・ウ。
//   最後の「小」のイのあとで止まり、アプリを閉じて開き直したあとにウを行う。
import { KEYS, checksum, decodeDive, encodeDive, encodeWorld, openWorld } from "../../src/save-format.ts";
import { AT, deepDive, filler, floorsOf, legacyOf, worldOf, type LegacySize } from "./fixture.ts";

const DEPTH = 50, SEED = 1000, NAME = "容量の者", GENS = 100;
const PAD = "capacity.pad";
const SETUP: Record<string, string> = { "sekitsui.dbg": "1", "sekitsui.bgm": "0", "sekitsui.mute": "1" };
const $ = (id: string) => document.getElementById(id)!;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const say = (s: string) => { $("log").textContent += s + "\n"; };
/** 条件が成り立つまで待つ（決め打ちの時間で待たない。端末が遅くても同じ結果にする）。 */
const until = async (cond: () => boolean, ms: number) => { for (const t0 = Date.now(); Date.now() - t0 < ms; await sleep(150)) { try { if (cond()) return true; } catch { /* 読み込みの途中 */ } } return false; };
const turnsNow = () => decodeDive("dive", localStorage.getItem(KEYS.dive) ?? "")?.wanderTurns ?? -1;

// ---------- 期待の置き場（IndexedDB） ----------
type Result = { name: string; ok: boolean; detail: string };
// turns は手番の数（normal では1手ごとに進む wanderTurns。出発点は 0）
type Rec = { kind: "dive" | "portal"; depth: number; x: number; y: number; floors: number; print: string; turns?: number } | null;
type Expect = { dive: Rec; portal: Rec; world: { id: string; portal: number | null } };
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
async function doorToTown() { // 帰還の扉まで歩いて、窓で「くぐる」を選ぶ
  for (let i = view().st.px; i < AT.x + 2; i++) await step("ArrowRight");
  if (!(await press(/扉をくぐる/))) return false;
  for (let i = 0; i < 60; i++) { const v = view(); if (v.st?.mode === "town" && !v.shown) { await until(() => localStorage.getItem(KEYS.dive) === null, 5000); return true; } if (v.shown) { await sleep(340); click("#sheetButtons button", 0); } await sleep(100); }
  return false;
}
/** 街の慰霊碑の傍の扉まで歩く。扉の窓が開いたら、その見出しと本文を返す（開いたまま）。 */
async function walkToTownDoor(): Promise<string | null> {
  const D: [number, number, string][] = [[0, -1, "ArrowUp"], [0, 1, "ArrowDown"], [-1, 0, "ArrowLeft"], [1, 0, "ArrowRight"], [-1, -1, "y"], [1, -1, "u"], [-1, 1, "b"], [1, 1, "n"]];
  const blocked = new Set<string>(), k = (x: number, y: number) => `${x},${y}`;
  const g0 = gw().__dbg().grid, goal = ([[28, 30], [28, 32], [27, 31], [29, 31], [27, 32], [29, 32]] as [number, number][]).find(([x, y]) => g0[y]?.[x] === "floor");
  if (!goal) return null;
  for (let i = 0; i < 260; i++) {
    const v = view();
    if (v.shown) { if (/あの階へ戻る/.test(v.head)) return `${v.head} ${v.text}`; await sleep(340); click("#sheetButtons button", v.btns.length - 1); await sleep(140); continue; }
    const s = gw().__dbg(), at = s.townPlayer, prev = new Map<string, [number, number, string] | null>([[k(at.x, at.y), null]]), q: [number, number][] = [[at.x, at.y]];
    while (q.length && !prev.has(k(...goal))) { const [x, y] = q.shift()!; for (const [dx, dy, key] of D) { const nx = x + dx, ny = y + dy; if (prev.has(k(nx, ny)) || blocked.has(k(nx, ny)) || !["floor", "noble", "ngate"].includes(s.grid[ny]?.[nx])) continue; prev.set(k(nx, ny), [x, y, key]); q.push([nx, ny]); } }
    let cur = goal, mv: { key: string; to: [number, number] } | null = null;
    while (prev.get(k(...cur))) { const pr = prev.get(k(...cur))!; mv = { key: pr[2], to: cur }; cur = [pr[0], pr[1]]; }
    if (!mv) { if (!blocked.size) return null; blocked.clear(); continue; }
    await step(mv.key);
    const now = gw().__dbg().townPlayer;
    if (now.x === at.x && now.y === at.y && !/あの階へ戻る/.test(view().head)) blocked.add(k(...mv.to));
  }
  return null;
}

// ---------- 記憶域と期待の比べ方 ----------
const LS = localStorage;
const printOf = (s: string) => checksum(0, "dive", s);
/** 記憶域のいまの値が期待と違う点。空なら期待どおり。 */
function differs(e: Expect): string[] {
  const out: string[] = [];
  const o = openWorld(LS.getItem(KEYS.world) ?? "");
  if (o.state !== "ok") out.push(`世界が読めない（${o.state}）`);
  else {
    const id = `${o.world.current?.name}/${o.world.generation}`, mark = o.world.town.returnPortal?.depth ?? null;
    if (id !== e.world.id) out.push(`世界の識別 ${id}`);
    if (mark !== e.world.portal) out.push(`世界の扉の印 ${mark}（期待 ${e.world.portal}）`);
  }
  for (const kind of ["dive", "portal"] as const) {
    const want = e[kind], raw = LS.getItem(KEYS[kind]), label = kind === "dive" ? "潜行" : "扉";
    if (!want) { if (raw !== null) out.push(`${label}の記録がある（期待は無し）`); continue; }
    if (raw === null) { out.push(`${label}の記録が無い`); continue; }
    const s = decodeDive(kind, raw);
    if (!s) { out.push(`${label}の記録が解けない`); continue; }
    if (s.depth !== want.depth) out.push(`${label}の深度 ${s.depth}`);
    if (s.player.x !== want.x || s.player.y !== want.y) out.push(`${label}の位置 ${s.player.x},${s.player.y}（期待 ${want.x},${want.y}）`);
    if (s.cache.length !== want.floors) out.push(`${label}の訪れた階 ${s.cache.length}`);
    if (printOf(floorsOf(s, DEPTH)) !== want.print) out.push(`${label}の49階の指紋が違う`);
    if (want.turns !== undefined && s.wanderTurns !== want.turns) out.push(`${label}の手番 ${s.wanderTurns}（期待 ${want.turns}）`);
    if (s.floor.monsters.some((m) => m.boss === "area")) out.push(`${label}の階に主が居る`);
  }
  return out;
}
const legacyChanged = (kv: Record<string, string>) => ["sekitsui.world.v0", "sekitsui.world.v0.bak", "sekitsui.dive.v0", "sekitsui.portal.v0"].filter((k) => (LS.getItem(k) ?? null) !== (kv[k] ?? null));

/** 記憶域を空にして、旧キーと出発点を入れる。入らなければ理由を返す。 */
function setup(size: LegacySize, start: Record<string, string>): string | null {
  LS.clear();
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
const rec = (c: Ctx, name: string, ok: boolean, detail = "") => { c.results.push({ name: `${c.tag}${name}`, ok, detail }); say(`${ok ? "✅" : "❌"} ${c.tag}${name}${detail ? "  " + detail : ""}`); };
/** 3〜5 をまとめて見る。running は、開き直したあとの画面で確かめる中身。 */
async function check(c: Ctx, route: string, before: string[], e: Expect, running: () => Promise<string[]>) {
  const d3 = differs(e), d5 = legacyChanged(c.legacy);
  let d4: string[]; try { await openGame(); d4 = await running(); } catch (err) { d4 = [`操作できない: ${(err as Error).message}`]; }
  rec(c, `${route} 1 操作の前は期待と違う`, before.length > 0, before.length ? "" : "古い値のままでも合格になってしまう");
  rec(c, `${route} 3 記憶域が期待どおり`, d3.length === 0, d3.join("／"));
  rec(c, `${route} 4 開き直した画面が期待どおり`, d4.length === 0, d4.join("／"));
  rec(c, `${route} 5 旧キーが変わらない`, d5.length === 0, d5.join("・"));
  return d3.length === 0;
}
const at = (st: any, mode: string, x?: number, y?: number) => { const out: string[] = []; if (st?.mode !== mode) out.push(`場面 ${st?.mode}`); if (mode === "dive") { if (st.depth !== DEPTH) out.push(`深度 ${st.depth}`); if (st.px !== x || st.py !== y) out.push(`位置 ${st.px},${st.py}（期待 ${x},${y}）`); } return out; };
/** 動いている潜行が訪れた階を持っているか。1手待たせて、書かれた記録で見る。 */
async function visited(c: Ctx, x: number, y: number): Promise<string[]> {
  const before = turnsNow();
  await step("."); await until(() => turnsNow() !== before, 5000);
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
const R = (kind: "dive" | "portal", c: Ctx, x: number, y: number, turns?: number): Rec => ({ kind, depth: DEPTH, x, y, floors: DEPTH, print: c.print, turns });

async function routeA(c: Ctx) { // ア 潜行の継続
  const e: Expect = { dive: R("dive", c, AT.x, AT.y + 1, 1), portal: null, world: { id: c.id, portal: null } };
  const before = differs(e);
  try { await openGame(); await resume(); const t = turnsNow(); await step("ArrowDown"); await until(() => turnsNow() !== t, 5000); } catch (err) { say(`ア 操作が止まった: ${(err as Error).message}`); }
  return check(c, "ア", before, e, async () => { const st = await resume(), out = at(st, "dive", AT.x, AT.y + 1); return out.length ? out : visited(c, AT.x, AT.y + 1); });
}
const expectB = (c: Ctx): Expect => ({ dive: null, portal: R("portal", c, AT.x + 2, AT.y), world: { id: c.id, portal: DEPTH } });
async function routeB(c: Ctx) { // イ 扉で街へ戻る
  const e = expectB(c), before = differs(e);
  try { await openGame(); await resume(); if (!(await doorToTown())) say("イ 扉で街へ戻れない"); } catch (err) { say(`イ 操作が止まった: ${(err as Error).message}`); }
  return check(c, "イ", before, e, async () => { // 街に居て、慰霊碑の傍に深度50への扉がある（くぐらずに閉じる）
    const out = at(await resume(), "town"); if (out.length) return out;
    const door = await walkToTownDoor(); if (!door) return ["街に扉が無い"];
    const v = view(); await sleep(340); click("#sheetButtons button", v.btns.length - 1); await sleep(140);
    return door.includes(`深度${DEPTH}`) ? [] : [`扉の行き先が違う: ${door.slice(0, 40)}`];
  });
}
async function routeC(c: Ctx) { // ウ 開き直して扉をくぐる
  const e: Expect = { dive: R("dive", c, AT.x + 2, AT.y), portal: null, world: { id: c.id, portal: null } };
  const before = differs(e);
  try { await openGame(); await resume(); if (await walkToTownDoor()) { await press(/扉をくぐる/); if (!(await until(() => view().st?.mode === "dive" && !view().shown, 20000))) say("ウ 扉をくぐっても潜行にならない"); await until(() => LS.getItem(KEYS.dive) !== null && LS.getItem(KEYS.portal) === null, 5000); } else say("ウ 街の扉に着けない"); } catch (err) { say(`ウ 操作が止まった: ${(err as Error).message}`); }
  return check(c, "ウ", before, e, async () => { const st = await resume(), out = at(st, "dive", AT.x + 2, AT.y); return out.length ? out : visited(c, AT.x + 2, AT.y); });
}

// ---------- 全体 ----------
function material() {
  const w = worldOf(SEED, NAME, GENS), snap = deepDive(w, DEPTH);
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

async function run() {
  ($("go") as HTMLButtonElement).disabled = true; $("log").textContent = ""; $("result").textContent = "確認しています。終わるまで触らないでください。";
  const m = material(), results: Result[] = [];
  LS.clear(); const limit = padFull(); LS.clear();
  say(`この端末の上限: ${limit.toLocaleString("en-US")} 文字／出発点 ${sum(m.start).toLocaleString("en-US")} 文字（世界 ${m.start[KEYS.world].length.toLocaleString("en-US")}・退避 同じ・潜行 ${m.start[KEYS.dive].length.toLocaleString("en-US")}）`);
  const ctx = (size: LegacySize, tag: string): Ctx => ({ size, legacy: legacyOf(size), print: m.print, id: m.id, results, tag });

  for (const route of ["ア", "イ"] as const) { // 検査そのものの確認: 書き込みが入らない状態で、3 が不合格を出すこと
    const probe: Result[] = [], c = { ...ctx("小", `詰め物・${route} `), results: probe };
    const why = setup("小", m.start); if (why) { results.push({ name: `検査の確認 ${route}`, ok: false, detail: why }); continue; }
    padFull();
    await (route === "ア" ? routeA(c) : routeB(c));
    const r3 = probe.find((r) => / 3 /.test(r.name));
    results.push({ name: `検査の確認 ${route}: 詰め物で埋めると 3 が不合格を出す`, ok: !!r3 && !r3.ok, detail: r3?.detail ?? "3 の結果が無い" });
    say(`→ 検査の確認 ${route}: ${r3 && !r3.ok ? "3 が不合格を出した（正しい）" : "3 が不合格を出さない"}`);
  }
  for (const size of ["大", "中", "小"] as const) {
    const c = ctx(size, `旧キー${size}・`);
    say(`── 旧キー ${size}（${sum(c.legacy).toLocaleString("en-US")} 文字）`);
    let why = setup(size, m.start);
    if (why) { for (const r of ["ア", "イ", "ウ"]) rec(c, `${r} 出発点`, false, why); continue; }
    await routeA(c);
    why = setup(size, m.start); if (why) { for (const r of ["イ", "ウ"]) rec(c, `${r} 出発点`, false, why); continue; }
    await routeB(c);
    if (size === "小") { // ここで止まり、アプリを閉じて開き直したあとにウを行う
      await store({ stage: "await-reopen", results, limit, print: m.print, id: m.id, size });
      frame.src = "about:blank";
      $("result").textContent = "ここまで終わりました。アプリを完全に閉じて、もう一度このページを開いてください。";
      (window as any).__capacity = { stage: "await-reopen" };
      return;
    }
    await routeC(c);
  }
}
async function afterReopen(s: Saved) {
  ($("go") as HTMLButtonElement).disabled = true; $("result").textContent = "開き直したあとの確認をしています。";
  for (const r of s.results) say(`${r.ok ? "✅" : "❌"} ${r.name}${r.detail ? "  " + r.detail : ""}`);
  const c: Ctx = { size: s.size!, legacy: legacyOf(s.size!), print: s.print, id: s.id, results: s.results, tag: `旧キー${s.size}・` };
  const kept = differs(expectB(c));
  rec(c, "イ 6 閉じて開き直しても記憶域が同じ", kept.length === 0, kept.join("／"));
  await routeC(c);
  const done: Saved = { ...s, stage: "done", results: c.results }; await store(done); frame.src = "about:blank"; finish(done);
}

$("go").addEventListener("click", () => { run().catch((e) => { $("result").textContent = `途中で止まりました: ${e.message}`; (window as any).__capacity = { stage: "error", error: String(e.stack ?? e) }; }); });
$("reset").addEventListener("click", async () => { await idb("readwrite", (s) => s.delete("state")); LS.clear(); location.reload(); });
load().then((s) => { if (s?.stage === "await-reopen") afterReopen(s).catch((e) => { $("result").textContent = `途中で止まりました: ${e.message}`; (window as any).__capacity = { stage: "error", error: String(e.stack ?? e) }; }); else if (s?.stage === "done") { for (const r of s.results) say(`${r.ok ? "✅" : "❌"} ${r.name}${r.detail ? "  " + r.detail : ""}`); finish(s); } });
