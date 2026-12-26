/* ===== SWARM QUANT · 계산 엔진 (화면과 무관, 순수 함수) ===== */
const Q = (() => {
  "use strict";
  const SQ2 = Math.SQRT2;
  const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
  function erf(x) {
    const t = 1 / (1 + 0.3275911 * Math.abs(x));
    const y = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x);
    return x >= 0 ? y : -y;
  }
  const Phi = (x) => 0.5 * (1 + erf(x / SQ2));
  function PhiInv(p) {
    p = clamp(p, 1e-9, 1 - 1e-9);
    const a = [-3.969683028665376e+01, 2.209460984245205e+02, -2.759285104469687e+02, 1.383577518672690e+02, -3.066479806614716e+01, 2.506628277459239e+00];
    const b = [-5.447609879822406e+01, 1.615858368580409e+02, -1.556989798598866e+02, 6.680131188771972e+01, -1.328068155288572e+01];
    const c = [-7.784894002430293e-03, -3.223964580411365e-01, -2.400758277161838e+00, -2.549732539343734e+00, 4.374664141464968e+00, 2.938163982698783e+00];
    const d = [7.784695709041462e-03, 3.224671290700398e-01, 2.445134137142996e+00, 3.754408661907416e+00];
    const pl = 0.02425; let q, r;
    if (p < pl) { q = Math.sqrt(-2 * Math.log(p)); return (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1); }
    if (p > 1 - pl) { q = Math.sqrt(-2 * Math.log(1 - p)); return -(((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1); }
    q = p - 0.5; r = q * q;
    return (((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q / (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1);
  }
  const sigmoid = (x) => 1 / (1 + Math.exp(-x));
  const logit = (p) => { p = clamp(p, 1e-6, 1 - 1e-6); return Math.log(p / (1 - p)); };
  function mean(a, s = 0, e = a.length) { let t = 0; for (let i = s; i < e; i++) t += a[i]; return t / Math.max(1, e - s); }
  function variance(a, s = 0, e = a.length) { const m = mean(a, s, e); let t = 0; for (let i = s; i < e; i++) t += (a[i] - m) ** 2; return t / Math.max(1, e - s - 1); }
  function quantile(sorted, q) { if (!sorted.length) return NaN; const p = (sorted.length - 1) * q; const lo = Math.floor(p), hi = Math.ceil(p); return sorted[lo] + (sorted[hi] - sorted[lo]) * (p - lo); }
  function rng(seed) { let s = seed >>> 0; return () => { s = (s + 0x6D2B79F5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
  function gauss(r) { let u = 0; while (u === 0) u = r(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * r()); }
  const normPdf = (x, m, v) => Math.exp(-0.5 * (x - m) * (x - m) / v) / Math.sqrt(2 * Math.PI * v);

  /* ---------- 보조지표 ---------- */
  function ema(a, n) { const o = new Float64Array(a.length); const k = 2 / (n + 1); o[0] = a[0]; for (let i = 1; i < a.length; i++) o[i] = a[i] * k + o[i - 1] * (1 - k); return o; }
  function rsi(c, n = 14) {
    const o = new Float64Array(c.length).fill(50); let g = 0, l = 0;
    for (let i = 1; i < c.length; i++) {
      const d = c[i] - c[i - 1], up = Math.max(d, 0), dn = Math.max(-d, 0);
      if (i <= n) { g += up / n; l += dn / n; } else { g = (g * (n - 1) + up) / n; l = (l * (n - 1) + dn) / n; }
      o[i] = l === 0 ? 100 : 100 - 100 / (1 + g / l);
    }
    return o;
  }
  function atr(h, l, c, n = 14) {
    const o = new Float64Array(c.length); o[0] = h[0] - l[0];
    for (let i = 1; i < c.length; i++) { const tr = Math.max(h[i] - l[i], Math.abs(h[i] - c[i - 1]), Math.abs(l[i] - c[i - 1])); o[i] = i < n ? (o[i - 1] * i + tr) / (i + 1) : (o[i - 1] * (n - 1) + tr) / n; }
    return o;
  }
  function boll(c, n = 20, k = 2) {
    const mid = new Float64Array(c.length), up = new Float64Array(c.length), lo = new Float64Array(c.length), z = new Float64Array(c.length);
    for (let i = 0; i < c.length; i++) {
      const s = Math.max(0, i - n + 1); const m = mean(c, s, i + 1); let v = 0; for (let j = s; j <= i; j++) v += (c[j] - m) ** 2; const sd = Math.sqrt(v / (i + 1 - s)) || 1e-12;
      mid[i] = m; up[i] = m + k * sd; lo[i] = m - k * sd; z[i] = (c[i] - m) / sd;
    }
    return { mid, up, lo, z };
  }
  function vwap(h, l, c, v, n = 288) {
    const o = new Float64Array(c.length); let pv = 0, vv = 0; const tp = c.map((x, i) => (h[i] + l[i] + x) / 3);
    for (let i = 0; i < c.length; i++) { pv += tp[i] * v[i]; vv += v[i]; if (i >= n) { pv -= tp[i - n] * v[i - n]; vv -= v[i - n]; } o[i] = vv > 0 ? pv / vv : c[i]; }
    return o;
  }
  function volRatio(v, n = 20) { const o = new Float64Array(v.length); let s = 0; for (let i = 0; i < v.length; i++) { const m = i ? s / Math.min(i, n) : v[0]; o[i] = m > 0 ? v[i] / m : 1; s += v[i]; if (i >= n) s -= v[i - n]; } return o; }

  /* ---------- 1. 칼만 필터 (국소 선형 추세) ---------- */
  function kalmanRun(y, prm) {
    const n = y.length; let l = y[0], s = 0, P00 = prm.R * 10, P01 = 0, P11 = prm.qs * 100 + 1e-14, ll = 0;
    const lvl = new Float64Array(n), slope = new Float64Array(n), slopeZ = new Float64Array(n), pUpY = new Float64Array(n + 1);
    lvl[0] = l; pUpY[0] = 0.5;
    for (let t = 1; t <= n; t++) {
      const lp = l + s, p00 = P00 + 2 * P01 + P11 + prm.ql, p01 = P01 + P11, p11 = P11 + prm.qs, S = p00 + prm.R;
      pUpY[t] = Phi((lp - y[t - 1]) / Math.sqrt(S));
      if (t === n) break;
      const e = y[t] - lp; if (t > 5) ll += -0.5 * (Math.log(2 * Math.PI * S) + e * e / S);
      const K0 = p00 / S, K1 = p01 / S;
      l = lp + K0 * e; s = s + K1 * e;
      P00 = p00 - K0 * p00; P01 = p01 - K0 * p01; P11 = p11 - K1 * p01;
      lvl[t] = l; slope[t] = s; slopeZ[t] = s / Math.sqrt(Math.max(P11, 1e-20));
    }
    // pUp[i] = 수익률 r[i] (종가 i → i+1)이 오를 확률, 종가 i까지의 정보로 계산
    const pUp = pUpY.subarray(1);
    return { ll, lvl, slope, slopeZ, pUp };
  }
  function kalmanFit(y) {
    const r = []; for (let i = 1; i < y.length; i++) r.push(y[i] - y[i - 1]);
    const v = variance(r); let best = null;
    for (const kl of [0.2, 0.5, 0.8, 0.95]) for (const ks of [1e-4, 1e-3, 5e-3, 2e-2]) {
      const prm = { ql: kl * v, qs: ks * v, R: Math.max((1 - kl) * v * 0.5, v * 0.02) };
      const res = kalmanRun(y, prm); if (!best || res.ll > best.ll) best = { ll: res.ll, prm };
    }
    return best.prm;
  }

  /* ---------- 2. GARCH(1,1) ---------- */
  function garchLL(r, mu, om, al, be, v0) { let s2 = v0, ll = 0; for (let t = 0; t < r.length; t++) { const e = r[t] - mu; ll += -0.5 * (Math.log(s2) + e * e / s2); s2 = om + al * e * e + be * s2; } return ll; }
  function garchFit(r) {
    const v = variance(r), mu = mean(r); let best = { ll: -Infinity };
    for (let al = 0.01; al <= 0.301; al += 0.02) for (let be = 0.5; be <= 0.986; be += 0.015) {
      if (al + be >= 0.998) continue; const om = v * (1 - al - be); const ll = garchLL(r, mu, om, al, be, v);
      if (ll > best.ll) best = { ll, al, be };
    }
    let st = [0.01, 0.0075];
    for (let k = 0; k < 4; k++) {
      for (const da of [-st[0], 0, st[0]]) for (const db of [-st[1], 0, st[1]]) {
        const al = best.al + da, be = best.be + db; if (al < 0.001 || be < 0.05 || al + be >= 0.998) continue;
        const ll = garchLL(r, mu, v * (1 - al - be), al, be, v); if (ll > best.ll) best = { ll, al, be };
      }
      st = [st[0] / 2, st[1] / 2];
    }
    return { omega: v * (1 - best.al - best.be), alpha: best.al, beta: best.be, uncond: v, mu, ll: best.ll, lam: Math.pow(0.5, 1 / 36) };
  }
  function garchRun(r, prm) {
    const m = r.length, sig = new Float64Array(m + 1), mu = new Float64Array(m + 1), pUp = new Float64Array(m + 1), z = new Float64Array(m);
    let s2 = prm.uncond, mm = prm.mu;
    for (let t = 0; t <= m; t++) {
      sig[t] = Math.sqrt(s2); mu[t] = mm * 0.5; pUp[t] = Phi(mu[t] / sig[t]);
      if (t === m) break;
      const e = r[t] - prm.mu; z[t] = (r[t] - mu[t]) / sig[t];
      s2 = prm.omega + prm.alpha * e * e + prm.beta * s2; mm = prm.lam * mm + (1 - prm.lam) * r[t];
    }
    return { sig, mu, pUp, z };
  }
  function garchForecast(prm, s2next, h) { const out = []; const p = prm.alpha + prm.beta; for (let k = 1; k <= h; k++) out.push(Math.sqrt(prm.uncond + Math.pow(p, k - 1) * (s2next - prm.uncond))); return out; }

  /* ---------- 3. 은닉 마르코프 모델 (3국면) ---------- */
  function hmmFit(x, iters = 80) {
    const n = x.length, K = 3; const tv = variance(x);
    const ax = Array.from(x, Math.abs).sort((a, b) => a - b); const q1 = ax[Math.floor(n / 3)], q2 = ax[Math.floor(2 * n / 3)];
    const g = [[], [], []]; for (const v of x) { const a = Math.abs(v); (a <= q1 ? g[0] : a <= q2 ? g[1] : g[2]).push(v * v); }
    let mu = [0, 0, 0], va = g.map((a) => Math.max(a.length ? mean(a) : tv, tv * 0.02));
    let pi = [1 / 3, 1 / 3, 1 / 3], A = [[0.9, 0.05, 0.05], [0.05, 0.9, 0.05], [0.05, 0.05, 0.9]];
    const floor = tv * 0.05;
    const al = new Float64Array(n * K), be = new Float64Array(n * K), B = new Float64Array(n * K), cs = new Float64Array(n);
    let prev = -Infinity, ll = 0, it = 0;
    for (it = 0; it < iters; it++) {
      for (let t = 0; t < n; t++) for (let k = 0; k < K; k++) B[t * K + k] = normPdf(x[t], mu[k], va[k]) + 1e-300;
      let c = 0; for (let k = 0; k < K; k++) { al[k] = pi[k] * B[k]; c += al[k]; } cs[0] = c; for (let k = 0; k < K; k++) al[k] /= c;
      for (let t = 1; t < n; t++) {
        c = 0;
        for (let j = 0; j < K; j++) { let s = 0; for (let i = 0; i < K; i++) s += al[(t - 1) * K + i] * A[i][j]; al[t * K + j] = s * B[t * K + j]; c += al[t * K + j]; }
        cs[t] = c; for (let j = 0; j < K; j++) al[t * K + j] /= c;
      }
      ll = 0; for (let t = 0; t < n; t++) ll += Math.log(cs[t]);
      for (let k = 0; k < K; k++) be[(n - 1) * K + k] = 1;
      for (let t = n - 2; t >= 0; t--) for (let i = 0; i < K; i++) { let s = 0; for (let j = 0; j < K; j++) s += A[i][j] * B[(t + 1) * K + j] * be[(t + 1) * K + j]; be[t * K + i] = s / cs[t + 1]; }
      const gs = [0, 0, 0], gx = [0, 0, 0], gxx = [0, 0, 0], xs = [[0, 0, 0], [0, 0, 0], [0, 0, 0]], gfrom = [0, 0, 0];
      for (let t = 0; t < n; t++) for (let k = 0; k < K; k++) { const gm = al[t * K + k] * be[t * K + k]; gs[k] += gm; gx[k] += gm * x[t]; if (t < n - 1) gfrom[k] += gm; }
      for (let t = 0; t < n - 1; t++) for (let i = 0; i < K; i++) for (let j = 0; j < K; j++) xs[i][j] += al[t * K + i] * A[i][j] * B[(t + 1) * K + j] * be[(t + 1) * K + j] / cs[t + 1];
      pi = [0, 1, 2].map((k) => Math.max(al[k] * be[k], 1e-6)); const ps = pi.reduce((a, b) => a + b); pi = pi.map((v) => v / ps);
      for (let i = 0; i < K; i++) { const rs = xs[i].reduce((a, b) => a + b) || 1; A[i] = xs[i].map((v) => Math.max(v / rs, 1e-4)); const s2 = A[i].reduce((a, b) => a + b); A[i] = A[i].map((v) => v / s2); }
      for (let k = 0; k < K; k++) { mu[k] = gx[k] / Math.max(gs[k], 1e-9); }
      for (let t = 0; t < n; t++) for (let k = 0; k < K; k++) { const gm = al[t * K + k] * be[t * K + k]; gxx[k] += gm * (x[t] - mu[k]) ** 2; }
      for (let k = 0; k < K; k++) va[k] = Math.max(gxx[k] / Math.max(gs[k], 1e-9), floor);
      if (it > 3 && Math.abs(ll - prev) < 1e-7 * Math.abs(ll)) break; prev = ll;
    }
    const ord = [0, 1, 2].sort((a, b) => va[a] - va[b]);
    return { K, mu: ord.map((k) => mu[k]), va: ord.map((k) => va[k]), pi: ord.map((k) => pi[k]), A: ord.map((i) => ord.map((j) => A[i][j])), ll, iters: it + 1 };
  }
  function hmmRun(x, prm) {
    const m = x.length, K = prm.K, filt = new Float64Array(m * K), pred = new Float64Array((m + 1) * K), pUp = new Float64Array(m + 1);
    const sd = prm.va.map(Math.sqrt), pUpK = prm.mu.map((u, k) => Phi(u / sd[k]));
    let p = prm.pi.slice();
    for (let t = 0; t <= m; t++) {
      let pu = 0; for (let k = 0; k < K; k++) { pred[t * K + k] = p[k]; pu += p[k] * pUpK[k]; } pUp[t] = pu;
      if (t === m) break;
      let s = 0; const f = [0, 0, 0]; for (let k = 0; k < K; k++) { f[k] = p[k] * (normPdf(x[t], prm.mu[k], prm.va[k]) + 1e-300); s += f[k]; }
      for (let k = 0; k < K; k++) { f[k] /= s; filt[t * K + k] = f[k]; }
      const np = [0, 0, 0]; for (let j = 0; j < K; j++) for (let i = 0; i < K; i++) np[j] += f[i] * prm.A[i][j]; p = np;
    }
    return { filt, pred, pUp };
  }

  /* ---------- 4. 베이즈 추론 (정규-역감마 켤레, 망각 계수) ---------- */
  function bayesRun(r, prm) {
    const m = r.length, pUp = new Float64Array(m + 1), post = new Float64Array(m + 1);
    const a0 = 2, k0 = prm.k0, b0 = prm.v * a0; let n = 0, S = 0, SS = 0;
    for (let t = 0; t <= m; t++) {
      const kn = k0 + n, mun = S / kn, an = a0 + n / 2;
      const xb = n > 0 ? S / n : 0; const bn = b0 + 0.5 * Math.max(SS - (n > 0 ? S * S / n : 0), 0) + (n > 0 ? k0 * n * xb * xb / (2 * kn) : 0);
      const pv = bn * (kn + 1) / (an * kn), df = 2 * an, tt = mun / Math.sqrt(pv);
      const zz = df > 200 ? tt : tt * (1 - 1 / (4 * df)) / Math.sqrt(1 + tt * tt / (2 * df));
      pUp[t] = Phi(zz); post[t] = Phi(mun / Math.sqrt(bn / (an * kn)));
      if (t === m) break;
      n = prm.d * n + 1; S = prm.d * S + r[t]; SS = prm.d * SS + r[t] * r[t];
    }
    return { pUp, post };
  }
  function bayesFit(r) {
    const v = variance(r); let best = null;
    for (const d of [0.98, 0.99, 0.995, 0.998]) for (const k0 of [5, 20, 80]) {
      const res = bayesRun(r, { d, k0, v }); let ll = 0;
      for (let t = 30; t < r.length; t++) { if (r[t] === 0) continue; const p = clamp(res.pUp[t], 1e-4, 1 - 1e-4); ll += r[t] > 0 ? Math.log(p) : Math.log(1 - p); }
      if (!best || ll > best.ll) best = { ll, d, k0, v };
    }
    return best;
  }

  /* ---------- 공통: 한 시점의 몬테카를로 한 걸음 ---------- */
  function mcStepProb(st, N, seed) {
    // st: {predK:[3], muK:[3], vm:[3], sig, drift, zPool}
    const R = rng(seed); let up = 0;
    for (let i = 0; i < N; i++) {
      const u = R(); const k = u < st.predK[0] ? 0 : u < st.predK[0] + st.predK[1] ? 1 : 2;
      const z = st.zPool[Math.floor(R() * st.zPool.length)];
      const ret = 0.5 * st.muK[k] + 0.5 * st.drift + st.sig * st.vm[k] * z; if (ret > 0) up++;
    }
    return (up + 0.5) / (N + 1);
  }
  function volMult(hp) { const vbar = hp.va.reduce((a, b, k) => a + b * hp.pi[k], 0) || hp.va[1]; return hp.va.map((v) => clamp(Math.pow(v / vbar, 0.25), 0.7, 1.5)); }
  function zPoolOf(z, s, e) { let a = Array.from(z.subarray(s, e)).filter(Number.isFinite); const sd = Math.sqrt(variance(a)) || 1; const m = mean(a); return a.map((v) => (v - m) / sd); }

  /* ---------- 5. 에이전트 군집 시뮬레이션 ---------- */
  const PERSONAS = [
    { id: "trend", name: "추세추종", tag: "추세", share: 0.22, w: [0.7, 0.6, 0, 0, 0.1, 0, 0], st: [0.3, 0.7] },
    { id: "meanrev", name: "역추세", tag: "역추세", share: 0.18, w: [0, 0, 0.7, 0.7, 0, 0, 0], st: [0.3, 0.7] },
    { id: "volume", name: "거래량", tag: "거래량", share: 0.12, w: [0.2, 0, 0, 0, 0.9, 0, 0], st: [0.3, 0.7] },
    { id: "regime", name: "국면분석", tag: "국면", share: 0.12, w: [0, 0.1, 0, 0, 0, 1.0, 0], st: [0.4, 0.8] },
    { id: "quant", name: "퀀트", tag: "퀀트", share: 0.12, w: [0.3, 0, 0, 0, 0, 0.4, 0.6], st: [0.5, 0.85] },
    { id: "herd", name: "군중추종", tag: "군중", share: 0.16, w: [0.1, 0.1, 0, 0, 0.1, 0, 0], st: [0.05, 0.2] },
    { id: "contra", name: "청개구리", tag: "청개구리", share: 0.04, w: [-0.2, -0.2, 0.2, 0.2, 0, 0, 0], st: [0.2, 0.5] },
    { id: "risk", name: "리스크관리", tag: "리스크", share: 0.04, w: [0.3, 0.3, 0.2, 0.2, 0, 0, 0], st: [0.5, 0.9] },
  ];
  const NSIG = 7;
  function swarmBuild(N, seed) {
    const R = rng(seed); const per = new Uint8Array(N), W = new Float32Array(N * NSIG), bias = new Float32Array(N), stub = new Float32Array(N), infl = new Float32Array(N), gain = new Float32Array(N);
    const cum = []; let c = 0; for (const p of PERSONAS) { c += p.share; cum.push(c); }
    for (let i = 0; i < N; i++) {
      const u = R() * c; let k = 0; while (k < cum.length - 1 && u > cum[k]) k++; per[i] = k; const P = PERSONAS[k];
      for (let j = 0; j < NSIG; j++) W[i * NSIG + j] = P.w[j] * (1 + 0.35 * gauss(R));
      bias[i] = 0.12 * gauss(R); stub[i] = P.st[0] + (P.st[1] - P.st[0]) * R(); infl[i] = Math.exp(0.8 * gauss(R)); gain[i] = 0.8 + 0.6 * R();
    }
    // 작은 세상 연결망 (Watts–Strogatz) + 영향력 큰 소수에게 추가 연결
    const deg = 6, nb = new Int32Array(N * (deg + 2)), nbc = new Uint8Array(N);
    for (let i = 0; i < N; i++) for (let d = 1; d <= deg / 2; d++) { for (const j of [(i + d) % N, (i - d + N) % N]) { const jj = R() < 0.12 ? Math.floor(R() * N) : j; if (jj !== i && nbc[i] < deg + 2) nb[i * (deg + 2) + nbc[i]++] = jj; } }
    const top = Array.from({ length: N }, (_, i) => i).sort((a, b) => infl[b] - infl[a]).slice(0, Math.max(3, Math.floor(N * 0.02)));
    for (let i = 0; i < N; i++) if (nbc[i] < deg + 2 && R() < 0.5) nb[i * (deg + 2) + nbc[i]++] = top[Math.floor(R() * top.length)];
    return { N, per, W, bias, stub, infl, gain, nb, nbc, stride: deg + 2, seed };
  }
  function swarmRun(S, sig, rounds, seed, volz, track) {
    const N = S.N, R = rng(seed), x0 = new Float32Array(N); let x = new Float32Array(N), nx = new Float32Array(N);
    const damp = 1 / Math.max(1, volz);
    for (let i = 0; i < N; i++) {
      let s = 0; for (let j = 0; j < NSIG; j++) s += S.W[i * NSIG + j] * sig[j];
      if (PERSONAS[S.per[i]].id === "risk") s *= damp;
      x0[i] = Math.tanh(S.gain[i] * s + S.bias[i] + 0.3 * gauss(R)); x[i] = x0[i];
    }
    const hist = track ? [] : null, snaps = track ? [Float32Array.from(x)] : null;
    const stat = (a) => { let b = 0, m = 0; for (let i = 0; i < N; i++) { if (a[i] > 0) b++; m += a[i]; } return { bull: b / N, mean: m / N }; };
    if (track) hist.push(stat(x));
    for (let r = 0; r < rounds; r++) {
      for (let i = 0; i < N; i++) {
        let ws = 0, s = 0; const o = i * S.stride; for (let q = 0; q < S.nbc[i]; q++) { const j = S.nb[o + q]; ws += S.infl[j]; s += S.infl[j] * x[j]; }
        let avg = ws > 0 ? s / ws : 0; if (PERSONAS[S.per[i]].id === "contra") avg = -0.6 * avg;
        nx[i] = S.stub[i] * x0[i] + (1 - S.stub[i]) * avg;
      }
      const t = x; x = nx; nx = t;
      if (track) { hist.push(stat(x)); snaps.push(Float32Array.from(x)); }
    }
    let m = 0; for (let i = 0; i < N; i++) m += x[i];
    return { x, x0, mean: m / N, hist, snaps };
  }
  function fitLogistic(xs, ys) { // p = σ(k·x + c), 뉴턴법
    let k = 0, c = 0;
    for (let it = 0; it < 30; it++) {
      let gk = 0, gc = 0, hkk = 1e-6, hkc = 0, hcc = 1e-6;
      for (let i = 0; i < xs.length; i++) { const p = sigmoid(k * xs[i] + c), w = p * (1 - p), e = ys[i] - p; gk += e * xs[i]; gc += e; hkk += w * xs[i] * xs[i]; hkc += w * xs[i]; hcc += w; }
      gk -= 0.5 * k; hkk += 0.5; // 약한 규제
      const dk = gk / hkk; k += dk; if (Math.abs(dk) < 1e-8) break; // 절편 없이 기울기만 (기본 상승률이 군집 의견인 척하지 않도록)
    }
    return { k: clamp(k, 0, 4), c, raw: k }; // 하한 0: 군집 의견에 예측력이 없으면 50%로 둔다
  }

  /* ---------- 전체 분석 ---------- */
  const MODELS = [
    { id: "kalman", name: "칼만 필터", short: "Kalman" },
    { id: "garch", name: "GARCH(1,1)", short: "GARCH" },
    { id: "hmm", name: "은닉 마르코프", short: "HMM" },
    { id: "bayes", name: "베이즈 추론", short: "Bayes" },
    { id: "mc", name: "몬테카를로", short: "MC" },
    { id: "swarm", name: "에이전트 군집", short: "Swarm" },
    { id: "base", name: "기본률(최근 상승 비율)", short: "Base" },
  ];
  const BASE_N = 100; // 기본률: 최근 100봉의 상승 비율

  function prep(candles, vwapN) {
    const o = candles.map((k) => k.o), h = candles.map((k) => k.h), l = candles.map((k) => k.l), c = candles.map((k) => k.c), v = candles.map((k) => k.v);
    const y = c.map(Math.log), r = []; for (let i = 1; i < c.length; i++) r.push((y[i] - y[i - 1]) * 1e4); // bp
    return { o, h, l, c, v, y, r: Float64Array.from(r), ema9: ema(c, 9), ema21: ema(c, 21), rsi: rsi(c), atr: atr(h, l, c), bb: boll(c), vwap: vwap(h, l, c, v, vwapN || 288), vr: volRatio(v) };
  }
  // 한 묶음의 파라미터로 모든 필터를 돌린다
  function runFilters(D, P) {
    const kal = kalmanRun(D.y, P.kal), gar = garchRun(D.r, P.gar), hmm = hmmRun(D.r, P.hmm), bay = bayesRun(D.r, P.bay);
    return { kal, gar, hmm, bay };
  }
  function fitAll(D, end) { // end = 학습에 쓸 수익률 개수
    const r = D.r.subarray(0, end), y = D.y.slice(0, end + 1);
    return { kal: kalmanFit(y), gar: garchFit(r), hmm: hmmFit(r), bay: bayesFit(r) };
  }
  // 결정 시점 d (종가 d까지 앎) 의 군집 신호
  function signalsAt(D, F, P, d) {
    const c = D.c, atrv = D.atr[d] || 1e-9;
    const body = D.c[d] - D.o[d];
    const sig = [
      Math.tanh((F.kal.slopeZ[d] || 0) / 2),
      Math.tanh(1.5 * (D.ema9[d] - D.ema21[d]) / atrv),
      clamp((50 - D.rsi[d]) / 25, -1.2, 1.2),
      clamp(-D.bb.z[d] / 2, -1.2, 1.2),
      Math.sign(body) * clamp((D.vr[d] - 1) / 2, 0, 1.5),
      clamp((F.hmm.pUp[d] - 0.5) * 20, -1.2, 1.2),
      clamp((F.bay.pUp[d] - 0.5) * 20, -1.2, 1.2),
    ];
    const sg = F.gar.sig[d] / Math.sqrt(P.gar.uncond);
    return { sig, volz: sg, raw: { slopeZ: F.kal.slopeZ[d] || 0, ema9: D.ema9[d], ema21: D.ema21[d], rsi: D.rsi[d], bz: D.bb.z[d], vr: D.vr[d], body, hmmP: F.hmm.pUp[d], bayP: F.bay.pUp[d], volz: sg } };
  }
  function mcStateAt(F, P, d, zPool, vm) {
    const K = 3, pk = [F.hmm.pred[d * K], F.hmm.pred[d * K + 1], F.hmm.pred[d * K + 2]];
    // 칼만 기울기(로그가격/봉) → bp
    const drift = (F.kal.slope[d] || 0) * 1e4;
    return { predK: pk, muK: P.hmm.mu, vm, sig: F.gar.sig[d], drift, zPool };
  }

  function metrics(ps, ys) {
    let n = 0, hit = 0, br = 0, ll = 0;
    for (let i = 0; i < ps.length; i++) { if (ys[i] < 0) continue; const p = clamp(ps[i], 1e-4, 1 - 1e-4), y = ys[i]; n++; if ((p > 0.5) === (y === 1) && p !== 0.5) hit++; br += (p - y) ** 2; ll += y ? Math.log(p) : Math.log(1 - p); }
    return { n, hit: n ? hit / n : NaN, brier: n ? br / n : NaN, ll, bss: n ? 1 - (br / n) / 0.25 : NaN };
  }
  function bmaWeights(lls, tau) { const mx = Math.max(...lls); const w = lls.map((l) => Math.exp(tau * (l - mx))); const s = w.reduce((a, b) => a + b); return w.map((v) => v / s); }

  /* ---------- 미리 학습한 방향 모델 (러스트 core/src/edge.rs 와 같은 식, 학습: core/examples/train.rs) ---------- */
  const EDGE = typeof EDGE_MODEL !== "undefined" ? EDGE_MODEL : typeof require !== "undefined" ? require("./edge_model.json") : {};
  const EW = 100, ENF = 28;
  function edgeFeat(k) { // k = 마감한 봉 EW개
    const n = EW - 1, f = new Array(ENF).fill(0), r = (i, m) => Math.log(k[i].c / k[i - m].c);
    const sd = (m) => { let s = 0; for (let i = n + 1 - m; i <= n; i++) { const x = r(i, 1); s += x * x; } return Math.max(Math.sqrt(s / m), 1e-7); };
    const s48 = sd(48), s12 = sd(12);
    for (let j = 0; j < 6; j++) f[j] = r(n - j, 1) / s48;
    [3, 6, 12, 24, 48, 96].forEach((m, q) => (f[6 + q] = r(n, m) / (s48 * Math.sqrt(m))));
    for (let j = 0; j < 2; j++) {
      const b = k[n - j], rg = Math.max(b.h - b.l, b.c * 1e-9);
      f[12 + 3 * j] = (b.c - b.o) / rg; f[13 + 3 * j] = (b.h - Math.max(b.o, b.c)) / rg; f[14 + 3 * j] = (Math.min(b.o, b.c) - b.l) / rg;
    }
    f[18] = Math.min(Math.log(k[n].h / k[n].l) / s48, 20);
    let g = 0, l = 0; for (let i = n - 13; i <= n; i++) { const d = k[i].c - k[i - 1].c; if (d > 0) g += d; else l -= d; }
    f[19] = g + l > 0 ? g / (g + l) - 0.5 : 0;
    let m20 = 0; for (let j = 0; j < 20; j++) m20 += k[n - j].c; m20 /= 20;
    let v20 = 0; for (let j = 0; j < 20; j++) v20 += (k[n - j].c - m20) ** 2;
    f[20] = (k[n].c - m20) / Math.max(Math.sqrt(v20 / 20), k[n].c * 1e-9);
    [48, 96].forEach((m, q) => { let hi = -Infinity, lo = Infinity; for (let j = 0; j < m; j++) { hi = Math.max(hi, k[n - j].h); lo = Math.min(lo, k[n - j].l); } f[21 + q] = (k[n].c - lo) / Math.max(hi - lo, 1e-12) - 0.5; });
    f[23] = Math.log(s12 / s48);
    const mv = (m) => { let s = 0; for (let j = 0; j < m; j++) s += k[n - j].v; return s / m; }, v48 = Math.max(mv(48), 1e-12);
    f[24] = Math.log(Math.max(k[n].v / v48, 0.01)); f[25] = Math.log(Math.max(mv(6) / v48, 0.01));
    f[26] = f[0] * Math.max(f[24], 0); f[27] = Math.log(sd(96));
    return { x: f.map((v) => Math.fround(Number.isFinite(v) ? clamp(v, -20, 20) : 0)), sd: s48 };
  }
  // 마감한 봉들 → 다음 봉이 오를 확률. 학습한 봉 단위(5분·30분·1시간)가 아니거나 봉이 비면 null
  function edgePredict(K) {
    if (K.length < EW) return null;
    const k = K.slice(-EW), ms = k[EW - 1].t - k[EW - 2].t, M = EDGE[ms];
    if (!M || k[EW - 1].t - k[0].t !== ms * (EW - 1)) return null;
    const { x, sd } = edgeFeat(k), d = M.depth, nl = 1 << d;
    let s = M.bias, l = M.w[ENF];
    for (let t = 0; t < M.leaf.length / nl; t++) { let q = 0; for (let j = 0; j < d; j++) { const o = 2 * (t * d + j); if (x[M.split[o]] > Math.fround(M.split[o + 1])) q |= 1 << j; } s += M.leaf[t * nl + q]; }
    for (let j = 0; j < ENF; j++) l += M.w[j] * clamp((x[j] - M.mu[j]) / M.sd[j], -4, 4);
    const z = (s + l) / 2, a = Math.abs(z);
    return { p: sigmoid(z), tier: a >= M.t2 ? 2 : a >= M.t1 ? 1 : 0, sig: sd * 1e4 };
  }

  function analyze(candles, opt = {}) {
    const t0 = performance.now(); const log = [];
    const Nagents = opt.agents || 2000, rounds = opt.rounds || 30, Npaths = opt.paths || 3000, H = opt.horizon || 24, seed = opt.seed || 12345;
    const D = prep(candles, opt.vwapN), m = D.r.length;
    if (m < 60) throw new Error("데이터가 너무 적어요 (" + m + "개)");
    const T = Math.min(240, Math.floor(m * 0.3)), nTr = m - T;
    // (1) 학습 구간으로만 파라미터 → 시험 구간 평가 (표본 밖)
    const Ptr = fitAll(D, nTr), Ftr = runFilters(D, Ptr);
    const vmTr = volMult(Ptr.hmm), zTr = zPoolOf(Ftr.gar.z, 0, nTr);
    // 정답 = 다음 봉이 시가보다 높게 끝났는가 (화면·정확도 기록과 같은 기준)
    const ys = new Int8Array(m); for (let i = 0; i < m; i++) { const o = D.o[i + 1], c = D.c[i + 1]; ys[i] = c > o ? 1 : c < o ? 0 : -1; }
    const baseP = new Float64Array(m + 1); for (let i = 0; i <= m; i++) { let u = 0, n = 0; for (let q = Math.max(0, i - BASE_N); q < i; q++) if (ys[q] >= 0) { n++; u += ys[q]; } baseP[i] = (u + 1) / (n + 2); }
    const btS = swarmBuild(240, seed + 7);
    const calFrom = Math.max(30, nTr - 200), cx = [], cy = [];
    for (let d = calFrom; d < nTr; d++) { if (ys[d] < 0) continue; const s = signalsAt(D, Ftr, Ptr, d); cx.push(swarmRun(btS, s.sig, 12, seed + d, s.volz, false).mean); cy.push(ys[d]); }
    const cal = fitLogistic(cx, cy);
    const testP = {}; MODELS.forEach((M) => (testP[M.id] = new Float64Array(T)));
    const testY = new Int8Array(T);
    for (let j = 0; j < T; j++) {
      const d = nTr + j; testY[j] = ys[d];
      testP.kalman[j] = Ftr.kal.pUp[d]; testP.garch[j] = Ftr.gar.pUp[d]; testP.hmm[j] = Ftr.hmm.pUp[d]; testP.bayes[j] = Ftr.bay.pUp[d];
      testP.mc[j] = mcStepProb(mcStateAt(Ftr, Ptr, d, zTr, vmTr), 600, seed + 31 * d);
      const s = signalsAt(D, Ftr, Ptr, d); testP.swarm[j] = sigmoid(cal.k * swarmRun(btS, s.sig, 12, seed + d, s.volz, false).mean + cal.c);
      testP.base[j] = baseP[d];
    }
    const met = {}; MODELS.forEach((M) => (met[M.id] = metrics(testP[M.id], testY)));
    const tau = 0.5, lls = MODELS.map((M) => met[M.id].ll), W = bmaWeights(lls, tau);
    // 앙상블 교차 검증 (앞 절반 가중치 → 뒤 절반, 반대도)
    const half = Math.floor(T / 2), ensP = new Float64Array(T);
    const llOf = (s, e) => MODELS.map((M) => metrics(testP[M.id].subarray(s, e), testY.subarray(s, e)).ll);
    const w1 = bmaWeights(llOf(0, half), tau), w2 = bmaWeights(llOf(half, T), tau);
    for (let j = 0; j < T; j++) { const w = j < half ? w2 : w1; ensP[j] = MODELS.reduce((a, M, q) => a + w[q] * testP[M.id][j], 0); }
    met.ensemble = metrics(ensP, testY);
    // 디볼드–마리아노: 종합 예측이 기본률보다 브라이어가 뚜렷이 낮은가 (z ≥ 2)
    { let n = 0, s = 0, ss = 0; for (let j = 0; j < T; j++) { if (testY[j] < 0) continue; const y = testY[j], dd = (testP.base[j] - y) ** 2 - (ensP[j] - y) ** 2; n++; s += dd; ss += dd * dd; }
      const mu = n > 1 ? s / n : 0, sd = n > 1 ? Math.sqrt(Math.max(ss / n - mu * mu, 1e-12) * n / (n - 1)) : 1;
      met.ensemble.dm = n > 1 ? mu / (sd / Math.sqrt(n)) : 0; met.ensemble.brBase = met.base.brier; }
    log.push(["eval", `표본 밖 시험 ${T}봉 · 학습 ${nTr}봉 · 군집 확률 변환 계수 k=${cal.k.toFixed(2)}`]);

    // (2) 전체 데이터로 다시 맞춰 다음 봉 예측
    const P = fitAll(D, m), F = runFilters(D, P), vm = volMult(P.hmm), zp = zPoolOf(F.gar.z, 0, m);
    log.push(["kalman", `잡음 추정: 수준 ${P.kal.ql.toExponential(2)} · 기울기 ${P.kal.qs.toExponential(2)} · 관측 ${P.kal.R.toExponential(2)} · 추세 기울기 ${(F.kal.slope[m] * 1e4).toFixed(2)}bp/봉`]);
    log.push(["garch", `충격 반응 α=${P.gar.alpha.toFixed(3)} · 지속성 β=${P.gar.beta.toFixed(3)} · 합 ${(P.gar.alpha + P.gar.beta).toFixed(3)} · 다음 봉 변동성 ${F.gar.sig[m].toFixed(1)}bp`]);
    log.push(["hmm", `EM 학습 ${P.hmm.iters}회 · 로그우도 ${P.hmm.ll.toFixed(1)} · 국면별 변동성(bp) 횡보/추세/패닉 ${P.hmm.va.map((v) => Math.sqrt(v).toFixed(1)).join("/")}`]);
    log.push(["bayes", `망각 계수 δ=${P.bay.d} · 사전 강도 κ0=${P.bay.k0} · 평균이 양수일 확률 ${F.bay.post[m].toFixed(3)}`]);

    // 몬테카를로 경로
    const R = rng(seed + 999), K = 3, cur = D.c[D.c.length - 1];
    const pk0 = [F.hmm.pred[m * K], F.hmm.pred[m * K + 1], F.hmm.pred[m * K + 2]];
    const paths = new Float32Array(Npaths * H), term = new Float64Array(Npaths); let up1 = 0, up12 = 0, upH = 0;
    const keep = Math.min(48, Npaths), drift0 = F.kal.slope[m] * 1e4;
    for (let i = 0; i < Npaths; i++) {
      let u = R(), k = u < pk0[0] ? 0 : u < pk0[0] + pk0[1] ? 1 : 2, s2 = F.gar.sig[m] ** 2, cum = 0, dr = drift0;
      for (let h = 0; h < H; h++) {
        const z = zp[Math.floor(R() * zp.length)]; const mu = 0.5 * P.hmm.mu[k] + 0.5 * dr; const ret = mu + Math.sqrt(s2) * vm[k] * z;
        cum += ret; paths[i * H + h] = cum; const e = ret - P.gar.mu; s2 = P.gar.omega + P.gar.alpha * e * e + P.gar.beta * s2; dr *= 0.9;
        const v = R(); const row = P.hmm.A[k]; k = v < row[0] ? 0 : v < row[0] + row[1] ? 1 : 2;
        if (h === 0 && cum > 0) up1++; if (h === 11 && cum > 0) up12++;
      }
      term[i] = cum; if (cum > 0) upH++;
    }
    const band = []; const col = new Float64Array(Npaths);
    for (let h = 0; h < H; h++) { for (let i = 0; i < Npaths; i++) col[i] = paths[i * H + h]; const s = Array.from(col).sort((a, b) => a - b); band.push([0.05, 0.25, 0.5, 0.75, 0.95].map((q) => cur * Math.exp(quantile(s, q) / 1e4))); }
    const sample = []; for (let i = 0; i < keep; i++) sample.push(Array.from(paths.subarray(i * H, i * H + H), (v) => cur * Math.exp(v / 1e4)));
    const termSorted = Array.from(term).sort((a, b) => a - b);
    const mc = { H, N: Npaths, band, sample, term: termSorted, pUp1: (up1 + 0.5) / (Npaths + 1), pUp12: up12 / Npaths, pUpH: upH / Npaths, var95: quantile(termSorted, 0.05), es95: mean(termSorted.slice(0, Math.max(1, Math.floor(Npaths * 0.05)))), cur };
    log.push(["mc", `${Npaths}경로 × ${H}봉 · 1봉 뒤 상승 확률 ${mc.pUp1.toFixed(3)} · ${H}봉 뒤 ${mc.pUpH.toFixed(3)} · 최대 손실 추정(VaR 95%) ${mc.var95.toFixed(0)}bp`]);

    // 군집 (실시간 본판)
    const S = swarmBuild(Nagents, seed + 3), sg = signalsAt(D, F, P, m);
    const sw = swarmRun(S, sg.sig, rounds, seed + m, sg.volz, true);
    const pSwarm = sigmoid(cal.k * sw.mean + cal.c);
    log.push(["swarm", `가상 트레이더 ${Nagents}명 · ${rounds}라운드 · 상승 의견 ${(sw.hist[sw.hist.length - 1].bull * 100).toFixed(1)}% · 평균 의견 ${sw.mean.toFixed(3)}`]);

    const live = { kalman: F.kal.pUp[m], garch: F.gar.pUp[m], hmm: F.hmm.pUp[m], bayes: F.bay.pUp[m], mc: mc.pUp1, swarm: pSwarm, base: baseP[m] };
    const pEns = MODELS.reduce((a, M, q) => a + W[q] * live[M.id], 0);
    // 가중치 불안정성 부트스트랩 → 90% 구간
    const RB = rng(seed + 4242), boot = [];
    for (let b = 0; b < 300; b++) {
      const llb = MODELS.map(() => 0);
      for (let j = 0; j < T; j++) { const q = Math.floor(RB() * T); if (testY[q] < 0) continue; MODELS.forEach((M, mi) => { const p = clamp(testP[M.id][q], 1e-4, 1 - 1e-4); llb[mi] += testY[q] ? Math.log(p) : Math.log(1 - p); }); }
      const wb = bmaWeights(llb, tau); boot.push(MODELS.reduce((a, M, q) => a + wb[q] * live[M.id], 0));
    }
    boot.sort((a, b) => a - b); const ps = Object.values(live).sort((a, b) => a - b);
    const ciLo = Math.min(quantile(boot, 0.05), ps[1]), ciHi = Math.max(quantile(boot, 0.95), ps[ps.length - 2]);
    // 판단: 구간이 50%를 벗어나고, 표본 밖 교차검증에서도 기술(Brier < 0.25)이 있을 때만 방향을 말한다
    const skill = met.ensemble.dm >= 2;
    const decision = ciLo > 0.5 && skill ? "up" : ciHi < 0.5 && skill ? "down" : "flat";
    const why = decision !== "flat" ? (met.ensemble.hit < 0.53 ? "약한 우위: 표본 밖 적중률이 53% 미만" : "표본 밖 검증에서 기본률보다 뚜렷이 나음")
      : !skill ? "표본 밖 검증에서 기본률(최근 상승 비율)보다 낫다는 근거가 부족함" : "모델 의견 범위가 50%를 걸쳐 있음";

    const regimeNow = [F.hmm.filt[(m - 1) * K], F.hmm.filt[(m - 1) * K + 1], F.hmm.filt[(m - 1) * K + 2]];
    const gfc = garchForecast(P.gar, F.gar.sig[m] ** 2, H);
    log.push(["report", `종합 상승 확률 ${pEns.toFixed(3)} (90% ${ciLo.toFixed(3)}–${ciHi.toFixed(3)}) · 판단 ${decision === "up" ? "상승 우위" : decision === "down" ? "하락 우위" : "관망"} · ${(performance.now() - t0).toFixed(0)}ms`]);
    return {
      edge: edgePredict(candles), D, P, F, m, T, nTr, cal, met, weights: Object.fromEntries(MODELS.map((M, q) => [M.id, W[q]])), live, pEns, ciLo, ciHi, decision, why,
      mc, swarm: { S, run: sw, sig: sg, pSwarm }, regimeNow, regimePred: pk0, gfc, log, ms: performance.now() - t0, sigNext: F.gar.sig[m],
    };
  }

  // 진행 중인 봉 안에서의 실시간 적정 확률 (봉 시작 가격보다 높게 끝날 확률)
  function fairValue(pPre, sigBp, openPx, nowPx, remFrac) {
    if (!(openPx > 0 && nowPx > 0)) return pPre;
    const x = Math.log(nowPx / openPx) * 1e4, mu = sigBp * PhiInv(pPre);
    if (remFrac <= 0.002) return x > 0 ? 0.999 : x < 0 ? 0.001 : 0.5;
    return clamp(Phi((x + mu * remFrac) / (sigBp * Math.sqrt(remFrac))), 0.001, 0.999);
  }

  // 영상(가드 규칙) 이식: 손절·익절 중 익절에 먼저 닿을 확률(드리프트 있는 브라운 운동 근사)과 켈리 비율.
  // 러스트 engine::gate 와 같은 식. q0 = 수수료 포함 본전 확률, edge = q − q0.
  function gate(pUp, sigBp, side, tp, stop, fee) {
    const p = clamp(side > 0 ? pUp : 1 - pUp, 0.001, 0.999), s = Math.max(1, sigBp), mu = s * PhiInv(p);
    const a = tp * 1e4, b = stop * 1e4, th = 2 * mu / (s * s);
    let q;
    if (Math.abs(th) < 1e-9) q = b / (a + b);
    else { const eb = Math.exp(clamp(th * b, -50, 50)), ea = Math.exp(clamp(-th * a, -50, 50)); q = (1 - eb) / (ea - eb); }
    q = clamp(q, 0, 1);
    const win = tp - 2 * fee, loss = stop + 2 * fee, q0 = loss / (win + loss);
    return { q, q0, edge: q - q0, kelly: win > 0 ? (q * win - (1 - q) * loss) / win : -1 };
  }
  // 바이낸스 호가(depth) → 최우선 호가·호가 차이·중간가 ±band 안 물량(USDT). 러스트 data::book_sum 과 같은 식.
  function bookSum(v, band) {
    const side = (k) => (v && Array.isArray(v[k]) ? v[k] : []).map((x) => [+x[0], +x[1]]).filter(([p, q]) => p > 0 && q >= 0);
    const bids = side("bids"), asks = side("asks"); if (!bids.length || !asks.length) return null;
    const bid = bids[0][0], ask = asks[0][0], mid = (bid + ask) / 2;
    const dBid = bids.filter(([p]) => p >= mid * (1 - band)).reduce((s, [p, q]) => s + p * q, 0);
    const dAsk = asks.filter(([p]) => p <= mid * (1 + band)).reduce((s, [p, q]) => s + p * q, 0);
    return { bid, ask, spread: (ask - bid) / mid, dBid, dAsk };
  }

  function demoCandles(seed, base, n = 1000, now = Date.now(), step = 300000) {
    const R = rng(seed); const out = []; let p = base, k = 0; const t0 = Math.floor(now / step) * step - (n - 1) * step;
    const mu = [0.3, -0.2, -1.5], sd = [12, 25, 60], A = [[0.97, 0.025, 0.005], [0.03, 0.95, 0.02], [0.05, 0.1, 0.85]];
    for (let i = 0; i < n; i++) {
      const u = R(); k = u < A[k][0] ? 0 : u < A[k][0] + A[k][1] ? 1 : 2;
      const r = (mu[k] + sd[k] * gauss(R)) / 1e4; const o = p; const c = p * Math.exp(r);
      const h = Math.max(o, c) * (1 + Math.abs(gauss(R)) * sd[k] / 3e4), l = Math.min(o, c) * (1 - Math.abs(gauss(R)) * sd[k] / 3e4);
      out.push({ t: t0 + i * step, o, h, l, c, v: (50 + 300 * R()) * (1 + k), closed: i < n - 1 }); p = c;
    }
    return out;
  }

  return { EDGE, edgePredict, Phi, PhiInv, sigmoid, logit, clamp, mean, variance, quantile, rng, gauss, analyze, fairValue, gate, bookSum, demoCandles, PERSONAS, MODELS, ema, rsi, metrics, kalmanFit, kalmanRun, garchFit, garchRun, hmmFit, hmmRun, bayesFit, bayesRun };
})();
if (typeof module !== "undefined") module.exports = Q;
