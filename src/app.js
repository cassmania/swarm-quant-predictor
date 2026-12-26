/* ===== 군집 퀀트 예측기 · 화면과 데이터 ===== */
(() => {
"use strict";
const $ = (id) => document.getElementById(id);
const PCOL = { trend: "#38bdf8", meanrev: "#f472b6", volume: "#fbbf24", regime: "#a78bfa", quant: "#2ee6a6", herd: "#94a3b8", contra: "#fb923c", risk: "#ff5c7a" };
const MODN = { eval: "검증", kalman: "칼만", garch: "GARCH", hmm: "HMM", bayes: "베이즈", mc: "몬테카를로", swarm: "군집", base: "기본률", report: "종합", data: "데이터" };
const REG = [{ n: "횡보", c: "#38bdf8" }, { n: "추세", c: "#a78bfa" }, { n: "패닉", c: "#ff5c7a" }];
const TFS = [
  { k: "5m", n: "5분", bar: "5분봉", ms: 300000 }, { k: "30m", n: "30분", bar: "30분봉", ms: 1800000 },
  { k: "1h", n: "1시간", bar: "1시간봉", ms: 3600000 }, { k: "4h", n: "4시간", bar: "4시간봉", ms: 14400000 },
  { k: "8h", n: "8시간", bar: "8시간봉", ms: 28800000 }, { k: "12h", n: "12시간", bar: "12시간봉", ms: 43200000 },
  { k: "1d", n: "일봉", bar: "일봉", ms: 86400000 }, { k: "1w", n: "주봉", bar: "주봉", ms: 604800000 },
  { k: "1M", n: "월봉", bar: "월봉", ms: 2629800000 },
];
const TFM = Object.fromEntries(TFS.map((t) => [t.k, t]));
const KNOWN = { BTC: ["비트코인", "#f7931a"], ETH: ["이더리움", "#8c8cff"], SOL: ["솔라나", "#2ee6a6"], XRP: ["리플", "#38bdf8"], DOGE: ["도지코인", "#c2a633"], ADA: ["에이다", "#3b82f6"], BNB: ["바이낸스코인", "#f3ba2f"], TRX: ["트론", "#ff5c7a"], LINK: ["체인링크", "#60a5fa"], AVAX: ["아발란체", "#e84142"], DOT: ["폴카닷", "#e6007a"], SUI: ["수이", "#4ca3ff"], LTC: ["라이트코인", "#a5b4fc"], BCH: ["비트코인캐시", "#8dc351"], SHIB: ["시바이누", "#f97316"], NEAR: ["니어프로토콜", "#94a3b8"], APT: ["앱토스", "#5eead4"], ARB: ["아비트럼", "#28a0f0"], OP: ["옵티미즘", "#ff0420"], ETC: ["이더리움클래식", "#34d399"] };
const DEF_FAV = ["BTCUSDT", "ETHUSDT", "SOLUSDT"];
const TAURI = !!(window.__TAURI__ && window.__TAURI__.core && window.__TAURI__.core.invoke);
const invoke = TAURI ? window.__TAURI__.core.invoke : null;
const ST = { tf: "5m", sel: "BTCUSDT", coins: {}, fav: DEF_FAV.slice(), tick: [], tickMap: {}, tickSrc: "", srcIdx: 0, srcName: "", mode: "", krw: null, ws: null, wsOk: false, wsKey: "", lat: 0, fetching: false, queue: new Set(), computing: false, dirty: false, graph: null, snapshot: null, engine: TAURI ? "rust" : "js" };

/* ---------- 작은 도구 ---------- */
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const fmtPx = (p) => !isFinite(p) ? "—" : p >= 1000 ? p.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : p >= 100 ? p.toFixed(2) : p >= 1 ? p.toFixed(3) : p >= 0.01 ? p.toFixed(5) : p.toPrecision(4);
const fmtKRW = (v) => "₩" + Math.round(v).toLocaleString("ko-KR");
const fmtUsd = (v, d = 2) => !isFinite(v) ? "—" : (v < 0 ? "-$" : "$") + Math.abs(v).toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });
const gaugeH = (p) => isFinite(p) ? `<div class="gauge"><i class="gu" style="width:${(p * 100).toFixed(1)}%"></i><i class="gd" style="width:${(100 - p * 100).toFixed(1)}%"></i></div><div class="gtxt"><span class="up">상승 ${(p * 100).toFixed(1)}%</span><span class="down">하락 ${(100 - p * 100).toFixed(1)}%</span></div>` : "";
const pct = (p, d = 1) => isFinite(p) ? (p * 100).toFixed(d) + "%" : "—";
const sgn = (v, d = 2) => (v >= 0 ? "+" : "") + v.toFixed(d);
/** 예측 크기: 봉 시작가(o) → 예상 종가(med) 변화(%·달러), 상승/하락 확률 차이, 크기 등급(0 아주 작음 ~ 3 큼) */
const MAGN = ["아주 작음", "작음", "보통", "큼"];
function predMag(o, med, p, q25, q75) {
  const d = med - o, ch = o > 0 ? d / o : 0, gap = Math.abs(p - 0.5) * 2, sd = (q75 - q25) / 1.349;
  const z = sd > 0 ? Math.abs(d) / sd : 0, zl = z < 0.1 ? 0 : z < 0.25 ? 1 : z < 0.5 ? 2 : 3, gl = gap < 0.04 ? 0 : gap < 0.1 ? 1 : gap < 0.2 ? 2 : 3;
  const lv = Math.max(zl, gl), up = p > 0.5, dn = d >= 0 ? "상승" : "하락", mixed = (d >= 0) !== up;
  const usd = usdDiff(d), pc = pctDiff(ch);
  const txt = mixed ? `◆ 거의 제자리 예상 (가운데 예상값 ${pc}, ${usd} · 확률과 방향이 엇갈려요)` : `${d >= 0 ? "▲" : "▼"} ${pc.replace(/^[+-]/, "")} ${dn} 예상 (${usd})`;
  return { d, ch, gap, lv, up, z, mixed, pc, name: MAGN[lv], usd, txt, gapTxt: `상승 ${(p * 100).toFixed(1)}% 대 하락 ${(100 - p * 100).toFixed(1)}% → 차이 ${(gap * 100).toFixed(1)}%p` };
}
/** 달러 차이: 큰 값은 쉼표, 작은 값은 유효숫자 3개 */
function usdDiff(d) { const a = Math.abs(d); return (d >= 0 ? "+" : "-") + "$" + (a >= 1000 ? a.toLocaleString("en-US", { maximumFractionDigits: 0 }) : a >= 1 ? a.toFixed(2) : a === 0 ? "0" : a.toPrecision(3)); }
/** % 차이: 0.01%보다 작으면 소수 셋째 자리까지 */
function pctDiff(ch) { const a = Math.abs(ch * 100); return (ch >= 0 ? "+" : "-") + (a < 0.01 ? a.toFixed(3) : a.toFixed(2)) + "%"; }
const magTag = (m) => `<span class="mag m${m.lv}">${m.name}</span>`;
const kst = (t, sec) => new Date(t).toLocaleTimeString("ko-KR", { timeZone: "Asia/Seoul", hour12: false, hour: "2-digit", minute: "2-digit", ...(sec ? { second: "2-digit" } : {}) });
const kstDate = (t) => new Date(t).toLocaleString("ko-KR", { timeZone: "Asia/Seoul", hour12: false, month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });
const kstParts = (t) => { const d = new Date(t + 9 * 3600000); return { y: d.getUTCFullYear(), mo: d.getUTCMonth() + 1, d: d.getUTCDate(), h: d.getUTCHours(), mi: d.getUTCMinutes() }; };
const p2 = (n) => String(n).padStart(2, "0");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const tfo = () => TFM[ST.tf];
const tfMs = (tf) => (TFM[tf || ST.tf] || TFS[0]).ms;
function nextOpen(t, tf) { tf = tf || ST.tf; if (tf === "1M") { const d = new Date(t); return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1); } return t + tfMs(tf); }
const vwapN = (tf) => { const ms = tfMs(tf); return tf === "1w" ? 13 : tf === "1M" ? 12 : Math.max(20, Math.round(86400000 / ms)); };
const annual = (bp) => bp / 1e4 * Math.sqrt(31557600000 / tfMs()) * 100;
const base = (s) => s.replace(/USDT$/, "");
function coinName(s) { const b = base(s), t = ST.tickMap[s]; return (t && t.ko) || (KNOWN[b] && KNOWN[b][0]) || ""; }
function coinColor(s) { const b = base(s); if (KNOWN[b]) return KNOWN[b][1]; let h = 0; for (const ch of b) h = (h * 31 + ch.charCodeAt(0)) >>> 0; return `hsl(${h % 360},70%,65%)`; }
/** 봉 n개가 대략 얼마의 시간인지 */
function dur(n, tf) {
  const ms = n * tfMs(tf);
  if (ms < 3600000) return Math.round(ms / 60000) + "분";
  if (ms < 86400000 * 2) { const h = ms / 3600000; return (h % 1 ? h.toFixed(1) : h) + "시간"; }
  if (ms < 86400000 * 60) return Math.round(ms / 86400000) + "일";
  if (ms < 86400000 * 730) return Math.round(ms / 2629800000) + "개월";
  return (ms / 31557600000).toFixed(1) + "년";
}
function labelT(t, tf) {
  const ms = tfMs(tf), P = kstParts(t);
  if (ms < 3600000) return `${p2(P.h)}:${p2(P.mi)}`;
  if (ms < 86400000) return `${p2(P.mo)}/${p2(P.d)} ${p2(P.h)}시`;
  if (ms < 2629800000) return `${P.y % 100}.${p2(P.mo)}.${p2(P.d)}`;
  return `${P.y}.${p2(P.mo)}`;
}
function fmtRem(ms) {
  ms = Math.max(0, ms); const s = Math.floor(ms / 1000);
  if (s < 3600) return `${Math.floor(s / 60)}:${p2(s % 60)}`;
  if (s < 86400) return `${Math.floor(s / 3600)}시간 ${p2(Math.floor(s / 60) % 60)}분`;
  return `${Math.floor(s / 86400)}일 ${Math.floor(s / 3600) % 24}시간`;
}
function setupCanvas(cv) {
  const dpr = window.devicePixelRatio || 1, r = cv.getBoundingClientRect(), w = Math.max(10, r.width), h = Math.max(10, r.height);
  if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) { cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr); }
  const g = cv.getContext("2d"); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, w, h); return { g, w, h };
}
function line(g, pts, color, wd = 1.2, dash) { g.beginPath(); let st = false; for (const [x, y] of pts) { if (!isFinite(y)) { st = false; continue; } if (!st) { g.moveTo(x, y); st = true; } else g.lineTo(x, y); } g.strokeStyle = color; g.lineWidth = wd; g.setLineDash(dash || []); g.stroke(); g.setLineDash([]); }
const FONT = (s, w = 400) => `${w} ${s < 12 ? s + 1 : s}px "JetBrains Mono",Consolas,"Malgun Gothic",monospace`;
const SANS = (s, w = 400) => `${w} ${s < 12 ? s + 1 : s}px "Pretendard","Noto Sans KR","Malgun Gothic",sans-serif`;
const tipEl = $("tip");
function showTip(e, txt) { tipEl.textContent = txt; tipEl.style.display = "block"; const x = Math.min(e.clientX + 14, innerWidth - tipEl.offsetWidth - 8), y = Math.min(e.clientY + 14, innerHeight - tipEl.offsetHeight - 8); tipEl.style.left = x + "px"; tipEl.style.top = y + "px"; }
function hideTip() { tipEl.style.display = "none"; }

/* ---------- 차트 마우스 조작: 끌어서 이동 · 휠 확대/축소 · 더블클릭 최신 ---------- */
const VP = {};
// len개 중 화면에 보일 구간 [s0, e). back = 최신에서 몇 봉 뒤까지 밀었는지(0이면 최신을 따라감)
function vpGet(key, len, defN, minN = 12) {
  const v = VP[key] || (VP[key] = { n: 0, back: 0, len: 0 });
  if (v.back > 0 && v.len && len > v.len) v.back += len - v.len; // 새 봉이 붙어도 보던 자리를 지킴
  v.len = len;
  const lo = Math.min(minN, len), n = Math.max(lo, Math.min(len, Math.round(v.n || defN)));
  const back = Math.max(0, Math.min(len - n, Math.round(v.back)));
  v.back = back; if (v.n) v.n = n;
  return { n, back, e: len - back, s0: len - back - n, live: back === 0 };
}
function vpReset(key) { if (key) delete VP[key]; else for (const k in VP) delete VP[k]; }
function vpNote(cv) { const b = cv._zbar; if (!b) return; const I = cv._vp; b.querySelector(".zlive").style.display = I && !I.live ? "" : "none"; }
function panZoom(cv, key, redraw) {
  const wrap = document.createElement("div"); wrap.className = "cwrap"; cv.parentNode.insertBefore(wrap, cv); wrap.appendChild(cv);
  const bar = document.createElement("div"); bar.className = "zbar";
  bar.innerHTML = `<button data-z="out" title="축소 (휠 아래)">－</button><button data-z="in" title="확대 (휠 위)">＋</button><button data-z="live" class="zlive" style="display:none" title="최신 봉으로 (더블클릭)">최신으로 ▶</button><span class="zhint">끌어서 이동 · 휠 확대/축소 · 더블클릭 최신</span>`;
  wrap.appendChild(bar); cv._zbar = bar; cv.style.cursor = "grab"; cv.style.touchAction = "pan-y";
  const zoomAt = (fx, factor) => {
    const I = cv._vp; if (!I || !I.len) return; const v = VP[key] || (VP[key] = { n: 0, back: 0, len: I.len });
    const idx = I.s0 + fx * I.n, n = Math.max(Math.min(12, I.len), Math.min(I.len, Math.round(I.n * factor)));
    const s0 = Math.round(idx - fx * n); v.n = n; v.back = Math.max(0, Math.min(I.len - n, I.len - s0 - n)); redraw(); vpNote(cv);
  };
  bar.addEventListener("click", (e) => { const b = e.target.closest("[data-z]"); if (!b) return; const z = b.dataset.z; if (z === "live") { vpReset(key); redraw(); vpNote(cv); } else zoomAt(1, z === "in" ? 1 / 1.4 : 1.4); });
  let drag = null;
  cv.addEventListener("pointerdown", (e) => { if (e.button !== 0 || !cv._vp) return; drag = { x: e.clientX, back: cv._vp.back, moved: false, id: e.pointerId }; });
  cv.addEventListener("pointermove", (e) => {
    if (!drag) return; const I = cv._vp; const dx = e.clientX - drag.x;
    if (!drag.moved && Math.abs(dx) < 4) return;
    if (!drag.moved) { drag.moved = true; try { cv.setPointerCapture(drag.id); } catch (er) {} cv.style.cursor = "grabbing"; }
    hideTip(); const v = VP[key] || (VP[key] = { n: I.n, back: 0, len: I.len }); if (!v.n) v.n = I.n;
    v.back = Math.max(0, Math.min(I.len - I.n, drag.back + Math.round(dx / I.bw))); redraw(); vpNote(cv); e.stopPropagation();
  }, true);
  const end = () => { if (drag && drag.moved) { try { cv.releasePointerCapture(drag.id); } catch (er) {} } drag = null; cv.style.cursor = "grab"; };
  cv.addEventListener("pointerup", end); cv.addEventListener("pointercancel", end);
  cv.addEventListener("wheel", (e) => { const I = cv._vp; if (!I) return; e.preventDefault(); const r = cv.getBoundingClientRect(); const fx = Math.max(0, Math.min(1, (e.clientX - r.left - I.padL) / (I.n * I.bw))); zoomAt(fx, e.deltaY > 0 ? 1.15 : 1 / 1.15); }, { passive: false });
  cv.addEventListener("dblclick", () => { vpReset(key); redraw(); vpNote(cv); });
  cv._dragging = () => !!(drag && drag.moved);
}

/* ---------- 콘솔 ---------- */
const consEl = $("cons"); const LOGS = [];
function log(mod, msg, lv = "정보") {
  LOGS.push({ t: Date.now(), mod, msg, lv }); if (LOGS.length > 300) LOGS.shift();
  const d = document.createElement("div"); d.className = "ln";
  const c = lv === "주의" ? "#fbbf24" : lv === "오류" ? "#ff5c7a" : lv === "결과" ? "#2ee6a6" : "#38bdf8";
  d.innerHTML = `<span>${kst(Date.now(), true)}.${String(Date.now() % 1000).padStart(3, "0")}</span> <span class="lv" style="color:${c}">${lv}</span> <span class="mod">${esc(mod)}</span> ${esc(msg)}`;
  consEl.appendChild(d); while (consEl.children.length > 300) consEl.firstChild.remove(); consEl.scrollTop = consEl.scrollHeight;
}

/* ---------- 저장 (exe: Rust가 파일로 저장 · 웹: 브라우저 저장소) ---------- */
const STORE = {
  cache: {}, timers: {},
  async load(key, dflt) {
    let v = null;
    try { v = TAURI ? await invoke("store_get", { key }) : JSON.parse(localStorage.getItem("coinpredict_" + key) || "null"); } catch (e) { v = null; }
    this.cache[key] = v == null ? dflt : v; return this.cache[key];
  },
  get(key, dflt) { return key in this.cache ? this.cache[key] : dflt; },
  set(key, val, now) {
    this.cache[key] = val; clearTimeout(this.timers[key]);
    const write = () => {
      if (TAURI) invoke("store_set", { key, val }).catch((e) => log("저장", "저장 실패: " + e, "주의"));
      else try { localStorage.setItem("coinpredict_" + key, JSON.stringify(val)); } catch (e) {}
    };
    this.pend = this.pend || {}; this.pend[key] = write;
    const run = () => { delete this.pend[key]; write(); };
    if (now) run(); else this.timers[key] = setTimeout(run, 400);
  },
  flush() { for (const k of Object.keys(this.pend || {})) { clearTimeout(this.timers[k]); const w = this.pend[k]; delete this.pend[k]; w(); } },
};
addEventListener("pagehide", () => STORE.flush());
addEventListener("beforeunload", () => STORE.flush());
document.addEventListener("visibilitychange", () => { if (document.hidden) STORE.flush(); });

/* ---------- 계산 엔진 (exe: Rust · 웹: 자바스크립트) ---------- */
const ENG = {
  async analyze(k, opt) {
    if (TAURI) {
      const rows = k.map((c) => [c.t, c.o, c.h, c.l, c.c, c.v]);
      const r = await invoke("analyze", { k: rows, opt });
      return calib(r, k);
    }
    return calib(Q.analyze(k, opt), k);
  },
};

/* ---------- 예측 판단 (2026-12-27, 미리 학습한 방향 모델) ----------
   학습: 바이낸스 14개 코인 2024-01~2026-06 (1시간 이하 봉). 성적: 학습에 안 쓴 2026-07~12 와 처음 보는 5개 코인(Q.EDGE[봉].test).
   - 5분·30분·1시간봉만 방향을 말한다. 4시간봉 이상은 어떤 방법도 50%와 다르다는 근거가 없어 관망으로 둔다
     (예전 12봉 되돌림 규칙은 2026 상반기 일봉에서 45.7%였는데 55%로 표시하고 있었음).
   - 가격 범위(몬테카를로 띠)는 예전 검증 그대로: 다음 봉 50%띠 51%, 90%띠 90%. */
const CAL = { k: 0.2, band50: 0.51, band90: 0.90, nBand: 1994 };
/** 마지막 시험 성적: tier 0 전체 · 1 신호 · 2 강한 신호 → { p: 맞힌 비율, n: 횟수 } */
function edgeHit(ms, tier) {
  const T = Q.EDGE[ms] && Q.EDGE[ms].test; if (!T) return null;
  const k = ["all", "t1", "t2"][tier], a = T["seen_" + k], b = T["unseen_" + k], n = a[1] + b[1];
  return { p: (a[0] * a[1] + b[0] * b[1]) / n, n };
}
function calib(r, k) {
  if (!r || r.calibrated) return r;
  const n = k.length, ms = n > 1 ? k[n - 1].t - k[n - 2].t : 0, e = r.edge, sh = (v) => 0.5 + CAL.k * (v - 0.5);
  r.pRaw = r.pEns; r.ciLoRaw = r.ciLo; r.ciHiRaw = r.ciHi; r.decisionRaw = r.decision; r.whyRaw = r.why;
  r.tier = e ? e.tier : 0; r.hit = e ? edgeHit(ms, r.tier) : null;
  if (e) {
    r.pEns = e.p; r.ciLo = e.p - 0.03; r.ciHi = e.p + 0.03; r.decision = r.tier ? (e.p > 0.5 ? "up" : "down") : "flat";
    r.why = r.tier ? `${r.tier === 2 ? "강한 신호" : "신호"} · 처음 보는 기간 ${r.hit.n.toLocaleString("ko-KR")}번 중 ${pct(r.hit.p)} 적중` : "뚜렷한 신호 없음 · 상승·하락 반반에 가까움";
  } else {
    r.decision = "flat"; r.pEns = sh(r.pRaw); r.ciLo = sh(r.ciLoRaw); r.ciHi = sh(r.ciHiRaw);
    r.why = ms > 3600000 ? "4시간봉 이상은 방향 예측력 없음(과거 시험 약 50%) · 5분·30분·1시간봉에서만 신호 제공" : "이어진 봉 100개가 모이면 판단 시작";
  }
  r.signal = r.decision !== "flat"; r.calibrated = true;
  return r;
}

/* ---------- 데이터 ---------- */
const now = () => Date.now();
const OKX_BAR = { "5m": "5m", "30m": "30m", "1h": "1H", "4h": "4H", "8h": "4H", "12h": "12Hutc", "1d": "1Dutc", "1w": "1Wutc", "1M": "1Mutc" };
const BYB_INT = { "5m": "5", "30m": "30", "1h": "60", "4h": "240", "8h": "240", "12h": "720", "1d": "D", "1w": "W", "1M": "M" };
const binParse = (j) => j.map((a) => ({ t: +a[0], o: +a[1], h: +a[2], l: +a[3], c: +a[4], v: +a[5] }));
function agg8h(k) { // 4시간봉 → 8시간봉 (UTC 0·8·16시)
  const out = []; for (const c of k) { const t = c.t - (c.t % 28800000); const L = out[out.length - 1];
    if (L && L.t === t) { L.h = Math.max(L.h, c.h); L.l = Math.min(L.l, c.l); L.c = c.c; L.v += c.v; } else out.push({ t, o: c.o, h: c.h, l: c.l, c: c.c, v: c.v }); }
  return out;
}
const SOURCES = [
  { name: "바이낸스", url: (s, tf) => `https://api.binance.com/api/v3/klines?symbol=${s}&interval=${tf}&limit=1000`, parse: binParse, ws: true },
  { name: "바이낸스 미러", url: (s, tf) => `https://data-api.binance.vision/api/v3/klines?symbol=${s}&interval=${tf}&limit=1000`, parse: binParse, ws: true },
  { name: "OKX", url: (s, tf) => `https://www.okx.com/api/v5/market/candles?instId=${base(s)}-USDT&bar=${OKX_BAR[tf]}&limit=300`, parse: (j, tf) => { const k = j.data.map((a) => ({ t: +a[0], o: +a[1], h: +a[2], l: +a[3], c: +a[4], v: +a[5] })).reverse(); return tf === "8h" ? agg8h(k) : k; } },
  { name: "바이비트", url: (s, tf) => `https://api.bybit.com/v5/market/kline?category=spot&symbol=${s}&interval=${BYB_INT[tf]}&limit=1000`, parse: (j, tf) => { const k = j.result.list.map((a) => ({ t: +a[0], o: +a[1], h: +a[2], l: +a[3], c: +a[4], v: +a[5] })).reverse(); return tf === "8h" ? agg8h(k) : k; } },
];
async function getJSON(url, ms = 8000) {
  const ac = new AbortController(), tm = setTimeout(() => ac.abort(), ms);
  try { const r = await fetch(url, { signal: ac.signal, cache: "no-store" }); if (!r.ok) throw new Error("HTTP " + r.status); return await r.json(); } finally { clearTimeout(tm); }
}
/** 한 코인의 봉을 받음 → { k, src } */
async function fetchKlines(sym, tf) {
  if (TAURI) { const r = await invoke("klines", { sym, tf }); return { k: r.k.map((a) => ({ t: a[0], o: a[1], h: a[2], l: a[3], c: a[4], v: a[5] })), src: r.src }; }
  let err = "";
  for (let a = 0; a < SOURCES.length; a++) {
    const si = (ST.srcIdx + a) % SOURCES.length, S = SOURCES[si];
    try { const k = S.parse(await getJSON(S.url(sym, tf)), tf); if (k.length < 70) throw new Error("봉이 너무 적어요 (" + k.length + "개)"); ST.srcIdx = si; return { k, src: S.name }; }
    catch (e) { err = `${S.name}: ${e.message || e}`; }
  }
  throw new Error(err || "연결 실패");
}
function normalize(k, tf) {
  const n = now(); k = k.filter((c) => isFinite(c.c) && c.c > 0).sort((a, b) => a.t - b.t);
  const m = new Map(); for (const c of k) m.set(c.t, c); k = [...m.values()];
  k.forEach((c) => (c.closed = nextOpen(c.t, tf) <= n));
  const last = k[k.length - 1];
  if (last && last.closed) k.push({ t: nextOpen(last.t, tf), o: last.c, h: last.c, l: last.c, c: last.c, v: 0, closed: false, synth: true });
  k.forEach((c, i) => { if (i < k.length - 1) c.closed = true; });
  return k.slice(-1200);
}
async function loadSnapshot() {
  if (ST.snapshot !== null) return ST.snapshot;
  if (TAURI) return (ST.snapshot = false);
  try { ST.snapshot = await getJSON("snapshot.json", 6000); } catch (e) { ST.snapshot = false; }
  return ST.snapshot;
}
/* ---------- claude.ai 웹페이지에서 Firecrawl로 시세 받기 ----------
   claude.ai 페이지는 보안 규칙 때문에 거래소에 직접 연결할 수 없어요.
   그래서 보는 사람의 Firecrawl 커넥터로 바이낸스 시세를 받아 와요 (한 번에 1크레딧, 지금 고른 코인·봉 단위만). */
const FC = { mcp: null, auto: true, busy: false, cache: {}, msg: "", tried: {} };
function aggTo(k, ms) { // 5분봉 → 30분·1시간봉
  const out = []; for (const c of k) { const t = c.t - (c.t % ms); const L = out[out.length - 1];
    if (L && L.t === t) { L.h = Math.max(L.h, c.h); L.l = Math.min(L.l, c.l); L.c = c.c; L.v += c.v; } else out.push({ t, o: c.o, h: c.h, l: c.l, c: c.c, v: c.v }); }
  return out;
}
async function fcFetch(sym, tf) {
  const iv = tf === "8h" ? "4h" : tf;
  const j = await fcRaw(`https://data-api.binance.vision/api/v3/klines?symbol=${sym}&interval=${iv}&limit=500`);
  let k = binParse(j).filter((c) => isFinite(c.c) && c.c > 0); if (tf === "8h") k = agg8h(k);
  if (k.length >= 70) return k;
  throw new Error(`봉이 너무 적어요 (${k.length}개)`);
}
/** Firecrawl로 바이낸스 주소를 읽어 봉 배열([[...]]) 그대로 돌려줌 */
async function fcRaw(url) {
  const r = await FC.mcp.callTool("Firecrawl", "firecrawl_scrape", { url, formats: ["rawHtml"], maxAge: 0 }, { cache: false });
  const texts = [], p = r && r.payload;
  if (typeof p === "string") texts.push(p);
  else if (p && typeof p === "object") { if (typeof p.rawHtml === "string") texts.push(p.rawHtml); if (p.data && typeof p.data.rawHtml === "string") texts.push(p.data.rawHtml); }
  ((r && r.content) || []).forEach((b) => { if (b && b.type === "text" && typeof b.text === "string") texts.push(b.text); });
  for (const t of texts) {
    let s = t; try { const o = JSON.parse(t); if (o && typeof o.rawHtml === "string") s = o.rawHtml; } catch (e) {}
    const a = s.indexOf("[["), b = s.lastIndexOf("]]"); if (a < 0 || b < a) continue;
    let j; try { j = JSON.parse(s.slice(a, b + 2)); } catch (e) { continue; }
    if (Array.isArray(j)) return j;
  }
  throw new Error("받은 내용에서 시세를 찾지 못했어요. 바이낸스에 없는 코인일 수 있어요.");
}
function fcErr(e) {
  const c = e && e.code;
  if (c === "server_not_connected" || c === "selection_required") return "Firecrawl이 연결돼 있지 않아요. claude.ai 설정 → 커넥터에서 Firecrawl을 확인해 주세요.";
  if (c === "needs_reauth") return "Firecrawl 로그인이 풀렸어요. claude.ai 설정 → 커넥터에서 다시 연결해 주세요.";
  if (c === "approval_required" || c === "not_in_manifest" || c === "consent_required") return "Firecrawl 사용을 허락해야 받을 수 있어요. 버튼을 다시 누르면 허락 창이 떠요.";
  if (c === "blocked_by_policy") return "이 페이지에서는 Firecrawl을 쓸 수 없어요.";
  if (c === "held_export") return e.message ? String(e.message) : "이 페이지에서는 커넥터를 쓸 수 없어요.";
  if (c === "server_unavailable" || c === "upstream_error") return "Firecrawl이 잠시 응답하지 않아요. 조금 뒤 다시 눌러 주세요.";
  if (c === "response_too_large") return "받은 내용이 너무 커요.";
  return e && e.message ? String(e.message).slice(0, 140) : "알 수 없는 오류";
}
function renderFC() {
  const w = $("fcBar"); if (!w) return;
  w.style.display = FC.mcp ? "flex" : "none";
  $("fcBtn").disabled = FC.busy; $("fcBtn").textContent = FC.busy ? "받는 중…" : "최신 시세 받기";
  $("fcAuto").checked = FC.auto; $("fcMsg").textContent = FC.msg;
}
async function fcRefresh(symArg) {
  if (!FC.mcp || FC.busy) return;
  const sym = symArg || ST.sel, tf = ST.tf, bar = tfo().bar; FC.busy = true; FC.tried[sym + "|" + tf] = now(); FC.msg = `${base(sym)} ${bar} 받는 중…`; renderFC(); try { renderHero(); } catch (e) {}
  try {
    const k = await fcFetch(sym, tf); FC.cache[sym + "|" + tf] = { k, at: now() };
    FC.msg = `${base(sym)} ${bar} ${k.length}개 받음 · ${kst(now(), true)}`;
    log("데이터", `Firecrawl로 ${base(sym)} ${bar} 실제 시세 ${k.length}개를 받았어요 (1크레딧)`);
    FC.busy = false; await loadAll(true); if (paper()) { if (paper().catchFrom) paperCatchup(); paperTick(sym); aiStep(); renderPaper(); }
  } catch (e) {
    FC.msg = fcErr(e); if (FC.auto) { FC.auto = false; STORE.set("fcAuto", false, true); FC.msg += " · 자동 받기를 껐어요"; }
    log("데이터", "Firecrawl 시세 받기 실패: " + FC.msg, "주의");
  } finally { FC.busy = false; renderFC(); try { renderHero(); renderCoins(); } catch (e) {} }
}
function watchList() {
  const P = paper(); const s = new Set([ST.sel, ...ST.fav]);
  if (P) P.pos.forEach((p) => s.add(p.s));
  return [...s];
}
function coinState(s) { return ST.coins[s] || (ST.coins[s] = { k: [], res: null, resKey: null, closedKey: 0, mode: "", src: "" }); }
function hashSeed(s) { let h = 7; for (const ch of s) h = (h * 31 + ch.charCodeAt(0)) >>> 0; return 100 + (h % 900); }
async function loadOne(sym, force) {
  const tf = ST.tf, C = coinState(sym); let k = null, mode = "", src = "", t0 = performance.now();
  try { const r = await fetchKlines(sym, tf); k = r.k; src = r.src; mode = "live"; }
  catch (e) { if (C.mode !== "snapshot" && C.mode !== "demo" && C.mode !== "fc" || force) log("데이터", `${base(sym)} ${tfo().bar} 실시간 시세 실패 (${e.message || e})`, "주의"); }
  if (tf !== ST.tf) return; // 그 사이 봉 단위가 바뀜
  if (!k) {
    const fc = FC.cache[sym + "|" + tf];
    const snap = !fc && (tf === "5m" || tf === "30m" || tf === "1h") ? await loadSnapshot() : false;
    if (fc) { k = fc.k.map((c) => ({ t: c.t, o: c.o, h: c.h, l: c.l, c: c.c, v: c.v })); mode = "fc"; src = "Firecrawl"; }
    else if (snap && snap[base(sym)]) { k = snap[base(sym)].map((a) => ({ t: a[0], o: a[1], h: a[2], l: a[3], c: a[4], v: a[5] })); if (tf !== "5m") k = aggTo(k, tfMs(tf)); mode = "snapshot"; src = "스냅샷"; }
    else { const t = ST.tickMap[sym]; const bp = t ? t.p : (sym === "BTCUSDT" ? 48000 : sym === "ETHUSDT" ? 1480 : sym === "SOLUSDT" ? 58 : 10); k = Q.demoCandles(hashSeed(sym), bp, 1000, now(), tfMs(tf)); mode = "demo"; src = "가상 데이터"; }
  }
  if (sym === ST.sel) ST.lat = performance.now() - t0;
  if (C.mode !== mode && mode === "live") log("데이터", `${base(sym)} ${tfo().bar} 시세를 ${src}에서 받았어요 (${k.length}개)`);
  C.mode = mode; C.src = src; C.k = normalize(k, tf); if (mode === "live") C.lastAt = Date.now();
  const lc = C.k[C.k.length - 2]; C.closedKey = lc ? lc.t : 0;
  if (force || C.closedKey !== C.resKey) ST.queue.add(sym);
}
async function loadAll(force) {
  if (ST.fetching) { ST.reload = force || ST.reload === "force" ? "force" : "soft"; return; } ST.fetching = true;
  try {
    const list = dataList(); const sel = [ST.sel], rest = list.filter((s) => s !== ST.sel);
    await loadOne(ST.sel, force); ST.dirty = true; runQueue();
    for (let i = 0; i < rest.length; i += 4) await Promise.all(rest.slice(i, i + 4).map((s) => loadOne(s, force)));
    const C = coinState(ST.sel); ST.mode = C.mode; ST.srcName = C.src;
    const fcC = FC.cache[ST.sel + "|" + ST.tf];
    if (ST.mode === "fc") banner(`Firecrawl로 받은 실제 바이낸스 ${tfo().bar} 시세예요 (${fcC ? kstDate(fcC.at) + " 한국시간에 받음" : ""}). 이 페이지는 거래소에 직접 연결할 수 없어서 '최신 시세 받기'를 누를 때나 '1분마다 자동'을 켰을 때만 새로 받아요.`);
    else if (ST.mode === "snapshot" && FC.mcp) banner(`이 페이지는 보안 규칙 때문에 거래소에 직접 연결할 수 없어요. 지금은 저장해 둔 실제 바이낸스 5분봉(${ST.snapshot && ST.snapshot.savedAt ? kstDate(ST.snapshot.savedAt) + " 한국시간까지" : ""})으로 계산해요. '최신 시세 받기'를 누르면 Firecrawl로 지금 시세를 받아 와요.`);
    else if (ST.mode === "demo" && FC.mcp) banner(`${base(ST.sel)} ${tfo().bar}에는 저장된 시세가 없어서 가상(연습용) 데이터예요. '최신 시세 받기'를 누르면 실제 시세로 바뀌어요.`);
    else if (ST.mode === "snapshot") banner(`이 화면에서는 거래소 시세를 직접 받을 수 없어서 저장해 둔 실제 바이낸스 5분봉(${ST.snapshot && ST.snapshot.savedAt ? kstDate(ST.snapshot.savedAt) + " 한국시간" : ""})으로 계산해요. 실시간으로 보려면 exe나 내려받은 HTML 파일로 여세요.`);
    else if (ST.mode === "demo") banner("거래소 시세를 받지 못해서 가상(연습용) 데이터로 보여주고 있어요. 인터넷 연결이나 방화벽을 확인해 주세요. 숫자는 실제 시세가 아닙니다.");
    else hideBanner();
    resolveAcc(); updateStatus();
    if (list.some((s) => coinState(s).mode === "live")) { ensureWS(); if (!ST.krw) loadKRW(); }
    ST.dirty = true; runQueue(); paperMark(); renderPaper();
  } finally { ST.fetching = false; if (ST.reload) { const f = ST.reload === "force"; ST.reload = null; setTimeout(() => loadAll(f), 0); } }
}
async function loadKRW() {
  try {
    const p = TAURI ? await invoke("krw") : +(await getJSON("https://api.upbit.com/v1/ticker?markets=KRW-USDT", 6000))[0].trade_price;
    if (p > 100) { ST.krw = p; log("환율", `USDT/KRW ${p.toLocaleString("ko-KR")}원 (업비트)`); renderCoins(); }
  } catch (e) { ST.krw = 0; log("환율", "원화 환율을 못 받아 원화 표시는 숨겨요", "주의"); }
}
/* ---------- 실시간 시세 ----------
   exe: Rust 스레드가 바이낸스 웹소켓 → 미러 → OKX → 바이비트 → 1.5초 조회 순서로 받아 채널로 넘김
   웹: 브라우저 웹소켓(바이낸스), 막히면 15초마다 새로 받기 */
ST.live = { state: "", src: "", msg: "", at: 0 }; ST.lastTick = 0;
let liveCh = null;
async function liveOpen() {
  if (liveCh) return;
  liveCh = new window.__TAURI__.core.Channel();
  liveCh.onmessage = onLive;
  await invoke("live_open", { onEvent: liveCh });
}
function liveList() {
  const list = dataList().filter((s) => coinState(s).mode === "live").sort();
  return list.includes(ST.sel) ? [ST.sel, ...list.filter((s) => s !== ST.sel)] : list;
}
function setLive(state, src, msg) {
  const prev = ST.live.state + "|" + ST.live.src;
  ST.live = { state, src, msg: msg || "", at: Date.now() };
  ST.wsOk = state === "ok" || state === "poll";
  if (prev !== state + "|" + src) {
    const lv = state === "ok" ? "정보" : state === "poll" ? "주의" : state === "retry" ? "주의" : "정보";
    const txt = state === "ok" ? `실시간 연결됨 · ${src} · ${msg}` : state === "poll" ? `${src} · ${msg}` : state === "retry" ? `${src ? src + " · " : ""}${msg}` : msg;
    if (txt) log("실시간", txt, lv);
  }
  updateStatus();
}
function onLive(m) {
  if (!m || !m.type) return;
  if (m.type === "st") return setLive(m.state, m.src, m.msg);
  if (m.type === "k") { if (m.tf !== ST.tf) return; const k = m.k; applyBar(m.s, { t: k[0], o: k[1], h: k[2], l: k[3], c: k[4], v: k[5], closed: !!m.x }, m.src); return; }
  if (m.type === "px") applyPx(m.s, +m.p, m.src);
}
function ensureWS() {
  const list = liveList();
  const key = ST.tf + "|" + list.join(",");
  if (TAURI) {
    if (ST.wsKey === key) return;
    ST.wsKey = key;
    liveOpen().then(() => invoke("live_watch", { syms: list, tf: ST.tf })).catch((e) => { ST.wsKey = ""; log("실시간", "실시간 시세를 열지 못했어요: " + e, "주의"); });
    return;
  }
  if (ST.ws && ST.wsKey === key) return;
  if (ST.ws) { const o = ST.ws; ST.ws = null; o.onclose = null; try { o.close(); } catch (e) {} ST.wsOk = false; }
  if (!list.length) return;
  ST.wsKey = key;
  try {
    const ws = new WebSocket("wss://stream.binance.com:9443/stream?streams=" + list.map((s) => s.toLowerCase() + "@kline_" + ST.tf).join("/"));
    ST.ws = ws;
    ws.onopen = () => setLive("ok", "바이낸스 웹소켓", `${list.length}개 코인 실시간 연결`);
    ws.onclose = () => { if (ST.ws !== ws) return; ST.ws = null; ST.wsKey = ""; setLive("retry", "바이낸스 웹소켓", "끊겨서 15초마다 새로 받아요"); setTimeout(() => { if (!ST.ws) ensureWS(); }, 5000); };
    ws.onerror = () => { try { ws.close(); } catch (e) {} };
    ws.onmessage = (ev) => {
      let m; try { m = JSON.parse(ev.data); } catch (e) { return; } const k = m && m.data && m.data.k; if (!k || k.i !== ST.tf) return;
      applyBar(k.s, { t: k.t, o: +k.o, h: +k.h, l: +k.l, c: +k.c, v: +k.v, closed: !!k.x }, "바이낸스 웹소켓");
    };
  } catch (e) { setLive("retry", "", "실시간 스트림을 열 수 없어 15초마다 새로 받아요"); }
}
function afterLive(sym, C) {
  C.k = dedupe(C.k); const lc = C.k[C.k.length - 2]; C.closedKey = lc ? lc.t : 0;
  C.lastAt = ST.lastTick = Date.now();
  if (C.closedKey !== C.resKey && !ST.queue.has(sym)) { ST.queue.add(sym); setTimeout(runQueue, 600); resolveAcc(); }
  paperTick(sym); ST.dirty = true;
}
/* 캔들 한 개(진행 중이거나 막 마감된 봉) */
function applyBar(sym, bar, src) {
  const C = ST.coins[sym]; if (!C || !C.k.length || C.mode !== "live" || !isFinite(bar.c)) return;
  const last = C.k[C.k.length - 1];
  if (bar.t < last.t - 3 * tfo().ms) return;
  if (bar.t === last.t) C.k[C.k.length - 1] = bar;
  else if (bar.t > last.t) { last.closed = true; C.k.push(bar); if (C.k.length > 1200) C.k.shift(); }
  else { const i = C.k.findIndex((c) => c.t === bar.t); if (i >= 0) C.k[i] = bar; }
  if (bar.closed && C.k[C.k.length - 1].t === bar.t) C.k.push({ t: nextOpen(bar.t), o: bar.c, h: bar.c, l: bar.c, c: bar.c, v: 0, closed: false, synth: true });
  if (src) C.liveSrc = src;
  afterLive(sym, C);
}
/* 현재가만 올 때 (OKX·바이비트·조회): 진행 중인 봉을 움직이고, 시간이 지나면 새 봉을 연다 */
function applyPx(sym, p, src) {
  const C = ST.coins[sym]; if (!C || !C.k.length || C.mode !== "live" || !(p > 0)) return;
  let last = C.k[C.k.length - 1]; const now = Date.now(); let n = 0;
  while (now >= nextOpen(last.t) && n++ < 3) {
    last.closed = true;
    const nb = { t: nextOpen(last.t), o: last.c, h: last.c, l: last.c, c: last.c, v: 0, closed: false, synth: true };
    C.k.push(nb); if (C.k.length > 1200) C.k.shift(); last = nb;
  }
  last.c = p; last.h = Math.max(last.h, p); last.l = Math.min(last.l, p);
  if (src) C.liveSrc = src;
  afterLive(sym, C);
}
function dedupe(k) { const m = new Map(); for (const c of k) m.set(c.t, c); const a = [...m.values()].sort((x, y) => x.t - y.t); a.forEach((c, i) => { if (i < a.length - 1) c.closed = true; }); return a; }
function banner(t) { const b = $("banner"); b.textContent = t; b.style.display = "block"; }
function hideBanner() { $("banner").style.display = "none"; }
function liveStale() { return ST.mode === "live" && ST.wsOk && ST.lastTick && Date.now() - ST.lastTick > 15000; }
function updateStatus() {
  const d = $("srcDot"), L = ST.live, stale = liveStale();
  let cls = "bad", txt = "연결 중";
  if (ST.mode === "live") {
    if (L.state === "ok" && !stale) { cls = "ok"; txt = `실시간 연결됨 · ${L.src}`; }
    else if (L.state === "poll" && !stale) { cls = "mid"; txt = `실시간 조회 중 · ${L.src} (1.5초마다)`; }
    else if (stale) { cls = "bad"; txt = `실시간 끊김 · 시세가 15초 넘게 안 와요`; }
    else if (L.state === "retry") { cls = "bad"; txt = `실시간 끊김 · 다시 연결 중 (${ST.srcName} 15초마다 새로 받기)`; }
    else { cls = "mid"; txt = `${ST.srcName} 시세 · 실시간 연결 중`; }
  } else if (ST.mode === "snapshot") { cls = "mid"; txt = "저장된 실제 시세"; }
  else if (ST.mode === "fc") { const f = FC.cache[ST.sel + "|" + ST.tf]; cls = "mid"; txt = `Firecrawl 실제 시세${f ? " · " + kst(f.at) + " 받음" : ""}`; }
  else if (ST.mode) txt = "가상 데이터";
  d.className = "dot " + cls; $("srcTxt").textContent = txt;
  $("latTxt").textContent = `${ST.lat.toFixed(0)}ms · 계산 ${ST.engine === "rust" ? "Rust" : "JS"}`;
}

/* ---------- 계산 큐 ---------- */
function opts() { return { agents: +$("optAgents").value, rounds: +$("optRounds").value, paths: +$("optPaths").value, horizon: 24, vwapN: vwapN() }; }
async function runQueue() {
  if (ST.computing) return; ST.computing = true;
  try {
    while (ST.queue.size) {
      const s = ST.queue.has(ST.sel) ? ST.sel : [...ST.queue][0]; ST.queue.delete(s);
      const C = ST.coins[s]; if (!C) continue; const closed = C.k.slice(0, -1);
      if (closed.length < 70) { if (s === ST.sel) { C.res = null; noData(`${base(s)} ${tfo().bar}는 아직 봉이 ${closed.length}개뿐이라 계산할 수 없어요 (70개 이상 필요).`); } continue; }
      await sleep(15);
      const tf = ST.tf, key = C.closedKey;
      try {
        const t0 = performance.now(); const res = await ENG.analyze(closed, { ...opts(), seed: (key / tfMs(tf)) % 1e6 | 0 });
        if (tf !== ST.tf) break;
        C.res = res; C.resKey = key; res.forming = C.k[C.k.length - 1]; res.at = Date.now(); res.tf = tf;
        res.log.forEach(([m, t]) => log(`${base(s)}·${MODN[m] || m}`, t));
        $("cpuInfo").textContent = `최근 계산 ${(performance.now() - t0).toFixed(0)}ms (${res.engine === "rust" ? "Rust" : "자바스크립트"})`;
        addPrediction(s, res, C);
        if (s === ST.sel) { hideNoData(); renderAll(); } else renderCoins();
      } catch (e) { log(base(s), "계산 오류: " + (e.message || e), "오류"); console.error(e); if (s === ST.sel) noData(`${base(s)} ${tfo().bar} 계산 오류: ${e.message || e}`); }
    }
  } finally { ST.computing = false; if (ST.queue.size) setTimeout(runQueue, 50); }
}
function noData(t) { banner(t); }
function hideNoData() { if (ST.mode === "live") hideBanner(); }

/* ---------- 정확도 기록 (예측 → 봉 마감 후 실제와 비교) ---------- */
const ACC_MAX = 3000;
function accAll() { return STORE.get("acc", []); }
function accSave(a) { STORE.set("acc", a.slice(-ACC_MAX)); }
function addPrediction(sym, res, C) {
  if (C.mode !== "live") return;
  const f = res.forming; if (!f) return; const a = accAll();
  if (a.some((e) => e.s === sym && e.tf === res.tf && e.t === f.t)) return;
  const b = res.mc.band[0];
  a.push({ s: sym, tf: res.tf, t: f.t, p: +res.pEns.toFixed(4), o: f.o, cur: res.mc.cur, q05: b[0], q25: b[1], med: b[2], q75: b[3], q95: b[4], dec: res.decision, v: 3, at: Date.now() });
  accSave(a); renderAcc();
}
function resolveAcc() {
  const a = accAll(); let ch = false;
  for (const e of a) {
    if (e.c !== undefined || e.tf !== ST.tf) continue; const C = ST.coins[e.s]; if (!C || C.mode !== "live") continue;
    const b = C.k.find((c) => c.t === e.t && c.closed && !c.synth); if (!b) continue;
    e.c = b.c; e.o = b.o; e.h = b.h; e.l = b.l; e.r = b.c > b.o ? 1 : b.c < b.o ? 0 : -1; ch = true;
    log("정확도", `${base(e.s)} ${TFM[e.tf].bar} ${labelT(e.t, e.tf)} 결과 ${e.r === 1 ? "상승" : e.r === 0 ? "하락" : "보합"} · 예측 ${pct(e.p)} · 예상 종가 ${fmtPx(e.med)} → 실제 ${fmtPx(e.c)}`, "결과");
  }
  if (ch) accSave(a); renderAcc();
}
/** 예측 목록 → 점수 */
function scoreOf(list) {
  const d = list.filter((e) => e.c !== undefined && isFinite(e.c));
  if (!d.length) return null;
  const dir = d.filter((e) => e.r === 0 || e.r === 1);
  const hit = dir.filter((e) => (e.p > 0.5) === (e.r === 1)).length;
  const brier = dir.reduce((s, e) => s + (e.p - e.r) ** 2, 0) / Math.max(1, dir.length);
  const err = d.reduce((s, e) => s + Math.abs(e.med - e.c) / e.c, 0) / d.length;
  const in90 = d.filter((e) => e.c >= e.q05 && e.c <= e.q95).length / d.length;
  const in50 = d.filter((e) => e.c >= e.q25 && e.c <= e.q75).length / d.length;
  return { n: d.length, nd: dir.length, hit: dir.length ? hit / dir.length : NaN, brier, err, in90, in50 };
}

/* ---------- 봉 단위 버튼 ---------- */
function renderTfBar() {
  $("tfBar").innerHTML = TFS.map((t) => `<button data-tf="${t.k}" class="${t.k === ST.tf ? "on" : ""}" title="${t.bar}로 예측·시뮬레이션">${t.n}</button>`).join("");
  const o = tfo();
  $("chartTitle").textContent = `가격 차트 · ${o.bar}`;
  $("tfLab1").textContent = o.bar;
  $("mcSub").textContent = `GARCH 변동성 + HMM 국면 전환 + 실제 흔들림 다시뽑기 · 앞으로 24봉(${dur(24)}) 가격 경로`;
}
$("tfBar").addEventListener("click", (e) => {
  const b = e.target.closest("button[data-tf]"); if (!b || b.dataset.tf === ST.tf) return;
  setTf(b.dataset.tf);
});
function setTf(tf) {
  ST.tf = tf; STORE.set("ui", { tf: ST.tf, sel: ST.sel }, true); vpReset("price"); vpReset("acc"); vpReset("bt");
  ST.coins = {}; ST.queue.clear(); ST.graph = null; ST.mode = ""; renderTfBar(); clearPanels();
  log("화면", `${tfo().bar}로 바꿔요 · 시세를 다시 받는 중`);
  if (ST.ws) { const o = ST.ws; ST.ws = null; ST.wsKey = ""; o.onclose = null; try { o.close(); } catch (e) {} ST.wsOk = false; }
  BT.stop = true; renderAcc(); renderBtStored();
  loadAll(true);
}
function clearPanels() {
  $("coins").innerHTML = ""; renderCoins();
  ["pBig", "fvP"].forEach((id) => ($(id).textContent = "—")); $("mTable").innerHTML = ""; $("decision").innerHTML = '<span class="muted">계산 중…</span>';
  ["cvPrice", "cvMC", "cvGarch", "cvHmm", "cvRounds"].forEach((id) => setupCanvas($(id)));
}

/* ---------- 코인 검색 · 즐겨찾기 ---------- */
const POPULAR = Object.keys(KNOWN).map((b) => b + "USDT");
async function loadTickers() {
  try {
    let list = [], src = "";
    if (TAURI) { const r = await invoke("tickers"); list = r.list || []; src = r.src || ""; }
    else {
      const j = await getJSON("https://api.binance.com/api/v3/ticker/24hr?type=MINI", 10000).catch(() => getJSON("https://data-api.binance.vision/api/v3/ticker/24hr?type=MINI", 10000));
      list = j.filter((x) => /USDT$/.test(x.symbol) && !/(UP|DOWN|BULL|BEAR)USDT$/.test(x.symbol) && +x.quoteVolume > 0).map((x) => ({ s: x.symbol, b: base(x.symbol), ko: "", p: +x.lastPrice, ch: +x.openPrice ? +x.lastPrice / +x.openPrice - 1 : 0, qv: +x.quoteVolume }));
      list.sort((a, b) => b.qv - a.qv); src = "바이낸스";
      try { const u = await getJSON("https://api.upbit.com/v1/market/all", 6000); const ko = {}; u.forEach((m) => { const [q, b] = m.market.split("-"); if (q === "KRW" || !ko[b]) ko[b] = m.korean_name; }); list.forEach((x) => (x.ko = ko[x.b] || "")); } catch (e) {}
    }
    if (!list.length) throw new Error("목록이 비었어요");
    ST.tick = list; ST.tickMap = Object.fromEntries(list.map((x) => [x.s, x])); ST.tickSrc = src;
    log("검색", `${src}에서 USDT 마켓 ${list.length}개 코인 목록을 받았어요`);
    renderCoins();
  } catch (e) { log("검색", "코인 목록을 못 받았어요. 주요 코인만 검색되고, 영문 이름을 그대로 넣어도 돼요", "주의"); }
}
function searchList(q) {
  q = q.trim(); const Qs = q.toUpperCase().replace(/[^A-Z0-9가-힣]/g, "");
  const pool = ST.tick.length ? ST.tick : POPULAR.map((s) => ({ s, b: base(s), ko: KNOWN[base(s)][0], p: NaN, ch: NaN, qv: 0 }));
  if (!q) { const favs = ST.fav.map((s) => ST.tickMap[s] || { s, b: base(s), ko: coinName(s), p: NaN, ch: NaN }); return [...favs, ...pool.filter((x) => !ST.fav.includes(x.s)).slice(0, 12)]; }
  const score = (x) => { const ko = x.ko || (KNOWN[x.b] && KNOWN[x.b][0]) || ""; if (x.b === Qs) return 0; if (x.b.startsWith(Qs)) return 1; if (ko && ko.startsWith(q)) return 1.5; if (x.b.includes(Qs)) return 2; if (ko && ko.includes(q)) return 2.5; return 9; };
  const r = pool.map((x) => [score(x), x]).filter(([s]) => s < 9).sort((a, b) => a[0] - b[0] || (b[1].qv || 0) - (a[1].qv || 0)).slice(0, 30).map((a) => a[1]);
  if (!r.length && /^[A-Z0-9]{2,15}$/.test(Qs)) r.push({ s: Qs.endsWith("USDT") ? Qs : Qs + "USDT", b: Qs.replace(/USDT$/, ""), ko: "", p: NaN, ch: NaN, guess: true });
  return r;
}
let qHl = 0, qItems = [];
function renderSearch() {
  const q = $("q").value; qItems = searchList(q); const L = $("qList");
  if (!qItems.length) { L.innerHTML = `<div class="msg">‘${esc(q)}’에 맞는 USDT 코인이 없어요</div>`; L.style.display = "block"; return; }
  qHl = Math.min(qHl, qItems.length - 1);
  L.innerHTML = (q ? "" : `<div class="msg">★ 즐겨찾기와 거래량 많은 코인 · 이름(예: 리플)이나 기호(예: XRP)로 찾으세요</div>`) + qItems.map((x, i) => `<div class="it ${i === qHl ? "hl" : ""}" data-s="${esc(x.s)}"><button class="star ${ST.fav.includes(x.s) ? "on" : ""}" data-star="${esc(x.s)}" title="즐겨찾기">★</button><span><b>${esc(x.b)}</b>/USDT <span class="dim">${esc(x.ko || coinName(x.s))}${x.guess ? " (목록에 없어요 · 그래도 열어보기)" : ""}</span></span><span class="mono">${isFinite(x.p) ? fmtPx(x.p) : ""}</span><span class="mono ${x.ch >= 0 ? "up" : "down"}">${isFinite(x.ch) ? sgn(x.ch * 100) + "%" : ""}</span></div>`).join("");
  L.style.display = "block";
}
$("q").addEventListener("focus", () => { qHl = 0; renderSearch(); });
$("q").addEventListener("input", () => { qHl = 0; renderSearch(); });
$("q").addEventListener("keydown", (e) => {
  if (e.key === "ArrowDown") { qHl = Math.min(qItems.length - 1, qHl + 1); renderSearch(); e.preventDefault(); }
  else if (e.key === "ArrowUp") { qHl = Math.max(0, qHl - 1); renderSearch(); e.preventDefault(); }
  else if (e.key === "Enter") { const x = qItems[qHl]; if (x) pickCoin(x.s); e.preventDefault(); }
  else if (e.key === "Escape") { $("qList").style.display = "none"; $("q").blur(); }
});
$("qList").addEventListener("pointerdown", (e) => {
  e.preventDefault();
  const st = e.target.closest("[data-star]"); if (st) { toggleFav(st.dataset.star); renderSearch(); return; }
  const it = e.target.closest(".it"); if (it) pickCoin(it.dataset.s);
});
$("q").addEventListener("blur", () => setTimeout(() => ($("qList").style.display = "none"), 120));
function pickCoin(s) {
  $("qList").style.display = "none"; $("q").value = ""; $("q").blur();
  if (s === ST.sel) return; selectCoin(s);
}
function selectCoin(s) {
  ST.sel = s; ST.graph = null; STORE.set("ui", { tf: ST.tf, sel: ST.sel }, true); vpReset("price"); vpReset("acc"); vpReset("bt");
  log("화면", `${base(s)}/USDT ${coinName(s)} 선택`);
  const C = coinState(s);
  if (C.res) { ST.mode = C.mode; ST.srcName = C.src; updateStatus(); hideNoData(); renderAll(); if (C.mode === "live") ensureWS(); }
  else { clearPanels(); loadOne(s, true).then(() => { ST.mode = C.mode; ST.srcName = C.src; updateStatus(); if (C.mode === "live") { hideBanner(); ensureWS(); } else if (C.mode === "demo") banner(`${base(s)} 시세를 받지 못해 가상(연습용) 데이터로 보여줘요. 숫자는 실제 시세가 아닙니다.`); ST.dirty = true; runQueue(); }); }
  renderCoins(); renderPaper(); renderAcc(); renderBtStored();
}
function toggleFav(s) {
  const i = ST.fav.indexOf(s);
  if (i >= 0) ST.fav.splice(i, 1); else ST.fav.push(s);
  STORE.set("fav", ST.fav.slice());
  log("즐겨찾기", `${base(s)} ${i >= 0 ? "뺐어요" : "넣었어요"} (지금 ${ST.fav.length}개)`);
  if (i < 0 && !ST.coins[s]) loadOne(s, true).then(() => { ensureWS(); runQueue(); renderCoins(); });
  else ensureWS();
  renderCoins();
}

/* ---------- 렌더: 코인 카드 ---------- */
function livePx(C) { const f = C && C.k[C.k.length - 1]; return f ? f.c : NaN; }
function fair(C) {
  const res = C.res, f = C.k[C.k.length - 1]; if (!res || !f) return null;
  const end = nextOpen(f.t), rem = Math.max(0, (end - Date.now()) / (end - f.t));
  if (C.mode !== "live") return { p: res.pEns, rem: 1, x: 0, ms: 0 };
  return { p: Q.fairValue(res.pEns, res.edge ? res.edge.sig : res.sigNext, f.o, f.c, Math.min(1, rem)), rem, x: Math.log(f.c / f.o) * 1e4, ms: end - Date.now() };
}
function renderCoins() {
  const list = watchList(); const P = paper();
  $("coins").innerHTML = list.map((s) => {
    const C = ST.coins[s] || { k: [] }, res = C.res, px = livePx(C), k = C.k, fav = ST.fav.includes(s);
    const intr = tfMs() < 86400000, back = intr ? Math.round(86400000 / tfMs()) : 1;
    const ref = k.length > back + 1 ? k[k.length - 1 - back].c : NaN, ch = px / ref - 1;
    const p = res ? res.pEns : NaN, reg = res ? res.regimeNow.indexOf(Math.max(...res.regimeNow)) : -1;
    const dec = res ? res.decision : "flat";
    const w = isFinite(p) ? Math.abs(p - 0.5) * 2 * 50 * 5 : 0;
    const hasPos = P && P.pos.some((q) => q.s === s);
    const tag = C.mode === "demo" ? '<span class="tag warn">가상</span>' : C.mode === "snapshot" ? '<span class="tag">스냅샷</span>' : C.mode === "fc" ? '<span class="tag">Firecrawl</span>' : "";
    return `<div class="coin ${s === ST.sel ? "sel" : ""}" data-s="${esc(s)}">
      <div class="row"><span class="sym"><span style="color:${coinColor(s)}">●</span> ${esc(base(s))}/USDT <span class="dim" style="font-weight:400;font-size:11px">${esc(coinName(s))}</span>${tag}${hasPos ? '<span class="tag up">보유</span>' : ""}</span><span class="badge ${dec}">${res && !freshInfo(C).ok ? "옛 시세" : res ? (dec === "up" ? "상승" : dec === "down" ? "하락" : "관망") : C.k.length ? "계산 중" : "불러오는 중"}</span></div>
      <div class="row" style="margin-top:4px"><span class="px mono">${fmtPx(px)}</span><span class="mono ${ch >= 0 ? "up" : "down"}">${isFinite(ch) ? sgn(ch * 100) + "%" : ""}<span class="dim" style="font-size:10px"> ${intr ? "24시간" : "전 봉 대비"}</span></span></div>
      <div class="krw mono">${ST.krw && isFinite(px) ? "≈ " + fmtKRW(px * ST.krw) : "&nbsp;"}</div>
      ${gaugeH(p)}<div class="kv"><span>국면 <b style="color:${reg >= 0 ? REG[reg].c : ""}">${reg >= 0 ? REG[reg].n : "—"}</b></span><span>다음 봉 흔들림 <b class="mono">${res ? "±" + (res.sigNext / 100).toFixed(2) + "%" : "—"}</b></span><span>1년 환산 변동성 <b class="mono">${res ? annual(res.sigNext).toFixed(0) + "%" : "—"}</b></span>${res && res.forming && res.mc.band[0] ? (() => { const m = predMag(res.forming.o, res.mc.band[0][2], res.pEns, res.mc.band[0][1], res.mc.band[0][3]); return `<span>이번 봉 예상 <b class="mono ${m.mixed ? "warn" : m.d >= 0 ? "up" : "down"}">${m.mixed ? "◆" : m.d >= 0 ? "▲" : "▼"}${m.pc}</b>${magTag(m)}</span>`; })() : ""}</div>
      <button class="star ${fav ? "on" : ""}" data-star="${esc(s)}" title="${fav ? "즐겨찾기에서 빼기" : "즐겨찾기에 넣기"}">★</button>
    </div>`;
  }).join("");
}
$("coins").addEventListener("pointerdown", (e) => {
  const st = e.target.closest("[data-star]"); if (st) { e.stopPropagation(); toggleFav(st.dataset.star); return; }
  const el = e.target.closest(".coin"); if (!el || el.dataset.s === ST.sel) return; selectCoin(el.dataset.s);
});
function selC() { return coinState(ST.sel); }
/* ---------- 렌더: 리포트 ---------- */
function renderReport() {
  const C = selC(), res = C.res; if (!res) return;
  const p = res.pEns, toX = (v) => (Math.max(0.4, Math.min(0.6, v)) - 0.4) / 0.2 * 100;
  $("pBig").textContent = (p * 100).toFixed(1) + "%"; $("pBig").className = "v " + (p > 0.5 ? "up" : "down");
  $("ciRng").style.left = toX(res.ciLo) + "%"; $("ciRng").style.width = Math.max(0.8, toX(res.ciHi) - toX(res.ciLo)) + "%"; $("ciPt").style.left = `calc(${toX(p)}% - 1.5px)`;
  $("ciTxt").textContent = `90% 믿을 만한 범위 ${(res.ciLo * 100).toFixed(1)}% – ${(res.ciHi * 100).toFixed(1)}%`;
  const f = res.forming; $("repSub").textContent = `${base(ST.sel)} · ${labelT(f.t)} – ${labelT(nextOpen(f.t))} ${tfo().bar}`; $("repTime").textContent = `계산 ${kst(res.at, true)}`;
  const dTxt = res.decision === "up" ? '<b class="up">상승</b>' : res.decision === "down" ? '<b class="down">하락</b>' : '<b class="warn">관망</b>';
  const e = res.met.ensemble;
  const vWhy = esc(res.why || "");
  $("verdict").className = "verdict " + res.decision;
  $("verdict").innerHTML = `지금 판단: <span class="${res.decision === "up" ? "up" : res.decision === "down" ? "down" : "warn"}">${res.decision === "up" ? "상승" : res.decision === "down" ? "하락" : "관망"}</span> — ${vWhy}<small>상승 ${(p * 100).toFixed(1)}% · 하락 ${(100 - p * 100).toFixed(1)}% · 투자 권유가 아니에요</small>${magLine(res, f)}`;
  $("decision").innerHTML = `<span class="muted">참고용 7개 모델: ${res.decisionRaw === "up" ? "상승" : res.decisionRaw === "down" ? "하락" : "관망"} · 모델 평균 ${pct(res.pRaw != null ? res.pRaw : p)} → 최종 ${pct(p)}</span><div class="dim" style="font-size:11px;margin-top:3px">종합 교차검증 ${e.n}봉: 적중률 ${pct(e.hit)} · 브라이어 ${e.brier.toFixed(4)} (기본률 ${isFinite(e.brBase) ? e.brBase.toFixed(4) : "—"} · 차이 z ${isFinite(e.dm) ? e.dm.toFixed(2) : "—"}) · 최종 확률은 미리 학습한 방향 모델 값${res.hit ? ` (같은 등급 과거 적중 ${pct(res.hit.p)}, ${res.hit.n.toLocaleString("ko-KR")}번)` : ""}</div>`;
  const rows = Q.MODELS.map((M) => {
    const lp = res.live[M.id], mt = res.met[M.id], w = res.weights[M.id];
    return `<tr><td class="name">${M.name}</td><td class="${lp > 0.5 ? "up" : "down"}">${(lp * 100).toFixed(1)}%</td><td class="${mt.hit > 0.5 ? "up" : "down"}">${pct(mt.hit)}</td><td class="${mt.brier < 0.25 ? "up" : "muted"}">${mt.brier.toFixed(4)}</td><td>${pct(w, 0)}<span class="wbar" style="width:${Math.round(w * 60)}px"></span></td></tr>`;
  }).join("");
  $("mTable").innerHTML = rows + `<tr><td class="name"><b>종합 (모델 가중 평균)</b></td><td class="${p > 0.5 ? "up" : "down"}"><b>${(p * 100).toFixed(1)}%</b></td><td>${pct(e.hit)}</td><td>${e.brier.toFixed(4)}</td><td>100%</td></tr>`;
  $("mNote").textContent = `적중률·브라이어 점수는 학습에 안 쓴 마지막 ${res.T}봉(${dur(res.T)})에서 잰 표본 밖 성적이에요. 군집 확률 변환 계수 k=${res.cal.k.toFixed(2)}.`;
  renderFair(); renderHero();
}
/* ---------- 쉬운 화면: 맨 위 3칸 요약 ---------- */
function freshInfo(C) {
  if (!C || !C.k.length) return { ok: false, why: "시세를 아직 못 받았어요" };
  const last = C.k[C.k.length - 1], age = now() - last.t, bar = tfMs();
  if (C.mode === "demo") return { ok: false, why: "진짜 시세가 아니라 가상(연습용) 데이터예요" };
  if (C.mode === "snapshot") return { ok: false, why: `지금 시세가 아니에요. ${kstDate(last.t)} 한국시간에 저장해 둔 옛 시세예요` };
  if (C.mode === "fc") { const f = FC.cache[ST.sel + "|" + ST.tf]; const fa = f ? now() - f.at : Infinity;
    if (fa > 180000) return { ok: false, why: `시세를 받은 지 ${Math.round(fa / 60000)}분 지났어요` }; }
  if (age > bar * 2 + 120000) return { ok: false, why: `마지막 봉이 ${kstDate(last.t)} 한국시간이라 지금 시세가 아니에요` };
  return { ok: true, why: "" };
}
function sigTally() { let n = 0, k = 0; for (const e of accAll()) { if (e.v !== 3 || e.dec === "flat" || e.c === undefined || !(e.r >= 0)) continue; n++; if ((e.dec === "up") === (e.r === 1)) k++; } return { n, k }; }
function renderHero() {
  const C = selC(), res = C && C.res; $("hCoin").textContent = base(ST.sel) + "/USDT";
  if (!res) { $("hTf").textContent = `${tfo().bar} · 계산 중…`; return; }
  const FR = freshInfo(C); document.getElementById("hero").classList.toggle("stale", !FR.ok);
  if (!FR.ok) {
    $("hTf").textContent = tfo().bar; const lp = livePx(C);
    $("hPx").textContent = isFinite(lp) ? `화면 가격 $${fmtPx(lp)} (지금 가격 아님)` : "";
    $("hDirBox").className = "hc stale"; $("hDir").className = "hv warn"; $("hDir").textContent = "⚠ 예측 멈춤";
    $("hDirSub").textContent = FR.why + ". 옛 시세로는 상승·하락을 말하지 않아요.";
    $("hMeter").style.width = "0%"; $("hTrust").innerHTML = '<span class="warn">지금 시세가 아니에요</span>';
    $("hTrustSub").textContent = "AI 모의 매매도 최신 시세가 들어올 때까지 쉬어요.";
    $("hDo").innerHTML = FC.mcp ? (FC.busy ? "<b>최신 시세를 받는 중이에요…</b>" : "위 <b>[최신 시세 받기]</b>를 누르세요") : "<b>잠시 기다리기</b> · 시세 연결을 다시 시도해요";
    $("hRange").textContent = FC.msg && FC.mcp ? FC.msg : "";
    return;
  }
  const f = res.forming, b = res.mc.band[0], d = res.decision, pc = Math.round(Math.max(res.pEns, 1 - res.pEns) * 100);
  $("hTf").textContent = `${tfo().bar}${f ? ` · 이번 봉 ${labelT(f.t)} – ${labelT(nextOpen(f.t))} (한국시간)` : ""}`;
  { const lp = livePx(selC()), cp = isFinite(lp) ? lp : res.mc.cur; $("hPx").textContent = isFinite(cp) ? `지금 $${fmtPx(cp)}` : ""; }
  $("hDirBox").className = "hc " + d;
  $("hDir").className = "hv " + (d === "up" ? "up" : d === "down" ? "down" : "warn");
  $("hDir").textContent = d === "up" ? `▲ 상승 ${pc}%` : d === "down" ? `▼ 하락 ${pc}%` : "◆ 관망";
  $("hDirSub").textContent = res.why || "";
  const hit = res.hit ? res.hit.p : 0.5; $("hMeter").style.width = Math.max(0, Math.min(100, (hit - 0.4) / 0.3 * 100)) + "%";
  $("hTrust").innerHTML = res.signal ? `<span class="up">${res.tier === 2 ? "강한 신호" : "신호"}</span> · 과거 적중 ${pct(hit)}` : `<span class="warn">신호 없음</span> · 과거 적중 ${res.hit ? pct(hit) : "약 50%"}`;
  const L = sigTally();
  $("hTrustSub").textContent = (res.hit ? `학습에 안 쓴 2026년 7~12월, 19개 코인 ${res.hit.n.toLocaleString("ko-KR")}번 기준.` : "방향 예측 대상이 아닌 봉.") + " " + (L.n ? `이 기기 실시간 신호: ${L.n}번 중 ${L.k}번 적중.` : "이 기기 실시간 신호 기록: 아직 없음.");
  $("hDo").innerHTML = d === "flat" ? "<b>관망</b> · 새로 사거나 팔지 말고 기다리기" : `모의 투자라면 <b class="${d === "up" ? "up" : "down"}">${d === "up" ? "상승(롱)" : "하락(숏)"}</b> 작게 연습, <b>손절은 꼭</b>`;
  $("hRange").innerHTML = (d === "flat" && res.edge ? "신호 빈도: 약 10봉에 1번<br>" : "") + (b ? `이번 봉 끝 가격은 <b>50%</b> 확률로 $${fmtPx(b[1])} ~ $${fmtPx(b[3])}, <b>90%</b> 확률로 $${fmtPx(b[0])} ~ $${fmtPx(b[4])} 사이예요. 이 가격 범위는 과거 실제 ${CAL.nBand.toLocaleString("ko-KR")}번에서 ${Math.round(CAL.band50 * 100)}%·${Math.round(CAL.band90 * 100)}% 들어맞았어요.` : "");
}
function setView(v) {
  document.body.classList.toggle("easy", v !== "pro");
  $("viewBtn").textContent = v === "pro" ? "쉬운 화면으로 돌아가기" : "자세히 보기 (전문가 화면)";
  STORE.set("view", v, true); requestAnimationFrame(() => { try { renderAll(); } catch (e) {} });
}
$("viewBtn").addEventListener("click", () => setView(document.body.classList.contains("easy") ? "pro" : "easy"));
function magLine(res, f) {
  const b = res.mc.band[0]; if (!b || !f) return "";
  const m = predMag(f.o, b[2], res.pEns, b[1], b[3]), cur = res.mc.cur, dc = b[2] - cur;
  return `<div class="magline"><b class="${m.mixed ? "warn" : m.d >= 0 ? "up" : "down"}">이번 봉 예상: ${m.txt}</b>${magTag(m)}<span>봉 시작가 ${fmtPx(f.o)} → 예상 종가 ${fmtPx(b[2])}${isFinite(cur) ? ` · 지금 가격(${fmtPx(cur)})보다 ${usdDiff(dc)}` : ""}</span><span>${m.gapTxt} · 크기 '${m.name}'은 ${["거의 제자리라는 뜻이에요", "조금 움직일 거라는 뜻이에요", "눈에 띄게 움직일 거라는 뜻이에요", "크게 움직일 거라는 뜻이에요"][m.lv]}</span></div>`;
}
/* ---------- 시장 비교: Kalshi 15분 '오를까?' (앱에서만, 읽기 전용) ----------
   Polymarket 은 한국에서 막혀(HTTP 451) 같은 꼴의 Kalshi 시장을 씀. 브라우저 요청은 Kalshi 가 막음(403).
   15분 창 = 5분봉 3개. 창 중간쯤 우리·시장 확률을 같은 순간에 기록하고, 창이 끝나면 둘 다 브라이어로 채점. */
const KS = { d: {}, busy: false, at: 0, err: "" }, KS_COINS = ["BTC", "ETH", "SOL", "XRP", "DOGE"];
function ksOurs(C, d) {
  const res = C && C.res, K = C ? C.k : []; if (!res || C.mode !== "live") return NaN;
  const a = K.find((c) => c.t === d.open); if (!a) return NaN;
  const tau = Math.max(0, (d.close - Date.now()) / 300000), s3 = Math.sqrt(3); // 남은 시간(5분봉 개수)
  return Q.fairValue(Q.Phi(s3 * Q.PhiInv(res.pEns)), res.sigNext * s3, a.o, K[K.length - 1].c, Math.min(1, tau / 3));
}
async function ksTick() {
  const s = ST.sel; if (!TAURI || ST.tf !== "5m" || !KS_COINS.includes(base(s)) || KS.busy || document.hidden || Date.now() - KS.at < 10000) return;
  KS.busy = true; KS.at = Date.now();
  try { KS.d[s] = await invoke("kalshi", { sym: s }); KS.err = ""; ksRecord(s); }
  catch (e) { KS.err = String((e && e.message) || e); }
  finally { KS.busy = false; renderKalshi(); }
}
function ksRecord(s) {
  const d = KS.d[s], L = STORE.get("kalshi") || [], key = s + "|" + d.open;
  if (L.some((e) => e.k === key) || (d.close - Date.now()) / (d.close - d.open) > 0.5) return;
  const ours = ksOurs(ST.coins[s], d), mkt = (d.bid + d.ask) / 2; if (!isFinite(ours) || !(d.ask - d.bid <= 0.1)) return;
  L.push({ k: key, s, t: d.open, ours, mkt, sp: d.ask - d.bid }); if (L.length > 500) L.splice(0, L.length - 500);
  STORE.set("kalshi", L, true);
}
function ksScore() {
  const L = STORE.get("kalshi") || []; let ch = false;
  if (ST.tf === "5m") for (const e of L) {
    if (e.r !== undefined) continue; const C = ST.coins[e.s]; if (!C) continue;
    const K = C.k, a = K.find((c) => c.t === e.t), bi = K.findIndex((c) => c.t === e.t + 600000);
    if (a && bi >= 0 && bi < K.length - 1) { e.r = K[bi].c >= a.o ? 1 : 0; ch = true; } // Kalshi: 시작 이상이면 '예'
  }
  if (ch) STORE.set("kalshi", L, true);
  const sc = L.filter((e) => e.r !== undefined), n = sc.length, br = (k) => sc.reduce((s, e) => s + (e[k] - e.r) ** 2, 0) / n;
  return { n, ours: n ? br("ours") : NaN, mkt: n ? br("mkt") : NaN };
}
function renderKalshi() {
  const box = $("ksBox"); if (!box) return; box.style.display = TAURI ? "" : "none"; if (!TAURI) return;
  const s = ST.sel, d = KS.d[s], set = (p, sub) => { $("ksP").textContent = p; $("ksP").className = "n"; $("ksSub").textContent = sub; };
  if (!KS_COINS.includes(base(s))) set("—", `Kalshi 15분 시장은 ${KS_COINS.join("·")}만 있어요`);
  else if (ST.tf !== "5m") set("—", "5분봉 화면에서만 비교해요 (15분 창 = 5분봉 3개)");
  else if (!d || Date.now() >= d.close) set("—", KS.err ? "못 받았어요: " + KS.err : "받는 중…");
  else {
    const mkt = (d.bid + d.ask) / 2, ours = ksOurs(selC(), d), sp = d.ask - d.bid, diff = ours - mkt;
    $("ksP").textContent = pct(mkt); $("ksP").className = "n " + (mkt > 0.5 ? "up" : "down");
    $("ksSub").innerHTML = `${labelT(d.open)}–${labelT(d.close)} 창 · 시장 사는 값 ${(d.bid * 100).toFixed(1)}¢ / 파는 값 ${(d.ask * 100).toFixed(1)}¢ (차이 ${(sp * 100).toFixed(1)}¢) · 우리 ${pct(ours)} → 차이 <b class="${diff >= 0 ? "up" : "down"}">${isFinite(diff) ? sgn(diff * 100, 1) + "%p" : "—"}</b>${isFinite(diff) && Math.abs(diff) >= 0.025 && sp < 0.03 ? ' · <b class="warn">차이 2.5%p 이상</b>' : ""}`;
  }
  const S = ksScore();
  $("ksScore").textContent = S.n ? `채점 ${S.n}번 · 브라이어(낮을수록 좋음) 우리 ${S.ours.toFixed(4)} vs 시장 ${S.mkt.toFixed(4)}${S.n < 30 ? " · 30번은 넘어야 믿을 만해요" : S.ours < S.mkt ? " · 우리가 더 정확" : " · 시장이 더 정확"}` : "창 중간쯤 우리·시장 확률을 같이 기록하고, 창이 끝나면 채점해요 (앱이 켜져 있을 때만)";
}
function renderFair() {
  const C = selC(), fv = fair(C); if (!fv) return;
  $("fvP").textContent = (fv.p * 100).toFixed(1) + "%"; $("fvP").className = "n " + (fv.p > 0.5 ? "up" : "down");
  const f = C.k[C.k.length - 1], on = C.mode === "live" && freshInfo(C).ok, up = fv.p > 0.5, T = C.res.edge && Q.EDGE[tfMs()] && Q.EDGE[tfMs()].test;
  const j = Math.min(5, Math.floor((1 - fv.rem) * 6 + 1e-6)), mid = T && j > 0 ? T["mid" + j] : 0;
  $("hLive").innerHTML = on ? `지금 가격 기준 마감 확률 <b class="${up ? "up" : "down"}">${up ? "상승" : "하락"} ${pct(Math.max(fv.p, 1 - fv.p))}</b>${mid ? ` · 이 시점 전체 평균 적중 ${pct(mid, 0)}` : ""}` : "";
  $("fvSub").textContent = C.mode !== "live" ? "실시간 시세에서만 움직여요" : `봉 시작가 ${fmtPx(f.o)} → 지금 ${fmtPx(f.c)} (${sgn(fv.x, 1)}bp) · 남은 시간 ${fmtRem(fv.ms)}`;
  renderKalshi();
}

/* ---------- 렌더: 가격 차트 ---------- */
function drawPrice() {
  const cv = $("cvPrice"), C = selC(), res = C.res; const { g, w, h } = setupCanvas(cv);
  const K = C.k; if (K.length < 10) return;
  const V = vpGet("price", K.length, w < 600 ? 72 : 144), view = V.n, s0 = V.s0, e = V.e, fut = res && V.live ? 12 : 0;
  const padR = 70, padL = 6, top = 8, axisH = 18, volH = Math.round(h * 0.15), ribH = 7, priceH = h - top - axisH - volH - ribH - 8;
  const slots = view + fut, bw = (w - padR - padL) / slots, X = (i) => padL + (i + 0.5) * bw;
  const D = res ? res.D : null, off = s0; // 지표 배열 인덱스 = 캔들 인덱스 (확정봉 기준)
  let lo = Infinity, hi = -Infinity;
  for (let i = s0; i < e; i++) { lo = Math.min(lo, K[i].l); hi = Math.max(hi, K[i].h); }
  if (D) for (let i = s0; i < Math.min(e, K.length - 1, D.c.length); i++) { lo = Math.min(lo, D.bb.lo[i]); hi = Math.max(hi, D.bb.up[i]); }
  if (res) for (let hh = 0; hh < fut; hh++) { lo = Math.min(lo, res.mc.band[hh][0]); hi = Math.max(hi, res.mc.band[hh][4]); }
  const pad = (hi - lo) * 0.06; lo -= pad; hi += pad;
  const Y = (p) => top + (hi - p) / (hi - lo) * priceH;
  // 격자
  g.font = FONT(10); g.textBaseline = "middle";
  for (let q = 0; q <= 5; q++) { const p = lo + (hi - lo) * q / 5, y = Y(p); g.strokeStyle = "#22183a"; g.lineWidth = 1; g.beginPath(); g.moveTo(padL, y); g.lineTo(w - padR, y); g.stroke(); g.fillStyle = "#968ab5"; g.fillText(fmtPx(p), w - padR + 6, y); }
  // 미래 구역
  if (fut) { const fx = X(view) - bw / 2; g.fillStyle = "rgba(167,139,250,0.07)"; g.fillRect(fx, top, fut * bw, priceH); g.strokeStyle = "#a78bfa"; g.lineWidth = 1.2; g.setLineDash([4, 3]); g.beginPath(); g.moveTo(fx, top); g.lineTo(fx, top + priceH); g.stroke(); g.setLineDash([]); g.fillStyle = "#c4b5fd"; g.font = SANS(11, 700); g.fillText("여기부터 예측 ▶", fx + 4, top + 9); g.fillStyle = "#8b7bb0"; g.font = SANS(10); g.fillText(`앞으로 ${fut}봉 · ${dur(fut)}`, fx + 4, top + 23); g.fillStyle = "#968ab5"; g.textAlign = "right"; g.fillText("◀ 실제", fx - 4, top + 9); g.textAlign = "left"; }
  if (D) {
    // 볼린저
    const n = Math.min(e, K.length - 1, D.c.length);
    g.beginPath(); for (let i = s0; i < n; i++) g.lineTo(X(i - off), Y(D.bb.up[i])); for (let i = n - 1; i >= s0; i--) g.lineTo(X(i - off), Y(D.bb.lo[i])); g.closePath(); g.fillStyle = "rgba(255,255,255,0.035)"; g.fill();
    line(g, Array.from({ length: n - s0 }, (_, j) => [X(j), Y(D.bb.up[s0 + j])]), "rgba(255,255,255,.18)", 1);
    line(g, Array.from({ length: n - s0 }, (_, j) => [X(j), Y(D.bb.lo[s0 + j])]), "rgba(255,255,255,.18)", 1);
    line(g, Array.from({ length: n - s0 }, (_, j) => [X(j), Y(D.vwap[s0 + j])]), "#fbbf24", 1, [3, 3]);
    line(g, Array.from({ length: n - s0 }, (_, j) => [X(j), Y(D.ema21[s0 + j])]), "#fb923c", 1.1);
    line(g, Array.from({ length: n - s0 }, (_, j) => [X(j), Y(D.ema9[s0 + j])]), "#38bdf8", 1.1);
    line(g, Array.from({ length: n - s0 }, (_, j) => [X(j), Y(Math.exp(res.F.kal.lvl[s0 + j]))]), "#c4b5fd", 2);
  }
  // 캔들
  for (let i = s0; i < e; i++) {
    const c = K[i], x = X(i - s0), upc = c.c >= c.o, col = upc ? "#2ee6a6" : "#ff5c7a";
    g.strokeStyle = col; g.lineWidth = 1; g.beginPath(); g.moveTo(x, Y(c.h)); g.lineTo(x, Y(c.l)); g.stroke();
    const y1 = Y(Math.max(c.o, c.c)), y2 = Y(Math.min(c.o, c.c)); g.fillStyle = c.closed ? col : "rgba(255,255,255,.85)";
    g.fillRect(x - Math.max(1, bw * 0.32), y1, Math.max(2, bw * 0.64), Math.max(1, y2 - y1));
  }
  // 몬테카를로 범위
  if (res && fut) {
    const base = res.mc.cur, bx = X(view - 2);
    const P = (q) => [[bx, Y(base)], ...res.mc.band.slice(0, fut).map((b, hh) => [X(view + hh), Y(b[q])])];
    const area = (a, b, col) => { const A = P(a), B = P(b); g.beginPath(); A.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y))); B.reverse().forEach(([x, y]) => g.lineTo(x, y)); g.closePath(); g.fillStyle = col; g.fill(); };
    area(0, 4, "rgba(167,139,250,.16)"); area(1, 3, "rgba(167,139,250,.28)"); line(g, P(2), "#c4b5fd", 1.4, [4, 3]);
  }
  // 현재가
  const lp = K[K.length - 1].c, ly = Math.max(top, Math.min(top + priceH, Y(lp))); g.strokeStyle = "rgba(255,255,255,.45)"; g.setLineDash([2, 3]); g.beginPath(); g.moveTo(padL, ly); g.lineTo(w - padR, ly); g.stroke(); g.setLineDash([]);
  g.fillStyle = lp >= K[K.length - 1].o ? "#2ee6a6" : "#ff5c7a"; g.fillRect(w - padR + 2, ly - 9, padR - 4, 18); g.fillStyle = "#0b0616"; g.font = FONT(10.5, 700); g.fillText(fmtPx(lp), w - padR + 6, ly);
  // 국면 띠
  const ry = top + priceH + 4;
  if (res) { const KK = 3, filt = res.F.hmm.filt; for (let i = s0; i < Math.min(e, K.length - 1); i++) { const t = i - 1; if (t < 0 || t >= res.m) continue; let b = 0, bv = -1; for (let k = 0; k < KK; k++) if (filt[t * KK + k] > bv) { bv = filt[t * KK + k]; b = k; } g.fillStyle = REG[b].c; g.globalAlpha = 0.35 + 0.6 * bv; g.fillRect(X(i - s0) - bw / 2, ry, bw + 0.5, ribH); } g.globalAlpha = 1; }
  // 거래량
  const vy = ry + ribH + 4; let vmax = 0; for (let i = s0; i < e; i++) vmax = Math.max(vmax, K[i].v);
  for (let i = s0; i < e; i++) { const c = K[i], vh = vmax ? c.v / vmax * volH : 0; g.fillStyle = c.c >= c.o ? "rgba(46,230,166,.45)" : "rgba(255,92,122,.45)"; g.fillRect(X(i - s0) - Math.max(1, bw * 0.32), vy + volH - vh, Math.max(2, bw * 0.64), vh); }
  // 시간축
  g.fillStyle = "#968ab5"; g.font = FONT(10); g.textBaseline = "alphabetic";
  const step = Math.max(1, Math.ceil(view / (w < 600 ? 4 : 7)));
  for (let i = s0; i < e; i++) { const key = ST.tf === "1M" ? i : Math.round(K[i].t / tfMs()); if (key % step) continue; const tx = labelT(K[i].t), tw = g.measureText(tx).width; g.fillText(tx, Math.min(w - padR - tw, Math.max(0, X(i - s0) - tw / 2)), h - 4); }
  $("chartSub").textContent = `${V.live ? "최근" : `${labelT(K[s0].t)} – ${labelT(K[e - 1].t)}`} ${view}봉(${dur(view)}) · 칼만 추세선 · 지수이동평균(EMA) 9/21 · 볼린저 밴드 · 거래량가중평균(VWAP) · 국면 띠 · 앞으로 ${fut || 12}봉 몬테카를로 범위`;
  cv._lay = { s0, e, view, bw, X, Y, padL, padR, top, priceH, w, h }; cv._vp = { ...V, len: K.length, bw, padL }; vpNote(cv);
  $("chartInfo").textContent = res ? `칼만 추세 기울기 ${sgn(res.F.kal.slope[res.m] * 1e4, 2)}bp/봉 · 상대강도(RSI) ${res.D.rsi[res.m].toFixed(0)}` : "";
}
$("cvPrice").addEventListener("mousemove", (e) => {
  const cv = e.currentTarget, L = cv._lay; if (!L) return; const r = cv.getBoundingClientRect(), x = e.clientX - r.left;
  const i = Math.floor((x - L.padL) / L.bw); const C = selC(), K = C.k; const idx = L.s0 + i;
  if (cv._dragging && cv._dragging()) return;
  if (i < 0 || idx >= K.length || idx >= L.e) { hideTip(); return; }
  const c = K[idx], res = C.res; let ex = "";
  if (res && idx < res.D.c.length) ex = `\nEMA9 ${fmtPx(res.D.ema9[idx])}  EMA21 ${fmtPx(res.D.ema21[idx])}\n상대강도(RSI) ${res.D.rsi[idx].toFixed(1)}  칼만 추세 ${fmtPx(Math.exp(res.F.kal.lvl[idx]))}`;
  showTip(e, `${kstDate(c.t)} 한국시간${c.closed ? "" : " (진행 중)"}\n시가 ${fmtPx(c.o)}  고가 ${fmtPx(c.h)}\n저가 ${fmtPx(c.l)}  종가 ${fmtPx(c.c)}\n거래량 ${c.v.toFixed(2)}${ex}`);
});
$("cvPrice").addEventListener("mouseleave", hideTip);
panZoom($("cvPrice"), "price", drawPrice);

/* ---------- 렌더: 몬테카를로 ---------- */
function drawMC() {
  const cv = $("cvMC"), res = selC().res; const { g, w, h } = setupCanvas(cv); if (!res) return;
  const mc = res.mc, H = mc.H, histW = Math.min(150, w * 0.22), padR = 78, padB = 18, top = 8, cw = w - histW - padR - 10, ph = h - padB - top;
  let lo = Infinity, hi = -Infinity; mc.band.forEach((b) => { lo = Math.min(lo, b[0]); hi = Math.max(hi, b[4]); }); mc.sample.forEach((s) => s.forEach((v) => { lo = Math.min(lo, v); hi = Math.max(hi, v); }));
  const pd = (hi - lo) * 0.05; lo -= pd; hi += pd;
  const X = (k) => 8 + k / H * cw, Y = (p) => top + (hi - p) / (hi - lo) * ph;
  g.font = FONT(10); g.textBaseline = "middle";
  for (let q = 0; q <= 4; q++) { const p = lo + (hi - lo) * q / 4, y = Y(p); g.strokeStyle = "#22183a"; g.beginPath(); g.moveTo(8, y); g.lineTo(8 + cw, y); g.stroke(); g.fillStyle = "#968ab5"; g.fillText(fmtPx(p), 8 + cw + histW + 12, y); }
  const pts = (q) => [[X(0), Y(mc.cur)], ...mc.band.map((b, k) => [X(k + 1), Y(b[q])])];
  const area = (a, b, col) => { const A = pts(a), B = pts(b).reverse(); g.beginPath(); A.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y))); B.forEach(([x, y]) => g.lineTo(x, y)); g.closePath(); g.fillStyle = col; g.fill(); };
  mc.sample.forEach((s, i) => line(g, [[X(0), Y(mc.cur)], ...s.map((v, k) => [X(k + 1), Y(v)])], s[H - 1] >= mc.cur ? "rgba(46,230,166,.16)" : "rgba(255,92,122,.16)", 1));
  area(0, 4, "rgba(167,139,250,.14)"); area(1, 3, "rgba(167,139,250,.24)");
  line(g, pts(2), "#ffffff", 1.8); line(g, pts(0), "#a78bfa", 1, [3, 3]); line(g, pts(4), "#a78bfa", 1, [3, 3]);
  g.strokeStyle = "rgba(255,255,255,.35)"; g.setLineDash([2, 3]); g.beginPath(); g.moveTo(X(0), Y(mc.cur)); g.lineTo(8 + cw, Y(mc.cur)); g.stroke(); g.setLineDash([]);
  g.fillStyle = "#968ab5"; g.textBaseline = "alphabetic"; [0, 6, 12, 18, 24].filter((k) => k <= H).forEach((k) => { const tx = k ? `+${dur(k)}` : "지금"; g.fillText(tx, Math.max(0, X(k) - (k ? g.measureText(tx).width / 2 : 0)), h - 4); });
  // 끝 분포
  const hx = 8 + cw + 8, bins = 36, cnt = new Array(bins).fill(0); const T = mc.term;
  for (const v of T) { const p = mc.cur * Math.exp(v / 1e4); const b = Math.floor((hi - p) / (hi - lo) * bins); if (b >= 0 && b < bins) cnt[b]++; }
  const mx = Math.max(...cnt); cnt.forEach((c, b) => { const y0 = top + b / bins * ph, bh = ph / bins - 1, pv = hi - (b + 0.5) / bins * (hi - lo); g.fillStyle = pv >= mc.cur ? "rgba(46,230,166,.55)" : "rgba(255,92,122,.55)"; g.fillRect(hx, y0, c / mx * (histW - 6), bh); });
  g.fillStyle = "#b9add6"; g.font = SANS(10); g.fillText(`${H}봉 뒤 분포`, hx, top + 10);
  $("mcInfo").textContent = `${mc.N.toLocaleString()}경로 × ${H}봉`;
  $("mcStat").innerHTML = `<span>1봉 뒤(${dur(1)}) 상승 확률 <b class="${mc.pUp1 > 0.5 ? "up" : "down"}">${pct(mc.pUp1)}</b></span><span>12봉 뒤(${dur(12)}) <b class="${mc.pUp12 > 0.5 ? "up" : "down"}">${mc.pUp12.toFixed(3)}</b></span><span>${H}봉 뒤(${dur(H)}) <b class="${mc.pUpH > 0.5 ? "up" : "down"}">${mc.pUpH.toFixed(3)}</b></span><span>${H}봉 뒤 90% 범위 <b>${fmtPx(mc.band[H - 1][0])} – ${fmtPx(mc.band[H - 1][4])}</b></span><span>최대 손실 추정(VaR 95%) <b class="down">${(mc.var95 / 100).toFixed(2)}%</b></span><span>최악 5% 평균 손실(CVaR) <b class="down">${(mc.es95 / 100).toFixed(2)}%</b></span>`;
}

/* ---------- 렌더: GARCH ---------- */
function drawGarch() {
  const cv = $("cvGarch"), res = selC().res; const { g, w, h } = setupCanvas(cv); if (!res) return;
  const n = Math.min(288, res.m), s0 = res.m - n, F = res.F.gar, r = res.D.r, fc = res.gfc, tot = n + fc.length;
  let mx = 0; for (let i = s0; i <= res.m; i++) mx = Math.max(mx, F.sig[i] * 1.15, Math.abs(r[i] || 0) * 0.8); fc.forEach((v) => (mx = Math.max(mx, v * 1.15)));
  const padR = 40, top = 6, bh = h - 22, X = (i) => 4 + i / tot * (w - padR - 8), Y = (v) => top + (1 - v / mx) * bh;
  g.font = FONT(10); g.textBaseline = "middle";
  for (let q = 0; q <= 3; q++) { const v = mx * q / 3; g.strokeStyle = "#22183a"; g.beginPath(); g.moveTo(4, Y(v)); g.lineTo(w - padR, Y(v)); g.stroke(); g.fillStyle = "#968ab5"; g.fillText(v.toFixed(0), w - padR + 4, Y(v)); }
  for (let i = s0; i < res.m; i++) { const x = X(i - s0); g.fillStyle = "rgba(196,181,253,.18)"; g.fillRect(x, Y(Math.min(mx, Math.abs(r[i]))), Math.max(1, (w - padR) / tot - 0.5), bh + top - Y(Math.min(mx, Math.abs(r[i])))); }
  line(g, Array.from({ length: n + 1 }, (_, j) => [X(j), Y(F.sig[s0 + j])]), "#fbbf24", 1.5);
  line(g, [[X(n), Y(F.sig[res.m])], ...fc.map((v, k) => [X(n + k + 1), Y(v)])], "#fbbf24", 1.5, [4, 3]);
  g.fillStyle = "#968ab5"; g.textBaseline = "alphabetic"; g.fillText(`단위 bp(0.01%) · 최근 ${n}봉(${dur(n)}) + 앞으로 ${fc.length}봉 예측`, 6, h - 4);
  const P = res.P.gar; $("gaInfo").textContent = `충격 반응 α ${P.alpha.toFixed(3)} · 지속성 β ${P.beta.toFixed(3)}`;
  const half = Math.log(0.5) / Math.log(P.alpha + P.beta);
  $("gaStat").innerHTML = `<span>다음 봉 변동성 <b>${res.sigNext.toFixed(1)}bp</b></span><span>연 변동성 <b>${annual(res.sigNext).toFixed(0)}%</b></span><span>장기 평균 <b>${Math.sqrt(P.uncond).toFixed(1)}bp</b></span><span>충격 반감기 <b>${isFinite(half) ? half.toFixed(0) + "봉" : "—"}</b></span>`;
}

/* ---------- 렌더: HMM ---------- */
function drawHmm() {
  const cv = $("cvHmm"), res = selC().res; const { g, w, h } = setupCanvas(cv); if (!res) return;
  const n = Math.min(288, res.m), s0 = res.m - n, f = res.F.hmm.filt, K = 3, bh = h - 20, X = (i) => i / (n - 1) * (w - 4) + 2;
  for (let k = K - 1; k >= 0; k--) {
    g.beginPath(); g.moveTo(X(0), bh);
    for (let j = 0; j < n; j++) { const t = s0 + j; let c = 0; for (let q = 0; q <= k; q++) c += f[t * K + q]; g.lineTo(X(j), bh - c * (bh - 4)); }
    g.lineTo(X(n - 1), bh); g.closePath(); g.fillStyle = REG[k].c; g.globalAlpha = 0.55; g.fill(); g.globalAlpha = 1;
  }
  const c = res.D.c.slice(s0 + 1, res.m + 1); const lo = Math.min(...c), hi = Math.max(...c);
  line(g, c.map((v, j) => [X(j), 4 + (hi - v) / (hi - lo || 1) * (bh - 8)]), "#ffffff", 1.2);
  g.fillStyle = "#968ab5"; g.font = SANS(10); g.fillText(`최근 ${n}봉(${dur(n)}) 국면 확률 · 흰 선 = 가격`, 4, h - 4);
  const P = res.P.hmm, now = res.regimeNow, nx = res.regimePred; const cur = now.indexOf(Math.max(...now));
  $("hmInfo").innerHTML = `지금 <b style="color:${REG[cur].c}">${REG[cur].n} ${pct(now[cur], 0)}</b>`;
  $("hmTable").innerHTML = `<table style="margin-top:6px"><thead><tr><th>국면</th><th>평균 수익</th><th>변동성</th><th>평균 유지</th><th>다음 봉 확률</th></tr></thead><tbody>${[0, 1, 2].map((k) => `<tr><td class="name"><span style="color:${REG[k].c}">■</span> ${REG[k].n}</td><td class="${P.mu[k] >= 0 ? "up" : "down"}">${sgn(P.mu[k], 2)}bp</td><td>${Math.sqrt(P.va[k]).toFixed(1)}bp</td><td>${(1 / Math.max(1e-3, 1 - P.A[k][k])).toFixed(0)}봉</td><td>${pct(nx[k], 0)}</td></tr>`).join("")}</tbody></table>`;
}

/* ---------- 군집 그래프 ---------- */
const IND = [{ k: "kal", n: "칼만" }, { k: "ema", n: "이동평균" }, { k: "rsi", n: "RSI 강도" }, { k: "boll", n: "볼린저" }, { k: "vol", n: "거래량" }, { k: "hmm", n: "국면(HMM)" }, { k: "bayes", n: "베이즈" }, { k: "garch", n: "변동성(GARCH)" }];
const PER_IND = { trend: ["kal", "ema"], meanrev: ["rsi", "boll"], volume: ["vol"], regime: ["hmm"], quant: ["bayes", "hmm"], herd: [], contra: [], risk: ["garch"] };
function buildGraph(res) {
  const S = res.swarm.S, x = res.swarm.run.x, N = S.N, R = Q.rng(77 + N);
  const byInfl = Array.from({ length: N }, (_, i) => i).sort((a, b) => S.infl[b] - S.infl[a]);
  const pick = new Set(byInfl.slice(0, 24)); const want = Math.min(150, N); let guard = 0; while (pick.size < want && guard++ < 10000) pick.add(Math.floor(R() * N));
  const nodes = [], idxOf = new Map(), edges = [];
  nodes.push({ type: "coin", label: base(ST.sel), x: 0.5, y: 0.5, r: 13, fixed: true });
  IND.forEach((d, i) => { const a = i / IND.length * Math.PI * 2; nodes.push({ type: "ind", key: d.k, label: d.n, x: 0.5 + 0.17 * Math.cos(a), y: 0.5 + 0.17 * Math.sin(a), r: 7 }); edges.push({ a: 0, b: nodes.length - 1, kind: "ind" }); });
  const indIdx = Object.fromEntries(IND.map((d, i) => [d.k, i + 1]));
  for (const id of pick) {
    const P = Q.PERSONAS[S.per[id]]; idxOf.set(id, nodes.length);
    nodes.push({ type: "agent", id, per: P, label: `@${P.tag}_${String(id).padStart(4, "0")}`, belief: x[id], b0: res.swarm.run.x0[id], r: 2.2 + Math.min(5, Math.sqrt(S.infl[id]) * 1.5), x: 0.5 + (R() - 0.5) * 0.9, y: 0.5 + (R() - 0.5) * 0.9 });
  }
  for (const id of pick) { const a = idxOf.get(id), o = id * S.stride; for (let q = 0; q < S.nbc[id]; q++) { const j = S.nb[o + q]; if (idxOf.has(j) && j > id) edges.push({ a, b: idxOf.get(j), kind: "ag" }); } const pi = PER_IND[nodes[a].per.id]; if (pi.length && R() < 0.45) edges.push({ a, b: indIdx[pi[Math.floor(R() * pi.length)]], kind: "ai" }); }
  // 힘 배치 (끝나면 화면 안에 맞게 다시 늘림)
  const n = nodes.length, vx = new Float64Array(n), vy = new Float64Array(n), rep = 0.6 / n / n;
  for (let it = 0; it < 240; it++) {
    const cool = 1 - it / 240;
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) { const dx = nodes[i].x - nodes[j].x, dy = nodes[i].y - nodes[j].y, d2 = dx * dx + dy * dy + 1e-4; const f = rep / d2; vx[i] += dx * f; vy[i] += dy * f; vx[j] -= dx * f; vy[j] -= dy * f; }
    for (const e of edges) { const A = nodes[e.a], B = nodes[e.b]; const L = e.kind === "ind" ? 0.16 : e.kind === "ai" ? 0.18 : 0.06; const dx = B.x - A.x, dy = B.y - A.y, d = Math.sqrt(dx * dx + dy * dy) + 1e-6; const f = (d - L) * (e.kind === "ai" ? 0.01 : 0.04); vx[e.a] += dx / d * f; vy[e.a] += dy / d * f; vx[e.b] -= dx / d * f; vy[e.b] -= dy / d * f; }
    for (let i = 0; i < n; i++) { const N0 = nodes[i]; if (N0.fixed) { vx[i] = vy[i] = 0; continue; } vx[i] += (0.5 - N0.x) * 0.02; vy[i] += (0.5 - N0.y) * 0.02; N0.x += Math.max(-0.02, Math.min(0.02, vx[i])) * cool; N0.y += Math.max(-0.02, Math.min(0.02, vy[i])) * cool; vx[i] *= 0.6; vy[i] *= 0.6; }
  }
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (const nd of nodes) { x0 = Math.min(x0, nd.x); x1 = Math.max(x1, nd.x); y0 = Math.min(y0, nd.y); y1 = Math.max(y1, nd.y); }
  const sx = Math.max(Math.abs(x1 - 0.5), Math.abs(0.5 - x0)) || 0.5, sy = Math.max(Math.abs(y1 - 0.5), Math.abs(0.5 - y0)) || 0.5;
  for (const nd of nodes) { nd.x = 0.5 + (nd.x - 0.5) / sx * 0.42; nd.y = 0.47 + (nd.y - 0.5) / sy * 0.38; }
  return { nodes, edges, pulses: [], hover: -1, sym: ST.sel, key: res.at, R: Q.rng(5) };
}
function beliefCol(b, a = 1) { const t = Math.max(-1, Math.min(1, b * 2.2)); return t >= 0 ? `rgba(${Math.round(120 - 74 * t)},${Math.round(110 + 120 * t)},${Math.round(160 + 6 * t)},${a})` : `rgba(${Math.round(120 + 135 * -t)},${Math.round(110 - 18 * -t)},${Math.round(160 - 38 * -t)},${a})`; }
let graphVisible = true, lastFrame = 0;
function drawGraph(ts) {
  requestAnimationFrame(drawGraph);
  if (!graphVisible || ts - lastFrame < 33) return; lastFrame = ts;
  const res = selC().res; if (!res) return;
  if (!ST.graph || ST.graph.key !== res.at || ST.graph.sym !== ST.sel) { ST.graph = buildGraph(res); renderEnt(); }
  const G = ST.graph, cv = $("cvGraph"), { g, w, h } = setupCanvas(cv), P = (nd) => [nd.x * w, nd.y * h];
  const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
  for (const e of G.edges) { const [x1, y1] = P(G.nodes[e.a]), [x2, y2] = P(G.nodes[e.b]); g.strokeStyle = e.kind === "ind" ? "rgba(196,181,253,.35)" : e.kind === "ai" ? "rgba(167,139,250,.09)" : "rgba(140,120,190,.16)"; g.lineWidth = e.kind === "ind" ? 1.2 : 0.7; g.beginPath(); g.moveTo(x1, y1); g.lineTo(x2, y2); g.stroke(); }
  if (!reduce && G.R() < 0.6) { const ag = G.edges.filter((e) => e.kind !== "ind"); if (ag.length) { const e = ag[Math.floor(G.R() * ag.length)]; G.pulses.push({ e, t: 0 }); } }
  G.pulses = G.pulses.filter((p) => p.t <= 1);
  for (const p of G.pulses) { p.t += 0.035; const A = G.nodes[p.e.a], B = G.nodes[p.e.b]; const [x1, y1] = P(A), [x2, y2] = P(B); const x = x1 + (x2 - x1) * p.t, y = y1 + (y2 - y1) * p.t; g.fillStyle = beliefCol(A.belief ?? 0.2, 0.9); g.beginPath(); g.arc(x, y, 1.8, 0, 7); g.fill(); }
  const pulse = reduce ? 0 : Math.sin(ts / 600);
  G.nodes.forEach((nd, i) => {
    const [x, y] = P(nd);
    if (nd.type === "coin") { const gr = g.createRadialGradient(x, y, 2, x, y, 34); gr.addColorStop(0, "rgba(167,139,250,.55)"); gr.addColorStop(1, "rgba(167,139,250,0)"); g.fillStyle = gr; g.beginPath(); g.arc(x, y, 34 + pulse * 3, 0, 7); g.fill(); g.fillStyle = "#c4b5fd"; g.beginPath(); g.arc(x, y, nd.r, 0, 7); g.fill(); g.fillStyle = "#0b0616"; g.font = FONT(10, 700); g.textAlign = "center"; g.textBaseline = "middle"; g.fillText(nd.label, x, y); g.textAlign = "left"; return; }
    if (nd.type === "ind") { g.fillStyle = "#1b1031"; g.strokeStyle = "#c4b5fd"; g.lineWidth = 1.4; g.beginPath(); g.arc(x, y, nd.r, 0, 7); g.fill(); g.stroke(); g.fillStyle = "#e9e2f7"; g.font = SANS(11, 600); g.textBaseline = "middle"; g.fillText(nd.label, x + 10, y); return; }
    const hov = i === G.hover;
    g.fillStyle = beliefCol(nd.belief, 0.95); g.beginPath(); g.arc(x, y, nd.r + (hov ? 2 : 0), 0, 7); g.fill();
    g.strokeStyle = PCOL[nd.per.id]; g.lineWidth = hov ? 2.2 : 1.1; g.stroke();
    if (nd.r > 5.5 || hov) { g.fillStyle = "#cfc5e8"; g.font = FONT(9.5); g.textBaseline = "middle"; g.fillText(nd.label, x + nd.r + 4, y); }
  });
  const run = res.swarm.run, last = run.hist[run.hist.length - 1];
  $("gInfo").textContent = `노드 ${G.nodes.length} (전체 ${res.swarm.S.N.toLocaleString()}명 중 표본) · 연결 ${G.edges.length}`;
}
function renderEnt() {
  $("ent").innerHTML = Q.PERSONAS.map((p) => `<span><i style="background:${PCOL[p.id]}"></i>${p.name}</span>`).join("") + `<span><i style="background:#c4b5fd"></i>지표</span><span><i style="background:linear-gradient(90deg,#ff5c7a,#2ee6a6)"></i>하락↔상승</span>`;
}
$("cvGraph").addEventListener("mousemove", (e) => {
  const G = ST.graph; if (!G) return; const r = e.currentTarget.getBoundingClientRect(), mx = e.clientX - r.left, my = e.clientY - r.top;
  let best = -1, bd = 14 * 14; G.nodes.forEach((nd, i) => { const dx = nd.x * r.width - mx, dy = nd.y * r.height - my, d = dx * dx + dy * dy; if (d < bd) { bd = d; best = i; } });
  G.hover = best; const card = $("nodeCard"); if (best < 0) { card.style.display = "none"; return; }
  const nd = G.nodes[best], res = selC().res; card.style.display = "block";
  if (nd.type === "agent") {
    const S = res.swarm.S; card.innerHTML = `<h4 style="color:${PCOL[nd.per.id]}">${esc(nd.label)}</h4><div class="kvgrid"><div>성향</div><div>${nd.per.name}</div><div>첫 의견</div><div class="mono ${nd.b0 > 0 ? "up" : "down"}">${sgn(nd.b0)}</div><div>마지막 의견</div><div class="mono ${nd.belief > 0 ? "up" : "down"}">${sgn(nd.belief)} (${nd.belief > 0 ? "상승" : "하락"})</div><div>고집</div><div class="mono">${(S.stub[nd.id] * 100).toFixed(0)}%</div><div>영향력</div><div class="mono">${S.infl[nd.id].toFixed(2)}</div><div>이웃 수</div><div class="mono">${S.nbc[nd.id]}</div><div>근거</div><div>${esc(reason(nd.per.id, res, nd.id))}</div></div>`;
  } else if (nd.type === "ind") card.innerHTML = `<h4>${esc(nd.label)}</h4><div style="color:#cfc5e8">${esc(indDesc(nd.key, res))}</div>`;
  else card.innerHTML = `<h4>${esc(nd.label)}/USDT</h4><div class="mono">종합 상승 확률 ${res.pEns.toFixed(3)}</div>`;
});
$("cvGraph").addEventListener("mouseleave", () => { if (ST.graph) ST.graph.hover = -1; $("nodeCard").style.display = "none"; });
function indDesc(k, res) {
  const r = res.swarm.sig.raw;
  return ({ kal: `칼만 추세 기울기 ${sgn(r.slopeZ, 2)}σ · 상승 확률 ${pct(res.live.kalman)}`, ema: `EMA9 ${fmtPx(r.ema9)} / EMA21 ${fmtPx(r.ema21)} → ${r.ema9 > r.ema21 ? "정배열" : "역배열"}`, rsi: `상대강도지수 RSI(14) ${r.rsi.toFixed(1)} (70 이상 과열, 30 이하 침체)`, boll: `볼린저 위치 ${sgn(r.bz, 2)}σ`, vol: `거래량 평소의 ${r.vr.toFixed(2)}배 · ${r.body >= 0 ? "양봉" : "음봉"}`, hmm: `HMM 상승 확률 ${r.hmmP.toFixed(3)}`, bayes: `베이즈 상승 확률 ${r.bayP.toFixed(3)}`, garch: `변동성 장기 평균의 ${r.volz.toFixed(2)}배` })[k] || "";
}
function reason(pid, res, id) {
  const r = res.swarm.sig.raw, reg = res.regimeNow.indexOf(Math.max(...res.regimeNow));
  switch (pid) {
    case "trend": return `칼만 기울기 ${sgn(r.slopeZ, 1)}σ · EMA9 ${r.ema9 > r.ema21 ? ">" : "<"} EMA21`;
    case "meanrev": return `RSI ${r.rsi.toFixed(0)} · 볼린저 ${sgn(r.bz, 2)}σ → ${r.bz > 0 ? "과열이라 되돌림" : "눌림이라 반등"} 기대`;
    case "volume": return `거래량 ${r.vr.toFixed(1)}배 · ${r.body >= 0 ? "양봉" : "음봉"} 따라감`;
    case "regime": return `국면 ${REG[reg].n} ${pct(res.regimeNow[reg], 0)} · HMM 상승 확률 ${r.hmmP.toFixed(3)}`;
    case "quant": return `베이즈 ${r.bayP.toFixed(3)} · HMM ${r.hmmP.toFixed(3)} · 칼만 ${sgn(r.slopeZ, 1)}σ`;
    case "herd": { const S = res.swarm.S, x = res.swarm.run.x; let u = 0; const o = id * S.stride; for (let q = 0; q < S.nbc[id]; q++) if (x[S.nb[o + q]] > 0) u++; return `이웃 ${S.nbc[id]}명 중 ${u}명 상승 → 다수를 따라감`; }
    case "contra": return "이웃 다수와 반대로 감";
    case "risk": return `변동성 ${r.volz.toFixed(2)}배 → 확신을 ${r.volz > 1 ? "낮춤" : "유지"}`;
  }
  return "";
}

/* ---------- 시뮬레이션 패널 ---------- */
function renderSim() {
  const res = selC().res; if (!res) return;
  const run = res.swarm.run, H = run.hist, last = H[H.length - 1], first = H[0];
  $("simRound").textContent = `설득 라운드 ${H.length - 1}/${H.length - 1}`;
  $("simStat").innerHTML = `<span>가상 트레이더 <b>${res.swarm.S.N.toLocaleString()}</b></span><span>상승 <b class="up">${pct(last.bull)}</b></span><span>하락 <b class="down">${pct(1 - last.bull)}</b></span><span>평균 의견 <b>${sgn(last.mean, 3)}</b></span><span>처음 상승 의견 <b>${pct(first.bull)}</b></span><span>군집 상승 확률 <b class="${res.swarm.pSwarm > 0.5 ? "up" : "down"}">${res.swarm.pSwarm.toFixed(3)}</b></span>`;
  // 라운드 차트
  const cv = $("cvRounds"), { g, w, h } = setupCanvas(cv), n = H.length, X = (i) => 30 + i / (n - 1) * (w - 40), Y = (v) => 6 + (1 - v) * (h - 24);
  g.font = FONT(9.5); g.fillStyle = "#968ab5"; g.textBaseline = "middle";
  [0, 0.5, 1].forEach((v) => { g.strokeStyle = v === 0.5 ? "rgba(255,255,255,.25)" : "#22183a"; g.beginPath(); g.moveTo(30, Y(v)); g.lineTo(w - 10, Y(v)); g.stroke(); g.fillText(v * 100 + "%", 0, Y(v)); });
  g.beginPath(); g.moveTo(X(0), Y(0)); H.forEach((s, i) => g.lineTo(X(i), Y(s.bull))); g.lineTo(X(n - 1), Y(0)); g.closePath(); g.fillStyle = "rgba(46,230,166,.12)"; g.fill();
  line(g, H.map((s, i) => [X(i), Y(s.bull)]), "#2ee6a6", 2); line(g, H.map((s, i) => [X(i), Y(1 - s.bull)]), "#ff5c7a", 1.6);
  line(g, H.map((s, i) => [X(i), Y(0.5 + s.mean / 2)]), "#c4b5fd", 1.2, [3, 3]);
  g.textBaseline = "alphabetic"; g.fillText("라운드 →", w - 60, h - 3); g.fillStyle = "#2ee6a6"; g.fillText(`상승 ${pct(last.bull)}`, X(n - 1) - 70, Y(last.bull) - 5);
  // 에이전트 행동 기록
  const S = res.swarm.S, sn = run.snaps, ent = [], R = Q.rng(res.m + 3), used = new Set();
  const handle = (i) => `@${Q.PERSONAS[S.per[i]].tag}_${String(i).padStart(4, "0")}`;
  const push = (rd, i, tag, txt, b) => { used.add(i); ent.push({ rd, i, tag, txt, b }); };
  // 0라운드: 성향별로 가장 확신 큰 에이전트
  Q.PERSONAS.forEach((p, pi) => { let best = -1, bv = -1; for (let i = 0; i < S.N; i++) if (S.per[i] === pi && Math.abs(run.x0[i]) > bv) { bv = Math.abs(run.x0[i]); best = i; } if (best >= 0) push(0, best, "분석", reason(p.id, res, best), run.x0[best]); });
  // 영향력 상위가 퍼뜨림
  const top = Array.from({ length: S.N }, (_, i) => i).sort((a, b) => S.infl[b] - S.infl[a]).slice(0, 3);
  top.forEach((i, q) => push(1 + q, i, "전파", `영향력 상위 ${((q + 1) / S.N * 100).toFixed(2)}% · ${sn[1 + q] && sn[1 + q][i] > 0 ? "상승" : "하락"} 의견을 이웃에게 퍼뜨림`, sn[1 + q] ? sn[1 + q][i] : run.x[i]));
  // 의견 전환
  for (let r = 1; r < sn.length && ent.length < 22; r += Math.max(1, Math.floor(sn.length / 9))) {
    const flips = []; for (let i = 0; i < S.N; i++) if (Math.sign(sn[r][i]) !== Math.sign(sn[r - 1][i]) && !used.has(i)) flips.push(i);
    if (!flips.length) continue; const i = flips[Math.floor(R() * flips.length)]; const o = i * S.stride; let u = 0; for (let q = 0; q < S.nbc[i]; q++) if (sn[r - 1][S.nb[o + q]] > 0) u++;
    push(r, i, "전환", `이웃 ${S.nbc[i]}명 중 ${u}명 상승 의견 → ${sn[r][i] > 0 ? "상승" : "하락"}으로 바꿈 (${flips.length}명이 같은 라운드에 전환)`, sn[r][i]);
  }
  const fin = H.length - 1;
  ent.push({ rd: fin, i: -1, tag: "보고", txt: `합의 상승 ${pct(last.bull)} · 평균 의견 ${sgn(last.mean, 3)} → 군집 상승 확률 ${res.swarm.pSwarm.toFixed(3)}`, b: last.mean });
  ent.sort((a, b) => a.rd - b.rd);
  $("alog").innerHTML = ent.map((e) => {
    const P = e.i >= 0 ? Q.PERSONAS[S.per[e.i]] : null, col = P ? PCOL[P.id] : "#c4b5fd";
    return `<div class="al"><div class="av" style="background:${col}">${P ? esc(P.name[0]) : "R"}</div><div><div class="h">${e.i >= 0 ? esc(handle(e.i)) : "리포트 에이전트"}<small>${P ? esc(P.name) : "합의"} · 라운드 ${e.rd}</small></div><div><span class="tg">${e.tag}</span>${esc(e.txt)}</div></div><div class="b ${e.b > 0 ? "up" : "down"}">${sgn(e.b)}</div></div>`;
  }).join("");
}

/* ---------- 모의 투자 (가상 자금 · 진짜 주문 없음) ----------
   잔고·포지션·대기 주문·설정은 저장돼요(웹: 브라우저 저장소, exe: 파일).
   페이지가 닫혀 있던 동안은 다시 열 때 그 기간의 봉을 받아 손절·익절·강제 청산·지정가 체결을 따라잡아요. */
const FEE = 0.0004; // Maker·Taker 모두 0.04%, 진입·청산 양쪽
const MAJOR = ["BTCUSDT", "ETHUSDT", "SOLUSDT", "XRPUSDT", "BNBUSDT", "DOGEUSDT", "ADAUSDT", "TRXUSDT", "LINKUSDT", "AVAXUSDT", "SUIUSDT", "TONUSDT", "DOTUSDT", "LTCUSDT", "BCHUSDT", "NEARUSDT", "APTUSDT", "ETCUSDT", "HBARUSDT", "XLMUSDT"];
const LEVS = [1, 2, 3, 4, 5, 8, 10, 15, 20, 25, 30, 40, 50, 75, 100, 125];
const paper = () => STORE.get("paper", null);
const paperSave = () => { const P = paper(); if (P) STORE.set("paper", P); };
const pxOf = (s) => livePx(ST.coins[s]);
const uniq = (a) => [...new Set(a)];
function fmtQty(x) { return x >= 1000 ? Math.round(x).toLocaleString("en-US") : x >= 1 ? x.toLocaleString("en-US", { maximumFractionDigits: 3 }) : x.toPrecision(4); }
const plainPx = (p) => !isFinite(p) ? "" : String(p >= 1 ? +p.toFixed(4) : +p.toPrecision(5));
const mTot = (q) => q.margin + (q.add || 0);
const liqOf = (q) => q.entry - q.side * 0.9 * mTot(q) / q.qty;
const effLev = (q, px) => q.qty * (isFinite(px) ? px : q.entry) / mTot(q);
function posVal(q) { const px = pxOf(q.s), ok = isFinite(px); const pnl = ok ? q.side * q.qty * (px - q.entry) : 0; return { px: ok ? px : q.entry, pnl, val: Math.max(0, mTot(q) + pnl) }; }
const reserved = (P) => (P.orders || []).reduce((a, o) => a + (o.reduce ? 0 : o.margin + o.fee), 0);
const walletBal = (P) => P.cash + reserved(P) + P.pos.reduce((a, q) => a + mTot(q), 0);
function equity(P) { return P.cash + reserved(P) + P.pos.reduce((a, q) => a + posVal(q).val, 0); }
function ppMsg(t, bad) { const e = $("ppNote"); e.textContent = t; e.className = bad ? "down" : "dim"; clearTimeout(ppMsg.t); ppMsg.t = setTimeout(() => (e.textContent = ""), 8000); }
const parseAmt = (v) => +String(v).replace(/[^0-9.]/g, "");
function fmtGap(ms) { const m = Math.round(ms / 60000); if (m < 60) return `${Math.max(1, m)}분`; const h = Math.floor(m / 60); if (h < 48) return `${h}시간 ${m % 60}분`; return `${Math.floor(h / 24)}일 ${h % 24}시간`; }

/* AI 설정 기본값 */
const AI_DEF = { on: false, thr: 0.012, valid: true, lev: 3, max: 5, mBy: "pct", mPct: 5, mUsd: 0, noDup: true, fixEff: true, cd: 300, tpMode: "ai", tpPct: 2, slMode: "ai", slPct: 1, guard: true, edge: 0.025, rCap: 0.02 };
const levOf = (A) => Math.max(1, Math.min(125, Math.round(+A.lev) || 1));
const AIV = {}; // 코인별 지금 판단 (화면용, 저장 안 함)
function aiOf(P) {
  if (!P.ai) P.ai = {}; const A = P.ai;
  for (const [k, v] of Object.entries(AI_DEF)) if (A[k] === undefined) A[k] = v;
  if (!A.log) A.log = []; if (!A.cool) A.cool = {};
  if (!Array.isArray(A.coins) || !A.coins.length) A.coins = uniq([...ST.fav, ...MAJOR.slice(0, 10)]).filter((s) => /^[A-Z0-9]{2,20}USDT$/.test(s)).slice(0, 30);
  return A;
}
function aiLog(P, s, txt, kind, t) { const A = aiOf(P); A.log.push({ t: t || Date.now(), s, txt, k: kind || "" }); if (A.log.length > 300) A.log.splice(0, A.log.length - 300); }
const pp = (x, d = 2) => (x * 100).toFixed(d) + "%";
function paperMigrate(P) {
  if (P.auto) { delete P.auto; delete P.autoKey; }
  if (!Array.isArray(P.orders)) P.orders = [];
  if (!P.ui) P.ui = { lev: 3, type: "market" };
  P.pos.forEach((q) => { if (q.add == null) q.add = 0; if (q.autoM == null) q.autoM = false; q.liq = liqOf(q); });
  const A = aiOf(P); delete A.risk;
  if (!P.alive) P.alive = P.eq.length ? P.eq[P.eq.length - 1][0] : P.startedAt;
  P.v = 3; return P;
}
function paperStart(amount, prevAi) {
  const ai = { ...AI_DEF, ...(prevAi || {}), on: false, log: [], cool: {} };
  const P = { v: 3, start: amount, cash: amount, pos: [], orders: [], hist: [], eq: [[Date.now(), amount]], peak: amount, mdd: 0, fees: 0, nid: 1, ai, ui: { lev: 3, type: "market" }, startedAt: Date.now(), alive: Date.now() };
  aiOf(P); STORE.set("paper", P, true); vpReset("eq"); syncAiUi(); syncOrderUi();
  log("모의 투자", `가상 자금 ${fmtUsd(amount, 0)}로 시작했어요 (진짜 돈이 아니에요)`, "결과"); renderPaper();
}
function paperMark(force) {
  const P = paper(); if (!P) return; const t = Date.now(), e = equity(P), L = P.eq[P.eq.length - 1];
  P.peak = Math.max(P.peak, e); P.mdd = Math.max(P.mdd, P.peak > 0 ? 1 - e / P.peak : 0);
  if (force || !L || t - L[0] >= 60000) { P.eq.push([t, e]); if (P.eq.length > 3000) P.eq.splice(0, P.eq.length - 3000); paperSave(); }
}
/** 마지막으로 페이지가 열려 있던 시각 (닫혔다 다시 열면 이 뒤부터 따라잡음) */
function aliveNow() { const P = paper(); if (P && !ST.catching && !P.catchFrom) { P.alive = Date.now(); STORE.set("paper", P); } }

/** 포지션 열기. at = { px, t } 이면 그 가격·시각으로 (지정가 체결·따라잡기용) */
function openPos(s, side, margin, lev, why, auto, ext, at) {
  const P = paper(); if (!P) return; const C = ST.coins[s];
  if (!at && !tradable(s)) { ppMsg(C && C.mode === "fc" ? "Firecrawl 시세가 3분보다 오래됐어요. '최신 시세 받기'를 누르거나 '1분마다 자동'을 켜 주세요" : "실시간 시세를 받는 코인에서만 모의 거래를 할 수 있어요", true); return; }
  const px = at ? at.px : pxOf(s); if (!isFinite(px) || px <= 0) { ppMsg("현재가를 아직 모르겠어요", true); return; }
  lev = Math.max(1, Math.min(125, Math.round(lev) || 1));
  margin = Math.min(margin, P.cash / (1 + lev * FEE));
  if (!(margin >= 1)) { ppMsg("가용 증거금이 부족해요", true); return; }
  const notional = margin * lev, qty = notional / px, fee = notional * FEE, t = at ? at.t : Date.now();
  P.cash -= margin + fee; P.fees += fee;
  const q = { id: P.nid++, s, tf: ST.tf, side, qty, entry: px, margin, add: 0, autoM: false, lev, fee0: fee, at: t, auto: !!auto, why, ...(ext || {}) };
  q.liq = liqOf(q); P.pos.push(q); paperMark(true);
  log("모의 투자", `${auto ? "AI " : ""}${side > 0 ? "매수(롱)" : "매도(숏)"} ${base(s)} ${fmtPx(px)} · 증거금 ${fmtUsd(margin)} × ${lev}배 · ${why || "직접 주문"}`, "결과");
  renderPaper(); renderCoins(); ensureWS(); return q;
}
/** 포지션 일부 또는 전부 정리 (qty = 코인 개수) */
function closeQty(q, qty, why, px, t) {
  const P = paper(); if (!P) return; const i = P.pos.indexOf(q); if (i < 0) return;
  if (!isFinite(px)) { ppMsg("현재가를 몰라 청산할 수 없어요", true); return; }
  t = t || Date.now(); const full = qty >= q.qty * 0.9999; if (full) qty = q.qty;
  const f = qty / q.qty, mPart = mTot(q) * f, fee0 = q.fee0 * f;
  const pnl = q.side * qty * (px - q.entry), fee = qty * px * FEE, back = Math.max(0, mPart + pnl - fee);
  P.cash += back; P.fees += fee;
  const net = back - mPart - fee0;
  P.hist.push({ s: q.s, tf: q.tf, side: q.side, qty, entry: q.entry, exit: px, margin: mPart, lev: q.lev, net, gross: pnl, fee: fee0 + fee, ret: net / mPart, at: q.at, out: t, why: why + (full ? "" : ` (일부 ${pp(f, 0)})`), auto: q.auto, ai: !!q.ai });
  if (full) P.pos.splice(i, 1); else { q.qty -= qty; q.margin *= 1 - f; q.add = (q.add || 0) * (1 - f); q.fee0 -= fee0; q.liq = liqOf(q); }
  if (q.ai) aiLog(P, q.s, `${base(q.s)} ${q.side > 0 ? "롱" : "숏"} ${full ? "청산" : "일부 청산"} ${fmtPx(q.entry)} → ${fmtPx(px)} · 손익 ${fmtUsd(net)} (수수료 ${fmtUsd(fee0 + fee)} 뺀 값) · ${why.replace(/^AI: /, "")}`, net >= 0 ? "win" : "loss", t);
  if (P.hist.length > 2000) P.hist.splice(0, P.hist.length - 2000);
  paperMark(true);
  log("모의 투자", `${full ? "청산" : "일부 청산"} ${base(q.s)} ${q.side > 0 ? "롱" : "숏"} ${fmtPx(q.entry)} → ${fmtPx(px)} · 손익 ${fmtUsd(net)} (${sgn(net / mPart * 100)}%) · ${why}`, net >= 0 ? "결과" : "주의");
  renderPaper(); renderCoins();
}
function closePos(id, why, px, t) { const P = paper(); if (!P) return; const q = P.pos.find((x) => x.id === id); if (q) closeQty(q, q.qty, why, px != null ? px : pxOf(q.s), t); }
/** 한 방향 포지션을 오래된 것부터 qty만큼 줄이기 (리듀스 온리) */
function reduceSide(P, s, side, qty, px, why, t) {
  let left = qty;
  for (const q of P.pos.filter((q) => q.s === s && q.side === side).sort((a, b) => a.at - b.at)) { if (left <= 0) break; const n = Math.min(left, q.qty); closeQty(q, n, why, px, t); left -= n; }
  return qty - left;
}
function setCool(P, s, t) { const A = aiOf(P); A.cool[s] = Math.max(A.cool[s] || 0, t + A.cd * 1000); }
/** 자동 마진: 손실이 증거금의 60%에 닿으면 처음 증거금만큼 더 넣어 청산가를 밀어냄 (처음 증거금의 5배까지) */
function autoMargin(P, q, adv, t) {
  const loss = -q.side * q.qty * (adv - q.entry); if (loss < 0.6 * mTot(q)) return false;
  const room = 5 * q.margin - (q.add || 0), add = Math.min(q.margin, P.cash, room); if (!(add >= 1)) return false;
  q.add = (q.add || 0) + add; P.cash -= add; q.liq = liqOf(q);
  log("모의 투자", `${base(q.s)} 자동 마진 +${fmtUsd(add)} · 새 청산가 ${fmtPx(q.liq)}`, "주의");
  if (q.ai) aiLog(P, q.s, `${base(q.s)} 손실이 커져 자동 마진 ${fmtUsd(add)}를 더 넣었어요 · 새 청산가 ${fmtPx(q.liq)}`, "adj", t);
  return true;
}
function fillOrder(P, o, px, t) {
  const i = P.orders.indexOf(o); if (i < 0) return; P.orders.splice(i, 1);
  if (o.reduce) {
    const n = reduceSide(P, o.s, -o.side, o.qty, px, `리듀스 온리 지정가 ${fmtPx(o.price)} 체결`, t);
    if (!n) log("모의 투자", `${base(o.s)} 리듀스 온리 주문이 닿았지만 줄일 포지션이 없어 취소했어요`, "주의");
    return;
  }
  P.cash += o.margin + o.fee;
  const ext = {}; if (o.slP) ext.sl = px * (1 - o.side * o.slP); if (o.tpP) ext.tp = px * (1 + o.side * o.tpP);
  openPos(o.s, o.side, o.margin, o.lev, `지정가 ${fmtPx(o.price)} 체결`, false, ext, { px, t });
}
const slWhy = (q) => q.be ? `${q.ai ? "AI: " : ""}본전 보호선에 닿아 정리` : `${q.ai ? "AI: " : ""}손절 (진입가 대비 ${pp(Math.abs(q.sl / q.entry - 1))})`;
const tpWhy = (q) => `${q.ai ? "AI: " : ""}익절 (진입가 대비 ${pp(Math.abs(q.tp / q.entry - 1))} 목표 도달)`;
/** 봉 하나(또는 지금 가격 하나)로 지정가·자동 마진·손절·강제 청산·익절·본전 이동을 처리.
   한 봉 안에서 손절과 익절이 둘 다 닿으면 보수적으로 손절로 봐요. */
function evalBar(P, sym, b, cnt) {
  cnt = cnt || {}; const inc = (k) => (cnt[k] = (cnt[k] || 0) + 1);
  for (const o of (P.orders || []).slice()) {
    if (o.s !== sym || b.t1 < o.at) continue;
    if (!(o.side > 0 ? b.l <= o.price : b.h >= o.price)) continue;
    const fpx = b.t0 < o.at ? o.price : o.side > 0 ? Math.min(o.price, b.o) : Math.max(o.price, b.o);
    fillOrder(P, o, fpx, Math.max(b.t0, o.at)); inc("fill");
  }
  const A = aiOf(P);
  for (const q of P.pos.slice()) {
    if (q.s !== sym || b.t1 < q.at || !P.pos.includes(q)) continue;
    const te = Math.max(b.t0, q.at), op = b.t0 < q.at ? q.entry : b.o;
    const adv = q.side > 0 ? b.l : b.h, fav = q.side > 0 ? b.h : b.l;
    if (q.autoM && !(q.ai && A.fixEff) && autoMargin(P, q, adv, te)) inc("add");
    if (q.sl && q.side * (q.sl - q.liq) > 0 && q.side * (adv - q.sl) <= 0) { const f = q.side * (op - q.sl) <= 0 ? op : q.sl; inc(q.be ? "be" : "sl"); closeQty(q, q.qty, slWhy(q), f, te); if (q.ai) setCool(P, sym, te); continue; }
    if (q.side * (adv - q.liq) <= 0) { inc("liq"); closeQty(q, q.qty, "강제 청산 (증거금 90% 손실)", q.liq, te); continue; }
    if (q.tp && q.side * (fav - q.tp) >= 0) { const f = q.side * (op - q.tp) >= 0 ? op : q.tp; inc("tp"); closeQty(q, q.qty, tpWhy(q), f, te); if (q.ai) setCool(P, sym, te); continue; }
    if (q.ai && !q.be && q.risk && q.side * (fav - q.entry) / q.entry >= q.risk * 0.8) { q.sl = q.entry * (1 + q.side * 2.5 * FEE); q.be = true; inc("bemove"); aiLog(P, sym, `${base(sym)} 수익이 손절 폭의 80%를 넘어 손절선을 본전(${fmtPx(q.sl)})으로 올려 이익을 지켜요`, "adj", te); }
  }
  return cnt;
}
function paperTick(sym) {
  if (ST.catching) return; const P = paper(); if (!P) return; const px = pxOf(sym); if (!isFinite(px)) return;
  const n = Date.now(), cnt = evalBar(P, sym, { o: px, h: px, l: px, t0: n, t1: n });
  if (Object.keys(cnt).length) paperSave();
}

/* ---------- 닫혀 있던 동안 따라잡기 ---------- */
const RANGE_IV = [["1m", 6e4], ["15m", 9e5], ["1h", 36e5], ["4h", 144e5], ["1d", 864e5]];
function pickIv(span, maxBars) { for (const r of RANGE_IV) if (span / r[1] <= maxBars) return r; return RANGE_IV[RANGE_IV.length - 1]; }
async function fetchRange(sym, start, end) {
  const span = end - start;
  if (TAURI) { const [iv, ms] = pickIv(span, 16000); const r = await invoke("klines_range", { sym, iv, start: Math.floor(start), end: Math.floor(end) }); return { k: r.k.map((a) => ({ t: a[0], o: a[1], h: a[2], l: a[3], c: a[4] })), src: r.src, ms }; }
  let err = "";
  if (!FC.mcp) {
    const [iv, ms] = pickIv(span, 16000);
    for (const host of ["https://api.binance.com", "https://data-api.binance.vision"]) {
      try {
        const k = []; let from = Math.floor(start / ms) * ms;
        for (let i = 0; i < 20; i++) { const j = await getJSON(`${host}/api/v3/klines?symbol=${sym}&interval=${iv}&startTime=${from}&endTime=${Math.floor(end)}&limit=1000`); if (!Array.isArray(j)) throw new Error("형식 오류"); const a = binParse(j); k.push(...a); if (a.length < 1000) break; from = a[a.length - 1].t + ms; if (from > end) break; }
        return { k, src: host.includes("vision") ? "바이낸스 미러" : "바이낸스", ms };
      } catch (e) { err = e.message || String(e); }
    }
    try {
      const code = { "1m": "1", "15m": "15", "1h": "60", "4h": "240", "1d": "D" }[iv]; const k = []; let to = Math.floor(end);
      for (let i = 0; i < 20; i++) { const j = await getJSON(`https://api.bybit.com/v5/market/kline?category=spot&symbol=${sym}&interval=${code}&start=${Math.floor(start)}&end=${to}&limit=1000`); const a = j.result.list.map((x) => ({ t: +x[0], o: +x[1], h: +x[2], l: +x[3], c: +x[4] })).reverse(); if (!a.length) break; k.unshift(...a); if (a.length < 1000) break; to = a[0].t - 1; if (to < start) break; }
      if (k.length) return { k, src: "바이비트", ms };
    } catch (e) { err = e.message || String(e); }
  }
  if (FC.mcp) { const [iv, ms] = pickIv(span, 1000); const j = await fcRaw(`https://data-api.binance.vision/api/v3/klines?symbol=${sym}&interval=${iv}&startTime=${Math.floor(start / ms) * ms}&limit=1000`); return { k: binParse(j), src: "Firecrawl", ms }; }
  throw new Error(err || "연결 실패");
}
async function paperCatchup() {
  const P = paper(); if (!P || ST.catching) return;
  const from = P.catchFrom || P.alive || (P.eq.length ? P.eq[P.eq.length - 1][0] : P.startedAt), end = Date.now(), gap = end - from;
  if (!(gap > 90000)) { delete P.catchFrom; P.alive = end; paperSave(); return; }
  const syms = uniq([...P.pos.map((q) => q.s), ...(P.orders || []).map((o) => o.s)]);
  if (!syms.length) {
    delete P.catchFrom; P.alive = end;
    if (gap > 600000) P.resume = { at: end, txt: `꺼져 있던 동안 ${fmtGap(gap)} · 열린 포지션과 대기 주문이 없어서 따라잡을 게 없었어요.` };
    paperSave(); renderPaper(); return;
  }
  ST.catching = true; P.catchFrom = from; STORE.set("paper", P, true);
  ST.resumeTmp = `꺼져 있던 동안(${fmtGap(gap)})의 가격을 받아 손절·익절·청산을 따라잡는 중이에요…`; renderPaper();
  const cnt = {}, bad = [], srcs = new Set();
  try {
    if (!TAURI && window.claude && !FC.mcp) for (let i = 0; i < 12 && !FC.mcp; i++) await sleep(500);
    for (const s of syms) {
      const ts = [...P.pos.filter((q) => q.s === s).map((q) => q.at), ...(P.orders || []).filter((o) => o.s === s).map((o) => o.at)];
      const st = Math.max(from, Math.min(...ts)); let r;
      try { r = await fetchRange(s, st, end); } catch (e) { bad.push(base(s)); continue; }
      const k = r.k.filter((c) => isFinite(c.h) && isFinite(c.l) && c.t + r.ms > st).sort((a, b) => a.t - b.t);
      if (!k.length) { bad.push(base(s)); continue; }
      srcs.add(r.src);
      for (const c of k) { evalBar(P, s, { o: c.o, h: c.h, l: c.l, t0: c.t, t1: Math.min(c.t + r.ms - 1, end) }, cnt); if (!P.pos.some((q) => q.s === s) && !P.orders.some((o) => o.s === s)) break; }
    }
  } finally { ST.catching = false; ST.resumeTmp = ""; }
  const parts = [["sl", "손절"], ["be", "본전 정리"], ["tp", "익절"], ["liq", "강제 청산"], ["fill", "지정가 체결"]].filter(([k]) => cnt[k]).map(([k, n]) => `${n} ${cnt[k]}건`);
  if (cnt.add) parts.push(`자동 마진 추가 ${cnt.add}번`); if (cnt.bemove) parts.push(`본전 보호선 이동 ${cnt.bemove}번`);
  let txt = `꺼져 있던 동안 ${fmtGap(gap)} — ${parts.length ? parts.join(" · ") + " 처리" : "가격이 손절·익절·청산선에 닿지 않았어요"} · 포지션 ${P.pos.length}개 계속 보유`;
  if (srcs.size) txt += ` (${[...srcs].join("·")} 기록 기준)`;
  if (bad.length) txt += ` · ${bad.join(", ")}는 가격 기록을 못 받아 아직 확인 못 했어요. 곧 다시 시도해요`;
  txt += ". 닫혀 있던 동안엔 손절·익절·청산·지정가만 따지고, AI 새 진입과 신호 반전 정리는 페이지가 열려 있을 때만 해요.";
  if (bad.length) P.catchFrom = from; else { delete P.catchFrom; P.alive = Date.now(); }
  P.resume = { at: Date.now(), txt };
  aiLog(P, "", txt, "on"); log("모의 투자", txt, parts.length ? "결과" : "정보");
  paperMark(true); STORE.set("paper", P, true); renderPaper(); renderCoins();
}

/* ---------- AI 자동 투자 (가상 자금) ----------
   실행 버튼을 누르면 2초마다 'AI가 고르는 코인'을 살펴 스스로 사고팔아요.
   판단 재료: 종합 상승 확률(모델 가중 평균), 군집(에이전트) 합의 확률, 봉 안 적정 확률, 표본 밖 적중률, 국면, 다음 봉 변동성. */
/** 모의 거래 가능한 시세인지: 실시간, 또는 웹 페이지에서 3분 안에 Firecrawl로 받은 실제 시세 */
function tradable(s) { const C = ST.coins[s]; if (!C) return false; if (C.mode === "live") { const L = C.k[C.k.length - 1]; return !!L && now() - L.t < tfMs() * 2 + 120000; } const f = C.mode === "fc" && FC.cache[s + "|" + ST.tf]; return !!f && now() - f.at < 180000; }
function aiSignal(s, A) {
  const C = ST.coins[s]; if (!C || !C.res) return { d: 0, score: 0, why: C ? "계산을 기다리는 중" : "실행하면 시세를 받아 판단해요", wait: true };
  if (!tradable(s)) return { d: 0, score: 0, why: C.mode === "fc" ? "Firecrawl 시세가 3분보다 오래돼서 쉬어요 ('1분마다 자동'을 켜 두면 계속 사고팔아요)" : FC.mcp ? "이 페이지에선 화면에 고른 코인만 최신 시세를 받아서, 그 코인만 사고팔아요" : "실시간 시세가 아니라서 쉬어요", wait: true };
  const res = C.res, p = res.pRaw != null ? res.pRaw : res.pEns, ps = res.swarm.pSwarm, fv = fair(C), pf = fv ? fv.p : p, E = res.met.ensemble;
  const conf = Math.max(0.5, Math.min(1, 0.5 + 0.5 * (E.hit - 0.49) / 0.06)) * (E.brier > 0.2525 ? 0.7 : 1);
  const agree = Math.sign(p - 0.5) === Math.sign(ps - 0.5);
  let score = (0.55 * (p - 0.5) + 0.25 * (ps - 0.5) + 0.2 * (pf - 0.5)) * conf; if (!agree) score *= 0.6;
  const rn = res.regimeNow, reg = rn.indexOf(Math.max(...rn)), sig = Math.max(1, res.sigNext) / 1e4;
  const thr = A.thr * (reg === 2 ? 1.6 : reg === 0 ? 1.2 : 1);
  let d = Math.abs(score) >= thr ? Math.sign(score) : 0;
  const parts = [`모델 상승 ${pct(p)}`, `군집 상승 ${pct(ps)}${agree ? "" : "(모델과 엇갈림)"}`, `지금 가격 반영 ${pct(pf)}`, `과거 적중 ${pct(E.hit, 0)}`, `시장 ${REG[reg].n}`, `흔들림 ±${(res.sigNext / 100).toFixed(2)}%`];
  let why = parts.join(" · ");
  if (res.signal) { d = res.decision === "up" ? 1 : -1; score = d * Math.max(thr, Math.abs(res.pEns - 0.5)); why = `검증된 ${res.tier === 2 ? "강한 " : ""}신호(과거 ${pct(res.hit.p)} 적중) · ` + why; }
  else if (d && A.valid) { d = 0; why = "검증된 신호가 없어 쉬어요 · " + why; }
  else if (!d) why = `50%와 차이가 작아요(기준 ${(thr * 100).toFixed(1)}%p) · ` + why;
  else why = "검증 안 된 모델 신호예요(과거 동전 던지기 수준) · " + why;
  return { d, score, thr, reg, sig, p, ps, pf, agree, conf, why, res, C };
}
/** 한 번 들어갈 증거금 (설정값: USDT 금액 또는 지갑 잔고의 %) */
const aiMargin = (P, A) => A.mBy === "usd" ? +A.mUsd || 0 : walletBal(P) * (+A.mPct || 0) / 100;
/** 크기·손절·익절 정하기. 레버리지는 사용자가 정한 값 그대로(AI가 바꾸지 않음). */
function aiPlan(P, A, g) {
  const lev = levOf(A);
  const stop = A.slMode === "pct" ? Math.max(0.0005, (+A.slPct || 1) / 100) : Math.min(0.15, Math.max(0.0025, 1.2 * g.sig));
  const tp = A.tpMode === "pct" ? Math.max(0.0005, (+A.tpPct || 2) / 100) : Math.max(0.0045, 2 * g.sig, stop * 1.6);
  const liqD = 0.9 / lev;
  if (stop > liqD * 0.8) return { skip: `레버리지 ${lev}배는 ${pp(liqD)}만 반대로 가도 강제 청산되는데 손절선(${pp(stop)})이 그보다 멀어 이번엔 쉬어요 (레버리지나 손절 %를 낮추면 들어가요)`, lev, stop, tp };
  let margin = aiMargin(P, A); const cap = P.cash / (1 + lev * FEE), capped = margin > cap; if (capped) margin = Math.max(0, cap);
  return { stop, tp, lev, margin, capped, eq: equity(P), loss: margin * lev * (stop + 2 * FEE) };
}
/* ---------- 가드 규칙 (영상 'GROK trading system'의 매매 규칙을 선물 모의 투자에 맞게 옮김) ----------
   엣지 = 익절선에 손절선보다 먼저 닿을 확률 − 수수료 포함 본전 확률 ≥ 기준(2.5%p), 켈리 > 0,
   크기 = 1/4 켈리(한 번에 잃는 돈 자산의 2% 이하, 증거금 설정이 상한), 호가 차이 ≤ 0.05%, 가격 ±0.1% 안 물량 ≥ 거래 규모.
   하나라도 걸리면 거부(veto). 확률 계산은 Q.gate(웹)·engine::gate(러스트) 같은 식. */
const SPREAD_MAX = 0.0005, BOOK = {};
async function fetchBook(s) {
  const B = BOOK[s] || (BOOK[s] = {}); if (B.busy) return; B.busy = true;
  try {
    const r = TAURI ? await invoke("book", { sym: s }) : Q.bookSum(await getJSON(`https://api.binance.com/api/v3/depth?symbol=${s}&limit=100`, 6000), 0.001);
    if (!r) throw new Error("호가 형식 오류");
    Object.assign(B, r, { at: Date.now(), err: "" });
  } catch (e) { B.err = String((e && e.message) || e); B.at = Date.now(); }
  finally { B.busy = false; }
}
function aiGuard(P, A, g, L) {
  const side = g.d || Math.sign(g.score) || 1;
  // 앞으로의 방향 확률만 쓴다. 봉 안 실시간 확률(g.pf)은 이미 움직인 가격이 섞여 있어 추세로 쓰면 엣지가 부풀어요.
  const pUp = g.res.signal ? (g.res.decision === "up" ? g.res.hit.p : 1 - g.res.hit.p) : g.res.pEns;
  const G = Q.gate(pUp, g.sig * 1e4, side, L.tp, L.stop, FEE), rf = Math.min(A.rCap, Math.max(0, G.kelly) / 4);
  G.side = side; G.rf = rf; G.margin = Math.min(L.margin, rf * equity(P) / (L.lev * (L.stop + 2 * FEE)));
  G.veto = G.edge < A.edge ? `엣지 ${sgn(G.edge * 100, 1)}%p가 기준 ${(A.edge * 100).toFixed(1)}%p보다 작아요 (이길 확률 ${pct(G.q)} · 본전 ${pct(G.q0)})`
    : G.kelly <= 0 ? "켈리 0: 우위가 없어요" : !(G.margin >= 1) ? "1/4 켈리·위험 한도로 줄이니 1 USDT도 안 돼요" : "";
  return G;
}
function bookVeto(s, side, notional) {
  const B = BOOK[s];
  if (!B || !B.at || Date.now() - B.at > 15000) { fetchBook(s); return "호가 확인 중"; }
  if (B.err) return "호가를 못 받았어요: " + B.err;
  if (B.spread > SPREAD_MAX) return `호가 차이 ${pp(B.spread, 3)}가 ${pp(SPREAD_MAX)}보다 커요`;
  const dep = side > 0 ? B.dAsk : B.dBid;
  if (dep < notional) return `물량 부족 (가격 ±0.1% 안 ${fmtUsd(dep, 0)} < 거래 규모 ${fmtUsd(notional, 0)})`;
  return "";
}
function dataList() {
  const P = paper(), s = new Set(watchList());
  if (P) { (P.orders || []).forEach((o) => s.add(o.s)); const A = aiOf(P); if (A.on) A.coins.forEach((c) => s.add(c)); }
  return [...s];
}
function aiList(P) { const A = aiOf(P); return uniq([...A.coins, ...P.pos.filter((q) => q.ai).map((q) => q.s)]); }
function aiStep() {
  const P = paper(); if (!P || ST.catching) return; const A = aiOf(P); const now = Date.now(); let changed = false;
  for (const s of aiList(P)) {
    const g = aiSignal(s, A); AIV[s] = g;
    if (!g.wait) { const L0 = aiPlan(P, A, g); g.G = L0.skip ? null : aiGuard(P, A, g, L0); }
    if (!A.on || g.wait) continue;
    const px = pxOf(s); if (!isFinite(px)) continue;
    // 1) 열린 AI 포지션 관리
    for (const q of P.pos.filter((q) => q.s === s && q.ai)) {
      const mv = q.side * (px - q.entry) / q.entry;
      if (g.d === -q.side) { closeQty(q, q.qty, `AI: 신호가 반대로 바뀜 (점수 ${sgn(g.score * 100)}%p)`, px, now); setCool(P, s, now); changed = true; continue; }
      const held = now - q.at, bar = tfMs(q.tf);
      if (held > 3 * bar && mv < 3 * FEE) { closeQty(q, q.qty, `AI: ${dur(3, q.tf)} 지나도 움직임이 없어 정리`, px, now); setCool(P, s, now); changed = true; }
    }
    // 2) 새로 들어가기
    if (!g.d) continue;
    if (!A.coins.includes(s)) { g.why = "AI 코인 목록에서 빠져서 새로 사지 않아요 · " + g.why; continue; }
    if ((A.cool[s] || 0) > now) { g.why = `재진입 쿨다운 ${Math.ceil((A.cool[s] - now) / 1000)}초 남음 · ` + g.why; continue; }
    if (A.noDup && P.pos.some((q) => q.s === s)) { g.why = "이미 포지션이 있어 중복 진입 안 함 · " + g.why; continue; }
    if (P.pos.filter((q) => q.ai).length >= A.max) { g.why = `최대 포지션 ${A.max}개가 다 차서 기다려요 · ` + g.why; continue; }
    const L = aiPlan(P, A, g); if (L.skip) { g.why = L.skip + " · " + g.why; continue; }
    if (!(L.margin >= 1)) { g.why = "쓸 수 있는 현금이 부족해요 · " + g.why; continue; }
    if (A.guard) {
      const G = aiGuard(P, A, g, L); g.G = G;
      if (G.veto) { g.veto = G.veto; g.why = "가드 거부: " + G.veto + " · " + g.why; continue; }
      const bv = bookVeto(s, g.d, G.margin * L.lev);
      if (bv) { g.veto = bv; g.why = (bv === "호가 확인 중" ? "" : "가드 거부: ") + bv + " · " + g.why; continue; }
      L.margin = G.margin; L.loss = L.margin * L.lev * (L.stop + 2 * FEE);
      g.why = `가드 통과 · 엣지 ${sgn(G.edge * 100, 1)}%p · 1/4 켈리로 자산의 ${pp(G.rf)}까지만 위험 · ` + g.why;
    }
    const sl = px * (1 - g.d * L.stop), tp = px * (1 + g.d * L.tp);
    const why = `AI ${g.d > 0 ? "매수" : "매도"} · 점수 ${sgn(g.score * 100)}%p · 손절 ${pp(L.stop)} · 익절 ${pp(L.tp)}`;
    const q = openPos(s, g.d, L.margin, L.lev, why, true, { ai: true, sl, tp, risk: L.stop, loss: L.loss, autoM: !A.fixEff });
    if (q) { changed = true; setCool(P, s, now); aiLog(P, s, `${base(s)} ${g.d > 0 ? "매수(롱)" : "매도(숏)"} ${fmtPx(px)} · 레버리지 ${L.lev}배(내가 정한 값) · 증거금 ${fmtUsd(L.margin, 0)} → 거래 규모 ${fmtUsd(L.margin * L.lev, 0)} · 손절 ${fmtPx(sl)}(${A.slMode === "pct" ? "수동" : "AI"}) / 익절 ${fmtPx(tp)}(${A.tpMode === "pct" ? "수동" : "AI"}) · 손절 때 손실 약 ${fmtUsd(L.loss, 0)}${L.capped ? " · 현금이 모자라 증거금을 줄였어요" : ""} · 근거: ${g.why}`, g.d > 0 ? "buy" : "sell"); }
  }
  if (changed) paperSave();
  renderAi();
}
const tpDesc = (A) => A.tpMode === "pct" ? `+${A.tpPct}%` : "AI 자동";
const slDesc = (A) => A.slMode === "pct" ? `−${A.slPct}%` : "AI 자동";
const mDesc = (P, A) => A.mBy === "usd" ? `${fmtUsd(+A.mUsd, 0)}` : `잔고의 ${A.mPct}% (${fmtUsd(aiMargin(P, A), 0)})`;
function aiSet(on) {
  const P = paper(); if (!P) return; const A = aiOf(P); if (A.on === on) return;
  A.on = on; A.cool = {};
  if (on) { A.since = Date.now(); aiLog(P, "", `AI 자동 투자 시작 · 코인 ${A.coins.length}개(${A.coins.slice(0, 8).map(base).join(", ")}${A.coins.length > 8 ? " 등" : ""})를 2초마다 살펴요 · 증거금 ${mDesc(P, A)} · 레버리지 ${levOf(A)}배 고정 · 최대 ${A.max}개 · 쿨다운 ${A.cd}초 · 익절 ${tpDesc(A)} · 손절 ${slDesc(A)}`, "on"); log("모의 투자", "AI 자동 투자 실행 (가상 자금)", "결과"); }
  else { aiLog(P, "", "AI 자동 투자 정지 · 열린 포지션은 그대로 두고 손절·익절선만 계속 지켜요", "off"); log("모의 투자", "AI 자동 투자 정지"); }
  paperSave(); if (on) { loadAll(false); aiStep(); } renderPaper();
}

/* ---------- AI 설정 화면 ---------- */
$("aiLev").innerHTML = LEVS.map((l) => `<option value="${l}">${l}x</option>`).join("");
$("oLev").innerHTML = LEVS.map((l) => `<option value="${l}">${l}x${l > 10 ? " (모의 전용)" : ""}</option>`).join("");
function syncAiUi() {
  const P = paper(); if (!P) return; const A = aiOf(P); A.lev = levOf(A); if (!LEVS.includes(A.lev)) $("aiLev").insertAdjacentHTML("beforeend", `<option value="${A.lev}">${A.lev}x</option>`);
  $("aiLev").value = String(A.lev); $("aiNoDup").checked = !!A.noDup; $("aiFixEff").checked = !!A.fixEff; $("aiMax").value = A.max; $("aiCd").value = A.cd;
  document.querySelectorAll('input[name="aiTp"]').forEach((r) => (r.checked = r.value === A.tpMode)); document.querySelectorAll('input[name="aiSl"]').forEach((r) => (r.checked = r.value === A.slMode));
  $("aiTpPct").value = A.tpPct; $("aiSlPct").value = A.slPct; $("aiThr").value = String(A.thr); $("aiValid").checked = !!A.valid; $("aiGuard").checked = !!A.guard; $("aiEdge").value = String(A.edge);
  $("aiMPct").value = A.mPct; aiMarginUi(P, A); renderCoinChips();
}
function aiMarginUi(P, A) {
  const wb = walletBal(P), m = aiMargin(P, A);
  if (document.activeElement !== $("aiMUsd")) $("aiMUsd").value = Math.round(m).toLocaleString("en-US");
  const pc = A.mBy === "usd" ? (wb > 0 ? m / wb * 100 : 0) : +A.mPct; $("aiMPctTxt").textContent = (pc < 1 ? pc.toFixed(2) : pc.toFixed(1)) + "%";
  if (A.mBy === "usd" && document.activeElement !== $("aiMPct")) $("aiMPct").value = Math.min(100, Math.max(0.1, pc));
  const lev = levOf(A), liqD = 0.9 / lev, slTxt = A.slMode === "pct" ? `${A.slPct}%` : "AI 자동(변동성 × 1.2)";
  $("aiTpSlNote").innerHTML = `레버리지 ${lev}배는 <b>${pp(liqD, 1)}</b>만 반대로 가도 강제 청산돼요. 손절 ${slTxt}${A.slMode === "pct" && A.slPct / 100 > liqD * 0.8 ? ' <b class="down">← 청산선보다 멀어서 AI가 들어가지 않아요</b>' : ""}. 한 번 손절 때 잃는 돈 ≈ 증거금 × 레버리지 × 손절 %.`;
}
let aiCfgT = 0;
function aiCfgChanged(what) {
  const P = paper(); if (!P) return; const A = aiOf(P); paperSave(); aiMarginUi(P, A); renderAi();
  clearTimeout(aiCfgT); aiCfgT = setTimeout(() => { aiLog(P, "", `AI 설정 바꿈 (${what}) · 증거금 ${mDesc(P, A)} · 레버리지 ${levOf(A)}배 · 중복 방지 ${A.noDup ? "켬" : "끔"} · 실효 고정 ${A.fixEff ? "켬" : "끔"} · 최대 ${A.max}개 · 쿨다운 ${A.cd}초 · 익절 ${tpDesc(A)} · 손절 ${slDesc(A)} (새 포지션부터)`, "adj"); paperSave(); renderAi(); }, 1200);
}
const AIP = () => { const P = paper(); return P ? aiOf(P) : null; };
$("aiMUsd").addEventListener("change", () => { const A = AIP(); if (!A) return; A.mBy = "usd"; A.mUsd = parseAmt($("aiMUsd").value) || 0; aiCfgChanged("진입 증거금"); });
$("aiMPct").addEventListener("input", () => { const A = AIP(); if (!A) return; A.mBy = "pct"; A.mPct = +(+$("aiMPct").value).toFixed(1); aiCfgChanged("진입 증거금"); });
$("aiLev").addEventListener("change", () => { const A = AIP(); if (!A) return; A.lev = levOf({ lev: $("aiLev").value }); aiCfgChanged("레버리지"); });
$("aiNoDup").addEventListener("change", (e) => { const A = AIP(); if (!A) return; A.noDup = e.target.checked; aiCfgChanged("중복 진입 방지"); });
$("aiFixEff").addEventListener("change", (e) => { const A = AIP(); if (!A) return; A.fixEff = e.target.checked; aiCfgChanged("실효 고정"); renderPaper(); });
const clampCfg = (id, v) => id === "aiMax" ? Math.max(1, Math.min(100, Math.round(v) || 1)) : Math.max(0, Math.min(86400, Math.round(v) || 0));
function setStep(id, v) { const A = AIP(); if (!A) return; v = clampCfg(id, v); $(id).value = v; if (id === "aiMax") A.max = v; else A.cd = v; aiCfgChanged(id === "aiMax" ? "최대 포지션" : "재진입 쿨다운"); }
["aiMax", "aiCd"].forEach((id) => $(id).addEventListener("change", () => setStep(id, parseAmt($(id).value))));
document.querySelectorAll(".step button").forEach((b) => b.addEventListener("click", () => setStep(b.dataset.st, parseAmt($(b.dataset.st).value) + +b.dataset.d)));
document.querySelectorAll('input[name="aiTp"],input[name="aiSl"]').forEach((r) => r.addEventListener("change", () => { const A = AIP(); if (!A) return; if (r.name === "aiTp") A.tpMode = r.value; else A.slMode = r.value; aiCfgChanged(r.name === "aiTp" ? "익절 방식" : "손절 방식"); }));
[["aiTpPct", "tpPct", "tpMode"], ["aiSlPct", "slPct", "slMode"]].forEach(([id, k, mk]) => $(id).addEventListener("change", () => { const A = AIP(); if (!A) return; const v = Math.max(0.05, Math.min(90, parseAmt($(id).value) || 0)); A[k] = +v.toFixed(2); A[mk] = "pct"; $(id).value = A[k]; syncAiUi(); aiCfgChanged(k === "tpPct" ? "익절 %" : "손절 %"); }));
$("aiThr").addEventListener("change", () => { const A = AIP(); if (!A) return; A.thr = +$("aiThr").value; aiCfgChanged("진입 기준"); aiStep(); });
$("aiValid").addEventListener("change", () => { const A = AIP(); if (!A) return; A.valid = $("aiValid").checked; aiCfgChanged("검증 통과 신호만"); aiStep(); });
$("aiGuard").addEventListener("change", () => { const A = AIP(); if (!A) return; A.guard = $("aiGuard").checked; aiCfgChanged("가드 규칙"); aiStep(); });
$("aiEdge").addEventListener("change", () => { const A = AIP(); if (!A) return; A.edge = +$("aiEdge").value; aiCfgChanged("엣지 기준"); aiStep(); });
$("aiRun").addEventListener("click", () => { const P = paper(); if (!P) return; aiSet(!aiOf(P).on); });
function renderCoinChips() {
  const A = AIP(); if (!A) return;
  $("aiCoins").innerHTML = A.coins.map((s) => `<span><b>${esc(base(s))}</b><button data-rm="${esc(s)}" title="빼기">×</button></span>`).join("") || '<span class="dim">코인을 추가해 주세요</span>';
  $("aiCoinN").textContent = `${A.coins.length}/30개`;
}
function setCoins(list, what) { const A = AIP(); if (!A) return; A.coins = uniq(list.filter(validSym)).slice(0, 30); renderCoinChips(); aiCfgChanged(what); if (A.on) loadAll(false); }
$("aiCoins").addEventListener("click", (e) => { const b = e.target.closest("[data-rm]"); const A = AIP(); if (b && A) setCoins(A.coins.filter((s) => s !== b.dataset.rm), "코인 빼기"); });
function addCoin() { const A = AIP(); if (!A) return; let s = $("aiAdd").value.toUpperCase().replace(/[^A-Z0-9]/g, ""); if (!s) return; if (!s.endsWith("USDT")) s += "USDT"; if (!validSym(s)) { ppMsg("코인 이름을 확인해 주세요 (예: PEPE)", true); return; } if (A.coins.length >= 30 && !A.coins.includes(s)) { ppMsg("AI 코인은 30개까지예요", true); return; } $("aiAdd").value = ""; setCoins([...A.coins, s], base(s) + " 추가"); }
$("aiAddBtn").addEventListener("click", addCoin); $("aiAdd").addEventListener("keydown", (e) => { if (e.key === "Enter") addCoin(); });
$("aiMajor").addEventListener("click", () => { const A = AIP(); if (A) setCoins([...A.coins, ...MAJOR], "주요 20개 넣기"); });
$("aiFavs").addEventListener("click", () => { const A = AIP(); if (A) setCoins([...A.coins, ...ST.fav], "즐겨찾기 넣기"); });
function renderAi() {
  const P = paper(); if (!P) return; const A = aiOf(P), on = A.on;
  $("aiBox").classList.toggle("on", on);
  const b = $("aiRun"); b.textContent = on ? "■ AI 자동 투자 정지" : "▶ AI 자동 투자 실행"; b.classList.toggle("stop", on); b.classList.toggle("primary", !on);
  const n = P.pos.filter((q) => q.ai).length, list = aiList(P);
  $("aiState").innerHTML = `<i class="dotp"></i>${on ? `<b class="up">실행 중</b> · ${fmtRem(Date.now() - (A.since || Date.now()))}째 · 코인 ${A.coins.length}개 · AI 포지션 ${n}/${A.max} · 레버리지 ${levOf(A)}배` : "멈춤 · 실행을 누르면 AI가 스스로 사고팔아요"}`;
  $("aiNote").textContent = on ? "2초마다 판단해요. 사고판 이유는 아래 기록에 남아요. 모두 가상 자금이고 진짜 주문은 없어요." : "판단만 미리 보여줘요 (시세가 있는 코인만). 실행해야 실제(가상) 거래를 해요.";
  aiMarginUi(P, A);
  // 점수 사다리: 엣지가 큰 코인부터. 네모 숫자 = 익절선에 먼저 닿을 확률(%)
  const rows = list.slice(0, 40).map((s) => ({ s, g: AIV[s] || aiSignal(s, A) })).sort((a, b) => (b.g.G ? b.g.G.edge : -9) - (a.g.G ? a.g.G.edge : -9));
  $("aiView").innerHTML = rows.map(({ s, g }) => {
    const G = g.G, has = P.pos.find((q) => q.s === s && q.ai), vt = g.veto || (A.guard && g.d && G && G.veto);
    const lab = has ? `<span class="${has.side > 0 ? "up" : "down"}">${has.side > 0 ? "롱 보유" : "숏 보유"}</span>` : g.wait ? '<span class="dim">대기</span>' : !g.d ? '<span class="warn">관망</span>' : vt ? '<span class="down">가드 거부</span>' : g.d > 0 ? '<span class="up">매수 신호</span>' : '<span class="down">매도 신호</span>';
    const cls = !G ? "" : G.edge >= A.edge ? "up" : G.edge > 0 ? "flat" : "down";
    return `<tr><td>${esc(base(s))}</td><td style="font-family:inherit">${lab}</td><td>${G ? `<span class="badge ${cls}" title="${G.side > 0 ? "롱" : "숏"}이면 익절선에 손절선보다 먼저 닿을 확률 · 본전 ${pct(G.q0)}">${Math.round(G.q * 100)}</span>` : "—"}</td><td class="${G ? (G.edge >= 0 ? "up" : "down") : ""}">${G ? sgn(G.edge * 100, 1) + "%p" : "—"}</td><td>${G ? (G.kelly > 0 ? pp(Math.min(A.rCap, G.kelly / 4)) : "0%") : "—"}</td><td class="${g.score > 0 ? "up" : g.score < 0 ? "down" : ""}">${g.wait ? "—" : sgn(g.score * 100) + "%p"}</td><td style="font-family:inherit;white-space:normal;min-width:260px" class="dim">${esc(g.why)}</td></tr>`;
  }).join("") || `<tr><td colspan="7" class="dim" style="text-align:center;font-family:inherit">AI 코인을 추가해 주세요</td></tr>`;
  const L = A.log.slice(-80).reverse();
  const key = L.length ? L[0].t + "|" + A.log.length : "0"; if ($("aiLog")._k !== key) { $("aiLog")._k = key; $("aiLog").innerHTML = L.length ? L.map((x) => `<div><time>${kstDate(x.t)}</time><span class="${x.k === "buy" || x.k === "win" ? "up" : x.k === "sell" || x.k === "loss" ? "down" : x.k === "on" ? "warn" : ""}">${esc(x.txt)}</span></div>`).join("") : '<div class="dim">AI가 사고판 기록과 이유가 여기에 쌓여요</div>'; }
}

/* ---------- 주문 칸 (직접 주문) ---------- */
const OF = { by: "mar", m: 0, sym: "" };
const oLevV = () => Math.max(1, Math.min(125, +$("oLev").value || 1));
const oLimit = () => { const P = paper(); return !!P && P.ui && P.ui.type === "limit"; };
function oPrice() { const v = parseAmt($("oPx").value); return oLimit() && v > 0 ? v : pxOf(ST.sel); }
const oMaxM = (P) => Math.max(0, P.cash / (1 + oLevV() * FEE));
function oCalc(src) {
  const P = paper(); if (!P) return; if (src) OF.by = src;
  const px = oPrice(), lev = oLevV(), by = OF.by; let m;
  if (by === "not") m = parseAmt($("oNot").value) / lev;
  else if (by === "qty") m = parseAmt($("oQty").value) * px / lev;
  else if (by === "pct") m = oMaxM(P) * (+$("oPct").value) / 100;
  else m = parseAmt($("oMar").value);
  if (!isFinite(m) || m < 0) m = 0; OF.m = m;
  const set = (id, v) => { if (document.activeElement !== $(id)) $(id).value = v; };
  if (by !== "mar") set("oMar", +m.toFixed(2));
  if (by !== "not") set("oNot", +(m * lev).toFixed(2));
  if (by !== "qty") set("oQty", isFinite(px) && px > 0 ? String(+(m * lev / px).toPrecision(6)) : "0");
  if (by !== "pct") set("oPct", oMaxM(P) > 0 ? Math.min(100, m / oMaxM(P) * 100) : 0);
  $("oMarL").textContent = $("oMarS").textContent = fmtUsd(m);
}
function syncOrderUi() { const P = paper(); if (!P) return; if (!P.ui) P.ui = { lev: 3, type: "market" }; $("oLev").value = String(P.ui.lev || 3); document.querySelectorAll(".seg button").forEach((b) => b.classList.toggle("on", b.dataset.ot === P.ui.type)); $("oPx").disabled = P.ui.type !== "limit"; }
function renderOrder() {
  const P = paper(); if (!P) return; const px = pxOf(ST.sel), live = tradable(ST.sel), lev = oLevV();
  $("oSym").innerHTML = `${esc(base(ST.sel))}/USDT <b class="mono">${fmtPx(px)}</b>${live ? "" : ' <small class="warn">실시간 아님</small>'}`;
  if (OF.sym !== ST.sel || !oLimit()) { if (document.activeElement !== $("oPx")) $("oPx").value = plainPx(px); OF.sym = ST.sel; }
  $("oAvail").textContent = P.cash.toLocaleString("en-US", { maximumFractionDigits: 2 });
  const mx = oMaxM(P) * lev; $("oMaxL").textContent = $("oMaxS").textContent = fmtUsd(mx, 0);
  ["oBuy", "oSell"].forEach((id) => ($(id).disabled = !live));
  oCalc();
}
document.querySelectorAll(".seg button").forEach((b) => b.addEventListener("click", () => { const P = paper(); if (!P) return; P.ui.type = b.dataset.ot; paperSave(); syncOrderUi(); $("oPx").value = plainPx(pxOf(ST.sel)); oCalc(); }));
$("oLev").addEventListener("change", () => { const P = paper(); if (!P) return; P.ui.lev = oLevV(); paperSave(); renderOrder(); });
[["oNot", "not"], ["oMar", "mar"], ["oQty", "qty"]].forEach(([id, k]) => $(id).addEventListener("input", () => oCalc(k)));
$("oPct").addEventListener("input", () => oCalc("pct"));
$("oPx").addEventListener("input", () => oCalc());
$("oTpsl").addEventListener("change", () => ($("oTpslBox").style.display = $("oTpsl").checked ? "flex" : "none"));
function oSubmit(side) {
  const P = paper(); if (!P) return; const s = ST.sel, lev = oLevV(), lim = oLimit();
  if (!tradable(s)) { ppMsg("실시간 시세를 받는 코인에서만 주문할 수 있어요", true); return; }
  const px = pxOf(s), price = lim ? parseAmt($("oPx").value) : px;
  if (!(price > 0)) { ppMsg("가격을 넣어 주세요", true); return; }
  oCalc();
  const reduce = $("oReduce").checked, tpsl = $("oTpsl").checked;
  const tpP = tpsl ? (parseAmt($("oTp").value) || 0) / 100 : 0, slP = tpsl ? (parseAmt($("oSl").value) || 0) / 100 : 0;
  if (!reduce && slP && slP >= 0.9 / lev) { ppMsg(`손절 ${pp(slP)}는 ${lev}배 강제 청산선(${pp(0.9 / lev, 1)})보다 멀어요. 손절을 줄이거나 레버리지를 낮춰 주세요`, true); return; }
  if (reduce) {
    const opp = P.pos.filter((q) => q.s === s && q.side === -side); if (!opp.length) { ppMsg(`${base(s)}에 줄일 ${side > 0 ? "숏" : "롱"} 포지션이 없어요 (리듀스 온리)`, true); return; }
    let qty = OF.by === "qty" ? parseAmt($("oQty").value) : OF.m * lev / price; qty = Math.min(qty, opp.reduce((a, q) => a + q.qty, 0));
    if (!(qty > 0)) { ppMsg("줄일 수량을 넣어 주세요", true); return; }
    if (lim) { P.orders.push({ id: P.nid++, s, side, price, qty, margin: 0, fee: 0, lev, at: Date.now(), reduce: true }); paperSave(); ppMsg(`리듀스 온리 지정가 주문을 걸었어요 · ${fmtPx(price)}`); log("모의 투자", `${base(s)} 리듀스 온리 지정가 ${side > 0 ? "매수" : "매도"} ${fmtQty(qty)}개 @ ${fmtPx(price)}`); renderPaper(); return; }
    reduceSide(P, s, -side, qty, px, "리듀스 온리 (시장가)", Date.now()); return;
  }
  const m = OF.m; if (!(m >= 1)) { ppMsg("증거금을 1 USDT 이상 넣어 주세요", true); return; }
  if (lim && (side > 0 ? price >= px : price <= px)) { ppMsg(`지정가 ${fmtPx(price)}가 현재가보다 유리해서 바로 현재가 ${fmtPx(px)}에 체결했어요`); }
  else if (lim) {
    const mm = Math.min(m, P.cash / (1 + lev * FEE)); if (!(mm >= 1)) { ppMsg("가용 증거금이 부족해요", true); return; }
    const fee = mm * lev * FEE; P.cash -= mm + fee;
    P.orders.push({ id: P.nid++, s, side, price, margin: mm, lev, qty: mm * lev / price, fee, at: Date.now(), tpP, slP, reduce: false }); paperMark(true);
    log("모의 투자", `${base(s)} 지정가 ${side > 0 ? "매수(롱)" : "매도(숏)"} ${fmtPx(price)} · 증거금 ${fmtUsd(mm)} × ${lev}배`, "결과");
    ppMsg(`지정가 주문을 걸었어요 · 가격이 ${fmtPx(price)}에 닿으면 체결돼요 (대기주문 탭)`); renderPaper(); return;
  }
  const ext = {}; if (slP) ext.sl = px * (1 - side * slP); if (tpP) ext.tp = px * (1 + side * tpP);
  openPos(s, side, m, lev, lim ? `지정가 ${fmtPx(price)} 즉시 체결` : "직접 주문 (시장가)", false, ext);
}
$("oBuy").addEventListener("click", () => oSubmit(1));
$("oSell").addEventListener("click", () => oSubmit(-1));

/* ---------- 포지션 표 · 탭 · 지갑 ---------- */
$("ppAmt").addEventListener("blur", () => { const v = parseAmt($("ppAmt").value); if (v) $("ppAmt").value = v.toLocaleString("en-US"); });
document.querySelectorAll("#ppSetup .amt").forEach((b) => b.addEventListener("click", () => ($("ppAmt").value = (+b.dataset.v).toLocaleString("en-US"))));
$("ppStart").addEventListener("click", () => {
  const v = parseAmt($("ppAmt").value);
  if (!(v >= 100) || v > 1e12) { $("ppAmt").focus(); log("모의 투자", "시작 금액은 100달러에서 1조 달러 사이로 넣어 주세요", "주의"); $("ppAmt").style.borderColor = "var(--down)"; return; }
  $("ppAmt").style.borderColor = ""; paperStart(v, ST.lastAi);
});
ST.ppTab = "pos"; ST.ppEdit = null;
document.querySelectorAll(".pptabs button").forEach((b) => b.addEventListener("click", () => { ST.ppTab = b.dataset.tab; renderPaper(); }));
$("ppRefresh").addEventListener("click", () => { loadAll(true); ppMsg("시세를 다시 받아요"); });
$("ppResumeX").addEventListener("click", () => { const P = paper(); if (P) { delete P.resume; paperSave(); } renderPaper(); });
function armBtn(b, label, fn) {
  if (!b.dataset.arm) { b.dataset.arm = "1"; b.textContent = "정말요? 한 번 더 누르세요"; b.classList.add("sell"); setTimeout(() => { delete b.dataset.arm; b.textContent = label; b.classList.remove("sell"); }, 4000); return; }
  delete b.dataset.arm; b.textContent = label; b.classList.remove("sell"); fn();
}
$("ppCloseAll").addEventListener("click", (e) => armBtn(e.currentTarget, "전체 시장가 청산", () => {
  const P = paper(); if (!P || !P.pos.length) { ppMsg("열린 포지션이 없어요"); return; } let n = 0;
  for (const q of P.pos.slice()) { const px = pxOf(q.s); if (isFinite(px)) { closeQty(q, q.qty, "전체 시장가 청산", px); n++; } }
  ppMsg(`${n}개 포지션을 시장가로 정리했어요`);
}));
$("ppReset").addEventListener("click", (e) => armBtn(e.currentTarget, "모의자금 리셋", () => {
  const P = paper(); if (P) { $("ppAmt").value = P.start.toLocaleString("en-US"); const A = aiOf(P); ST.lastAi = { lev: A.lev, max: A.max, mBy: A.mBy, mPct: A.mPct, mUsd: A.mUsd, noDup: A.noDup, fixEff: A.fixEff, cd: A.cd, tpMode: A.tpMode, tpPct: A.tpPct, slMode: A.slMode, slPct: A.slPct, thr: A.thr, valid: A.valid, coins: A.coins }; }
  STORE.set("paper", null, true); ST.ppEdit = null; log("모의 투자", "모의 자금을 리셋했어요. 시작 금액을 다시 정해 주세요 (AI 설정은 그대로 이어써요)", "주의"); renderPaper(); renderCoins();
}));
function editPreview() {
  const P = paper(), E = ST.ppEdit; if (!P || !E) return; const q = P.pos.find((x) => x.id === E.id); const h = $("ppEditHint"); if (!q || !h) return;
  const v = parseAmt($("ppEditV").value), px = posVal(q).px;
  if (E.kind === "add") { const t = { ...q, add: (q.add || 0) + Math.min(v || 0, P.cash) }; h.textContent = `넣으면 청산가 ${fmtPx(liqOf(t))} · 실효 ${effLev(t, px).toFixed(2)}배 · 가용 ${fmtUsd(P.cash)}`; }
  else { const M = v > 0 ? q.qty * px / v : NaN, t = { ...q, margin: M, add: 0 }; h.textContent = isFinite(M) ? `마진 ${fmtUsd(mTot(q))} → ${fmtUsd(M)} (${M >= mTot(q) ? "더 넣음" : "빼서 현금으로"}) · 새 청산가 ${fmtPx(liqOf(t))}` : ""; }
}
function applyEdit(q) {
  const P = paper(), E = ST.ppEdit; if (!P || !E) return; const v = parseAmt($("ppEditV").value), px = posVal(q).px;
  if (E.kind === "add") {
    const add = Math.min(v || 0, P.cash); if (!(add >= 1)) { ppMsg("추가할 마진을 넣어 주세요 (가용 증거금 안에서)", true); return; }
    q.add = (q.add || 0) + add; P.cash -= add; q.liq = liqOf(q); log("모의 투자", `${base(q.s)} 마진 추가 +${fmtUsd(add)} · 새 청산가 ${fmtPx(q.liq)}`, "결과");
  } else {
    if (!(v > 0 && v <= 125)) { ppMsg("목표 실효 레버리지는 0보다 크고 125 이하로 넣어 주세요", true); return; }
    let M = q.qty * px / v; const d = M - mTot(q);
    if (d > 0 && d > P.cash) { ppMsg(`가용 증거금이 ${fmtUsd(d)}만큼 필요해요`, true); return; }
    const t = { ...q, margin: M, add: 0 }, nl = liqOf(t), pnl = q.side * q.qty * (px - q.entry);
    if (q.side * (px - nl) <= px * 0.003 || pnl < -0.6 * M) { ppMsg("그 실효 레버리지로는 바로 청산될 만큼 마진이 적어져요. 더 낮은 값을 넣어 주세요", true); return; }
    P.cash -= d; if (d >= 0) q.add = (q.add || 0) + d; else { let take = -d; const a = Math.min(q.add || 0, take); q.add -= a; take -= a; q.margin = Math.max(1, q.margin - take); }
    q.liq = liqOf(q); log("모의 투자", `${base(q.s)} 실효 레버리지 ${v}배로 맞춤 · 마진 ${fmtUsd(mTot(q))} · 새 청산가 ${fmtPx(q.liq)}`, "결과");
  }
  ST.ppEdit = null; paperMark(true); renderPaper();
}
$("ppPos").addEventListener("click", (e) => {
  const b = e.target.closest("button[data-act]"); if (!b) return; const P = paper(); if (!P) return;
  const act = b.dataset.act, q = P.pos.find((x) => x.id === +b.dataset.id);
  if (act === "cancel") { ST.ppEdit = null; renderPaper(); return; }
  if (!q) return;
  if (act === "ok") return applyEdit(q);
  if (act === "close") return closeQty(q, q.qty, "시장가 청산", pxOf(q.s));
  if (act === "rev") { if (!tradable(q.s)) { ppMsg("실시간 시세가 있어야 역방향으로 바꿀 수 있어요", true); return; } const { s, side, margin, lev, sl, tp, autoM } = q, px = pxOf(s); closeQty(q, q.qty, "역방향 전환", px); const ext = { autoM }; if (sl) ext.sl = px * (1 + side * Math.abs(sl / q.entry - 1)); if (tp) ext.tp = px * (1 - side * Math.abs(tp / q.entry - 1)); openPos(s, -side, margin, lev, "역방향 전환", false, ext); return; }
  if (act === "add" || act === "eff") { ST.ppEdit = { id: q.id, kind: act, v: act === "add" ? Math.round(Math.min(q.margin, P.cash)) : q.lev }; renderPaper(); setTimeout(() => { const i = $("ppEditV"); if (i) { i.focus(); i.select(); editPreview(); } }, 0); }
});
$("ppPos").addEventListener("input", (e) => { if (e.target.id === "ppEditV") editPreview(); });
$("ppPos").addEventListener("keydown", (e) => { if (e.target.id === "ppEditV" && e.key === "Enter") { const P = paper(), q = P && P.pos.find((x) => ST.ppEdit && x.id === ST.ppEdit.id); if (q) applyEdit(q); } });
$("ppPos").addEventListener("change", (e) => { const c = e.target.closest("[data-am]"); if (!c) return; const P = paper(), q = P && P.pos.find((x) => x.id === +c.dataset.am); if (!q) return; q.autoM = c.checked; paperSave(); ppMsg(`${base(q.s)} 자동 마진 ${q.autoM ? "켬 · 손실이 증거금의 60%에 닿으면 처음 증거금만큼 더 넣어요 (최대 5번분)" : "끔"}`); });
$("ppOrd").addEventListener("click", (e) => { const b = e.target.closest("[data-cancel]"); if (!b) return; const P = paper(); if (!P) return; const i = P.orders.findIndex((o) => o.id === +b.dataset.cancel); if (i < 0) return; const o = P.orders[i]; P.orders.splice(i, 1); if (!o.reduce) P.cash += o.margin + o.fee; paperMark(true); log("모의 투자", `${base(o.s)} 지정가 주문 취소`, "주의"); renderPaper(); });
function posRow(q, A) {
  const v = posVal(q), tot = mTot(q), eff = effLev(q, v.px), lock = q.ai && A.fixEff;
  return `<tr><td><b>${esc(base(q.s))}</b>_USDT${q.ai ? ' <span class="warn">AI</span>' : ""}</td><td><span class="side ${q.side > 0 ? "L" : "S"}">${q.side > 0 ? "LONG" : "SHORT"}</span></td><td>${q.lev}x<small>실효 ${eff.toFixed(eff < 10 ? 2 : 1)}x</small></td><td>${fmtQty(q.qty)}<small>${fmtUsd(q.qty * v.px, 0)}</small></td><td>${fmtPx(q.entry)}</td><td>${fmtPx(v.px)}</td><td class="down">${fmtPx(q.liq)}</td><td>${fmtUsd(tot)}${q.add ? `<small>추가 +${fmtUsd(q.add, 0)}</small>` : ""}</td><td><label class="tg" title="${lock ? "실효 고정이 켜져 있어 AI 포지션은 자동 마진을 막아요" : "손실이 증거금의 60%에 닿으면 증거금을 자동으로 더 넣어요"}"><input type="checkbox" data-am="${q.id}" ${q.autoM && !lock ? "checked" : ""} ${lock ? "disabled" : ""}><i></i></label></td><td>${q.sl || q.tp ? `<span class="down">${q.sl ? fmtPx(q.sl) : "—"}</span>${q.be ? " (본전)" : ""} / <span class="up">${q.tp ? fmtPx(q.tp) : "—"}</span>` : "—"}</td><td class="${v.pnl >= 0 ? "up" : "down"}">${fmtUsd(v.pnl)}<small>${sgn(v.pnl / tot * 100)}%</small></td><td><div class="acts"><button data-act="close" data-id="${q.id}">시장가 청산</button><button class="rev" data-act="rev" data-id="${q.id}">역방향</button><button data-act="add" data-id="${q.id}">마진 추가</button><button data-act="eff" data-id="${q.id}">실효맞춤</button></div></td></tr>`;
}
function editRow(q) { const E = ST.ppEdit, add = E.kind === "add"; return `<tr class="edit"><td colspan="12">${esc(base(q.s))} ${add ? "추가할 마진" : "목표 실효 레버리지"} <input type="text" id="ppEditV" value="${E.v}" inputmode="decimal"> ${add ? "USDT" : "배"} <button class="primary" data-act="ok" data-id="${q.id}">확인</button> <button data-act="cancel">취소</button> <span class="dim" id="ppEditHint"></span></td></tr>`; }
function renderPaper() {
  const P = paper(), has = !!P;
  $("ppSetup").style.display = has ? "none" : "block"; $("ppMain").style.display = has ? "block" : "none";
  document.querySelectorAll(".pponly").forEach((e) => (e.style.display = has ? "" : "none"));
  if (!P) { $("ppInfo").textContent = ""; return; }
  const A = aiOf(P), e = equity(P), pnl = e - P.start, H = P.hist, wins = H.filter((x) => x.net > 0).length, wb = walletBal(P);
  const upnl = P.pos.reduce((a, q) => a + posVal(q).pnl, 0), dd = P.peak > 0 ? 1 - e / Math.max(P.peak, e) : 0, mdd = Math.max(P.mdd, dd);
  $("ppInfo").textContent = `시작 ${fmtUsd(P.start, 0)} · ${kstDate(P.startedAt)}부터`;
  const R = ST.resumeTmp || (P.resume && P.resume.txt); $("ppResume").style.display = R ? "flex" : "none"; if (R) { $("ppResumeTxt").textContent = R; $("ppResumeX").style.display = ST.resumeTmp ? "none" : ""; }
  $("ppSum").innerHTML = `모의 지갑 ${fmtUsd(wb, 0)} · 미실현 <b class="${upnl >= 0 ? "up" : "down"}">${fmtUsd(upnl, 0)}</b> · 평가 ${fmtUsd(e, 0)} (<b class="${pnl >= 0 ? "up" : "down"}">${fmtUsd(pnl, 0)}</b>)`;
  $("tabPosN").textContent = P.pos.length; $("tabOrdN").textContent = P.orders.length; $("tabHistN").textContent = H.length;
  document.querySelectorAll(".pptabs button").forEach((b) => b.classList.toggle("on", b.dataset.tab === ST.ppTab));
  $("tabPos").style.display = ST.ppTab === "pos" ? "" : "none"; $("tabOrd").style.display = ST.ppTab === "ord" ? "" : "none"; $("tabHist").style.display = ST.ppTab === "hist" ? "" : "none";
  if (ST.ppEdit && !P.pos.some((q) => q.id === ST.ppEdit.id)) ST.ppEdit = null;
  const editing = ST.ppEdit && document.activeElement && document.activeElement.id === "ppEditV";
  if (!editing) {
    const keepV = $("ppEditV") ? $("ppEditV").value : null; if (ST.ppEdit && keepV != null) ST.ppEdit.v = keepV;
    $("ppPos").innerHTML = P.pos.length ? P.pos.map((q) => posRow(q, A) + (ST.ppEdit && ST.ppEdit.id === q.id ? editRow(q) : "")).join("") : `<tr><td colspan="12" class="dim" style="text-align:center;font-family:inherit">열린 포지션이 없어요</td></tr>`;
    if (ST.ppEdit) editPreview();
  }
  $("ppOrd").innerHTML = P.orders.length ? P.orders.map((o) => `<tr><td>${kstDate(o.at)}</td><td><b>${esc(base(o.s))}</b></td><td class="${o.side > 0 ? "up" : "down"}">${o.side > 0 ? "매수/롱" : "매도/숏"}</td><td>${fmtPx(o.price)}</td><td>${fmtPx(pxOf(o.s))}</td><td>${fmtQty(o.qty)}</td><td>${o.reduce ? "—" : fmtUsd(o.margin)}</td><td>${o.reduce ? "—" : o.lev + "x"}</td><td style="font-family:inherit">${o.reduce ? "리듀스 온리" : [o.tpP ? `익절 +${pp(o.tpP)}` : "", o.slP ? `손절 −${pp(o.slP)}` : ""].filter(Boolean).join(" · ") || "—"}</td><td><button data-cancel="${o.id}">취소</button></td></tr>`).join("") : `<tr><td colspan="10" class="dim" style="text-align:center;font-family:inherit">대기 중인 지정가 주문이 없어요</td></tr>`;
  $("ppHistInfo").textContent = H.length ? `${H.length}건 · 합계 ${fmtUsd(H.reduce((a, x) => a + x.net, 0))} (수수료 뺀 값)` : "";
  $("ppHist").innerHTML = H.length ? H.slice(-300).reverse().map((x) => `<tr><td>${kstDate(x.out)}</td><td>${esc(base(x.s))}</td><td class="${x.side > 0 ? "up" : "down"}">${x.side > 0 ? "롱" : "숏"} ${x.lev}배</td><td>${fmtPx(x.entry)} → ${fmtPx(x.exit)}</td><td class="${x.net >= 0 ? "up" : "down"}">${fmtUsd(x.net)}<small>${sgn(x.ret * 100)}% · 수수료 ${fmtUsd(x.fee ?? (x.side * x.qty * (x.exit - x.entry) - x.net))}</small></td><td style="font-family:inherit">${esc(x.why)}${x.ai ? "" : x.auto ? " · 자동" : ""}</td></tr>`).join("") : `<tr><td colspan="6" class="dim" style="text-align:center;font-family:inherit">아직 마감된 거래가 없어요</td></tr>`;
  const rv = reserved(P);
  $("ppWallet").innerHTML = [["미실현 손익", `<b class="${upnl >= 0 ? "up" : "down"}">${fmtUsd(upnl)}</b>`], ["지갑 잔고 (현금 + 증거금)", `<b>${fmtUsd(wb)}</b>`], ["총 평가금액", `<b>${fmtUsd(e)}</b>`], ["가용 증거금", `<b>${fmtUsd(P.cash)}</b>`], ...(rv > 0 ? [["대기 주문에 묶인 돈", `<b>${fmtUsd(rv)}</b>`]] : [])].map(([k, v]) => `<span>${k}</span>${v}`).join("");
  $("ppStats").innerHTML = [
    ["손익 (수수료 뺀 값)", `<b class="${pnl >= 0 ? "up" : "down"}">${fmtUsd(pnl)}</b><small>${sgn(pnl / P.start * 100)}%</small>`],
    ["승률", `<b>${H.length ? pct(wins / H.length) : "—"}</b><small>${wins}승 ${H.length - wins}패</small>`],
    ["최대 낙폭 (MDD)", `<b class="down">${pct(mdd, 2)}</b>`], ["낸 수수료", `<b>${fmtUsd(P.fees)}</b><small>손익에 이미 반영</small>`],
  ].map(([k, v]) => `<div><small>${k}</small>${v}</div>`).join("");
  renderOrder(); renderAi(); drawEq();
}

/* 닫기 직전 '마지막으로 열려 있던 시각'을 남기고, 다시 보이면 그 사이를 따라잡아요 */
addEventListener("pagehide", () => { aliveNow(); STORE.flush(); });
addEventListener("beforeunload", () => { aliveNow(); STORE.flush(); });
document.addEventListener("visibilitychange", () => {
  const P = paper(); if (!P) return;
  if (document.hidden) { aliveNow(); STORE.flush(); return; }
  if (P.catchFrom || Date.now() - (P.alive || 0) > 120000) paperCatchup();
});
function drawEq() {
  const P = paper(), cv = $("cvEq"); if (!P || cv.offsetParent === null) return; const { g, w, h } = setupCanvas(cv);
  const allP = P.eq.concat([[Date.now(), equity(P)]]); if (allP.length < 2) return;
  const V = vpGet("eq", allP.length, allP.length, 4), pts = allP.slice(V.s0, V.e);
  const t0 = pts[0][0], t1 = pts[pts.length - 1][0] || t0 + 1; let lo = Math.min(P.start, ...pts.map((p) => p[1])), hi = Math.max(P.start, ...pts.map((p) => p[1]));
  const pd = (hi - lo) * 0.1 || P.start * 0.01; lo -= pd; hi += pd;
  const padR = 84, X = (t) => 4 + (t - t0) / Math.max(1, t1 - t0) * (w - padR - 8), Y = (v) => 6 + (hi - v) / (hi - lo) * (h - 22);
  cv._vp = { ...V, len: allP.length, bw: (w - padR - 8) / Math.max(1, pts.length - 1), padL: 4 }; vpNote(cv);
  g.font = FONT(10); g.textBaseline = "middle";
  for (let q = 0; q <= 3; q++) { const v = lo + (hi - lo) * q / 3; g.strokeStyle = "#22183a"; g.beginPath(); g.moveTo(4, Y(v)); g.lineTo(w - padR, Y(v)); g.stroke(); g.fillStyle = "#968ab5"; g.fillText(fmtUsd(v, 0), w - padR + 6, Y(v)); }
  g.strokeStyle = "rgba(255,255,255,.3)"; g.setLineDash([3, 3]); g.beginPath(); g.moveTo(4, Y(P.start)); g.lineTo(w - padR, Y(P.start)); g.stroke(); g.setLineDash([]);
  const last = pts[pts.length - 1][1], col = last >= P.start ? "#2ee6a6" : "#ff5c7a";
  g.beginPath(); pts.forEach(([t, v], i) => (i ? g.lineTo(X(t), Y(v)) : g.moveTo(X(t), Y(v)))); g.lineTo(X(t1), Y(lo)); g.lineTo(X(t0), Y(lo)); g.closePath(); g.fillStyle = last >= P.start ? "rgba(46,230,166,.1)" : "rgba(255,92,122,.1)"; g.fill();
  line(g, pts.map(([t, v]) => [X(t), Y(v)]), col, 1.8);
  g.fillStyle = "#968ab5"; g.textBaseline = "alphabetic"; g.font = SANS(10); g.fillText(`자산 곡선 · ${kstDate(t0)} → ${V.live ? "지금" : kstDate(t1)} · 점선 = 시작 금액`, 6, h - 4);
}

/* ---------- 정확도 화면 ---------- */
function accScope() { return $("accScope").value; }
function btAll() { return STORE.get("bt", {}) || {}; }
function btStatsAgg(tf) {
  const B = btAll(), keys = Object.keys(B).filter((k) => k.endsWith("|" + tf) && (accScope() === "all" || k === ST.sel + "|" + tf));
  const pts = keys.flatMap((k) => B[k].pts || []); return pts.length ? scoreOf(pts) : null;
}
function renderAcc() {
  const a = accAll(), sc = accScope(), mine = (e) => sc === "all" || e.s === ST.sel;
  $("accTable").innerHTML = TFS.map((t) => {
    const L = scoreOf(a.filter((e) => e.tf === t.k && mine(e))), B = btStatsAgg(t.k), cur = t.k === ST.tf;
    const c = (v, good) => `class="${good === undefined ? "" : good ? "up" : "down"}"`;
    return `<tr style="${cur ? "background:#1d1236" : ""}"><td class="name">${cur ? "▶ " : ""}${t.bar}</td><td>${L ? L.n : 0}</td><td ${L ? c(0, L.hit > 0.5) : ""}>${L ? pct(L.hit) : "—"}</td><td>${L ? pct(L.err, 2) : "—"}</td><td>${L ? pct(L.in90, 0) : "—"}</td><td ${L ? c(0, L.brier < 0.25) : ""}>${L ? L.brier.toFixed(4) : "—"}</td><td ${B ? c(0, B.hit > 0.5) : ""}>${B ? pct(B.hit) + `<small class="dim"> ${B.n}</small>` : "—"}</td><td>${B ? pct(B.err, 2) : "—"}</td></tr>`;
  }).join("");
  const cur = a.filter((e) => e.tf === ST.tf && mine(e)), S = scoreOf(cur);
  $("trInfo").textContent = S ? `${tfo().bar} 실시간 ${S.n}건 · 방향 적중 ${pct(S.hit)} · 평균 오차 ${pct(S.err, 2)} · 90% 범위 ${pct(S.in90, 0)}` : `${tfo().bar}: 봉이 마감되면 결과가 쌓여요`;
  const rows = a.filter(mine).slice(-60).reverse().map((e) => {
    const done = e.c !== undefined;
    const r = !done ? '<span class="dim">진행 중</span>' : e.r === -1 ? '<span class="dim">보합</span>' : ((e.p > 0.5) === (e.r === 1) ? '<span class="up">맞음</span>' : '<span class="down">틀림</span>') + (e.r ? ' <span class="up">▲</span>' : ' <span class="down">▼</span>');
    const er = done ? (e.med - e.c) / e.c : NaN, m = predMag(e.o, e.med, e.p, e.q25, e.q75);
    return `<tr><td>${labelT(e.t, e.tf)}</td><td>${esc(base(e.s))}</td><td>${TFM[e.tf] ? TFM[e.tf].n : e.tf}</td><td class="${e.p > 0.5 ? "up" : "down"}">${pct(e.p)}<br><small class="dim">차이 ${(Math.abs(e.p - 0.5) * 200).toFixed(1)}%p</small></td><td class="chg ${m.d >= 0 ? "up" : "down"}">${m.mixed ? "◆" : m.d >= 0 ? "▲" : "▼"} ${m.pc}${magTag(m)}<br><small>${m.usd}</small></td><td>${fmtPx(e.med)}</td><td>${done ? fmtPx(e.c) : "—"}</td><td>${done ? sgn(er * 100) + "%" : "—"}</td><td>${r}</td></tr>`;
  }).join("");
  $("trBody").innerHTML = rows || `<tr><td colspan="9" class="dim" style="text-align:center;font-family:inherit">실시간 시세에서 봉이 하나 마감되면 예측과 실제가 여기에 쌓여요</td></tr>`;
  drawAcc();
}
$("accScope").addEventListener("change", renderAcc);
$("accSrc").addEventListener("change", () => { vpReset("acc"); drawAcc(); });
$("accView").addEventListener("change", () => { const u = STORE.get("ui") || {}; STORE.set("ui", { ...u, tf: ST.tf, sel: ST.sel, accView: $("accView").value }, true); drawAcc(); });
$("btnClearTr").addEventListener("click", () => { accSave([]); STORE.set("acc", [], true); renderAcc(); log("정확도", "실시간 예측 기록을 지웠어요"); });
const ACOL = { pred: "#fbbf24", predA: (a) => `rgba(251,191,36,${a})`, real: "#e5e7eb", hit: "#2ee6a6", miss: "#ff5c7a" };
function accLegend(mode) {
  $("accLegend").innerHTML = mode === "line"
    ? `<span><i style="background:${ACOL.real}"></i>실제 종가 (실제 흐름)</span><span><i style="background:${ACOL.pred}"></i>예측 종가 (봉 시작 때 낸 값)</span><span><i style="background:${ACOL.predA(0.25)}"></i>예측 90% 범위</span><span><i style="background:${ACOL.hit}"></i>방향 맞음 <i style="background:${ACOL.miss};margin-left:6px"></i>틀림</span>`
    : `<span><i style="background:#2ee6a6"></i><i style="background:#ff5c7a;margin-left:2px"></i>캔들 = 실제 흐름</span><span><b style="color:${ACOL.pred}">▲▼</b> 예측 방향</span><span><b style="color:${ACOL.pred}">━</b> 예측 종가</span><span><i style="background:${ACOL.predA(0.45)}"></i>예측 90% 범위</span><span>아래 막대: <i style="background:${ACOL.hit}"></i>맞음 <i style="background:${ACOL.miss};margin-left:4px"></i>틀림</span>`;
}
function drawAcc() {
  const cv = $("cvAcc"); const { g, w, h } = setupCanvas(cv);
  const src = $("accSrc").value, mode = $("accView").value; accLegend(mode); let pts;
  if (src === "bt") { const B = btAll()[ST.sel + "|" + ST.tf]; pts = B ? B.pts : []; }
  else pts = accAll().filter((e) => e.s === ST.sel && e.tf === ST.tf && e.c !== undefined);
  if (!pts || !pts.length) {
    cv._vp = null; g.fillStyle = "#968ab5"; g.font = SANS(12); g.textAlign = "center"; g.textBaseline = "middle";
    g.fillText(src === "bt" ? `${base(ST.sel)} ${tfo().bar} 백테스트를 실행하면 예측과 실제가 여기에 겹쳐 보여요` : `${base(ST.sel)} ${tfo().bar}는 아직 결과가 나온 실시간 예측이 없어요`, w / 2, h / 2); g.textAlign = "left";
    $("accInfo").textContent = ""; return;
  }
  const all = pts, V = vpGet("acc", all.length, 150, 8); pts = all.slice(V.s0, V.e);
  const n = pts.length, padR = 70, top = 26, hitH = 10, ph = h - top - 20 - hitH - 6, bw = (w - padR - 6) / n, X = (i) => 4 + (i + 0.5) * bw;
  let lo = Infinity, hi = -Infinity; pts.forEach((e) => { lo = Math.min(lo, e.l ?? e.c, e.q05); hi = Math.max(hi, e.h ?? e.c, e.q95); });
  const pd = (hi - lo) * 0.05; lo -= pd; hi += pd; const Y = (p) => top + (hi - p) / (hi - lo) * ph;
  g.font = FONT(10); g.textBaseline = "middle";
  for (let q = 0; q <= 4; q++) { const p = lo + (hi - lo) * q / 4; g.strokeStyle = "#22183a"; g.lineWidth = 1; g.beginPath(); g.moveTo(4, Y(p)); g.lineTo(w - padR, Y(p)); g.stroke(); g.fillStyle = "#968ab5"; g.fillText(fmtPx(p), w - padR + 6, Y(p)); }
  const hitOf = (e) => (e.r !== 0 && e.r !== 1) ? null : (e.p > 0.5) === (e.r === 1);
  if (mode === "line") {
    // 예측 90% 범위(노랑 띠) → 예측 종가(노랑 점선+점) → 실제 종가(흰 실선)
    g.beginPath(); pts.forEach((e, i) => (i ? g.lineTo(X(i), Y(e.q95)) : g.moveTo(X(i), Y(e.q95)))); for (let i = n - 1; i >= 0; i--) g.lineTo(X(i), Y(pts[i].q05)); g.closePath(); g.fillStyle = ACOL.predA(0.12); g.fill();
    line(g, pts.map((e, i) => [X(i), Y(e.med)]), ACOL.pred, 1.6, [5, 3]);
    line(g, pts.map((e, i) => [X(i), Y(e.c)]), ACOL.real, 2.2);
    const r = Math.max(1.5, Math.min(3.5, bw * 0.22));
    pts.forEach((e, i) => { const hb = hitOf(e); g.fillStyle = ACOL.pred; g.beginPath(); g.arc(X(i), Y(e.med), r, 0, 7); g.fill(); g.fillStyle = hb == null ? "#9ca3af" : hb ? ACOL.hit : ACOL.miss; g.beginPath(); g.arc(X(i), Y(e.c), r + 0.5, 0, 7); g.fill(); });
  } else {
    // 실제 캔들은 봉 칸의 왼쪽, 예측은 오른쪽에 나란히
    const cx = (i) => X(i) - bw * 0.17, px = (i) => X(i) + bw * 0.22, cw = Math.max(2, bw * 0.3);
    pts.forEach((e, i) => {
      const o = e.o, c = e.c, hh = e.h ?? Math.max(o, c), ll = e.l ?? Math.min(o, c), col = c >= o ? "#2ee6a6" : "#ff5c7a", x = cx(i);
      g.strokeStyle = col; g.lineWidth = 1; g.beginPath(); g.moveTo(x, Y(hh)); g.lineTo(x, Y(ll)); g.stroke();
      const y1 = Y(Math.max(o, c)), y2 = Y(Math.min(o, c)); g.fillStyle = col; g.fillRect(x - cw / 2, y1, cw, Math.max(1, y2 - y1));
      const x2 = px(i);
      g.strokeStyle = ACOL.predA(0.45); g.lineWidth = Math.max(1, bw * 0.08); g.beginPath(); g.moveTo(x2, Y(e.q95)); g.lineTo(x2, Y(e.q05)); g.stroke();
      g.strokeStyle = ACOL.predA(0.85); g.lineWidth = Math.max(1.5, bw * 0.16); g.beginPath(); g.moveTo(x2, Y(e.q75)); g.lineTo(x2, Y(e.q25)); g.stroke();
      const ym = Y(e.med), tw = Math.max(3, bw * 0.24); g.strokeStyle = ACOL.pred; g.lineWidth = 2; g.beginPath(); g.moveTo(x2 - tw, ym); g.lineTo(x2 + tw, ym); g.stroke();
      const m = predMag(e.o, e.med, e.p, e.q25, e.q75), up = e.p > 0.5, ay = up ? Y(e.q95) - 3 : Y(e.q05) + 3, as = Math.max(2.5, Math.min(4 + m.lv * 2, bw * (0.18 + m.lv * 0.07)));
      g.fillStyle = ACOL.predA(0.4 + 0.2 * m.lv); g.beginPath(); if (up) { g.moveTo(x2, ay - as * 1.6); g.lineTo(x2 - as, ay); g.lineTo(x2 + as, ay); } else { g.moveTo(x2, ay + as * 1.6); g.lineTo(x2 - as, ay); g.lineTo(x2 + as, ay); } g.closePath(); g.fill();
      if (bw >= 34) { g.font = FONT(9.5); g.textAlign = "center"; g.textBaseline = up ? "bottom" : "top"; g.fillStyle = ACOL.pred; g.fillText(m.pc, x2, up ? ay - as * 1.6 - 2 : ay + as * 1.6 + 2); g.textAlign = "left"; }
    });
  }
  // 차트 안 범례
  g.font = SANS(11.5, 600); g.textBaseline = "middle"; const ly = 12;
  const lg = mode === "line" ? [[ACOL.real, "━ 실제 종가"], [ACOL.pred, "┅ 예측 종가"]] : [["#2ee6a6", "▮ 실제 캔들"], [ACOL.pred, "▲▼ 예측 방향(클수록 큼) · ━ 예측가 · │ 범위"]];
  let lx = Math.max(200, w - padR - 8 - lg.reduce((a, [, t]) => a + g.measureText(t).width + 14, 0));
  lg.forEach(([c, t]) => { g.fillStyle = c; g.fillText(t, lx, ly); lx += g.measureText(t).width + 14; });
  // 맞음/틀림 막대
  const hy = top + ph + 4; pts.forEach((e, i) => { const hb = hitOf(e); if (hb == null) return; g.fillStyle = hb ? ACOL.hit : ACOL.miss; g.fillRect(X(i) - Math.max(1, bw * 0.35), hy, Math.max(2, bw * 0.7), hitH); });
  g.fillStyle = "#968ab5"; g.textBaseline = "alphabetic"; g.font = FONT(10);
  const step = Math.max(1, Math.ceil(n / (w < 600 ? 3 : 6)));
  for (let i = 0; i < n; i += step) { const tx = labelT(pts[i].t), tw = g.measureText(tx).width; g.fillText(tx, Math.min(w - padR - tw, Math.max(0, X(i) - tw / 2)), h - 4); }
  cv._acc = { pts, X, bw, n }; cv._vp = { ...V, len: all.length, bw, padL: 4 }; vpNote(cv);
  const S = scoreOf(pts); $("accInfo").textContent = S ? `${V.live ? "" : "지난 구간 · "}${n}봉 · 방향 적중 ${pct(S.hit)} · 평균 오차 ${pct(S.err, 2)} · 90% 범위 ${pct(S.in90, 0)}` : "";
}
$("cvAcc").addEventListener("mousemove", (e) => {
  const L = e.currentTarget._acc; if (!L || e.currentTarget._dragging()) return; const r = e.currentTarget.getBoundingClientRect(); const i = Math.floor((e.clientX - r.left - 4) / L.bw);
  if (i < 0 || i >= L.n) { hideTip(); return; } const p = L.pts[i];
  const real = p.r === 1 ? "올랐음" : p.r === 0 ? "내렸음" : "보합";
  const m = predMag(p.o, p.med, p.p, p.q25, p.q75);
  showTip(e, `${kstDate(p.t)} 한국시간 ${tfo().bar}\n[예측] 봉 시작가 ${fmtPx(p.o)}에서 ${p.p > 0.5 ? "▲ 오른다" : "▼ 내린다"}\n[예측 크기] ${m.txt} · 크기 ${m.name}\n[확률] ${m.gapTxt}\n[예측] 예측가 ${fmtPx(p.med)} · 90% 범위 ${fmtPx(p.q05)} – ${fmtPx(p.q95)}\n[실제] 실제 종가 ${fmtPx(p.c)} · ${real} (${sgn((p.c - p.o) / p.o * 100)}%)\n오차 ${sgn((p.med - p.c) / p.c * 100)}% · ${p.r === -1 ? "보합이라 채점 안 함" : (p.p > 0.5) === (p.r === 1) ? "방향 맞음 ✓" : "방향 틀림 ✗"} · ${p.c >= p.q05 && p.c <= p.q95 ? "90% 범위 안" : "90% 범위 밖"}`);
});
$("cvAcc").addEventListener("mouseleave", hideTip);
panZoom($("cvAcc"), "acc", drawAcc);
panZoom($("cvBt"), "bt", renderBtStored);
panZoom($("cvEq"), "eq", drawEq);

/* ---------- 백테스트 (지난 봉을 그때까지의 데이터만으로 다시 예측) ---------- */
const BT = { running: false, stop: false };
function btStrategy(pts, thr) {
  let eq = 1, peak = 1, mdd = 0, trades = 0, wins = 0; const eqs = [1], bh = [1], o0 = pts[0].o;
  for (const e of pts) {
    const d = e.p > thr ? 1 : e.p < 1 - thr ? -1 : 0;
    if (d) { const r = d * (e.c / e.o - 1) - 2 * FEE; eq *= 1 + r; trades++; if (r > 0) wins++; }
    peak = Math.max(peak, eq); mdd = Math.max(mdd, 1 - eq / peak); eqs.push(eq); bh.push(e.c / o0);
  }
  return { ret: eq - 1, bh: bh[bh.length - 1] - 1, mdd, trades, win: trades ? wins / trades : NaN, eqs, bhs: bh };
}
async function runBacktest() {
  if (BT.running) return; const s = ST.sel, tf = ST.tf, C = ST.coins[s];
  if (!C || !C.k.length) { log("백테스트", "시세를 아직 못 받았어요", "주의"); return; }
  const K = C.k.slice(0, -1), N = Math.min(+$("btN").value, K.length - 80), thr = +$("btThr").value;
  if (N < 10) { log("백테스트", `${base(s)} ${tfo().bar}는 봉이 ${K.length}개뿐이라 백테스트를 할 수 없어요`, "주의"); return; }
  BT.running = true; BT.stop = false; $("btRun").disabled = true; $("btStop").disabled = false;
  const W = 500, opt = { agents: 300, rounds: 12, paths: 1000, horizon: 24, vwapN: vwapN(tf), lite: true };
  const out = new Array(N); let done = 0, next = 0; const t0 = performance.now();
  log("백테스트", `${base(s)} ${tfo().bar} 지난 ${N}봉을 하나씩 다시 예측해요 (${C.mode === "live" || C.mode === "fc" ? "실제 시세" : C.mode === "snapshot" ? "스냅샷" : "가상 데이터"})`);
  const job = async (j) => {
    const i = K.length - N + j, inp = K.slice(Math.max(0, i - W), i);
    const r = await ENG.analyze(inp, { ...opt, seed: (K[i - 1].t / tfMs(tf)) % 1e6 | 0 });
    const b = r.mc.band[0], c = K[i];
    out[j] = { t: c.t, o: c.o, h: c.h, l: c.l, c: c.c, p: +r.pEns.toFixed(4), dec: r.decision, q05: b[0], q25: b[1], med: b[2], q75: b[3], q95: b[4], r: c.c > c.o ? 1 : c.c < c.o ? 0 : -1 };
  };
  const worker = async () => {
    while (!BT.stop && next < N && ST.tf === tf) {
      const j = next++;
      try { await job(j); } catch (e) { out[j] = null; log("백테스트", "한 봉 계산 실패: " + (e.message || e), "주의"); }
      done++; $("btBar").style.width = (done / N * 100).toFixed(1) + "%";
      const el = (performance.now() - t0) / 1000; $("btProg").textContent = `${done}/${N} · ${el.toFixed(0)}초${done < N ? ` · 남은 약 ${Math.ceil(el / done * (N - done))}초` : ""}`;
      if (!TAURI) await sleep(5);
    }
  };
  try { await Promise.all(Array.from({ length: TAURI ? 4 : 1 }, worker)); }
  finally { BT.running = false; $("btRun").disabled = false; $("btStop").disabled = true; }
  const pts = out.filter(Boolean); if (pts.length < 5 || ST.tf !== tf) { log("백테스트", "결과가 너무 적어 저장하지 않았어요", "주의"); return; }
  const S = scoreOf(pts), st = btStrategy(pts, thr);
  const B = btAll(); B[s + "|" + tf] = { at: Date.now(), N: pts.length, thr, mode: C.mode, engine: ST.engine, sec: +((performance.now() - t0) / 1000).toFixed(1), stats: { ...S, ...st, eqs: undefined, bhs: undefined }, pts, eqs: st.eqs, bhs: st.bhs };
  STORE.set("bt", B, true);
  log("백테스트", `${base(s)} ${tfo().bar} ${pts.length}봉 · 방향 적중 ${pct(S.hit)} · 평균 오차 ${pct(S.err, 2)} · 90% 범위 적중 ${pct(S.in90, 0)} · 전략 ${sgn(st.ret * 100)}% vs 단순 보유 ${sgn(st.bh * 100)}% · ${((performance.now() - t0) / 1000).toFixed(1)}초`, "결과");
  renderBtStored(); renderAcc(); $("accSrc").value = "bt"; drawAcc();
}
$("btRun").addEventListener("click", runBacktest);
$("btStop").addEventListener("click", () => { BT.stop = true; log("백테스트", "멈추는 중 (지금까지 결과로 점수를 내요)"); });
function renderBtStored() {
  const B = btAll()[ST.sel + "|" + ST.tf];
  if (!B) { $("btStat").innerHTML = `<span class="dim">${esc(base(ST.sel))} ${tfo().bar} 백테스트 기록이 없어요. 실행하면 지난 봉마다 그 시점 데이터만으로 예측하고 실제와 비교해요.</span>`; $("btBar").style.width = "0"; $("btProg").textContent = ""; drawBt(null); return; }
  const S = B.stats;
  $("btStat").innerHTML = `<span>${B.N}봉 · ${kstDate(B.at)}</span><span>방향 적중 <b class="${S.hit > 0.5 ? "up" : "down"}">${pct(S.hit)}</b></span><span>평균 오차 <b>${pct(S.err, 2)}</b></span><span>90% 범위 적중 <b>${pct(S.in90, 0)}</b></span><span>50% 범위 적중 <b>${pct(S.in50, 0)}</b></span><span>브라이어 <b class="${S.brier < 0.25 ? "up" : "down"}">${S.brier.toFixed(4)}</b></span><span>전략 수익 <b class="${S.ret >= 0 ? "up" : "down"}">${sgn(S.ret * 100)}%</b></span><span>단순 보유 <b class="${S.bh >= 0 ? "up" : "down"}">${sgn(S.bh * 100)}%</b></span><span>거래 ${S.trades}번 · 승률 <b>${pct(S.win)}</b></span><span>최대 낙폭 <b class="down">${pct(S.mdd, 1)}</b></span>${B.mode !== "live" ? `<span class="warn">${B.mode === "demo" ? "가상 데이터" : "스냅샷"} 기준</span>` : ""}`;
  drawBt(B);
}
function drawBt(B) {
  const cv = $("cvBt"); const { g, w, h } = setupCanvas(cv); if (!B || !B.eqs) return;
  const V = vpGet("bt", B.eqs.length, B.eqs.length, 8), a = B.eqs.slice(V.s0, V.e), b = B.bhs.slice(V.s0, V.e), n = a.length; let lo = Math.min(...a, ...b), hi = Math.max(...a, ...b); const pd = (hi - lo) * 0.08 || 0.01; lo -= pd; hi += pd;
  const padR = 60, X = (i) => 4 + i / Math.max(1, n - 1) * (w - padR - 8), Y = (v) => 6 + (hi - v) / (hi - lo) * (h - 22);
  cv._vp = { ...V, len: B.eqs.length, bw: (w - padR - 8) / Math.max(1, n - 1), padL: 4 }; vpNote(cv);
  g.font = FONT(10); g.textBaseline = "middle";
  for (let q = 0; q <= 3; q++) { const v = lo + (hi - lo) * q / 3; g.strokeStyle = "#22183a"; g.beginPath(); g.moveTo(4, Y(v)); g.lineTo(w - padR, Y(v)); g.stroke(); g.fillStyle = "#968ab5"; g.fillText(sgn((v - 1) * 100, 1) + "%", w - padR + 6, Y(v)); }
  g.strokeStyle = "rgba(255,255,255,.3)"; g.setLineDash([3, 3]); g.beginPath(); g.moveTo(4, Y(1)); g.lineTo(w - padR, Y(1)); g.stroke(); g.setLineDash([]);
  line(g, b.map((v, i) => [X(i), Y(v)]), "#94a3b8", 1.2, [4, 3]); line(g, a.map((v, i) => [X(i), Y(v)]), "#c4b5fd", 2);
  g.fillStyle = "#968ab5"; g.textBaseline = "alphabetic"; g.font = SANS(10); g.fillText(`보라 = 예측대로 사고판 결과(기준 ${B.thr}, 수수료 포함) · 회색 점선 = 그냥 들고 있기`, 6, h - 4);
}

/* ---------- 전체 ---------- */
function renderAll() { renderCoins(); renderReport(); drawPrice(); drawMC(); drawGarch(); drawHmm(); renderSim(); renderAcc(); renderPaper(); }
let lastPaperDraw = 0, lastStale = false, lastSeenTick = 0;
function renderLiveAge(t) {
  const C = selC(), at = (C && C.lastAt) || 0;
  $("liveAge").textContent = ST.mode !== "live" || !at ? "—" : `${kst(at, true)} · ${Math.max(0, Math.round((t - at) / 1000))}초 전`;
  if (ST.lastTick !== lastSeenTick) { lastSeenTick = ST.lastTick; const d = $("srcDot"); d.classList.remove("beat"); void d.offsetWidth; d.classList.add("beat"); }
  const st = liveStale(); if (st !== lastStale) { lastStale = st; updateStatus(); if (st) log("실시간", "시세가 15초 넘게 안 와요 · 다시 연결을 기다려요", "주의"); }
}
function tick() {
  const t = Date.now(); $("clock").textContent = kst(t, true) + " 한국시간";
  const C = selC(), f = C.k[C.k.length - 1];
  if (f) { const rem = Math.max(0, nextOpen(f.t) - t); $("cdTxt").textContent = C.mode === "live" ? fmtRem(rem) : "—"; if (C.mode === "live" && rem === 0 && t - (ST._lastNew || 0) > 4000) { ST._lastNew = t; setTimeout(() => loadAll(false), 2500); } }
  if (ST.dirty) { ST.dirty = false; drawPrice(); renderCoins(); }
  renderLiveAge(t);
  if (C.res) renderFair();
  ksTick();
  if (paper() && t - lastPaperDraw > 2000) { lastPaperDraw = t; paperMark(false); aiStep(); renderPaper(); }
  if (paper() && t - (ST._alive || 0) > 10000) { ST._alive = t; aliveNow(); }
}
let rsz; const ro = new ResizeObserver(() => { clearTimeout(rsz); rsz = setTimeout(() => { if (selC().res) renderAll(); drawAcc(); renderBtStored(); drawEq(); }, 120); }); ro.observe(document.body);
const io = new IntersectionObserver((es) => es.forEach((e) => (graphVisible = e.isIntersecting))); io.observe($("cvGraph"));
$("btnRun").addEventListener("click", () => { watchList().forEach((s) => ST.queue.add(s)); ST.graph = null; log("화면", "설정을 바꿔 다시 계산해요"); runQueue(); });
["optAgents", "optRounds", "optPaths"].forEach((id) => $(id).addEventListener("change", () => $("btnRun").click()));
const validSym = (s) => typeof s === "string" && /^[A-Z0-9]{2,20}USDT$/.test(s);
async function init() {
  log("시작", `군집 퀀트 예측기 시작 · 계산 엔진 ${TAURI ? "Rust" : "자바스크립트(웹판)"}`);
  await Promise.all([STORE.load("fav", DEF_FAV.slice()), STORE.load("ui", {}), STORE.load("acc", []), STORE.load("paper", null), STORE.load("bt", {}), STORE.load("view", "easy"), STORE.load("kalshi", [])]);
  setView(STORE.get("view") === "pro" ? "pro" : "easy");
  const fv = STORE.get("fav"); ST.fav = Array.isArray(fv) ? fv.filter(validSym) : DEF_FAV.slice();
  const ui = STORE.get("ui") || {}; if (TFM[ui.tf]) ST.tf = ui.tf; if (validSym(ui.sel)) ST.sel = ui.sel; if (ui.accView === "line" || ui.accView === "arrow") $("accView").value = ui.accView;
  if (!Array.isArray(STORE.get("acc"))) STORE.cache.acc = [];
  if (TAURI) { try { const info = await invoke("app_info"); log("시작", `앱 v${info.version} · 저장 폴더 ${info.dataDir}`); const sc = info.shortcut; if (sc && sc.on) log("바로가기", sc.err ? `만들지 못했어요: ${sc.err}` : "바탕화면·시작 메뉴 바로가기를 지금 실행한 exe로 맞췄어요"); else if (sc && !sc.on) log("바로가기", "꺼져 있어요"); const w = $("scWrap"), cb = $("scOn"); if (w && cb) { w.style.display = "flex"; cb.checked = !sc || sc.on !== false; cb.onchange = async () => { try { const r = await invoke("shortcut_set", { on: cb.checked }); $("scMsg").textContent = r && r.err ? "실패: " + r.err : (cb.checked ? "켰어요" : "껐어요 · 바로가기 지움"); log("바로가기", $("scMsg").textContent); } catch (e) { $("scMsg").textContent = "실패"; } }; } } catch (e) {} }
  if (paper()) { const P0 = paperMigrate(paper()); STORE.set("paper", P0); $("ppAmt").value = P0.start.toLocaleString("en-US"); syncAiUi(); syncOrderUi(); if (P0.ai.on) aiLog(P0, "", "다시 열어서 AI 자동 투자를 이어가요", "on"); log("모의 투자", `저장된 모의 투자를 이어서 보여줘요 (시작 ${fmtUsd(P0.start, 0)} · 포지션 ${P0.pos.length}개 · 대기 주문 ${P0.orders.length}개)`); }
  renderTfBar(); renderCoins(); renderEnt(); renderPaper(); renderAcc(); renderBtStored();
  log("데이터", `${base(ST.sel)} ${tfo().bar} 시세를 받는 중 · 즐겨찾기 ${ST.fav.length}개`);
  loadAll(true); loadTickers();
  if (paper()) paperCatchup();
  setInterval(tick, 1000);
  setInterval(() => { if (ST.mode === "live" && !ST.wsOk) loadAll(false); }, 15000);
  setInterval(() => { if (ST.mode === "live") loadAll(false); }, 120000);
  setInterval(() => { if (ST.tick.length) loadTickers(); }, 600000);
  if (!TAURI && window.claude && typeof window.claude.use === "function") {
    $("fcBtn").addEventListener("click", () => fcRefresh());
    { const a = STORE.get("fcAuto"); FC.auto = a === undefined || a === null ? true : !!a; }
    $("fcAuto").addEventListener("change", (e) => { FC.auto = e.target.checked; STORE.set("fcAuto", FC.auto, true); if (FC.auto) fcRefresh(); else renderFC(); });
    window.claude.use("mcp").then((m) => { if (!m) return; FC.mcp = m; renderFC(); if (paper() && paper().catchFrom) paperCatchup(); log("데이터", "이 페이지는 거래소에 직접 연결할 수 없어서 '최신 시세 받기'(Firecrawl)로 실제 시세를 받아요"); loadAll(false); fcRefresh(); }).catch(() => {});
    setInterval(() => {
      if (!FC.mcp || FC.busy || document.hidden) return;
      const key = (x) => x + "|" + ST.tf, c = FC.cache[key(ST.sel)], tr = FC.tried[key(ST.sel)] || 0;
      // 고른 코인·봉: 처음 한 번은 자동(실패하면 1분 뒤 다시), 자동 켜짐이면 1분마다
      if (!c && now() - tr > 60000) return fcRefresh();
      if (c && FC.auto && now() - c.at > 60000) return fcRefresh();
      // 즐겨찾기 카드: 한 번 받고, 자동 켜짐이면 10분마다
      for (const x of watchList()) { if (x === ST.sel) continue; const cx = FC.cache[key(x)], tx = FC.tried[key(x)] || 0;
        if ((!cx && now() - tx > 120000) || (cx && FC.auto && now() - cx.at > 600000 && now() - tx > 600000)) return fcRefresh(x); }
    }, 3000);
  }
  requestAnimationFrame(drawGraph);
}
window.SQ = ST; ST._fn = { renderAll, renderCoins, renderReport, drawPrice, drawMC, drawGarch, drawHmm, renderSim, renderAcc, renderPaper, runBacktest, selectCoin, setTf, toggleFav, openPos, closePos, paperStart, STORE, onLive, ensureWS, liveList, aiStep, aiSet, aiSignal, aiPlan, vpGet, VP, paperCatchup, paperMigrate, evalBar, fetchRange, closeQty, equity, walletBal, dataList, syncAiUi, oSubmit, aliveNow };
init();
})();
