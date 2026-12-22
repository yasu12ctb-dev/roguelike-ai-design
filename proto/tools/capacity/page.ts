// 容量確認のページ（設計書 docs/stage-1-foundation-design.md §11.2・§11.7 第3版）。Mac の手元の配信（127.0.0.1）でだけ使う。
//   公開する中身には入れない。実機へは持ち込まない。1つの配信元で1回だけ（やり直すときは、配信を起こし直して新しい番号で開く）。
//   同じ配信元の統合版（../new/）を枠の中で開き、画面の釦とキー入力で操作する。
//   「記憶域」は localStorage（ゲームが使う場所）、「控え」は道具だけが使う IndexedDB（capacity-check の run）。
//   順番: 上限を測る → 検査そのものの確認（詰め物で埋めてア・イ）→ 旧キー 大・中・小・無し のそれぞれでア・イ・ウ。
//   最後の状態のイのあとで止まり、アプリを完全に閉じて開き直したあとに、記憶域が閉じる前と同じことを確かめてからウを行う。
import { KEYS, decodeDive } from "../../src/save-format.ts";
import { AT, floorsOf, legacyOf } from "./fixture.ts";
import { Lost, Unreached, makeGame, until } from "./game.ts";
import { copyDiff, differs as differsIn, legacyChanged as legacyChangedIn, printOf, type Copy, type Expect, type Rec } from "./judge.ts";
import { REOPEN, START, STEPS, fillRest, marksOf, nameOf, planOf, probeMark, probeName, reportOf, sizesOf, summarize, tagOf, type Item, type Mark, type Route, type Seen, type Size } from "./plan.ts";
import { DEPTH, DIVES, Foreign, clean, copyNow, keysNow, material, padFull, setup } from "./setup.ts";

const $ = (id: string) => document.getElementById(id)!;
const go = $("go") as HTMLButtonElement;
const LS = localStorage;

// ---------- 控え（IndexedDB） ----------
/** 段階: running＝実行中／await-reopen＝開き直し待ち／matching＝照合中／done＝完了／halted＝中断。逆向きには進まない。 */
type Stage = "running" | "await-reopen" | "matching" | "done" | "halted";
type Run = {
  format: 2; kind: "正式" | "部分"; sizes: Size[]; stage: Stage; reason?: string;
  /** 予定の項目の一覧（始める前に決める）と、項目ごとの結果。 */
  plan: string[]; items: Item[];
  limit: number;
  /** 操作の記録の行（画面の記録の欄と同じ）。 */
  notes: string[];
  /** 出発点の材料の指紋と、世界の識別（開き直したあとの期待に使う）。 */
  print: string; id: string;
  /** 写し（開き直し待ちのときだけ）。記憶域の全部のキーの名前と値。 */
  copy?: Copy;
};
/** 控えへの書き込みが終わらなかった。次の変更（記憶域への書き込み・消去・ゲームを開く）をしない（P7）。 */
class SaveFail extends Error {}
const db = () => new Promise<IDBDatabase>((res, rej) => { const q = indexedDB.open("capacity-check", 1); q.onupgradeneeded = () => q.result.createObjectStore("kv"); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); });
/** 取引の完了の知らせを待つ（要求の成功では進まない）。中止されたら失敗にする。 */
async function tx<T>(mode: IDBTransactionMode, f: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const d = await db();
  try {
    return await new Promise<T>((res, rej) => {
      const t = d.transaction("kv", mode), q = f(t.objectStore("kv"));
      t.oncomplete = () => res(q.result);
      t.onabort = () => rej(t.error ?? new Error("取引が中止された"));
    });
  } finally { d.close(); }
}
const loadRun = () => tx<Run | undefined>("readonly", (s) => s.get("run"));
/** 旧い形式（b542519 まで）の結果。読むだけで、書かない。 */
const loadOld = () => tx<unknown>("readonly", (s) => s.get("state"));
async function save(r: Run) { try { await tx("readwrite", (s) => s.put(r, "run")); } catch (e) { throw new SaveFail((e as Error)?.message || "書き込めない"); } }
/** 同じページを2つ開いても、書くのは1つだけにする。Web Locks が無い・取れないときは false。 */
const lock = () => new Promise<boolean>((res) => {
  const locks = (navigator as any).locks;
  if (!locks) return res(false);
  locks.request("capacity-check", { ifAvailable: true }, (l: unknown) => { res(!!l); return l ? new Promise(() => {}) : undefined; }).catch(() => res(false));
});

// ---------- 画面 ----------
const lines: string[] = [];
const say = (s: string) => { lines.push(s); $("log").textContent += s + "\n"; };
const show = (stage: string, text: string, extra: Record<string, unknown> = {}) => { $("result").textContent = text; (window as any).__capacity = { stage, text, ...extra }; };
const where = () => `${(navigator as any).standalone || matchMedia("(display-mode: standalone)").matches ? "ホーム画面版" : "ブラウザ"}／${navigator.userAgent.replace(/^.*?\((.*?)\).*?(Version\/[\d.]+|Chrome\/[\d.]+)?.*$/, "$1 $2").slice(0, 80)}`;
const ended = (r: Run) => r.stage === "done" || r.stage === "halted";
/** 結果を出す。合格・不合格の語は、正式として扱える回にだけ出る（reportOf）。 */
function result(r: Run, stage: string, tail = "") {
  const part = { kind: r.kind, ended: ended(r), sizes: r.sizes, plan: r.plan, items: r.items, reason: r.reason };
  show(stage, [reportOf(part), `この端末の上限: ${r.limit.toLocaleString("en-US")} 文字（日本語まじり）`, where(), tail].filter(Boolean).join("\n"),
    { kind: r.kind, sizes: r.sizes, plan: r.plan, items: r.items, limit: r.limit, reason: r.reason, summary: summarize(part) });
}
/** 控えに残せなかったときに添える文。正式な回でも部分試験でも、合格・不合格の語を使わない。 */
const unsaved = (why: string) => `控えへの書き込みが終わりませんでした（${why}）。次の変更をせずに止めました。この回の結果は、合否として使えません。開き直すと「途中で止まった回」になります。`;
/** 回を終える（完了・中断）。段階を控えへ書き終えてから、画面の段階を進めて結果を出す。
 *  書けなければ、控えは前の段階のまま＝終わっていない回なので、正式な結果として扱わず、項目と理由だけを出す（P5・P7）。 */
async function settle(r: Run, stage: "done" | "halted") {
  r.notes = lines;
  try { await save({ ...r, stage }); } catch (e) { return result(r, "save-failed", unsaved((e as Error).message)); }
  r.stage = stage; result(r, stage);
}

// ---------- この回 ----------
let run: Run | null = null;
/** 「このページで始めた・続けた」の印。P1 か P2 を通ったページの中でだけ、記憶域を変え、ゲームを開く。 */
let armed = false;
/** このページが鍵（Web Locks）を持っているか。持っていないページは、表示だけで、記憶域にも控えにも書かない。 */
let held = false;
const must = () => { if (!armed) throw new Error("始める条件を通っていないページが、記憶域を変えようとした"); };
const game = makeGame($("game") as HTMLIFrameElement, say);
const openGame = async () => { must(); await game.open(); };
let start: Record<string, string> = {};
/** 場面の支度。枠を空にしてから、確認用の記録を消し、設定・旧キー・出発点を入れる。 */
const prepare = async (size: Size) => { must(); await game.close(); return setup(size, start); };
const put = (name: string, mark: Mark, detail = "") => { run!.items.push({ name, mark, detail }); say(`【${mark}】${name}${detail ? "  " + detail : ""}`); };
/** 実施しなかった項目を、予定の名前のまま不能にする。 */
const skip = (only: (name: string) => boolean, reason: string) => { const n0 = run!.items.length; run!.items = fillRest(run!.plan, run!.items, reason, only); for (const i of run!.items.slice(n0)) say(`【不能】${i.name}  ${reason}`); };
/** 場面が1つ終わるたびに、結果と操作の記録を控えへ書く。書き終えるまで次へ進まない。 */
const checkpoint = async () => { run!.notes = lines; await save(run!); };

// ---------- 記憶域と期待の比べ方（判定は judge.ts） ----------
const get = (k: string) => LS.getItem(k);
const differs = (e: Expect) => differsIn(get, e, DEPTH);
const legacyChanged = (kv: Record<string, string>) => legacyChangedIn(get, kv);

// ---------- 3つの経路 ----------
type Ctx = { size: Size; legacy: Record<string, string>; print: string; id: string };
const ctxOf = (size: Size): Ctx => ({ size, legacy: legacyOf(size), print: run!.print, id: run!.id });
const at = (st: any, mode: string, x?: number, y?: number) => { const out: string[] = []; if (st?.mode !== mode) out.push(`場面 ${st?.mode}`); if (mode === "dive") { if (st?.depth !== DEPTH) out.push(`深度 ${st?.depth}`); if (st?.px !== x || st?.py !== y) out.push(`位置 ${st?.px},${st?.py}（期待 ${x},${y}）`); } return out; };
/** 動いている潜行が訪れた階を持っているか。1手待たせて、書かれた記録で見る。
 *  待つ操作が届いたかは、ゲームの中の手番で見る（記憶域では見ない）。届かなければ Unreached（＝不能。保存の失敗に数えない。P8）。
 *  手番は進んだのに記録が期待と違えば、保存の結果（＝否）。 */
async function visited(c: Ctx, x: number, y: number): Promise<string[]> {
  const before = game.turnsSaved();
  if (!(await game.waitTurn())) throw new Unreached("1手待つ操作が届かない（ゲームの中の手番が進まない）");
  await until(() => game.turnsSaved() !== before, 3000); // 記録が書かれるのを待つ。書かれなければ、下で否になる
  await game.dismiss();
  const s = decodeDive("dive", LS.getItem(KEYS.dive) ?? "");
  if (!s) return ["1手待ったあとの潜行の記録が解けない"];
  const out: string[] = [];
  if (s.wanderTurns === before) out.push("1手待って手番は進んだのに、潜行の記録が書き換わらない");
  if (s.cache.length !== DEPTH) out.push(`動いている潜行の訪れた階 ${s.cache.length}`);
  if (printOf(floorsOf(s, DEPTH)) !== c.print) out.push("動いている潜行の49階の指紋が違う");
  if (s.player.x !== x || s.player.y !== y) out.push(`1手待ったあとの位置 ${s.player.x},${s.player.y}`);
  return out;
}
const R = (c: Ctx, x: number, y: number, turns?: number): Rec => ({ depth: DEPTH, x, y, floors: DEPTH, print: c.print, turns });
const W = (c: Ctx, portal: number | null) => ({ id: c.id, dives: DIVES, portal });
/** 1つの経路を行って、見たことを返す（結果の当てはめは plan.ts の marksOf）。
 *  op は操作。届かなかった点を返す（空なら届いた）。届いたかは、動いている画面の状態で見る（記憶域では見ない）。
 *  reopened は、開き直した画面が期待と違う点を返す。操作が届かないときは Unreached を投げる。 */
async function see(c: Ctx, e: Expect, op: () => Promise<string[]>, reopened: () => Promise<string[]>): Promise<Seen> {
  const before = differs(e).length > 0;
  let reached = false, note = "";
  try { const miss = await op(); reached = miss.length === 0; note = miss.join("／"); } catch (err) { note = `操作が止まった: ${(err as Error).message}`; }
  const d3 = differs(e), d5a = legacyChanged(c.legacy), d4: Seen["d4"] = { diff: [] };
  if (reached) {
    try { await openGame(); d4.diff = await reopened(); }
    catch (err) { if (err instanceof Lost) d4.diff = [err.message]; else d4.unable = `開き直した画面を操作できない: ${(err as Error).message}`; }
  }
  const d5b = legacyChanged(c.legacy);
  return { before, reached, note, d3, d4, d5: [d5a.length ? `操作の直後: ${d5a.join("・")}` : "", d5b.length ? `開き直したあと: ${d5b.join("・")}` : ""].filter(Boolean) };
}
const routeA = (c: Ctx) => see(c, { dive: R(c, AT.x, AT.y + 1, 1), portal: null, world: W(c, null) }, // ア 潜行の継続
  async () => { await openGame(); await game.resume(); const t = game.turnsSaved(); await game.stepSure("ArrowDown", () => game.view().st?.py === AT.y + 1); await until(() => game.turnsSaved() !== t, 5000); return at(game.view().st, "dive", AT.x, AT.y + 1); },
  async () => { const out = at(await game.resume(), "dive", AT.x, AT.y + 1); return out.length ? out : visited(c, AT.x, AT.y + 1); });
const routeB = (c: Ctx) => see(c, { dive: null, portal: R(c, AT.x + 2, AT.y), world: W(c, DEPTH) }, // イ 扉で街へ戻る
  async () => { await openGame(); await game.resume(); return (await game.doorToTown()) ? at(game.view().st, "town") : ["扉で街へ戻れない"]; },
  async () => { // 街に居て、慰霊碑の傍に深度50への扉がある（くぐらずに閉じる）
    const out = at(await game.resume(), "town"); if (out.length) return out;
    const w = await game.walkToTownDoor();
    if ("fail" in w) { if (w.fail === "no-record") return [`街に扉が無い（${w.note}）`]; throw new Unreached(w.note); } // 記録はあるのに着けないのは、保存の失敗ではない（P8）
    await game.dismiss();
    return w.door.includes(`深度${DEPTH}`) ? [] : [`扉の行き先が違う: ${w.door.slice(0, 40)}`];
  });
const routeC = (c: Ctx) => see(c, { dive: R(c, AT.x + 2, AT.y), portal: null, world: W(c, null) }, // ウ 開き直して扉をくぐる
  async () => {
    await openGame(); await game.resume();
    const w = await game.walkToTownDoor(); if ("fail" in w) return [`街の扉に着けない: ${w.note}`];
    if (!(await game.press(/扉をくぐる/))) return ["扉の窓に「くぐる」が無い"];
    if (!(await until(() => game.view().st?.mode === "dive" && !game.view().shown, 20000))) return ["扉をくぐっても潜行にならない"];
    await until(() => LS.getItem(KEYS.dive) !== null && LS.getItem(KEYS.portal) === null, 5000);
    return at(game.view().st, "dive", AT.x + 2, AT.y);
  },
  async () => { const out = at(await game.resume(), "dive", AT.x + 2, AT.y); return out.length ? out : visited(c, AT.x + 2, AT.y); });

/** 出発点を入れてから、経路を行う。出発点が入らなければ「出発点」を否、その経路の 1〜5 を不能にする。3 の結果を返す。 */
async function withStart(c: Ctx, route: "ア" | "イ", f: (c: Ctx) => Promise<Seen>): Promise<Mark | null> {
  const why = await prepare(c.size);
  put(nameOf(c.size, route, START), why ? "否" : "合", why ?? "");
  if (why) { skip((n) => STEPS.some((st) => n === nameOf(c.size, route, st)), "出発点が入らないので、実施していない"); return null; }
  return record(c, route, await f(c));
}
function record(c: Ctx, route: Route, seen: Seen): Mark {
  const ms = marksOf(seen);
  ms.forEach(([mark, detail], i) => put(nameOf(c.size, route, STEPS[i]), mark, detail));
  return ms[2][0];
}
/** ウは、イ の 3 が合のとき（街に扉がある状態が記憶域に入っているとき）だけ行う。 */
async function third(c: Ctx, b3: Mark | null) {
  if (b3 === "合") record(c, "ウ", await routeC(c));
  else skip((n) => STEPS.some((st) => n === nameOf(c.size, "ウ", st)), "イ の 3 が合でないので、実施していない");
}

// ---------- 全体 ----------
const sum = (kv: Record<string, string>) => Object.values(kv).reduce((a, s) => a + s.length, 0);
async function body() {
  const r = run!;
  try {
    show("running", "確認しています。終わるまで触らないでください。");
    must(); await game.close(); clean(); r.limit = padFull(); clean();
    say(`この端末の上限: ${r.limit.toLocaleString("en-US")} 文字（詰め物の名前のぶんを除く）／出発点 ${sum(start).toLocaleString("en-US")} 文字（世界 ${start[KEYS.world].length.toLocaleString("en-US")}・退避 同じ・潜行 ${start[KEYS.dive].length.toLocaleString("en-US")}）`);
    // 検査そのものの確認: 書き込みが入らない状態で操作し、操作は届いたのに 3 が否を出すこと
    for (const route of ["ア", "イ"] as const) {
      const c = ctxOf("小"), why = await prepare("小");
      let pad = 0, seen: Seen | null = null, kept = "";
      if (!why) { must(); pad = padFull(); seen = await (route === "ア" ? routeA(c) : routeB(c)); kept = route === "ア" ? (LS.getItem(KEYS.dive) === null ? "潜行の記録は無くなった" : "潜行の記録は古いまま残った") : (LS.getItem(KEYS.portal) === null ? "扉の記録は書かれなかった" : "扉の記録がある"); }
      const [mark, detail] = probeMark({ start: why, pad, reached: !!seen?.reached, note: seen?.note ?? "", d3: seen?.d3 ?? [], kept });
      put(probeName(route), mark, `詰め物で埋めると、操作は届くのに 3 が否を出すこと: ${detail}`);
      await checkpoint();
    }
    for (let i = 0; i < r.sizes.length; i++) {
      const c = ctxOf(r.sizes[i]);
      say(`── 旧キー ${c.size}（${sum(c.legacy).toLocaleString("en-US")} 文字）`);
      await withStart(c, "ア", routeA); await checkpoint();
      const b3 = await withStart(c, "イ", routeB); await checkpoint();
      if (i === r.sizes.length - 1) return await park(); // ここで止まり、アプリを閉じて開き直したあとに続ける（イ の結果によらず）
      await third(c, b3); await checkpoint();
    }
    await finish(); // 確かめる状態が1つも無い（検査の確認だけ）
  } catch (e) { await stop(e); }
}
/** 開き直し待ちへ移る。枠を空にしてから全部のキーと値を読み、控えへ書き終える。そのあとは何も書かない。 */
async function park() {
  const r = run!;
  await game.close();
  await save({ ...r, stage: "await-reopen", copy: copyNow(), notes: lines });
  r.stage = "await-reopen";
  show("await-reopen", "ここまで終わりました。アプリ（ブラウザ）を完全に閉じて、もう一度このページを開いてください。", { kind: r.kind, items: r.items, plan: r.plan, limit: r.limit });
}
async function finish() {
  const r = run!;
  await game.close();
  await settle(r, "done");
}
/** 途中で止まる。控えに書けないときは、何も変えずに画面にだけ出す。それ以外は、残りを不能にして中断を控えへ書く。 */
async function stop(e: unknown) {
  const r = run!;
  try { await game.close(); } catch { /* 枠を空にできなくても、続ける */ }
  if (e instanceof SaveFail) return show("save-failed", unsaved(e.message), { kind: r.kind, items: r.items, plan: r.plan });
  const reason = e instanceof Foreign ? e.message : `途中で止まりました: ${(e as Error)?.message ?? e}`;
  say(`中断: ${reason}`);
  r.items = fillRest(r.plan, r.items, `中断したので、実施していない（${reason}）`); r.reason = reason;
  await settle(r, "halted");
}

/** 釦を押したとき。始めるのは、その配信元の記憶域と控えが両方とも空のときだけ（P1）。 */
async function begin() {
  go.disabled = true;
  if (!held) return; // 鍵を持たないページは、釦が押されても始めない（表示もそのまま）
  if (keysNow().length) return show("blocked", `この配信元の記憶域が空ではありません（${keysNow().slice(0, 3).join("、")}）。何も書かず、何も消さず、始めません。`);
  try { if ((await loadRun()) !== undefined || (await loadOld()) !== undefined) return show("blocked", "この配信元には、以前の回の控えがあります。何も書かず、始めません。配信を起こし直して、新しい番号で開いてください。"); }
  catch (e) { return show("blocked", `控え（IndexedDB）が使えないので、始められません（${(e as Error)?.message}）。記憶域には何も書いていません。`); }
  const sizes = sizesOf(new URLSearchParams(location.search).get("sizes")), m = material();
  const r: Run = { format: 2, kind: location.search ? "部分" : "正式", sizes, stage: "running", plan: planOf(sizes), items: [], limit: 0, notes: lines, print: m.print, id: m.id };
  try { await save(r); } catch (e) { return show("blocked", `控えに書けないので、始められません（${(e as Error).message}）。記憶域には何も書いていません。`); }
  run = r; start = m.start; armed = true; // 控え（実行中）を書き終えてから、最初の書き込みをする
  await body();
}

/** 開き直したあとの手順（控えが開き直し待ちのとき。§11.7 の 6）。 */
async function afterReopen(saved: Run) {
  for (const n of saved.notes) say(n); // 閉じる前の記録
  show("matching", "開き直したあとの確認をしています。");
  // 1. 比べる前に、控えを照合中へ書き換え終える（写しはページの中に持ち、控えからは外す）。書けなければ、比べずに止まる
  const copy = saved.copy, r: Run = { ...saved, stage: "matching", copy: undefined, notes: lines };
  try { await save(r); } catch (e) { return show("reopen-blocked", `控えに書けないので、続けられません（${(e as Error).message}）。記憶域は変えていません。もう一度開き直すと、同じ手順をやり直します。`); }
  run = r;
  // 2. 記憶域の全部のキーと値を、写しと比べる（読むだけ）
  const last = r.sizes[r.sizes.length - 1], diff = copy ? copyDiff(copy, copyNow()) : ["控えに写しが無い"];
  if (diff.length) { // 4. 違えば、記憶域には書かず、消さず、枠も開かない。控えにだけ中断を書く
    put(nameOf(last, "イ", REOPEN), "否", diff.join("／"));
    r.reason = `閉じて開き直したあとの記憶域が、閉じる前の写しと違う（${diff.slice(0, 4).join("、")}${diff.length > 4 ? ` ほか${diff.length - 4}件` : ""}）。記憶域には触れていません。`;
    say(`中断: ${r.reason}`);
    r.items = fillRest(r.plan, r.items, "記憶域が写しと違ったので、実施していない");
    return settle(r, "halted");
  }
  // 3. 同じなら、控えを実行中へ書き換え終えてから、枠を開いて続ける
  put(nameOf(last, "イ", REOPEN), "合");
  try { await save({ ...r, stage: "running" }); } catch (e) { return show("save-failed", unsaved((e as Error).message), { kind: r.kind, items: r.items, plan: r.plan }); }
  r.stage = "running"; armed = true;
  try {
    await third(ctxOf(last), r.items.find((i) => i.name === nameOf(last, "イ", STEPS[2]))?.mark ?? null);
    await finish();
  } catch (e) { await stop(e); }
}

/** ページを開いたときの手順（§11.7 の 6）。控えが開き直し待ちのとき以外は、記憶域にも控えにも何も書かず、何も消さない。 */
async function boot() {
  go.disabled = true;
  held = await lock();
  if (!held) return show("locked", "このページは、別の画面で開いているか、この環境では使えません（Web Locks が無い・取れない）。記憶域にも控えにも、何も書いていません。");
  let r: Run | undefined, old: unknown;
  try { r = await loadRun(); old = await loadOld(); } catch (e) { return show("blocked", `控え（IndexedDB）が使えないので、始められません（${(e as Error)?.message}）。`); }
  if (r) {
    if (r.stage === "await-reopen") return afterReopen(r);
    for (const n of r.notes) say(n);
    if (ended(r)) return result(r, r.stage);
    return show("stalled", `途中で止まった回です（${r.stage === "matching" ? "開き直したあとの照合の途中" : "確認の途中"}）。合否は出しません。この配信元では、もう始めることも続けることもできません。配信を起こし直して、新しい番号で開いてください。`, { kind: r.kind, items: r.items, plan: r.plan });
  }
  if (old !== undefined) return show("old", "旧い形式の結果があります（合否として扱わない）。この配信元では始められません。配信を起こし直して、新しい番号で開いてください。");
  if (keysNow().length) return show("blocked", `確認用と確かめられない記録があります（${keysNow().slice(0, 3).join("、")}）。何も消さず、始めません。`);
  go.disabled = false;
  show("idle", "まだ始めていません。");
}

const guard = (p: Promise<void>) => p.catch((e) => show("error", `途中で止まりました: ${e?.message ?? e}`));
go.addEventListener("click", () => { guard(begin()); });
guard(boot());
