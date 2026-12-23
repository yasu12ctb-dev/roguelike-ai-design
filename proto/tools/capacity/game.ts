// 枠の中の統合版を、画面の釦とキー入力で操作する（設計書 docs/stage-1-foundation-design.md §11.7 の 9）。
//   確認のページ（page.ts）と、歩く操作を繰り返す道具（walk.ts）が使う。記憶域には書かない（読むだけ）。
import { KEYS, decodeDive, openWorld } from "../../src/save-format.ts";

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** 条件が成り立つまで待つ（決め打ちの時間で待たない。端末が遅くても同じ結果にする）。 */
export const until = async (cond: () => boolean, ms: number, every = 150) => { for (const t0 = Date.now(); Date.now() - t0 < ms; await sleep(every)) { try { if (cond()) return true; } catch { /* 読み込みの途中 */ } } return false; };

/** 保存の結果として、続きが無い（タイトルに「続きから」が無い）。操作が届かないのとは別に扱う。 */
export class Lost extends Error {}
/** 操作が届かなかった（保存の結果ではない）。 */
export class Unreached extends Error {}

/** 街の扉まで歩いた結果。door＝扉の窓の見出しと本文（窓は開いたまま）。
 *  no-record＝記憶域に扉の記録か世界の印が無い（保存の結果）。unreached＝記録はあるのに着けない（操作が届かない）。 */
/** 着いたとき: 扉の窓の文面と、送ったキーの回数・最後の14手。着かなかったとき: 理由（回数と履歴を含む）。 */
export type Walk = { door: string; sent: number; trace: string[] } | { fail: "no-record" | "unreached"; note: string };

type P = [number, number];
/** 街の扉が置かれうる升（main.ts の refreshMemorialSites と同じ並び）。扉の字が見えないときに、離れる目安にだけ使う。 */
const DOOR_CANDS: P[] = [[28, 30], [28, 32], [27, 31], [29, 31], [27, 32], [29, 32]];
const DIRS: [number, number, string][] = [[0, -1, "ArrowUp"], [0, 1, "ArrowDown"], [-1, 0, "ArrowLeft"], [1, 0, "ArrowRight"], [-1, -1, "y"], [1, -1, "u"], [-1, 1, "b"], [1, 1, "n"]];
const CODE: Record<string, string> = { ".": "Period", y: "KeyY", u: "KeyU", b: "KeyB", n: "KeyN" };
const WALKABLE = ["floor", "noble", "ngate"];
/** 街の扉まで歩く操作の「1手」は、道具がゲームへキーを1回送ること。効かなかったときの送り直しも、住人から離れるための手も、同じ1手。
 *  上限は、手数（WALK_SENDS）と時間（WALK_MS）。住人が退くのを待つ時間の上限は WAIT_DOOR_MS。 */
const WALK_SENDS = 260, WALK_MS = 150_000, AWAY = 3, WAIT_DOOR_MS = 45_000;
/** 効かない手（送っても升が変わらず、窓も開かない）が、この回数つづいたら、キーが効いていないと見て止める。 */
const DEAD_SENDS = 32;
/** 履歴に書く、キーの印。 */
const MARK: Record<string, string> = { ArrowUp: "↑", ArrowDown: "↓", ArrowLeft: "←", ArrowRight: "→", y: "↖", u: "↗", b: "↙", n: "↘" };

export function makeGame(frame: HTMLIFrameElement, say: (s: string) => void) {
  const gw = () => frame.contentWindow as any, gd = () => frame.contentDocument!;
  const k = (x: number, y: number) => `${x},${y}`;

  /** 枠を空にする（支度と、写しを取る前に呼ぶ。ゲームが同時に書かないようにする）。 */
  async function close() { if (frame.getAttribute("src") === "about:blank") return; await new Promise<void>((r) => { frame.onload = () => r(); frame.src = "about:blank"; }); }
  /** 統合版を開く。開き直しも同じ。 */
  async function open() {
    await new Promise<void>((r) => { frame.onload = () => r(); frame.src = "about:blank"; });
    await new Promise<void>((r) => { frame.onload = () => r(); frame.src = `../new/index.html?t=${Date.now()}`; });
    await sleep(500);
  }
  const view = () => { const d = gd(); return {
    title: !!d.querySelector("#title")?.classList.contains("show"), items: [...d.querySelectorAll("#titleMenu button")].map((b) => (b.textContent || "").trim()),
    shown: !!d.querySelector("#overlay")?.classList.contains("show"),
    head: d.querySelector("#sheetHead")?.textContent || "", text: d.querySelector("#sheetText")?.textContent || "", btns: [...d.querySelectorAll("#sheetButtons button")].map((b) => (b.textContent || "").trim()),
    st: gw().__hazTest?.state?.() ?? null,
  }; };
  const click = (sel: string, i: number) => (gd().querySelectorAll(sel)[i] as HTMLElement | undefined)?.click();
  /** 窓の釦（出たての 300ms は効かないので待つ）。 */
  async function press(re: RegExp) {
    for (let i = 0; i < 25; i++) { const v = view(), n = v.shown ? v.btns.findIndex((t) => re.test(t)) : -1; if (n >= 0) { await sleep(340); click("#sheetButtons button", n); await sleep(140); return true; } await sleep(80); }
    return false;
  }
  /** 開いている窓を、最後の釦（とどまる・閉じる）で閉じる。 */
  async function dismiss() { const v = view(); if (!v.shown) return; await sleep(340); click("#sheetButtons button", v.btns.length - 1); await until(() => !view().shown, 1500, 60); }
  /** タイトルの「続きから」で、遊べる状態まで進む。 */
  async function resume() {
    for (let i = 0; i < 120; i++) {
      const v = view();
      if (!v.title && !v.shown && (v.st?.mode === "town" || v.st?.mode === "dive")) return v.st;
      if (v.title) { const n = v.items.findIndex((t) => /続き/.test(t)); if (n < 0) { if (v.items.length) throw new Lost(`タイトルに「続きから」が無い（${v.items.join("・")}）`); } else click("#titleMenu button", n); }
      else if (v.shown) { await sleep(340); click("#sheetButtons button", 0); }
      await sleep(140);
    }
    throw new Unreached("遊べる状態に着かない");
  }
  const key = (name: string) => { const W = gw(); W.dispatchEvent(new W.KeyboardEvent("keydown", { key: name, code: CODE[name] ?? name, bubbles: true, cancelable: true })); };
  async function step(name: string) { key(name); await sleep(200); }
  /** キーを送り、効き目（eff）が見えるまで待つ。見えなければ false。待ち時間を決め打ちにしない。 */
  async function stepUntil(name: string, eff: () => boolean, ms = 600): Promise<boolean> {
    key(name);
    for (const t0 = Date.now(); Date.now() - t0 < ms; await sleep(40)) { try { if (eff()) { await sleep(60); return true; } } catch { /* 読み込みの途中 */ } }
    return false;
  }
  /** 効かなければ、もう一度だけ送る（直前の窓が閉じきっていないと、キーが捨てられることがある）。 */
  const stepSure = async (name: string, eff: () => boolean) => (await stepUntil(name, eff)) || (await stepUntil(name, eff));
  /** 記憶域の潜行の記録に書かれている手番（保存の結果）。 */
  const turnsSaved = () => decodeDive("dive", localStorage.getItem(KEYS.dive) ?? "")?.wanderTurns ?? -1;
  /** 動いているゲームの中の手番（試験用の読み出し口。main.ts の wanderState）。操作が届いたかは、こちらで見る。 */
  const turnsLive = (): number => gw().__hazTest?.wanderState?.().turns ?? -1;
  /** 1手待つ。ゲームの中の手番が進んだら true（進まなければ、もう一度だけ送る）。記憶域は見ない。 */
  async function waitTurn(): Promise<boolean> {
    const t = turnsLive();
    for (let i = 0; i < 2; i++) { key("."); if (await until(() => turnsLive() !== t, 3000, 60)) return true; }
    return false;
  }

  /** 潜行の帰還の扉まで歩いて、窓で「くぐる」を選ぶ。街に着いたら true。 */
  async function doorToTown() {
    for (let i = 0; i < 8 && !view().shown; i++) { const x = view().st.px; await stepSure("ArrowRight", () => view().shown || view().st.px !== x); }
    if (!(await press(/扉をくぐる/))) return false;
    for (let i = 0; i < 60; i++) { const v = view(); if (v.st?.mode === "town" && !v.shown) { await until(() => localStorage.getItem(KEYS.dive) === null, 5000); return true; } if (v.shown) { await sleep(340); click("#sheetButtons button", 0); } await sleep(100); }
    return false;
  }

  // ---------- 街の扉まで歩く ----------
  /** 記憶域に、扉の記録と、世界が持つ扉の印の両方があるか。 */
  const doorRecorded = () => { const o = openWorld(localStorage.getItem(KEYS.world) ?? ""); return localStorage.getItem(KEYS.portal) !== null && o.state === "ok" && !!o.world.town.returnPortal; };
  const townAt = (): P => { const p = gw().__dbg().townPlayer; return [p.x, p.y]; };
  /** 画面の升目から「扉」の字の升を探し、自分（@）の升との差で、扉の位置を決める。見えなければ null。 */
  function doorOnScreen(): P | null {
    const spans = [...gd().querySelectorAll("#grid .cell span")] as HTMLElement[];
    const me = spans.find((s) => s.textContent === "@"), door = spans.find((s) => s.textContent === "扉");
    if (!me || !door) return null;
    const a = me.parentElement!.getBoundingClientRect(), b = door.parentElement!.getBoundingClientRect(), [x, y] = townAt();
    return [x + Math.round((b.left - a.left) / a.width), y + Math.round((b.top - a.top) / a.height)];
  }
  const doorSheet = () => view().shown && /あの階へ戻る/.test(view().head);
  /** いまの升から、条件に合ういちばん近い升への、最初の1手。道が無ければ null。 */
  function firstMove(isGoal: (x: number, y: number, walkable: boolean) => boolean, blocked: Set<string>): { key: string; to: P } | null {
    const grid = gw().__dbg().grid, at = townAt(), prev = new Map<string, [number, number, string] | null>([[k(...at), null]]), q: P[] = [at];
    let goal: P | null = null;
    while (q.length && !goal) {
      const [x, y] = q.shift()!;
      for (const [dx, dy, name] of DIRS) {
        const nx = x + dx, ny = y + dy;
        if (prev.has(k(nx, ny)) || blocked.has(k(nx, ny))) continue;
        const walkable = WALKABLE.includes(grid[ny]?.[nx]), hit = isGoal(nx, ny, walkable);
        if (!hit && !walkable) continue;
        prev.set(k(nx, ny), [x, y, name]);
        if (hit) { goal = [nx, ny]; break; }
        q.push([nx, ny]);
      }
    }
    if (!goal) return null;
    let cur = goal, mv: { key: string; to: P } | null = null;
    while (prev.get(k(...cur))) { const pr = prev.get(k(...cur))!; mv = { key: pr[2], to: cur }; cur = [pr[0], pr[1]]; }
    return mv;
  }

  /** 街の慰霊碑の傍の扉まで歩く。扉の窓が開いたら、その見出しと本文を返す（窓は開いたまま）。
   *  扉の字が見えなくても、扉が無いと決めない。記憶域に扉の記録と世界の印があるのに見えないときは、
   *  住人が扉の升に立っている（隣に自分が居る間は動かない）と見て、3升以上離れて、扉の字が出るのを待つ。 */
  async function walkToTownDoor(): Promise<Walk> {
    const trace: string[] = [], blocked = new Set<string>(), t0 = Date.now();
    let sent = 0, dead = 0, closed = 0;
    const noteOf = (why: string) => `${why}（送ったキー ${sent}回・最後の14手: ${trace.join("／") || "なし"}・閉じた窓 ${closed}回・避けた升 ${[...blocked].join(" ") || "なし"}・場面 ${view().st?.mode}・扉の記録 ${doorRecorded() ? "有り" : "無し"}）`;
    const fail = (why: string): Walk => { const note = noteOf(why); say(`街の扉: ${note}`); return { fail: "unreached", note }; };
    const spent = () => sent >= WALK_SENDS || Date.now() - t0 >= WALK_MS, stuck = () => dead >= DEAD_SENDS;
    /** キーを1回送る＝1手。送り直しも、離れるための手も、ここだけを通る。履歴に「送る前の升・キー・結果（着いた升／開いた窓／×）」を1件書く。効いたら true。 */
    const send = async (name: string) => {
      const [x, y] = townAt(), eff = () => { const [nx, ny] = townAt(); return nx !== x || ny !== y || view().shown; };
      sent++;
      const hit = (await stepUntil(name, eff)) || eff(), v = view();
      trace.push(`${x},${y}${MARK[name] ?? name}${v.shown ? `窓「${v.head.replace(/\s+/g, " ").trim().slice(0, 14)}」` : hit ? townAt().join(",") : "×"}`); if (trace.length > 14) trace.shift();
      dead = hit ? 0 : dead + 1;
      return hit;
    };
    /** 1升進む。効かなければ、もう一度だけ送る（これも1手）。それでも升が変わらなければ、その升を避ける。 */
    const move = async (mv: { key: string; to: P }) => {
      const [x, y] = townAt();
      if (!(await send(mv.key)) && !spent() && !stuck()) await send(mv.key);
      const [nx, ny] = townAt();
      if (nx === x && ny === y && !doorSheet()) blocked.add(k(...mv.to));
    };
    /** 窓を閉じる（手には数えず、回数だけ数える）。 */
    const shut = async () => { closed++; await dismiss(); };
    let waited: "" | "離れて" | "扉の候補の升から離れられず、" = "";
    while (!spent() && !stuck()) {
      const v = view();
      if (v.shown) { if (doorSheet()) return { door: `${v.head} ${v.text}`, sent, trace: [...trace] }; await shut(); continue; }
      if (v.st?.mode !== "town") return fail("街に居ない");
      const door = doorOnScreen();
      if (!door) {
        if (!doorRecorded()) return { fail: "no-record", note: "記憶域に、扉の記録か世界の扉の印が無い" };
        if (waited) return fail(`${waited}待っても、扉の字が出ない`);
        // 住人が扉の升に居るかもしれない。候補の升の全部から AWAY 升以上離れて、扉の字が出るのを待つ
        const far = (x: number, y: number) => DOOR_CANDS.every(([cx, cy]) => Math.max(Math.abs(cx - x), Math.abs(cy - y)) >= AWAY);
        say(`街の扉: 扉の記録はあるのに、扉の字が見えない。離れて待つ（いま ${townAt().join(",")}）`);
        while (!far(...townAt()) && !spent() && !stuck()) {
          if (view().shown) { await shut(); continue; }
          const mv = firstMove((x, y, walkable) => walkable && far(x, y), blocked);
          if (!mv) { blocked.clear(); break; }
          await move(mv);
        }
        if (spent() || stuck()) break;
        if (view().shown) await shut();
        waited = far(...townAt()) ? "離れて" : "扉の候補の升から離れられず、";
        const shown = await until(() => !!doorOnScreen(), WAIT_DOOR_MS, 300);
        say(`街の扉: ${shown ? "扉の字が出た" : "待っても扉の字が出ない"}（${waited === "離れて" ? "離れた升" : "離れられなかった。いまの升"} ${townAt().join(",")}）`);
        blocked.clear();
        continue;
      }
      const mv = firstMove((x, y) => x === door[0] && y === door[1], blocked);
      if (!mv) { if (!blocked.size) return fail("扉までの道が無い"); blocked.clear(); continue; }
      await move(mv);
    }
    return fail(stuck() ? `キーを${DEAD_SENDS}回続けて送っても、升が変わらず窓も開かない` : `${WALK_SENDS}手か${WALK_MS / 1000}秒かけても着かない`);
  }

  return { open, close, view, click, press, dismiss, resume, step, stepSure, turnsSaved, turnsLive, waitTurn, doorToTown, walkToTownDoor, townAt, doorOnScreen, doorRecorded };
}
export type Game = ReturnType<typeof makeGame>;
