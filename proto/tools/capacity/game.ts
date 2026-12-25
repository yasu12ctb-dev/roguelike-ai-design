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
 *  no-record＝記憶域に扉の記録か世界の印が無い（保存の結果）。unreached＝記録はあるのに着けない（操作が届かない）。
 *  着いたとき: 扉の窓の文面と、送ったキーの回数・最後の14手。着かなかったとき: 理由（回数と履歴を含む）。 */
export type Walk = { door: string; sent: number; trace: string[] } | { fail: "no-record" | "unreached"; note: string };

type P = [number, number];
/** 街の扉が置かれうる升（main.ts の refreshMemorialSites と同じ並び）。扉の字が見えないときに、離れる目安にだけ使う。 */
const DOOR_CANDS: P[] = [[28, 30], [28, 32], [27, 31], [29, 31], [27, 32], [29, 32]];
const DIRS: [number, number, string][] = [[0, -1, "ArrowUp"], [0, 1, "ArrowDown"], [-1, 0, "ArrowLeft"], [1, 0, "ArrowRight"], [-1, -1, "y"], [1, -1, "u"], [-1, 1, "b"], [1, 1, "n"]];
const CODE: Record<string, string> = { ".": "Period", y: "KeyY", u: "KeyU", b: "KeyB", n: "KeyN" };
const WALKABLE = ["floor", "noble", "ngate"];
/** 街の扉まで歩く操作の上限（設計書 §11.7 の 9「歩く操作の数え方と止まり方」）。
 *  sends＝手数（送ったキーの全部。送り直しと、離れるための手を含む）／ms＝時間／dead＝続けて効かない手／
 *  away＝離れるための手（達したら、止まらずに待ちへ移る）／wait＝扉の字が出るのを待つ時間。
 *  値を変えられるのは、歩く操作の繰り返しのページ（walk.ts）だけ。確認のページ（page.ts）は渡さない。 */
export type WalkLimits = { sends: number; ms: number; dead: number; away: number; wait: number };
export const WALK_LIMITS: WalkLimits = { sends: 260, ms: 150_000, dead: 32, away: 80, wait: 45_000 };
/** 扉の候補の全部から、この升数以上離れたら「離れた」。 */
const AWAY = 3;
/** 窓の釦を押す前の待ち（出たての 300ms は効かない）と、見届けの最長（キー・窓の釦）。 */
const PRESS_WAIT = 340, WATCH_KEY = 600, WATCH_SHUT = 1500;
/** 入力の直前に上限に達していたとき、入力せずに止まるための印（理由と、止まった所）。 */
class Halt { why: string; where: string; constructor(why: string, where: string) { this.why = why; this.where = where; } }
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
   *  住人が扉の升に立っている（隣に自分が居る間は動かない）と見て、3升以上離れて、扉の字が出るのを待つ。
   *  「見る → 決める → 入力か待ちを1つ行う」の繰り返し。入力は、キーを送る（send）と、窓の釦を押す（shut）の2つだけ。 */
  async function walkToTownDoor(lim: Partial<WalkLimits> = {}): Promise<Walk> {
    const L: WalkLimits = { ...WALK_LIMITS, ...lim };
    /** 歩く操作の時計。道具のページの、進められない時計（端末の時刻を変えても動かない）。時間の上限・待ち・入力の前の待ち・見届けの全部を、これで測る。 */
    const now = () => performance.now();
    const t0 = now(), left = () => L.ms - (now() - t0);
    const pause = async (ms: number) => { const t = now(); await sleep(ms); while (now() - t < ms) await sleep(Math.max(1, ms - (now() - t))); };
    const waitFor = async (cond: () => boolean, ms: number, every: number) => { for (const t = now(); now() - t < ms; await sleep(Math.max(1, Math.min(every, ms - (now() - t))))) { try { if (cond()) return true; } catch { /* 読み込みの途中 */ } } return false; };
    const trace: string[] = [], blocked = new Set<string>();
    let sent = 0, dead = 0, closed = 0, away = 0;
    const noteOf = (why: string, where: string) => `${why}（送ったキー ${sent}回・最後の14手: ${trace.join("／") || "なし"}・閉じた窓 ${closed}回・避けた升 ${[...blocked].join(" ") || "なし"}・場面 ${view().st?.mode}・扉の記録 ${doorRecorded() ? "有り" : "無し"}${where ? `・止まった所 ${where}` : ""}）`;
    const fail = (why: string, where = ""): Walk => { const note = noteOf(why, where); say(`街の扉: ${note}`); return { fail: "unreached", note }; };
    const overTime = () => (left() <= 0 ? `${L.ms / 1000}秒かけても着かない` : null);
    /** 上限（手数・時間・効かない手）のどれかに達していれば、その理由。 */
    const over = () => (sent >= L.sends ? `${L.sends}手送っても着かない` : overTime() ?? (dead >= L.dead ? `キーを${L.dead}回続けて送っても、升が変わらず窓も開かない` : null));
    /** キーを1回送る＝1手。歩く操作がキーを送るのは、ここだけ（送り直しも、離れるための手も通る）。送る直前に上限を見て、達していれば送らずに止まる。
     *  履歴に「送る前の升・キー・結果（着いた升／開いた窓／×）」を1件書く。効いたら true。見届け（最長 WATCH_KEY）は、時間切れになっても最後まで行う。 */
    const send = async (name: string) => {
      { const why = over(); if (why) throw new Halt(why, "キーを送る直前"); }
      const [x, y] = townAt(), eff = () => { const [nx, ny] = townAt(); return nx !== x || ny !== y || view().shown; };
      sent++;
      key(name);
      const hit = (await waitFor(eff, WATCH_KEY, 40)) || eff();
      if (hit) await pause(60);
      const v = view();
      trace.push(`${x},${y}${MARK[name] ?? name}${v.shown ? `窓「${v.head.replace(/\s+/g, " ").trim().slice(0, 14)}」` : hit ? townAt().join(",") : "×"}`); if (trace.length > 14) trace.shift();
      dead = hit ? 0 : dead + 1;
      return hit;
    };
    /** 開いている窓を、最後の釦で閉じる。歩く操作が窓の釦を押すのは、ここだけ。入力の前の待ち（まだ何も入力していない）のあと、
     *  押す直前に時間を見て、切れていれば押さずに止まる。手には数えず、押した回数だけ数える。見届け（最長 WATCH_SHUT）は最後まで行う。 */
    const shut = async () => {
      await pause(PRESS_WAIT);
      const v = view(); if (!v.shown) return;
      { const why = overTime(); if (why) throw new Halt(why, "窓の釦を押す直前"); }
      closed++; click("#sheetButtons button", v.btns.length - 1);
      await waitFor(() => !view().shown, WATCH_SHUT, 60);
    };
    /** 送ったのに動かなかった升（送る前の自分の升と、行き先）。同じ升へは、もう1手だけ送る。 */
    let retry: { at: string; to: string } | null = null;
    /** 1升ぶんの1手。効かなければ、次の周でもう1手だけ送る（1升につき1回まで）。それでも動かない升と、扉でない窓が開いた升は、避ける。 */
    const moveOne = async (mv: { key: string; to: P }) => {
      const at = k(...townAt()), to = k(...mv.to), again = retry !== null && retry.at === at && retry.to === to;
      const hit = await send(mv.key);
      if (k(...townAt()) !== at || doorSheet()) { retry = null; return; }
      if (hit || again) { blocked.add(to); retry = null; } else retry = { at, to };
    };
    const far = (x: number, y: number) => DOOR_CANDS.every(([cx, cy]) => Math.max(Math.abs(cx - x), Math.abs(cy - y)) >= AWAY);
    let waited: "" | "離れて" | "扉の候補の升から離れられず、" = "", leaving = false;
    try {
      for (;;) {
        const v = view();
        if (doorSheet()) return { door: `${v.head} ${v.text}`, sent, trace: [...trace] }; // 1. 着いたかを、上限より先に見る
        { const why = over(); if (why) return fail(why, "周の初め"); } // 2. 上限に達していれば、新しい入力も待ちも始めない
        if (v.shown) { await shut(); continue; } // 3. 扉でない窓
        if (v.st?.mode !== "town") return fail("街に居ない"); // 4.
        const door = doorOnScreen();
        if (!door && !leaving) { // 5. 扉の字が見えない
          if (!doorRecorded()) return { fail: "no-record", note: "記憶域に、扉の記録か世界の扉の印が無い" };
          if (waited) return fail(`${waited}待っても、扉の字が出ない`);
          // 住人が扉の升に居るかもしれない。候補の升の全部から AWAY 升以上離れて、扉の字が出るのを待つ
          leaving = true;
          say(`街の扉: 扉の記録はあるのに、扉の字が見えない。離れて待つ（いま ${townAt().join(",")}）`);
        }
        if (leaving) {
          if (!far(...townAt()) && away < L.away) { // 離れるための手（上限に達したら、止まらずに待ちへ移る）
            const mv = firstMove((x, y, walkable) => walkable && far(x, y), blocked);
            if (mv) { await moveOne(mv); away++; continue; }
          }
          // 離れるのをやめて、待つ。「離れた／離れられなかった」は、やめた理由ではなく、いまの升で書く
          leaving = false; blocked.clear(); retry = null;
          const isFar = far(...townAt()), waitMs = Math.min(L.wait, left());
          waited = isFar ? "離れて" : "扉の候補の升から離れられず、";
          const where = `${isFar ? "離れた升" : "離れられなかった。いまの升"} ${townAt().join(",")}`;
          say(`街の扉: 扉の字が出るのを、${(waitMs / 1000).toFixed(1)}秒まで待つ（${where}）`);
          const shown = await waitFor(() => !!doorOnScreen(), waitMs, 300);
          say(`街の扉: ${shown ? "扉の字が出た" : "待っても扉の字が出ない"}（${where}）`);
          continue;
        }
        if (!door) continue; // （ここには来ない。扉の字が見えないときは、上で離れるか、止まっている）
        const mv = firstMove((x, y) => x === door[0] && y === door[1], blocked); // 6. 扉へ1升
        if (!mv) { if (!blocked.size) return fail("扉までの道が無い"); blocked.clear(); retry = null; continue; }
        await moveOne(mv);
      }
    } catch (e) { if (e instanceof Halt) return fail(e.why, e.where); throw e; }
  }

  return { open, close, view, click, press, dismiss, resume, step, stepSure, turnsSaved, turnsLive, waitTurn, doorToTown, walkToTownDoor, townAt, doorOnScreen, doorRecorded };
}
export type Game = ReturnType<typeof makeGame>;
