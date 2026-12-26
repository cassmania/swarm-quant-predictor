//! 미리 학습한 방향 모델의 입력값(특징)과 계산. 학습(examples/train.rs)과 앱이 같은 코드를 쓴다.
//! 웹판 src/models.js 의 edgeFeat·edgeProb 와 같은 식이어야 한다(시험: tests/edge.rs).

use crate::engine::Candle;
use serde_json::Value;
use std::sync::OnceLock;

/// 한 번 계산에 필요한 마감 봉 수
pub const W: usize = 100;
pub const NF: usize = 28;

fn cl(x: f64, a: f64) -> f64 {
    if x.is_finite() { x.max(-a).min(a) } else { 0.0 }
}

/// k = 마감한 봉 W개(마지막이 방금 마감). 돌려주는 값: 특징, 최근 48봉 흔들림(로그수익률)
pub fn feat(k: &[Candle]) -> ([f32; NF], f64) {
    let n = W - 1;
    let r = |i: usize, m: usize| (k[i].c / k[i - m].c).ln();
    let sd = |m: usize| {
        let mut s = 0.0;
        for i in (n + 1 - m)..=n { let x = r(i, 1); s += x * x; }
        (s / m as f64).sqrt().max(1e-7)
    };
    let mut f = [0f64; NF];
    let (s48, s12) = (sd(48), sd(12));
    for j in 0..6 { f[j] = r(n - j, 1) / s48; }
    for (q, m) in [3usize, 6, 12, 24, 48, 96].iter().enumerate() { f[6 + q] = r(n, *m) / (s48 * (*m as f64).sqrt()); }
    // 봉 모양
    for j in 0..2 {
        let b = &k[n - j];
        let rg = (b.h - b.l).max(b.c * 1e-9);
        f[12 + 3 * j] = (b.c - b.o) / rg;
        f[13 + 3 * j] = (b.h - b.o.max(b.c)) / rg;
        f[14 + 3 * j] = (b.o.min(b.c) - b.l) / rg;
    }
    f[18] = ((k[n].h / k[n].l).ln() / s48).min(20.0);
    // RSI(단순 평균)·볼린저
    let (mut g, mut l) = (0.0, 0.0);
    for i in (n - 13)..=n { let d = k[i].c - k[i - 1].c; if d > 0.0 { g += d } else { l -= d } }
    f[19] = if g + l > 0.0 { g / (g + l) - 0.5 } else { 0.0 };
    let m20 = (0..20).map(|j| k[n - j].c).sum::<f64>() / 20.0;
    let v20 = ((0..20).map(|j| (k[n - j].c - m20).powi(2)).sum::<f64>() / 20.0).sqrt().max(k[n].c * 1e-9);
    f[20] = (k[n].c - m20) / v20;
    // 최근 48·96봉 고저 안의 위치
    for (q, m) in [48usize, 96].iter().enumerate() {
        let (mut hi, mut lo) = (f64::MIN, f64::MAX);
        for j in 0..*m { hi = hi.max(k[n - j].h); lo = lo.min(k[n - j].l); }
        f[21 + q] = (k[n].c - lo) / (hi - lo).max(1e-12) - 0.5;
    }
    f[23] = (s12 / s48).ln();
    let mv = |m: usize| (0..m).map(|j| k[n - j].v).sum::<f64>() / m as f64;
    let v48 = mv(48).max(1e-12);
    let lv = (k[n].v / v48).max(0.01).ln();
    f[24] = lv;
    f[25] = (mv(6) / v48).max(0.01).ln();
    f[26] = f[0] * lv.max(0.0);
    f[27] = sd(96).ln();
    let mut o = [0f32; NF];
    for i in 0..NF { o[i] = cl(f[i], 20.0) as f32; }
    (o, s48)
}

/// 대칭 결정 나무 묶음 (깊이 D, 나무마다 기준 D개 + 잎 2^D개)
#[derive(Clone, Default)]
pub struct Trees {
    pub bias: f64,
    pub depth: usize,
    pub split: Vec<(usize, f32)>,
    pub leaf: Vec<f64>,
}
impl Trees {
    pub fn score(&self, x: &[f32]) -> f64 {
        let (d, nl) = (self.depth, 1usize << self.depth);
        let mut s = self.bias;
        for t in 0..self.leaf.len() / nl {
            let mut q = 0;
            for j in 0..d { let (f, th) = self.split[t * d + j]; if x[f] > th { q |= 1 << j; } }
            s += self.leaf[t * nl + q];
        }
        s
    }
}

/// 봉 단위 하나의 모델: 나무 묶음과 로지스틱의 로짓 평균. t1·t2 = 신호·강한 신호 기준(로짓 크기)
#[derive(Clone, Default)]
pub struct Model {
    pub trees: Trees,
    pub mu: Vec<f64>,
    pub sd: Vec<f64>,
    pub w: Vec<f64>,
    pub t1: f64,
    pub t2: f64,
}
impl Model {
    pub fn score(&self, x: &[f32]) -> f64 {
        let l: f64 = (0..NF).map(|j| self.w[j] * ((x[j] as f64 - self.mu[j]) / self.sd[j]).max(-4.0).min(4.0)).sum::<f64>() + self.w[NF];
        (self.trees.score(x) + l) / 2.0
    }
    pub fn from_json(v: &Value) -> Option<Model> {
        let a = |k: &str| -> Option<Vec<f64>> { v[k].as_array()?.iter().map(|x| x.as_f64()).collect() };
        let s = a("split")?;
        let m = Model {
            trees: Trees { bias: v["bias"].as_f64()?, depth: v["depth"].as_u64()? as usize, split: s.chunks_exact(2).map(|c| (c[0] as usize, c[1] as f32)).collect(), leaf: a("leaf")? },
            mu: a("mu")?, sd: a("sd")?, w: a("w")?, t1: v["t1"].as_f64()?, t2: v["t2"].as_f64()?,
        };
        let ok = m.mu.len() == NF && m.sd.len() == NF && m.w.len() == NF + 1 && m.trees.split.iter().all(|s| s.0 < NF) && m.trees.split.len() << m.trees.depth == m.trees.leaf.len() * m.trees.depth;
        ok.then_some(m)
    }
}
fn models() -> &'static Vec<(f64, Model)> {
    static M: OnceLock<Vec<(f64, Model)>> = OnceLock::new();
    M.get_or_init(|| {
        let v: Value = serde_json::from_str(include_str!("../../../src/edge_model.json")).unwrap_or(Value::Null);
        v.as_object().map(|o| o.iter().filter_map(|(k, m)| Some((k.parse().ok()?, Model::from_json(m)?))).collect()).unwrap_or_default()
    })
}
/// 마감한 봉들 → 다음 봉이 오를 확률. 학습한 봉 단위(5분·30분·1시간)가 아니거나 봉이 비면 None.
pub fn predict(k: &[Candle]) -> Option<Value> {
    let k = &k[k.len().checked_sub(W)?..];
    let ms = k[W - 1].t - k[W - 2].t;
    let m = &models().iter().find(|m| m.0 == ms)?.1;
    if k[W - 1].t - k[0].t != ms * (W - 1) as f64 { return None; }
    let (x, sd) = feat(k);
    let z = m.score(&x);
    let tier = if z.abs() >= m.t2 { 2 } else if z.abs() >= m.t1 { 1 } else { 0 };
    Some(serde_json::json!({ "p": 1.0 / (1.0 + (-z).exp()), "tier": tier, "sig": sd * 1e4 }))
}
