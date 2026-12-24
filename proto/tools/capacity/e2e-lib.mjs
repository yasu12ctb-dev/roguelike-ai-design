// 通し試験（e2e-capacity.mjs）と walk-loop.mjs が、ページへ差し込む細工。どれも試験の側だけのもので、道具の中には入れない。

/** Safari の数え方をまねる。キーと値のバイト数（日本語まじりの文字列は1文字2バイト）の合計が 5MiB を超える書き込みを断る。 */
export const safariQuota = () => {
  const bytes = (s) => (/[^\u0000-\u00ff]/.test(s) ? 2 : 1) * s.length, set = Storage.prototype.setItem;
  Storage.prototype.setItem = function (k, v) {
    if (this !== window.localStorage) return set.call(this, k, v);
    let total = bytes(k) + bytes(String(v));
    for (let i = 0; i < this.length; i++) { const key = this.key(i); if (key !== k) total += bytes(key) + bytes(this.getItem(key)); }
    if (total > 5 * 1024 * 1024) throw new DOMException("The quota has been exceeded.", "QuotaExceededError");
    return set.call(this, k, v);
  };
};

/** ゲームの乱数の種には、読み込んだ時刻の下16ビットが混ざる（main.ts の rng）。街の住人の置かれ方を固定するために、
 *  統合版の読み込みの間だけ、時計の下16ビットを v にする。読み込みが終わったら元に戻す。
 *  from は、統合版の何回目の読み込みから固定するか（数は、いちばん外の画面ごとに数える）。 */
export const pinClock = ({ v, from = 1 }) => {
  if (!location.pathname.startsWith("/new/")) return;
  top.__gameLoads = (top.__gameLoads || 0) + 1;
  if (top.__gameLoads < from) return;
  const real = Date.now;
  Date.now = () => Math.floor(real() / 65536) * 65536 + v;
  window.addEventListener("load", () => { Date.now = real; });
};

/** 控えへの書き込み（IndexedDB の run）を、取引の中止で失敗させる。どの書き込みを中止するかは、URL の # に書く。
 *  中止するのは、書き込みの要求が成功したあと（要求は成功したのに、取引は完了しない、という壊れ方を作る）。
 *  例: #abort={"stage":"matching"} ／ {"stage":"running","nth":2} ／ {"stage":"running","item":"6 閉じて"}
 *  # は「正式か部分試験か」に影響しない。開き直すときに # を外せば、中止をやめられる。 */
export const abortPut = () => {
  if (!location.pathname.startsWith("/capacity/")) return;
  const m = /abort=([^&]+)/.exec(decodeURIComponent(location.hash)); if (!m) return;
  const spec = JSON.parse(m[1]), put = IDBObjectStore.prototype.put; let seen = 0;
  IDBObjectStore.prototype.put = function (v, key) {
    const r = put.call(this, v, key);
    if (key === "run" && v.stage === spec.stage && (!spec.item || v.items.some((i) => i.name.includes(spec.item))) && ++seen >= (spec.nth || 1)) r.addEventListener("success", () => this.transaction.abort());
    return r;
  };
};
/** 書き込みを全部断る（記憶域が1文字も入らない端末）。 */
export const noWrites = () => { Storage.prototype.setItem = function () { throw new DOMException("The quota has been exceeded.", "QuotaExceededError"); }; };
/** 旧キー中の状態のときだけ、出発点の世界の書き込みを断る（1つの状態の出発点だけが入らない場合）。 */
export const refuseStartAtMid = () => {
  if (!location.pathname.startsWith("/capacity/")) return;
  const set = Storage.prototype.setItem;
  Storage.prototype.setItem = function (k, v) { if (k === "sekitsui.world.v1" && this.getItem("sekitsui.dive.v0")?.length === 587509) throw new DOMException("The quota has been exceeded.", "QuotaExceededError"); return set.call(this, k, v); };
};
/** 街に居る間に統合版へ送られたキーを、いちばん外の画面（top.__townKeys）に書きとめる（キー・そのときの自分の升・統合版の何回目の読み込みか・時点）。
 *  街に居る間に押された窓の釦も、top.__sheetClicks に書きとめる。時点は、いちばん外の画面の performance.now()。
 *  道具が書く「送ったキーの回数」「最後の14手」を、実際に送られたものと突き合わせるために使う。
 *  pass が数なら、from 回目の読み込みから、街でのキーを最初の pass 個だけ通し、あとは届かないようにする（0 なら1つも届かない＝街の扉まで歩けない）。
 *  drop は、from 回目以降の読み込みごとに、街で何個目のキーを届かなくするか（例: [6] なら6個目だけ）。 */
export const townKeys = ({ pass = null, from = 1, drop = [] } = {}) => {
  if (!location.pathname.startsWith("/new/")) return;
  top.__gameLoads3 = (top.__gameLoads3 || 0) + 1; const load = top.__gameLoads3; let through = 0, nth = 0;
  window.addEventListener("keydown", (e) => {
    const g = window.__dbg?.(); if (g?.mode !== "town") return;
    (top.__townKeys ||= []).push({ key: e.key, at: `${g.townPlayer.x},${g.townPlayer.y}`, load, t: top.performance.now() });
    if (load < from) return;
    nth++;
    if ((pass !== null && ++through > pass) || drop.includes(nth)) e.stopImmediatePropagation();
  }, true);
  document.addEventListener("click", (e) => { if (e.target?.closest?.("#sheetButtons button") && window.__dbg?.()?.mode === "town") (top.__sheetClicks ||= []).push({ load, t: top.performance.now() }); }, true);
};
/** 歩く操作の時計を、試験の側から進める。道具のページの performance.now() に by ミリ秒を足す（wall なら、道具のページの Date.now() のほうだけに足す）。
 *  進めるのは、統合版の from 回目以降の読み込みで、街で key 個目のキーが送られた瞬間（when: "key"）か、
 *  そのあと道具のページが最初に 340ms の待ち（窓の釦を押す前の待ち）を始めた瞬間（when: "press"）。進めた時点を __jumpAt に書きとめる。
 *  townKeys より前に差し込む（townKeys がキーを届かなくすると、あとから登録した聞き手は呼ばれない）。 */
export const jumpClock = ({ key, from = 1, when = "key", wall = false, by = 200_000 }) => {
  if (location.pathname.startsWith("/capacity/")) {
    const skew = () => window.__skew || 0;
    if (wall) { const real = Date.now; Date.now = () => real() + skew(); }
    else { const real = performance.now.bind(performance); performance.now = () => real() + skew(); }
    const st = window.setTimeout;
    window.setTimeout = (f, d, ...a) => { if (window.__armed && d === 340) { window.__armed = false; window.__jumpAt = performance.now(); window.__skew = by; } return st.call(window, f, d, ...a); };
    return;
  }
  if (!location.pathname.startsWith("/new/")) return;
  top.__gameLoads4 = (top.__gameLoads4 || 0) + 1; const load = top.__gameLoads4; let n = 0;
  window.addEventListener("keydown", () => {
    if (load < from || window.__dbg?.()?.mode !== "town" || ++n !== key) return;
    if (when === "key") { top.__jumpAt = top.performance.now(); top.__skew = by; } else top.__armed = true;
  }, true);
};
/** 潜行の間、右へ進むキーが届かないようにする（帰還の扉へ着けない＝扉で街へ戻る操作が届かない）。 */
export const deadDiveRight = () => { if (location.pathname.startsWith("/new/")) window.addEventListener("keydown", (e) => { if (e.key === "ArrowRight" && window.__hazTest?.state?.().mode === "dive") e.stopImmediatePropagation(); }, true); };
/** 統合版の at 回目の読み込みの直前に、扉の記録を消し、世界を at−1 回目の読み込みのときの値（扉の印が無い）へ戻す。
 *  「イ の操作と 3 のあと、開き直す前に、扉が記憶域から無くなった」状態を作る。 */
export const dropDoorAt = (at) => {
  if (!location.pathname.startsWith("/new/")) return;
  top.__gameLoads2 = (top.__gameLoads2 || 0) + 1;
  if (top.__gameLoads2 === at - 1) top.__worldBefore = localStorage.getItem("sekitsui.world.v1");
  if (top.__gameLoads2 === at) { localStorage.removeItem("sekitsui.portal.v1"); localStorage.setItem("sekitsui.world.v1", top.__worldBefore); }
};
/** Web Locks が無い環境。 */
export const noLocks = () => { Object.defineProperty(Navigator.prototype, "locks", { get: () => undefined, configurable: true }); };
/** 潜行の間、「1手待つ」キー（.）が統合版に届かないようにする（開き直したあとに、待つ操作だけが届かない）。 */
export const deadWaitKey = () => { if (location.pathname.startsWith("/new/")) window.addEventListener("keydown", (e) => { if (e.key === ".") e.stopImmediatePropagation(); }, true); };
/** 「1手待つ」キーが押されたあとの、潜行の記録の書き込みを断る
 *  （待つ操作は届いて手番は進むのに、記録が書かれない＝保存の失敗）。 */
export const refuseDiveAfterWait = () => {
  if (!location.pathname.startsWith("/new/")) return;
  let armed = false; const set = Storage.prototype.setItem;
  window.addEventListener("keydown", (e) => { if (e.key === ".") armed = true; }, true);
  Storage.prototype.setItem = function (k, v) { if (armed && k === "sekitsui.dive.v1") throw new DOMException("The quota has been exceeded.", "QuotaExceededError"); return set.call(this, k, v); };
};
