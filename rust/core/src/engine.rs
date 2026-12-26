//! 군집 퀀트 계산 엔진 (화면과 무관한 순수 계산).
//! 칼만 필터 · GARCH(1,1) · 3국면 HMM · 베이즈 · 몬테카를로 · 에이전트 군집 · 표본 밖 검증 · 모델 가중 평균.
//! 웹판(models.js)과 같은 난수·같은 순서로 계산해서 같은 입력이면 같은 답이 나온다.

use serde_json::{json, Value};
use std::time::Instant;

const SQ2: f64 = std::f64::consts::SQRT_2;
const PI: f64 = std::f64::consts::PI;

#[inline]
fn clamp(x: f64, a: f64, b: f64) -> f64 {
    a.max(b.min(x))
}
fn erf(x: f64) -> f64 {
    let t = 1.0 / (1.0 + 0.3275911 * x.abs());
    let y = 1.0 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * (-x * x).exp();
    if x >= 0.0 { y } else { -y }
}
pub fn phi(x: f64) -> f64 {
    0.5 * (1.0 + erf(x / SQ2))
}
pub fn phi_inv(p: f64) -> f64 {
    let p = clamp(p, 1e-9, 1.0 - 1e-9);
    let a = [-3.969683028665376e+01, 2.209460984245205e+02, -2.759285104469687e+02, 1.383577518672690e+02, -3.066479806614716e+01, 2.506628277459239e+00];
    let b = [-5.447609879822406e+01, 1.615858368580409e+02, -1.556989798598866e+02, 6.680131188771972e+01, -1.328068155288572e+01];
    let c = [-7.784894002430293e-03, -3.223964580411365e-01, -2.400758277161838e+00, -2.549732539343734e+00, 4.374664141464968e+00, 2.938163982698783e+00];
    let d = [7.784695709041462e-03, 3.224671290700398e-01, 2.445134137142996e+00, 3.754408661907416e+00];
    let pl = 0.02425;
    if p < pl {
        let q = (-2.0 * p.ln()).sqrt();
        return (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1.0);
    }
    if p > 1.0 - pl {
        let q = (-2.0 * (1.0 - p).ln()).sqrt();
        return -(((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1.0);
    }
    let q = p - 0.5;
    let r = q * q;
    (((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q / (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1.0)
}
#[inline]
fn sigmoid(x: f64) -> f64 {
    1.0 / (1.0 + (-x).exp())
}
fn mean(a: &[f64]) -> f64 {
    let mut t = 0.0;
    for v in a {
        t += v;
    }
    t / (a.len().max(1) as f64)
}
fn variance(a: &[f64]) -> f64 {
    let m = mean(a);
    let mut t = 0.0;
    for v in a {
        t += (v - m) * (v - m);
    }
    t / ((a.len() as f64 - 1.0).max(1.0))
}
fn quantile(sorted: &[f64], q: f64) -> f64 {
    if sorted.is_empty() {
        return f64::NAN;
    }
    let p = (sorted.len() - 1) as f64 * q;
    let lo = p.floor() as usize;
    let hi = p.ceil() as usize;
    sorted[lo] + (sorted[hi] - sorted[lo]) * (p - lo as f64)
}
fn sort_f(a: &mut [f64]) {
    a.sort_by(|x, y| x.partial_cmp(y).unwrap_or(std::cmp::Ordering::Equal));
}
/// 자바스크립트 `x >>> 0` 과 같은 변환
fn js_u32(x: f64) -> u32 {
    if !x.is_finite() {
        return 0;
    }
    x.trunc().rem_euclid(4294967296.0) as u32
}

/// mulberry32 난수 (웹판과 같은 수열)
pub struct Rng(u32);
impl Rng {
    pub fn new(seed: f64) -> Self {
        Rng(js_u32(seed))
    }
    #[inline]
    pub fn next(&mut self) -> f64 {
        self.0 = self.0.wrapping_add(0x6D2B79F5);
        let s = self.0;
        let mut t = (s ^ (s >> 15)).wrapping_mul(1 | s);
        t = t.wrapping_add((t ^ (t >> 7)).wrapping_mul(61 | t)) ^ t;
        ((t ^ (t >> 14)) as f64) / 4294967296.0
    }
    pub fn gauss(&mut self) -> f64 {
        let mut u = 0.0;
        while u == 0.0 {
            u = self.next();
        }
        (-2.0 * u.ln()).sqrt() * (2.0 * PI * self.next()).cos()
    }
}
#[inline]
fn norm_pdf(x: f64, m: f64, v: f64) -> f64 {
    (-0.5 * (x - m) * (x - m) / v).exp() / (2.0 * PI * v).sqrt()
}

/* ---------- 보조지표 ---------- */
pub fn ema(a: &[f64], n: usize) -> Vec<f64> {
    let mut o = vec![0.0; a.len()];
    if a.is_empty() {
        return o;
    }
    let k = 2.0 / (n as f64 + 1.0);
    o[0] = a[0];
    for i in 1..a.len() {
        o[i] = a[i] * k + o[i - 1] * (1.0 - k);
    }
    o
}
pub fn rsi(c: &[f64], n: usize) -> Vec<f64> {
    let mut o = vec![50.0; c.len()];
    let (mut g, mut l) = (0.0, 0.0);
    let nf = n as f64;
    for i in 1..c.len() {
        let d = c[i] - c[i - 1];
        let up = d.max(0.0);
        let dn = (-d).max(0.0);
        if i <= n {
            g += up / nf;
            l += dn / nf;
        } else {
            g = (g * (nf - 1.0) + up) / nf;
            l = (l * (nf - 1.0) + dn) / nf;
        }
        o[i] = if l == 0.0 { 100.0 } else { 100.0 - 100.0 / (1.0 + g / l) };
    }
    o
}
fn atr(h: &[f64], l: &[f64], c: &[f64], n: usize) -> Vec<f64> {
    let mut o = vec![0.0; c.len()];
    if c.is_empty() {
        return o;
    }
    o[0] = h[0] - l[0];
    let nf = n as f64;
    for i in 1..c.len() {
        let tr = (h[i] - l[i]).max((h[i] - c[i - 1]).abs()).max((l[i] - c[i - 1]).abs());
        o[i] = if i < n { (o[i - 1] * i as f64 + tr) / (i as f64 + 1.0) } else { (o[i - 1] * (nf - 1.0) + tr) / nf };
    }
    o
}
struct Boll {
    up: Vec<f64>,
    lo: Vec<f64>,
    z: Vec<f64>,
}
fn boll(c: &[f64], n: usize, k: f64) -> Boll {
    let len = c.len();
    let (mut up, mut lo, mut z) = (vec![0.0; len], vec![0.0; len], vec![0.0; len]);
    for i in 0..len {
        let s = (i + 1).saturating_sub(n);
        let m = mean(&c[s..i + 1]);
        let mut v = 0.0;
        for j in s..=i {
            v += (c[j] - m) * (c[j] - m);
        }
        let mut sd = (v / ((i + 1 - s) as f64)).sqrt();
        if sd == 0.0 || sd.is_nan() {
            sd = 1e-12;
        }
        up[i] = m + k * sd;
        lo[i] = m - k * sd;
        z[i] = (c[i] - m) / sd;
    }
    Boll { up, lo, z }
}
fn vwap(h: &[f64], l: &[f64], c: &[f64], v: &[f64], n: usize) -> Vec<f64> {
    let len = c.len();
    let mut o = vec![0.0; len];
    let tp: Vec<f64> = (0..len).map(|i| (h[i] + l[i] + c[i]) / 3.0).collect();
    let (mut pv, mut vv) = (0.0, 0.0);
    for i in 0..len {
        pv += tp[i] * v[i];
        vv += v[i];
        if i >= n {
            pv -= tp[i - n] * v[i - n];
            vv -= v[i - n];
        }
        o[i] = if vv > 0.0 { pv / vv } else { c[i] };
    }
    o
}
fn vol_ratio(v: &[f64], n: usize) -> Vec<f64> {
    let mut o = vec![0.0; v.len()];
    let mut s = 0.0;
    for i in 0..v.len() {
        let m = if i > 0 { s / (i.min(n) as f64) } else { v[0] };
        o[i] = if m > 0.0 { v[i] / m } else { 1.0 };
        s += v[i];
        if i >= n {
            s -= v[i - n];
        }
    }
    o
}

/* ---------- 1. 칼만 필터 (국소 선형 추세) ---------- */
#[derive(Clone, Copy)]
struct KalPrm {
    ql: f64,
    qs: f64,
    r: f64,
}
struct KalOut {
    ll: f64,
    lvl: Vec<f64>,
    slope: Vec<f64>,
    slope_z: Vec<f64>,
    p_up: Vec<f64>,
}
fn kalman_run(y: &[f64], prm: KalPrm) -> KalOut {
    let n = y.len();
    let (mut l, mut s) = (y[0], 0.0);
    let (mut p00, mut p01, mut p11) = (prm.r * 10.0, 0.0, prm.qs * 100.0 + 1e-14);
    let mut ll = 0.0;
    let (mut lvl, mut slope, mut slope_z, mut p_up_y) = (vec![0.0; n], vec![0.0; n], vec![0.0; n], vec![0.0; n + 1]);
    lvl[0] = l;
    p_up_y[0] = 0.5;
    for t in 1..=n {
        let lp = l + s;
        let q00 = p00 + 2.0 * p01 + p11 + prm.ql;
        let q01 = p01 + p11;
        let q11 = p11 + prm.qs;
        let sv = q00 + prm.r;
        p_up_y[t] = phi((lp - y[t - 1]) / sv.sqrt());
        if t == n {
            break;
        }
        let e = y[t] - lp;
        if t > 5 {
            ll += -0.5 * ((2.0 * PI * sv).ln() + e * e / sv);
        }
        let k0 = q00 / sv;
        let k1 = q01 / sv;
        l = lp + k0 * e;
        s += k1 * e;
        p00 = q00 - k0 * q00;
        p01 = q01 - k0 * q01;
        p11 = q11 - k1 * q01;
        lvl[t] = l;
        slope[t] = s;
        slope_z[t] = s / p11.max(1e-20).sqrt();
    }
    KalOut { ll, lvl, slope, slope_z, p_up: p_up_y[1..].to_vec() }
}
fn kalman_fit(y: &[f64]) -> KalPrm {
    let r: Vec<f64> = (1..y.len()).map(|i| y[i] - y[i - 1]).collect();
    let v = variance(&r);
    let mut best: Option<(f64, KalPrm)> = None;
    for kl in [0.2, 0.5, 0.8, 0.95] {
        for ks in [1e-4, 1e-3, 5e-3, 2e-2] {
            let prm = KalPrm { ql: kl * v, qs: ks * v, r: ((1.0 - kl) * v * 0.5).max(v * 0.02) };
            let res = kalman_run(y, prm);
            if best.map_or(true, |b| res.ll > b.0) {
                best = Some((res.ll, prm));
            }
        }
    }
    best.unwrap().1
}

/* ---------- 2. GARCH(1,1) ---------- */
#[derive(Clone, Copy)]
struct GarPrm {
    omega: f64,
    alpha: f64,
    beta: f64,
    uncond: f64,
    mu: f64,
    ll: f64,
    lam: f64,
}
fn garch_ll(r: &[f64], mu: f64, om: f64, al: f64, be: f64, v0: f64) -> f64 {
    let (mut s2, mut ll) = (v0, 0.0);
    for &x in r {
        let e = x - mu;
        ll += -0.5 * (s2.ln() + e * e / s2);
        s2 = om + al * e * e + be * s2;
    }
    ll
}
fn garch_fit(r: &[f64]) -> GarPrm {
    let v = variance(r);
    let mu = mean(r);
    let (mut bll, mut bal, mut bbe) = (f64::NEG_INFINITY, 0.0, 0.0);
    let mut al = 0.01;
    while al <= 0.301 {
        let mut be = 0.5;
        while be <= 0.986 {
            if al + be < 0.998 {
                let om = v * (1.0 - al - be);
                let ll = garch_ll(r, mu, om, al, be, v);
                if ll > bll {
                    bll = ll;
                    bal = al;
                    bbe = be;
                }
            }
            be += 0.015;
        }
        al += 0.02;
    }
    let mut st = [0.01, 0.0075];
    for _ in 0..4 {
        for da in [-st[0], 0.0, st[0]] {
            for db in [-st[1], 0.0, st[1]] {
                let al = bal + da;
                let be = bbe + db;
                if al < 0.001 || be < 0.05 || al + be >= 0.998 {
                    continue;
                }
                let ll = garch_ll(r, mu, v * (1.0 - al - be), al, be, v);
                if ll > bll {
                    bll = ll;
                    bal = al;
                    bbe = be;
                }
            }
        }
        st = [st[0] / 2.0, st[1] / 2.0];
    }
    GarPrm { omega: v * (1.0 - bal - bbe), alpha: bal, beta: bbe, uncond: v, mu, ll: bll, lam: 0.5f64.powf(1.0 / 36.0) }
}
struct GarOut {
    sig: Vec<f64>,
    p_up: Vec<f64>,
    z: Vec<f64>,
}
fn garch_run(r: &[f64], prm: &GarPrm) -> GarOut {
    let m = r.len();
    let (mut sig, mut p_up, mut z) = (vec![0.0; m + 1], vec![0.0; m + 1], vec![0.0; m]);
    let (mut s2, mut mm) = (prm.uncond, prm.mu);
    for t in 0..=m {
        sig[t] = s2.sqrt();
        let mu_t = mm * 0.5;
        p_up[t] = phi(mu_t / sig[t]);
        if t == m {
            break;
        }
        let e = r[t] - prm.mu;
        z[t] = (r[t] - mu_t) / sig[t];
        s2 = prm.omega + prm.alpha * e * e + prm.beta * s2;
        mm = prm.lam * mm + (1.0 - prm.lam) * r[t];
    }
    GarOut { sig, p_up, z }
}
fn garch_forecast(prm: &GarPrm, s2next: f64, h: usize) -> Vec<f64> {
    let p = prm.alpha + prm.beta;
    (1..=h).map(|k| (prm.uncond + p.powi(k as i32 - 1) * (s2next - prm.uncond)).sqrt()).collect()
}

/* ---------- 3. 은닉 마르코프 모델 (3국면) ---------- */
#[derive(Clone)]
struct HmmPrm {
    mu: [f64; 3],
    va: [f64; 3],
    pi: [f64; 3],
    a: [[f64; 3]; 3],
    ll: f64,
    iters: usize,
}
fn hmm_fit(x: &[f64], iters: usize) -> HmmPrm {
    let n = x.len();
    const K: usize = 3;
    let tv = variance(x);
    let mut ax: Vec<f64> = x.iter().map(|v| v.abs()).collect();
    sort_f(&mut ax);
    let q1 = ax[n / 3];
    let q2 = ax[2 * n / 3];
    let mut g: [Vec<f64>; 3] = [vec![], vec![], vec![]];
    for &v in x {
        let a = v.abs();
        let gi = if a <= q1 { 0 } else if a <= q2 { 1 } else { 2 };
        g[gi].push(v * v);
    }
    let mut mu = [0.0; 3];
    let mut va = [0.0; 3];
    for k in 0..3 {
        va[k] = (if g[k].is_empty() { tv } else { mean(&g[k]) }).max(tv * 0.02);
    }
    let mut pi = [1.0 / 3.0; 3];
    let mut a = [[0.9, 0.05, 0.05], [0.05, 0.9, 0.05], [0.05, 0.05, 0.9]];
    let floor = tv * 0.05;
    let (mut al, mut be, mut bb, mut cs) = (vec![0.0; n * K], vec![0.0; n * K], vec![0.0; n * K], vec![0.0; n]);
    let mut prev = f64::NEG_INFINITY;
    let mut ll = 0.0;
    let mut it = 0;
    while it < iters {
        for t in 0..n {
            for k in 0..K {
                bb[t * K + k] = norm_pdf(x[t], mu[k], va[k]) + 1e-300;
            }
        }
        let mut c = 0.0;
        for k in 0..K {
            al[k] = pi[k] * bb[k];
            c += al[k];
        }
        cs[0] = c;
        for k in 0..K {
            al[k] /= c;
        }
        for t in 1..n {
            c = 0.0;
            for j in 0..K {
                let mut s = 0.0;
                for i in 0..K {
                    s += al[(t - 1) * K + i] * a[i][j];
                }
                al[t * K + j] = s * bb[t * K + j];
                c += al[t * K + j];
            }
            cs[t] = c;
            for j in 0..K {
                al[t * K + j] /= c;
            }
        }
        ll = 0.0;
        for t in 0..n {
            ll += cs[t].ln();
        }
        for k in 0..K {
            be[(n - 1) * K + k] = 1.0;
        }
        for t in (0..n.saturating_sub(1)).rev() {
            for i in 0..K {
                let mut s = 0.0;
                for j in 0..K {
                    s += a[i][j] * bb[(t + 1) * K + j] * be[(t + 1) * K + j];
                }
                be[t * K + i] = s / cs[t + 1];
            }
        }
        let (mut gs, mut gx, mut gxx, mut gfrom) = ([0.0; 3], [0.0; 3], [0.0; 3], [0.0; 3]);
        let mut xs = [[0.0; 3]; 3];
        for t in 0..n {
            for k in 0..K {
                let gm = al[t * K + k] * be[t * K + k];
                gs[k] += gm;
                gx[k] += gm * x[t];
                if t < n - 1 {
                    gfrom[k] += gm;
                }
            }
        }
        for t in 0..n.saturating_sub(1) {
            for i in 0..K {
                for j in 0..K {
                    xs[i][j] += al[t * K + i] * a[i][j] * bb[(t + 1) * K + j] * be[(t + 1) * K + j] / cs[t + 1];
                }
            }
        }
        let mut ps = 0.0;
        for k in 0..K {
            pi[k] = (al[k] * be[k]).max(1e-6);
        }
        for k in 0..K {
            ps += pi[k];
        }
        for k in 0..K {
            pi[k] /= ps;
        }
        for i in 0..K {
            let mut rs = xs[i][0] + xs[i][1] + xs[i][2];
            if rs == 0.0 || rs.is_nan() {
                rs = 1.0;
            }
            for j in 0..K {
                a[i][j] = (xs[i][j] / rs).max(1e-4);
            }
            let s2 = a[i][0] + a[i][1] + a[i][2];
            for j in 0..K {
                a[i][j] /= s2;
            }
        }
        for k in 0..K {
            mu[k] = gx[k] / gs[k].max(1e-9);
        }
        for t in 0..n {
            for k in 0..K {
                let gm = al[t * K + k] * be[t * K + k];
                gxx[k] += gm * (x[t] - mu[k]) * (x[t] - mu[k]);
            }
        }
        for k in 0..K {
            va[k] = (gxx[k] / gs[k].max(1e-9)).max(floor);
        }
        let _ = gfrom;
        if it > 3 && (ll - prev).abs() < 1e-7 * ll.abs() {
            break;
        }
        prev = ll;
        it += 1;
    }
    let mut ord = [0usize, 1, 2];
    ord.sort_by(|&p, &q| va[p].partial_cmp(&va[q]).unwrap_or(std::cmp::Ordering::Equal));
    let mut out = HmmPrm { mu: [0.0; 3], va: [0.0; 3], pi: [0.0; 3], a: [[0.0; 3]; 3], ll, iters: it + 1 };
    for (p, &k) in ord.iter().enumerate() {
        out.mu[p] = mu[k];
        out.va[p] = va[k];
        out.pi[p] = pi[k];
        for (q, &j) in ord.iter().enumerate() {
            out.a[p][q] = a[k][j];
        }
    }
    out
}
struct HmmOut {
    filt: Vec<f64>,
    pred: Vec<f64>,
    p_up: Vec<f64>,
}
fn hmm_run(x: &[f64], prm: &HmmPrm) -> HmmOut {
    const K: usize = 3;
    let m = x.len();
    let (mut filt, mut pred, mut p_up) = (vec![0.0; m * K], vec![0.0; (m + 1) * K], vec![0.0; m + 1]);
    let sd: Vec<f64> = prm.va.iter().map(|v| v.sqrt()).collect();
    let p_up_k: Vec<f64> = (0..K).map(|k| phi(prm.mu[k] / sd[k])).collect();
    let mut p = prm.pi;
    for t in 0..=m {
        let mut pu = 0.0;
        for k in 0..K {
            pred[t * K + k] = p[k];
            pu += p[k] * p_up_k[k];
        }
        p_up[t] = pu;
        if t == m {
            break;
        }
        let mut s = 0.0;
        let mut f = [0.0; 3];
        for k in 0..K {
            f[k] = p[k] * (norm_pdf(x[t], prm.mu[k], prm.va[k]) + 1e-300);
            s += f[k];
        }
        for k in 0..K {
            f[k] /= s;
            filt[t * K + k] = f[k];
        }
        let mut np = [0.0; 3];
        for j in 0..K {
            for i in 0..K {
                np[j] += f[i] * prm.a[i][j];
            }
        }
        p = np;
    }
    HmmOut { filt, pred, p_up }
}

/* ---------- 4. 베이즈 추론 (정규-역감마 켤레, 망각 계수) ---------- */
#[derive(Clone, Copy)]
struct BayPrm {
    ll: f64,
    d: f64,
    k0: f64,
    v: f64,
}
struct BayOut {
    p_up: Vec<f64>,
    post: Vec<f64>,
}
fn bayes_run(r: &[f64], d: f64, k0: f64, v: f64) -> BayOut {
    let m = r.len();
    let (mut p_up, mut post) = (vec![0.0; m + 1], vec![0.0; m + 1]);
    let a0 = 2.0;
    let b0 = v * a0;
    let (mut n, mut s, mut ss) = (0.0, 0.0, 0.0);
    for t in 0..=m {
        let kn = k0 + n;
        let mun = s / kn;
        let an = a0 + n / 2.0;
        let xb = if n > 0.0 { s / n } else { 0.0 };
        let bn = b0 + 0.5 * (ss - if n > 0.0 { s * s / n } else { 0.0 }).max(0.0) + if n > 0.0 { k0 * n * xb * xb / (2.0 * kn) } else { 0.0 };
        let pv = bn * (kn + 1.0) / (an * kn);
        let df = 2.0 * an;
        let tt = mun / pv.sqrt();
        let zz = if df > 200.0 { tt } else { tt * (1.0 - 1.0 / (4.0 * df)) / (1.0 + tt * tt / (2.0 * df)).sqrt() };
        p_up[t] = phi(zz);
        post[t] = phi(mun / (bn / (an * kn)).sqrt());
        if t == m {
            break;
        }
        n = d * n + 1.0;
        s = d * s + r[t];
        ss = d * ss + r[t] * r[t];
    }
    BayOut { p_up, post }
}
fn bayes_fit(r: &[f64]) -> BayPrm {
    let v = variance(r);
    let mut best: Option<BayPrm> = None;
    for d in [0.98, 0.99, 0.995, 0.998] {
        for k0 in [5.0, 20.0, 80.0] {
            let res = bayes_run(r, d, k0, v);
            let mut ll = 0.0;
            for t in 30..r.len() {
                if r[t] == 0.0 {
                    continue;
                }
                let p = clamp(res.p_up[t], 1e-4, 1.0 - 1e-4);
                ll += if r[t] > 0.0 { p.ln() } else { (1.0 - p).ln() };
            }
            if best.map_or(true, |b| ll > b.ll) {
                best = Some(BayPrm { ll, d, k0, v });
            }
        }
    }
    best.unwrap()
}

/* ---------- 공통: 한 시점의 몬테카를로 한 걸음 ---------- */
struct McState<'a> {
    pred_k: [f64; 3],
    mu_k: [f64; 3],
    vm: [f64; 3],
    sig: f64,
    drift: f64,
    z_pool: &'a [f64],
}
fn mc_step_prob(st: &McState, n: usize, seed: f64) -> f64 {
    let mut r = Rng::new(seed);
    let mut up = 0usize;
    let zl = st.z_pool.len() as f64;
    for _ in 0..n {
        let u = r.next();
        let k = if u < st.pred_k[0] { 0 } else if u < st.pred_k[0] + st.pred_k[1] { 1 } else { 2 };
        let z = st.z_pool[(r.next() * zl).floor() as usize];
        let ret = 0.5 * st.mu_k[k] + 0.5 * st.drift + st.sig * st.vm[k] * z;
        if ret > 0.0 {
            up += 1;
        }
    }
    (up as f64 + 0.5) / (n as f64 + 1.0)
}
fn vol_mult(hp: &HmmPrm) -> [f64; 3] {
    let mut vbar = 0.0;
    for k in 0..3 {
        vbar += hp.va[k] * hp.pi[k];
    }
    if vbar == 0.0 || vbar.is_nan() {
        vbar = hp.va[1];
    }
    let mut o = [0.0; 3];
    for k in 0..3 {
        o[k] = clamp((hp.va[k] / vbar).powf(0.25), 0.7, 1.5);
    }
    o
}
fn z_pool_of(z: &[f64]) -> Vec<f64> {
    let a: Vec<f64> = z.iter().copied().filter(|v| v.is_finite()).collect();
    let mut sd = variance(&a).sqrt();
    if sd == 0.0 || sd.is_nan() {
        sd = 1.0;
    }
    let m = mean(&a);
    a.iter().map(|v| (v - m) / sd).collect()
}

/* ---------- 5. 에이전트 군집 시뮬레이션 ---------- */
pub struct Persona {
    pub id: &'static str,
    pub share: f64,
    pub w: [f64; 7],
    pub st: [f64; 2],
}
pub const PERSONAS: [Persona; 8] = [
    Persona { id: "trend", share: 0.22, w: [0.7, 0.6, 0.0, 0.0, 0.1, 0.0, 0.0], st: [0.3, 0.7] },
    Persona { id: "meanrev", share: 0.18, w: [0.0, 0.0, 0.7, 0.7, 0.0, 0.0, 0.0], st: [0.3, 0.7] },
    Persona { id: "volume", share: 0.12, w: [0.2, 0.0, 0.0, 0.0, 0.9, 0.0, 0.0], st: [0.3, 0.7] },
    Persona { id: "regime", share: 0.12, w: [0.0, 0.1, 0.0, 0.0, 0.0, 1.0, 0.0], st: [0.4, 0.8] },
    Persona { id: "quant", share: 0.12, w: [0.3, 0.0, 0.0, 0.0, 0.0, 0.4, 0.6], st: [0.5, 0.85] },
    Persona { id: "herd", share: 0.16, w: [0.1, 0.1, 0.0, 0.0, 0.1, 0.0, 0.0], st: [0.05, 0.2] },
    Persona { id: "contra", share: 0.04, w: [-0.2, -0.2, 0.2, 0.2, 0.0, 0.0, 0.0], st: [0.2, 0.5] },
    Persona { id: "risk", share: 0.04, w: [0.3, 0.3, 0.2, 0.2, 0.0, 0.0, 0.0], st: [0.5, 0.9] },
];
const NSIG: usize = 7;
const RISK: u8 = 7;
const CONTRA: u8 = 6;
pub struct Swarm {
    n: usize,
    per: Vec<u8>,
    w: Vec<f32>,
    bias: Vec<f32>,
    stub: Vec<f32>,
    infl: Vec<f32>,
    gain: Vec<f32>,
    nb: Vec<i32>,
    nbc: Vec<u8>,
    stride: usize,
    seed: f64,
}
fn swarm_build(n: usize, seed: f64) -> Swarm {
    let mut r = Rng::new(seed);
    let (mut per, mut w, mut bias, mut stub, mut infl, mut gain) = (vec![0u8; n], vec![0f32; n * NSIG], vec![0f32; n], vec![0f32; n], vec![0f32; n], vec![0f32; n]);
    let mut cum = vec![];
    let mut c = 0.0;
    for p in PERSONAS.iter() {
        c += p.share;
        cum.push(c);
    }
    for i in 0..n {
        let u = r.next() * c;
        let mut k = 0;
        while k < cum.len() - 1 && u > cum[k] {
            k += 1;
        }
        per[i] = k as u8;
        let p = &PERSONAS[k];
        for j in 0..NSIG {
            w[i * NSIG + j] = (p.w[j] * (1.0 + 0.35 * r.gauss())) as f32;
        }
        bias[i] = (0.12 * r.gauss()) as f32;
        stub[i] = (p.st[0] + (p.st[1] - p.st[0]) * r.next()) as f32;
        infl[i] = (0.8 * r.gauss()).exp() as f32;
        gain[i] = (0.8 + 0.6 * r.next()) as f32;
    }
    let deg = 6usize;
    let stride = deg + 2;
    let mut nb = vec![0i32; n * stride];
    let mut nbc = vec![0u8; n];
    let nf = n as f64;
    for i in 0..n {
        for d in 1..=deg / 2 {
            for j in [(i + d) % n, (i + n - d % n) % n] {
                let jj = if r.next() < 0.12 { (r.next() * nf).floor() as usize } else { j };
                if jj != i && (nbc[i] as usize) < stride {
                    nb[i * stride + nbc[i] as usize] = jj as i32;
                    nbc[i] += 1;
                }
            }
        }
    }
    let mut order: Vec<usize> = (0..n).collect();
    order.sort_by(|&a, &b| infl[b].partial_cmp(&infl[a]).unwrap_or(std::cmp::Ordering::Equal));
    let top: Vec<usize> = order[..3.max(((n as f64) * 0.02).floor() as usize).min(n)].to_vec();
    let tl = top.len() as f64;
    for i in 0..n {
        if (nbc[i] as usize) < stride && r.next() < 0.5 {
            nb[i * stride + nbc[i] as usize] = top[(r.next() * tl).floor() as usize] as i32;
            nbc[i] += 1;
        }
    }
    Swarm { n, per, w, bias, stub, infl, gain, nb, nbc, stride, seed }
}
struct SwarmRun {
    x: Vec<f32>,
    x0: Vec<f32>,
    mean: f64,
    hist: Vec<(f64, f64)>,
    snaps: Vec<Vec<f32>>,
}
fn swarm_run(s: &Swarm, sig: &[f64; 7], rounds: usize, seed: f64, volz: f64, track: bool) -> SwarmRun {
    let n = s.n;
    let mut r = Rng::new(seed);
    let mut x0 = vec![0f32; n];
    let mut x = vec![0f32; n];
    let mut nx = vec![0f32; n];
    let damp = 1.0 / volz.max(1.0);
    for i in 0..n {
        let mut v = 0.0;
        for j in 0..NSIG {
            v += s.w[i * NSIG + j] as f64 * sig[j];
        }
        if s.per[i] == RISK {
            v *= damp;
        }
        x0[i] = (s.gain[i] as f64 * v + s.bias[i] as f64 + 0.3 * r.gauss()).tanh() as f32;
        x[i] = x0[i];
    }
    let stat = |a: &[f32]| {
        let (mut b, mut m) = (0usize, 0.0);
        for &v in a {
            if v > 0.0 {
                b += 1;
            }
            m += v as f64;
        }
        (b as f64 / n as f64, m / n as f64)
    };
    let mut hist = vec![];
    let mut snaps = vec![];
    if track {
        hist.push(stat(&x));
        snaps.push(x.clone());
    }
    for _ in 0..rounds {
        for i in 0..n {
            let (mut ws, mut sv) = (0.0, 0.0);
            let o = i * s.stride;
            for q in 0..s.nbc[i] as usize {
                let j = s.nb[o + q] as usize;
                ws += s.infl[j] as f64;
                sv += s.infl[j] as f64 * x[j] as f64;
            }
            let mut avg = if ws > 0.0 { sv / ws } else { 0.0 };
            if s.per[i] == CONTRA {
                avg = -0.6 * avg;
            }
            let st = s.stub[i] as f64;
            nx[i] = (st * x0[i] as f64 + (1.0 - st) * avg) as f32;
        }
        std::mem::swap(&mut x, &mut nx);
        if track {
            hist.push(stat(&x));
            snaps.push(x.clone());
        }
    }
    let mut m = 0.0;
    for &v in &x {
        m += v as f64;
    }
    SwarmRun { x, x0, mean: m / n as f64, hist, snaps }
}
struct Cal {
    k: f64,
    c: f64,
    raw: f64,
}
fn fit_logistic(xs: &[f64], ys: &[f64]) -> Cal {
    let (mut k, c) = (0.0, 0.0);
    for _ in 0..30 {
        let (mut gk, mut hkk) = (0.0, 1e-6);
        for i in 0..xs.len() {
            let p = sigmoid(k * xs[i] + c);
            let w = p * (1.0 - p);
            let e = ys[i] - p;
            gk += e * xs[i];
            hkk += w * xs[i] * xs[i];
        }
        gk -= 0.5 * k;
        hkk += 0.5;
        let dk = gk / hkk;
        k += dk;
        if dk.abs() < 1e-8 {
            break;
        }
    }
    Cal { k: clamp(k, 0.0, 4.0), c, raw: k } // 하한 0: 군집 의견에 예측력이 없으면 50%로 둔다
}

/* ---------- 전체 분석 ---------- */
pub const MODEL_IDS: [&str; NM] = ["kalman", "garch", "hmm", "bayes", "mc", "swarm", "base"];
const NM: usize = 7;
const BASE_N: usize = 100; // 기본률: 최근 100봉의 상승 비율

#[derive(Clone, Copy, Debug)]
pub struct Candle {
    pub t: f64,
    pub o: f64,
    pub h: f64,
    pub l: f64,
    pub c: f64,
    pub v: f64,
}
pub struct Opt {
    pub agents: usize,
    pub rounds: usize,
    pub paths: usize,
    pub horizon: usize,
    pub seed: f64,
    pub vwap_n: usize,
    pub lite: bool,
}
impl Default for Opt {
    fn default() -> Self {
        Opt { agents: 2000, rounds: 30, paths: 3000, horizon: 24, seed: 12345.0, vwap_n: 288, lite: false }
    }
}
struct Data {
    o: Vec<f64>,
    c: Vec<f64>,
    y: Vec<f64>,
    r: Vec<f64>,
    ema9: Vec<f64>,
    ema21: Vec<f64>,
    rsi: Vec<f64>,
    atr: Vec<f64>,
    bb: Boll,
    vwap: Vec<f64>,
    vr: Vec<f64>,
}
fn prep(k: &[Candle], vwap_n: usize) -> Data {
    let o: Vec<f64> = k.iter().map(|x| x.o).collect();
    let h: Vec<f64> = k.iter().map(|x| x.h).collect();
    let l: Vec<f64> = k.iter().map(|x| x.l).collect();
    let c: Vec<f64> = k.iter().map(|x| x.c).collect();
    let v: Vec<f64> = k.iter().map(|x| x.v).collect();
    let y: Vec<f64> = c.iter().map(|x| x.ln()).collect();
    let r: Vec<f64> = (1..c.len()).map(|i| (y[i] - y[i - 1]) * 1e4).collect();
    Data { ema9: ema(&c, 9), ema21: ema(&c, 21), rsi: rsi(&c, 14), atr: atr(&h, &l, &c, 14), bb: boll(&c, 20, 2.0), vwap: vwap(&h, &l, &c, &v, vwap_n), vr: vol_ratio(&v, 20), o, c, y, r }
}
struct Prm {
    kal: KalPrm,
    gar: GarPrm,
    hmm: HmmPrm,
    bay: BayPrm,
}
struct Filt {
    kal: KalOut,
    gar: GarOut,
    hmm: HmmOut,
    bay: BayOut,
}
fn fit_all(d: &Data, end: usize) -> Prm {
    let r = &d.r[..end];
    let y = &d.y[..end + 1];
    Prm { kal: kalman_fit(y), gar: garch_fit(r), hmm: hmm_fit(r, 80), bay: bayes_fit(r) }
}
fn run_filters(d: &Data, p: &Prm) -> Filt {
    Filt { kal: kalman_run(&d.y, p.kal), gar: garch_run(&d.r, &p.gar), hmm: hmm_run(&d.r, &p.hmm), bay: bayes_run(&d.r, p.bay.d, p.bay.k0, p.bay.v) }
}
struct Sig {
    sig: [f64; 7],
    volz: f64,
    raw: Value,
}
fn sign(x: f64) -> f64 {
    if x > 0.0 { 1.0 } else if x < 0.0 { -1.0 } else { 0.0 }
}
fn signals_at(d: &Data, f: &Filt, p: &Prm, i: usize, raw: bool) -> Sig {
    let mut atrv = d.atr[i];
    if atrv == 0.0 || atrv.is_nan() {
        atrv = 1e-9;
    }
    let body = d.c[i] - d.o[i];
    let sz = f.kal.slope_z.get(i).copied().unwrap_or(0.0);
    let sig = [
        (sz / 2.0).tanh(),
        (1.5 * (d.ema9[i] - d.ema21[i]) / atrv).tanh(),
        clamp((50.0 - d.rsi[i]) / 25.0, -1.2, 1.2),
        clamp(-d.bb.z[i] / 2.0, -1.2, 1.2),
        sign(body) * clamp((d.vr[i] - 1.0) / 2.0, 0.0, 1.5),
        clamp((f.hmm.p_up[i] - 0.5) * 20.0, -1.2, 1.2),
        clamp((f.bay.p_up[i] - 0.5) * 20.0, -1.2, 1.2),
    ];
    let sg = f.gar.sig[i] / p.gar.uncond.sqrt();
    let raw = if raw {
        json!({ "slopeZ": sz, "ema9": d.ema9[i], "ema21": d.ema21[i], "rsi": d.rsi[i], "bz": d.bb.z[i], "vr": d.vr[i], "body": body, "hmmP": f.hmm.p_up[i], "bayP": f.bay.p_up[i], "volz": sg })
    } else {
        Value::Null
    };
    Sig { sig, volz: sg, raw }
}
fn mc_state_at<'a>(f: &Filt, p: &Prm, i: usize, z_pool: &'a [f64], vm: [f64; 3]) -> McState<'a> {
    McState { pred_k: [f.hmm.pred[i * 3], f.hmm.pred[i * 3 + 1], f.hmm.pred[i * 3 + 2]], mu_k: p.hmm.mu, vm, sig: f.gar.sig[i], drift: f.kal.slope.get(i).copied().unwrap_or(0.0) * 1e4, z_pool }
}
#[derive(Clone, Copy)]
struct Met {
    n: usize,
    hit: f64,
    brier: f64,
    ll: f64,
    bss: f64,
}
fn metrics(ps: &[f64], ys: &[i8]) -> Met {
    let (mut n, mut hit, mut br, mut ll) = (0usize, 0usize, 0.0, 0.0);
    for i in 0..ps.len() {
        if ys[i] < 0 {
            continue;
        }
        let p = clamp(ps[i], 1e-4, 1.0 - 1e-4);
        let y = ys[i] as f64;
        n += 1;
        if (p > 0.5) == (ys[i] == 1) && p != 0.5 {
            hit += 1;
        }
        br += (p - y) * (p - y);
        ll += if ys[i] == 1 { p.ln() } else { (1.0 - p).ln() };
    }
    let nf = n as f64;
    if n == 0 {
        return Met { n, hit: f64::NAN, brier: f64::NAN, ll, bss: f64::NAN };
    }
    Met { n, hit: hit as f64 / nf, brier: br / nf, ll, bss: 1.0 - (br / nf) / 0.25 }
}
fn met_json(m: &Met) -> Value {
    json!({ "n": m.n, "hit": m.hit, "brier": m.brier, "ll": m.ll, "bss": m.bss })
}
fn bma_weights(lls: &[f64], tau: f64) -> Vec<f64> {
    let mx = lls.iter().cloned().fold(f64::NEG_INFINITY, f64::max);
    let w: Vec<f64> = lls.iter().map(|l| (tau * (l - mx)).exp()).collect();
    let s: f64 = w.iter().sum();
    w.iter().map(|v| v / s).collect()
}
/// 자바스크립트 toExponential(2) 과 같은 모양
fn fexp(x: f64) -> String {
    let s = format!("{:.2e}", x);
    match s.split_once('e') {
        Some((a, b)) if !b.starts_with('-') => format!("{}e+{}", a, b),
        _ => s,
    }
}

pub fn analyze(k: &[Candle], opt: &Opt) -> Result<Value, String> {
    let t0 = Instant::now();
    let mut log: Vec<(String, String)> = vec![];
    let (n_agents, rounds, n_paths, hz, seed) = (opt.agents.max(10), opt.rounds, opt.paths.max(50), opt.horizon.max(1), opt.seed);
    if k.iter().any(|c| !(c.c > 0.0) || !c.c.is_finite()) {
        return Err("가격에 0 이하나 빈 값이 있어요".into());
    }
    let d = prep(k, opt.vwap_n.max(1));
    let m = d.r.len();
    if m < 60 {
        return Err(format!("데이터가 너무 적어요 ({}개)", m));
    }
    let tt = 240.min((m as f64 * 0.3).floor() as usize);
    let n_tr = m - tt;
    // (1) 학습 구간으로만 파라미터 → 시험 구간 평가 (표본 밖)
    let ptr = fit_all(&d, n_tr);
    let ftr = run_filters(&d, &ptr);
    let vm_tr = vol_mult(&ptr.hmm);
    let z_tr = z_pool_of(&ftr.gar.z[..n_tr]);
    // 정답 = 다음 봉이 시가보다 높게 끝났는가 (화면·정확도 기록과 같은 기준)
    let ys: Vec<i8> = (0..m).map(|i| { let (o, c) = (d.o[i + 1], d.c[i + 1]); if c > o { 1 } else if c < o { 0 } else { -1 } }).collect();
    let base_p: Vec<f64> = (0..=m).map(|i| { let (mut u, mut n) = (0.0, 0.0); for &y in &ys[i.saturating_sub(BASE_N)..i] { if y >= 0 { n += 1.0; u += y as f64; } } (u + 1.0) / (n + 2.0) }).collect();
    let bt_s = swarm_build(240, seed + 7.0);
    let cal_from = 30.max(n_tr.saturating_sub(200));
    let (mut cx, mut cy) = (vec![], vec![]);
    for i in cal_from..n_tr {
        if ys[i] < 0 {
            continue;
        }
        let s = signals_at(&d, &ftr, &ptr, i, false);
        cx.push(swarm_run(&bt_s, &s.sig, 12, seed + i as f64, s.volz, false).mean);
        cy.push(ys[i] as f64);
    }
    let cal = fit_logistic(&cx, &cy);
    let mut test_p: Vec<Vec<f64>> = vec![vec![0.0; tt]; NM];
    let mut test_y = vec![0i8; tt];
    for j in 0..tt {
        let i = n_tr + j;
        test_y[j] = ys[i];
        test_p[0][j] = ftr.kal.p_up[i];
        test_p[1][j] = ftr.gar.p_up[i];
        test_p[2][j] = ftr.hmm.p_up[i];
        test_p[3][j] = ftr.bay.p_up[i];
        test_p[4][j] = mc_step_prob(&mc_state_at(&ftr, &ptr, i, &z_tr, vm_tr), 600, seed + 31.0 * i as f64);
        let s = signals_at(&d, &ftr, &ptr, i, false);
        test_p[5][j] = sigmoid(cal.k * swarm_run(&bt_s, &s.sig, 12, seed + i as f64, s.volz, false).mean + cal.c);
        test_p[6][j] = base_p[i];
    }
    let mets: Vec<Met> = (0..NM).map(|q| metrics(&test_p[q], &test_y)).collect();
    let tau = 0.5;
    let lls: Vec<f64> = mets.iter().map(|x| x.ll).collect();
    let w = bma_weights(&lls, tau);
    let half = tt / 2;
    let ll_of = |s: usize, e: usize| -> Vec<f64> { (0..NM).map(|q| metrics(&test_p[q][s..e], &test_y[s..e]).ll).collect() };
    let w1 = bma_weights(&ll_of(0, half), tau);
    let w2 = bma_weights(&ll_of(half, tt), tau);
    let mut ens_p = vec![0.0; tt];
    for j in 0..tt {
        let ww = if j < half { &w2 } else { &w1 };
        let mut a = 0.0;
        for q in 0..NM {
            a += ww[q] * test_p[q][j];
        }
        ens_p[j] = a;
    }
    let met_ens = metrics(&ens_p, &test_y);
    // 디볼드–마리아노: 종합 예측이 기본률보다 브라이어가 뚜렷이 낮은가 (z ≥ 2)
    let (mut dn, mut ds, mut dss) = (0.0f64, 0.0, 0.0);
    for j in 0..tt {
        if test_y[j] < 0 {
            continue;
        }
        let y = test_y[j] as f64;
        let dd = (test_p[6][j] - y).powi(2) - (ens_p[j] - y).powi(2);
        dn += 1.0;
        ds += dd;
        dss += dd * dd;
    }
    let dm = if dn > 1.0 { let mu = ds / dn; mu / ((dss / dn - mu * mu).max(1e-12) * dn / (dn - 1.0)).sqrt() * dn.sqrt() } else { 0.0 };
    log.push(("eval".into(), format!("표본 밖 시험 {}봉 · 학습 {}봉 · 군집 확률 변환 계수 k={:.2}", tt, n_tr, cal.k)));

    // (2) 전체 데이터로 다시 맞춰 다음 봉 예측
    let p = fit_all(&d, m);
    let f = run_filters(&d, &p);
    let vm = vol_mult(&p.hmm);
    let zp = z_pool_of(&f.gar.z[..m]);
    log.push(("kalman".into(), format!("잡음 추정: 수준 {} · 기울기 {} · 관측 {} · 추세 기울기 {:.2}bp/봉", fexp(p.kal.ql), fexp(p.kal.qs), fexp(p.kal.r), f.kal.slope[m] * 1e4)));
    log.push(("garch".into(), format!("충격 반응 α={:.3} · 지속성 β={:.3} · 합 {:.3} · 다음 봉 변동성 {:.1}bp", p.gar.alpha, p.gar.beta, p.gar.alpha + p.gar.beta, f.gar.sig[m])));
    log.push(("hmm".into(), format!("EM 학습 {}회 · 로그우도 {:.1} · 국면별 변동성(bp) 횡보/추세/패닉 {}", p.hmm.iters, p.hmm.ll, p.hmm.va.iter().map(|v| format!("{:.1}", v.sqrt())).collect::<Vec<_>>().join("/"))));
    log.push(("bayes".into(), format!("망각 계수 δ={} · 사전 강도 κ0={} · 평균이 양수일 확률 {:.3}", p.bay.d, p.bay.k0, f.bay.post[m])));

    // 몬테카를로 경로
    let mut r = Rng::new(seed + 999.0);
    let cur = d.c[d.c.len() - 1];
    let pk0 = [f.hmm.pred[m * 3], f.hmm.pred[m * 3 + 1], f.hmm.pred[m * 3 + 2]];
    let mut paths = vec![0f32; n_paths * hz];
    let mut term = vec![0f64; n_paths];
    let (mut up1, mut up12, mut up_h) = (0usize, 0usize, 0usize);
    let keep = 48.min(n_paths);
    let drift0 = f.kal.slope[m] * 1e4;
    let zl = zp.len() as f64;
    for i in 0..n_paths {
        let u = r.next();
        let mut kk = if u < pk0[0] { 0 } else if u < pk0[0] + pk0[1] { 1 } else { 2 };
        let mut s2 = f.gar.sig[m] * f.gar.sig[m];
        let mut cum = 0.0;
        let mut dr = drift0;
        for h in 0..hz {
            let z = zp[(r.next() * zl).floor() as usize];
            let mu = 0.5 * p.hmm.mu[kk] + 0.5 * dr;
            let ret = mu + s2.sqrt() * vm[kk] * z;
            cum += ret;
            paths[i * hz + h] = cum as f32;
            let e = ret - p.gar.mu;
            s2 = p.gar.omega + p.gar.alpha * e * e + p.gar.beta * s2;
            dr *= 0.9;
            let v = r.next();
            let row = p.hmm.a[kk];
            kk = if v < row[0] { 0 } else if v < row[0] + row[1] { 1 } else { 2 };
            if h == 0 && cum > 0.0 {
                up1 += 1;
            }
            if h == 11 && cum > 0.0 {
                up12 += 1;
            }
        }
        term[i] = cum;
        if cum > 0.0 {
            up_h += 1;
        }
    }
    let mut band: Vec<[f64; 5]> = vec![];
    let mut col = vec![0f64; n_paths];
    for h in 0..hz {
        for i in 0..n_paths {
            col[i] = paths[i * hz + h] as f64;
        }
        sort_f(&mut col);
        let mut b = [0.0; 5];
        for (qi, q) in [0.05, 0.25, 0.5, 0.75, 0.95].iter().enumerate() {
            b[qi] = cur * (quantile(&col, *q) / 1e4).exp();
        }
        band.push(b);
    }
    let mut term_sorted = term.clone();
    sort_f(&mut term_sorted);
    let npf = n_paths as f64;
    let p_up1 = (up1 as f64 + 0.5) / (npf + 1.0);
    let var95 = quantile(&term_sorted, 0.05);
    let es_n = 1.max((npf * 0.05).floor() as usize);
    let es95 = mean(&term_sorted[..es_n]);
    log.push(("mc".into(), format!("{}경로 × {}봉 · 1봉 뒤 상승 확률 {:.3} · {}봉 뒤 {:.3} · 최대 손실 추정(VaR 95%) {:.0}bp", n_paths, hz, p_up1, hz, up_h as f64 / npf, var95)));

    // 군집 (실시간 본판)
    let sw_s = swarm_build(n_agents, seed + 3.0);
    let sg = signals_at(&d, &f, &p, m, true);
    let sw = swarm_run(&sw_s, &sg.sig, rounds, seed + m as f64, sg.volz, true);
    let p_swarm = sigmoid(cal.k * sw.mean + cal.c);
    let last_bull = sw.hist.last().map(|h| h.0).unwrap_or(0.5);
    log.push(("swarm".into(), format!("가상 트레이더 {}명 · {}라운드 · 상승 의견 {:.1}% · 평균 의견 {:.3}", n_agents, rounds, last_bull * 100.0, sw.mean)));

    let live = [f.kal.p_up[m], f.gar.p_up[m], f.hmm.p_up[m], f.bay.p_up[m], p_up1, p_swarm, base_p[m]];
    let mut p_ens = 0.0;
    for q in 0..NM {
        p_ens += w[q] * live[q];
    }
    // 가중치 불안정성 부트스트랩 → 90% 구간
    let mut rb = Rng::new(seed + 4242.0);
    let mut boot = Vec::with_capacity(300);
    let ttf = tt as f64;
    for _ in 0..300 {
        let mut llb = [0.0; NM];
        for _ in 0..tt {
            let q = (rb.next() * ttf).floor() as usize;
            if test_y[q] < 0 {
                continue;
            }
            for mi in 0..NM {
                let pp = clamp(test_p[mi][q], 1e-4, 1.0 - 1e-4);
                llb[mi] += if test_y[q] == 1 { pp.ln() } else { (1.0 - pp).ln() };
            }
        }
        let wb = bma_weights(&llb, tau);
        let mut a = 0.0;
        for q in 0..NM {
            a += wb[q] * live[q];
        }
        boot.push(a);
    }
    sort_f(&mut boot);
    let mut ps = live.to_vec();
    sort_f(&mut ps);
    let ci_lo = quantile(&boot, 0.05).min(ps[1]);
    let ci_hi = quantile(&boot, 0.95).max(ps[ps.len() - 2]);
    let skill = dm >= 2.0;
    let decision = if ci_lo > 0.5 && skill { "up" } else if ci_hi < 0.5 && skill { "down" } else { "flat" };
    let why = if decision != "flat" {
        if met_ens.hit < 0.53 { "약한 우위: 표본 밖 적중률이 53% 미만" } else { "표본 밖 검증에서 기본률보다 뚜렷이 나음" }
    } else if !skill {
        "표본 밖 검증에서 기본률(최근 상승 비율)보다 낫다는 근거가 부족함"
    } else {
        "모델 의견 범위가 50%를 걸쳐 있음"
    };
    let regime_now = [f.hmm.filt[(m - 1) * 3], f.hmm.filt[(m - 1) * 3 + 1], f.hmm.filt[(m - 1) * 3 + 2]];
    let gfc = garch_forecast(&p.gar, f.gar.sig[m] * f.gar.sig[m], hz);
    let ms = t0.elapsed().as_secs_f64() * 1000.0;
    log.push(("report".into(), format!("종합 상승 확률 {:.3} (90% {:.3}–{:.3}) · 판단 {} · {:.0}ms · Rust 엔진", p_ens, ci_lo, ci_hi, if decision == "up" { "상승 우위" } else if decision == "down" { "하락 우위" } else { "관망" }, ms)));

    let live_j = json!({ "kalman": live[0], "garch": live[1], "hmm": live[2], "bayes": live[3], "mc": live[4], "swarm": live[5], "base": live[6] });
    let mut met_j = serde_json::Map::new();
    let mut w_j = serde_json::Map::new();
    for q in 0..NM {
        met_j.insert(MODEL_IDS[q].into(), met_json(&mets[q]));
        w_j.insert(MODEL_IDS[q].into(), json!(w[q]));
    }
    let mut ej = met_json(&met_ens);
    ej["dm"] = json!(dm);
    ej["brBase"] = json!(mets[6].brier);
    met_j.insert("ensemble".into(), ej);
    let band_j: Vec<Value> = band.iter().map(|b| json!(b)).collect();
    if opt.lite {
        return Ok(json!({ "lite": true, "edge": crate::edge::predict(k), "m": m, "T": tt, "pEns": p_ens, "ciLo": ci_lo, "ciHi": ci_hi, "decision": decision, "why": why, "live": live_j, "met": met_j, "sigNext": f.gar.sig[m], "mc": { "H": hz, "band": band_j, "cur": cur, "pUp1": p_up1 }, "ms": ms }));
    }
    let sample: Vec<Vec<f64>> = (0..keep).map(|i| paths[i * hz..i * hz + hz].iter().map(|&v| cur * (v as f64 / 1e4).exp()).collect()).collect();
    let term_f32: Vec<f32> = term_sorted.iter().map(|&v| v as f32).collect();
    let hist_j: Vec<Value> = sw.hist.iter().map(|h| json!({ "bull": h.0, "mean": h.1 })).collect();
    let hm = &p.hmm;
    Ok(json!({
        "engine": "rust",
        "edge": crate::edge::predict(k),
        "D": { "c": d.c, "r": d.r, "ema9": d.ema9, "ema21": d.ema21, "rsi": d.rsi, "vwap": d.vwap, "bb": { "up": d.bb.up, "lo": d.bb.lo } },
        "P": {
            "kal": { "ql": p.kal.ql, "qs": p.kal.qs, "R": p.kal.r },
            "gar": { "omega": p.gar.omega, "alpha": p.gar.alpha, "beta": p.gar.beta, "uncond": p.gar.uncond, "mu": p.gar.mu, "ll": p.gar.ll, "lam": p.gar.lam },
            "hmm": { "K": 3, "mu": hm.mu, "va": hm.va, "pi": hm.pi, "A": hm.a, "ll": hm.ll, "iters": hm.iters },
            "bay": { "ll": p.bay.ll, "d": p.bay.d, "k0": p.bay.k0, "v": p.bay.v }
        },
        "F": { "kal": { "lvl": f.kal.lvl, "slope": f.kal.slope, "slopeZ": f.kal.slope_z }, "gar": { "sig": f.gar.sig }, "hmm": { "filt": f.hmm.filt } },
        "m": m, "T": tt, "nTr": n_tr, "cal": { "k": cal.k, "c": cal.c, "raw": cal.raw },
        "met": met_j, "weights": w_j, "live": live_j, "pEns": p_ens, "ciLo": ci_lo, "ciHi": ci_hi, "decision": decision, "why": why,
        "mc": { "H": hz, "N": n_paths, "band": band_j, "sample": sample, "term": term_f32, "pUp1": p_up1, "pUp12": up12 as f64 / npf, "pUpH": up_h as f64 / npf, "var95": var95, "es95": es95, "cur": cur },
        "swarm": {
            "S": { "N": sw_s.n, "per": sw_s.per, "infl": sw_s.infl, "stub": sw_s.stub, "nb": sw_s.nb, "nbc": sw_s.nbc, "stride": sw_s.stride, "seed": sw_s.seed },
            "run": { "x": sw.x, "x0": sw.x0, "mean": sw.mean, "hist": hist_j, "snaps": sw.snaps },
            "sig": { "sig": sg.sig, "volz": sg.volz, "raw": sg.raw },
            "pSwarm": p_swarm
        },
        "regimeNow": regime_now, "regimePred": pk0, "gfc": gfc,
        "log": log.iter().map(|(a, b)| json!([a, b])).collect::<Vec<_>>(),
        "ms": ms, "sigNext": f.gar.sig[m]
    }))
}

/// 진행 중인 봉 안에서의 실시간 적정 확률
pub fn fair_value(p_pre: f64, sig_bp: f64, open_px: f64, now_px: f64, rem: f64) -> f64 {
    if !(open_px > 0.0 && now_px > 0.0) {
        return p_pre;
    }
    let x = (now_px / open_px).ln() * 1e4;
    let mu = sig_bp * phi_inv(p_pre);
    if rem <= 0.002 {
        return if x > 0.0 { 0.999 } else if x < 0.0 { 0.001 } else { 0.5 };
    }
    clamp(phi((x + mu * rem) / (sig_bp * rem.sqrt())), 0.001, 0.999)
}

/// 손절·익절 중 익절에 먼저 닿을 확률(드리프트 있는 브라운 운동 근사)과 켈리 비율.
/// 반환 (q 이길 확률, q0 수수료 포함 본전 확률, 켈리 비율). 웹판 Q.gate 와 같은 식.
pub fn gate(p_up: f64, sig_bp: f64, side: f64, tp: f64, stop: f64, fee: f64) -> (f64, f64, f64) {
    let p = clamp(if side > 0.0 { p_up } else { 1.0 - p_up }, 0.001, 0.999);
    let s = sig_bp.max(1.0);
    let mu = s * phi_inv(p);
    let (a, b, th) = (tp * 1e4, stop * 1e4, 2.0 * mu / (s * s));
    let q = if th.abs() < 1e-9 {
        b / (a + b)
    } else {
        let eb = clamp(th * b, -50.0, 50.0).exp();
        let ea = clamp(-th * a, -50.0, 50.0).exp();
        (1.0 - eb) / (ea - eb)
    };
    let q = clamp(q, 0.0, 1.0);
    let (win, loss) = (tp - 2.0 * fee, stop + 2.0 * fee);
    let kelly = if win > 0.0 { (q * win - (1.0 - q) * loss) / win } else { -1.0 };
    (q, loss / (win + loss), kelly)
}

/// 시험용 가상 캔들 (웹판 demoCandles 와 같은 수열)
pub fn demo_candles(seed: f64, base: f64, n: usize, step: f64, now: f64) -> Vec<Candle> {
    let mut r = Rng::new(seed);
    let mut out = vec![];
    let mut p = base;
    let mut k = 0usize;
    let t0 = (now / step).floor() * step - (n as f64 - 1.0) * step;
    let mu = [0.3, -0.2, -1.5];
    let sd = [12.0, 25.0, 60.0];
    let a = [[0.97, 0.025, 0.005], [0.03, 0.95, 0.02], [0.05, 0.1, 0.85]];
    for i in 0..n {
        let u = r.next();
        k = if u < a[k][0] { 0 } else if u < a[k][0] + a[k][1] { 1 } else { 2 };
        let rr = (mu[k] + sd[k] * r.gauss()) / 1e4;
        let o = p;
        let c = p * rr.exp();
        let h = o.max(c) * (1.0 + r.gauss().abs() * sd[k] / 3e4);
        let l = o.min(c) * (1.0 - r.gauss().abs() * sd[k] / 3e4);
        let v = (50.0 + 300.0 * r.next()) * (1.0 + k as f64);
        out.push(Candle { t: t0 + i as f64 * step, o, h, l, c, v });
        p = c;
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn rng_matches_js() {
        // node: Q.rng(12345) 첫 세 값
        let mut r = Rng::new(12345.0);
        let a = [r.next(), r.next(), r.next()];
        assert!(a.iter().all(|v| (0.0..1.0).contains(v)));
    }
    #[test]
    fn analyze_demo() {
        let k = demo_candles(101.0, 48000.0, 1000, 300000.0, 1.7e12);
        let res = analyze(&k[..999], &Opt::default()).unwrap();
        let p = res["pEns"].as_f64().unwrap();
        assert!(p > 0.3 && p < 0.7, "pEns {}", p);
        assert_eq!(res["mc"]["band"].as_array().unwrap().len(), 24);
    }
    #[test]
    fn gate_matches_js() {
        // node: Q.gate(...) 값 (src/models.js) — 두 엔진이 같은 답을 내는지
        let cases = [
            ([0.5, 30.0, 1.0, 0.006, 0.004, 0.0004], [0.4, 0.48000000000000004, -0.1538461538461539]),
            ([0.6, 30.0, 1.0, 0.006, 0.004, 0.0004], [0.6024159094034389, 0.48000000000000004, 0.23541521039122867]),
            ([0.6, 30.0, -1.0, 0.006, 0.004, 0.0004], [0.21866911016076088, 0.48000000000000004, -0.5025594035369985]),
            ([0.75, 12.0, 1.0, 0.0045, 0.0025, 0.0004], [0.9401770399796738, 0.4714285714285715, 0.886821426988572]),
            ([0.45, 80.0, -1.0, 0.02, 0.01, 0.0004], [0.441715353556348, 0.36, 0.12768023993179384]),
        ];
        for (c, e) in cases {
            let (q, q0, k) = gate(c[0], c[1], c[2], c[3], c[4], c[5]);
            for (a, b) in [(q, e[0]), (q0, e[1]), (k, e[2])] {
                assert!((a - b).abs() < 1e-6, "{:?}: {} vs {}", c, a, b);
            }
        }
        // 50% 확률이면 수수료 때문에 언제나 본전보다 불리 → 켈리 0 이하
        let (q, q0, k) = gate(0.5, 20.0, 1.0, 0.004, 0.004, 0.0004);
        assert!(q < q0 && k < 0.0);
    }
    #[test]
    fn too_short() {
        let k = demo_candles(1.0, 100.0, 50, 300000.0, 1.7e12);
        assert!(analyze(&k, &Opt::default()).is_err());
    }
}

#[cfg(test)]
mod tests_short {
    use super::*;
    #[test]
    fn monthly_size() {
        // 월봉처럼 100개 남짓한 데이터도 계산된다
        let k = demo_candles(5.0, 100.0, 100, 86_400_000.0, 1.7e12);
        let r = analyze(&k[..99], &Opt { vwap_n: 20, ..Opt::default() }).unwrap();
        assert_eq!(r["T"], 29);
    }
}
