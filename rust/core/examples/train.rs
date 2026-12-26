//! 방향 모델 학습·검증 도구 (앱에는 안 들어감).
//!   cargo run --release -p sq-core --example train -- fetch <캐시폴더>
//!   cargo run --release -p sq-core --example train -- final <캐시폴더> [../src/edge_model.json]
//! 학습 2024-01~2026-06, 신호 기준은 2026 상반기에서 정하고, 2026-07 이후는 마지막 시험에만 쓴다.
use sq_core::{edge::*, engine::Candle as Bar};
use std::{collections::BTreeMap, fs, path::Path, sync::atomic::{AtomicUsize, Ordering}, time::Duration};

const TRAIN: [&str; 14] = ["BTC", "ETH", "SOL", "XRP", "BNB", "DOGE", "ADA", "LINK", "AVAX", "TRX", "LTC", "DOT", "BCH", "NEAR"];
const UNSEEN: [&str; 5] = ["SUI", "ETC", "XLM", "HBAR", "UNI"];
const DAY: f64 = 86400000.0;
const T_5M: f64 = 1704067200000.0; // 2024-01-01
const T_1H: f64 = 1546300800000.0; // 2019-01-01
pub const T_VAL: f64 = 1767225600000.0; // 2026-01-01
pub const T_TEST: f64 = 1782864000000.0; // 2026-07-01
const TFS: [(&str, f64); 7] = [("5m", 3e5), ("30m", 18e5), ("1h", 36e5), ("4h", 144e5), ("8h", 288e5), ("12h", 432e5), ("1d", DAY)];

fn now() -> f64 { std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_millis() as f64 }
fn load(p: &Path) -> Vec<Bar> {
    let b = fs::read(p).unwrap_or_default();
    b.chunks_exact(56).map(|c| { let g = |i: usize| f64::from_le_bytes(c[i * 8..i * 8 + 8].try_into().unwrap()); Bar { t: g(0), o: g(1), h: g(2), l: g(3), c: g(4), v: g(5) } }).collect()
}
fn fetch(dir: &Path) {
    fs::create_dir_all(dir).unwrap();
    let jobs: Vec<(String, &str, f64, f64)> = TRAIN.iter().chain(&UNSEEN).flat_map(|c| [(c.to_string(), "5m", 3e5, T_5M), (c.to_string(), "1h", 36e5, T_1H)]).collect();
    let ag: ureq::Agent = ureq::AgentBuilder::new().timeout(Duration::from_secs(20)).build();
    let nx = AtomicUsize::new(0);
    std::thread::scope(|s| for _ in 0..6 { s.spawn(|| loop {
        let i = nx.fetch_add(1, Ordering::SeqCst);
        if i >= jobs.len() { break; }
        let (c, iv, ms, t0) = &jobs[i];
        let p = dir.join(format!("{c}_{iv}.bin"));
        if p.exists() { continue; }
        let (mut from, end, mut out) = (*t0, now(), Vec::<u8>::new());
        let mut fails = 0;
        while from < end {
            let u = format!("https://data-api.binance.vision/api/v3/klines?symbol={c}USDT&interval={iv}&startTime={}&limit=1000", from as i64);
            let v: Result<serde_json::Value, _> = ag.get(&u).call().map_err(|e| e.to_string()).and_then(|r| r.into_string().map_err(|e| e.to_string())).and_then(|t| serde_json::from_str(&t).map_err(|e| e.to_string()));
            let Ok(v) = v else { fails += 1; if fails > 20 { panic!("{c} {iv} 받기 실패: {v:?}") } std::thread::sleep(Duration::from_secs(5)); continue };
            let a = v.as_array().unwrap();
            if a.is_empty() { break; }
            for k in a {
                let g = |i: usize| k[i].as_str().map(|x| x.parse().unwrap()).unwrap_or_else(|| k[i].as_f64().unwrap());
                if g(0) + ms > end { continue; }
                for i in [0, 1, 2, 3, 4, 5, 9] { out.extend(g(i).to_le_bytes()); }
            }
            from = a.last().unwrap()[0].as_f64().unwrap() + ms;
            std::thread::sleep(Duration::from_millis(60));
        }
        println!("{c} {iv} {}봉", out.len() / 56);
        fs::write(p, out).unwrap();
    }); });
}
fn agg(k: &[Bar], src: f64, tf: f64) -> Vec<Bar> {
    let need = (tf / src) as usize;
    let mut out: Vec<Bar> = vec![];
    let mut cnt = 0;
    for b in k {
        let t = (b.t / tf).floor() * tf;
        match out.last_mut() {
            Some(l) if l.t == t => { l.h = l.h.max(b.h); l.l = l.l.min(b.l); l.c = b.c; l.v += b.v; cnt += 1; }
            _ => { if cnt < need && !out.is_empty() { out.pop(); } out.push(Bar { t, ..*b }); cnt = 1; }
        }
    }
    if cnt < need { out.pop(); }
    out
}

struct Set { x: Vec<[f32; NF]>, y: Vec<u8>, t: Vec<f64>, ret: Vec<f32>, mom: Vec<f32>, unseen: Vec<bool>, sd: Vec<f32>, mid: Vec<[f32; 5]> }
fn build(dir: &Path, ms: f64) -> Set {
    let (iv, src) = if ms <= 36e5 { ("5m", 3e5) } else { ("1h", 36e5) };
    let get = |c: &str| { let k = load(&dir.join(format!("{c}_{iv}.bin"))); if ms == src { k } else { agg(&k, src, ms) } };
    let mut s = Set { x: vec![], y: vec![], t: vec![], ret: vec![], mom: vec![], unseen: vec![], sd: vec![], mid: vec![] };
    let parts: Vec<Set> = std::thread::scope(|sc| {
        let hs: Vec<_> = TRAIN.iter().map(|c| (c, false)).chain(UNSEEN.iter().map(|c| (c, true))).map(|(c, un)| { let get = &get; sc.spawn(move || {
            let k = get(c);
            let mut s = Set { x: vec![], y: vec![], t: vec![], ret: vec![], mom: vec![], unseen: vec![], sd: vec![], mid: vec![] };
            let k5 = if ms == 18e5 || ms == 36e5 { load(&dir.join(format!("{c}_5m.bin"))) } else { vec![] };
            let ki: std::collections::HashMap<i64, usize> = k5.iter().enumerate().map(|(i, b)| (b.t as i64, i)).collect();
            for i in W - 1..k.len().saturating_sub(1) {
                let n = &k[i + 1];
                if n.c == n.o || k[i].t - k[i + 1 - W].t != ms * (W - 1) as f64 || n.t - k[i].t != ms { continue; }
                let (f, sd) = feat(&k[i + 1 - W..=i]);
                s.mom.push(f[8]);
                s.sd.push(sd as f32);
                let mut mid = [f32::NAN; 5];
                for (q, m) in mid.iter_mut().enumerate() { if let Some(&j) = ki.get(&((n.t + ms * (q + 1) as f64 / 6.0 - 3e5) as i64)) { *m = (k5[j].c / n.o).ln() as f32; } }
                s.mid.push(mid);
                s.x.push(f); s.y.push((n.c > n.o) as u8); s.t.push(n.t); s.ret.push(((n.c / n.o).ln() * 1e4) as f32); s.unseen.push(un);
            }
            s
        }) }).collect();
        hs.into_iter().map(|h| h.join().unwrap()).collect()
    });
    for p in parts { s.x.extend(p.x); s.y.extend(p.y); s.t.extend(p.t); s.ret.extend(p.ret); s.mom.extend(p.mom); s.unseen.extend(p.unseen); s.sd.extend(p.sd); s.mid.extend(p.mid); }
    s
}

struct Prm { trees: usize, depth: usize, lr: f64, l2: f64 }
/// 대칭 나무 부스팅 (로그 손실). feats = 쓸 특징 번호
fn boost(s: &Set, idx: &[u32], feats: &[usize], p: &Prm) -> Trees {
    let n = idx.len();
    const NB: usize = 64;
    // 분위수 경계
    let step = (n / 100_000).max(1);
    let cuts: Vec<Vec<f32>> = feats.iter().map(|&f| {
        let mut v: Vec<f32> = idx.iter().step_by(step).map(|&i| s.x[i as usize][f]).collect();
        v.sort_by(|a, b| a.total_cmp(b));
        let mut c: Vec<f32> = (1..NB).map(|q| v[q * v.len() / NB]).collect();
        c.dedup();
        c
    }).collect();
    let mut bins: Vec<Vec<u8>> = vec![vec![]; feats.len()];
    let nth = 14usize;
    let ch = feats.len().div_ceil(nth);
    std::thread::scope(|sc| for (q, b) in bins.chunks_mut(ch).enumerate() { let cuts = &cuts; sc.spawn(move || for (j, col) in b.iter_mut().enumerate() {
        let fi = q * ch + j;
        *col = idx.iter().map(|&i| cuts[fi].partition_point(|&c| c < s.x[i as usize][feats[fi]]) as u8).collect();
    }); });
    let y: Vec<f32> = idx.iter().map(|&i| s.y[i as usize] as f32).collect();
    let my = y.iter().map(|&v| v as f64).sum::<f64>() / n as f64;
    let mut m = Trees { bias: (my / (1.0 - my)).ln(), depth: p.depth, ..Default::default() };
    let mut sc = vec![m.bias as f32; n];
    let (mut g, mut h) = (vec![0f32; n], vec![0f32; n]);
    let mut leaf = vec![0u8; n];
    let mut rng = 0x9E3779B97F4A7C15u64;
    for _ in 0..p.trees {
        for i in 0..n { let q = 1.0 / (1.0 + (-sc[i]).exp()); g[i] = y[i] - q; h[i] = q * (1.0 - q); }
        // 묶음(블록) 표본 50%
        let mut rows: Vec<u32> = Vec::with_capacity(n);
        for b in 0..n.div_ceil(64) { rng ^= rng << 13; rng ^= rng >> 7; rng ^= rng << 17; if rng >> 63 == 1 { rows.extend((b * 64..(b * 64 + 64).min(n)).map(|i| i as u32)); } }
        leaf.iter_mut().for_each(|l| *l = 0);
        for d in 0..p.depth {
            let nl = 1usize << d;
            let best: Vec<(f64, usize, usize)> = std::thread::scope(|scp| {
                let hs: Vec<_> = bins.chunks(ch).enumerate().map(|(q, bs)| { let (g, h, leaf, rows, cuts) = (&g, &h, &leaf, &rows, &cuts); scp.spawn(move || {
                    let mut best = (f64::MIN, 0, 0);
                    for (j, col) in bs.iter().enumerate() {
                        let mut hi = vec![(0f64, 0f64); nl * NB];
                        for &i in rows { let i = i as usize; let e = &mut hi[leaf[i] as usize * NB + col[i] as usize]; e.0 += g[i] as f64; e.1 += h[i] as f64; }
                        let mut gain = vec![0f64; NB];
                        for l in 0..nl {
                            let hh = &hi[l * NB..(l + 1) * NB];
                            let (tg, th) = hh.iter().fold((0.0, 0.0), |a, b| (a.0 + b.0, a.1 + b.1));
                            let (mut a, mut b) = (0.0, 0.0);
                            for c in 0..cuts[q * ch + j].len() { a += hh[c].0; b += hh[c].1; gain[c] += a * a / (b + p.l2) + (tg - a) * (tg - a) / (th - b + p.l2); }
                        }
                        for c in 0..cuts[q * ch + j].len() { if gain[c] > best.0 { best = (gain[c], q * ch + j, c); } }
                    }
                    best
                }) }).collect();
                hs.into_iter().map(|h| h.join().unwrap()).collect()
            });
            let b = best.into_iter().max_by(|a, b| a.0.total_cmp(&b.0)).unwrap();
            m.split.push((feats[b.1], cuts[b.1][b.2]));
            let col = &bins[b.1];
            for i in 0..n { if col[i] as usize > b.2 { leaf[i] |= 1 << d; } }
        }
        let nl = 1usize << p.depth;
        let mut a = vec![(0f64, 0f64); nl];
        for &i in &rows { let e = &mut a[leaf[i as usize] as usize]; e.0 += g[i as usize] as f64; e.1 += h[i as usize] as f64; }
        let lv: Vec<f64> = a.iter().map(|(g, h)| p.lr * g / (h + p.l2)).collect();
        for i in 0..n { sc[i] += lv[leaf[i] as usize] as f32; }
        m.leaf.extend(lv);
    }
    m
}
/// 릿지 로지스틱 (표준화 + 뉴턴)
fn logistic(s: &Set, idx: &[u32], feats: &[usize]) -> (Vec<f64>, Vec<f64>, Vec<f64>) {
    let (n, d) = (idx.len() as f64, feats.len() + 1);
    let mu: Vec<f64> = feats.iter().map(|&f| idx.iter().map(|&i| s.x[i as usize][f] as f64).sum::<f64>() / n).collect();
    let sd: Vec<f64> = feats.iter().zip(&mu).map(|(&f, m)| (idx.iter().map(|&i| (s.x[i as usize][f] as f64 - m).powi(2)).sum::<f64>() / n).sqrt().max(1e-9)).collect();
    let row = |x: &[f32]| -> Vec<f64> { let mut v: Vec<f64> = feats.iter().enumerate().map(|(j, &f)| ((x[f] as f64 - mu[j]) / sd[j]).clamp(-4.0, 4.0)).collect(); v.push(1.0); v };
    let mut w = vec![0f64; d];
    for _ in 0..4 {
        let parts: Vec<(Vec<f64>, Vec<f64>)> = std::thread::scope(|sc| { let hs: Vec<_> = idx.chunks(idx.len().div_ceil(14)).map(|c| { let (w, row) = (&w, &row); sc.spawn(move || {
            let (mut g, mut h) = (vec![0f64; d], vec![0f64; d * d]);
            for &i in c { let x = row(&s.x[i as usize]); let z: f64 = x.iter().zip(w).map(|(a, b)| a * b).sum(); let p = 1.0 / (1.0 + (-z).exp()); let e = s.y[i as usize] as f64 - p; let q = p * (1.0 - p);
                for a in 0..d { g[a] += e * x[a]; let t = q * x[a]; for b in 0..=a { h[a * d + b] += t * x[b]; } } }
            (g, h)
        }) }).collect(); hs.into_iter().map(|h| h.join().unwrap()).collect() });
        let (mut g, mut h) = (vec![0f64; d], vec![0f64; d * d]);
        for (a, b) in parts { for i in 0..d { g[i] += a[i]; } for i in 0..d * d { h[i] += b[i]; } }
        let lam = 1e-3 * n * 0.25;
        for a in 0..d { for b in 0..a { h[b * d + a] = h[a * d + b]; } if a + 1 < d { h[a * d + a] += lam; g[a] -= lam * w[a]; } }
        // 가우스 소거
        for c in 0..d { let pv = h[c * d + c].max(1e-9); for r in c + 1..d { let f = h[r * d + c] / pv; for q in c..d { h[r * d + q] -= f * h[c * d + q]; } g[r] -= f * g[c]; } }
        for c in (0..d).rev() { let mut v = g[c]; for q in c + 1..d { v -= h[c * d + q] * g[q]; } g[c] = v / h[c * d + c].max(1e-9); }
        for a in 0..d { w[a] += g[a]; }
    }
    (mu, sd, w)
}

/// 맞힌 비율·건수·50% 대비 z(날짜 묶음 표준오차)·예측 방향 평균 수익(bp)
fn hit(s: &Set, it: impl Iterator<Item = (usize, bool)>) -> (f64, usize, f64, f64) {
    let mut days: BTreeMap<i64, (f64, f64)> = BTreeMap::new();
    let (mut n, mut k, mut bp) = (0usize, 0usize, 0f64);
    for (i, up) in it { let ok = up == (s.y[i] == 1); n += 1; k += ok as usize; bp += if up { s.ret[i] } else { -s.ret[i] } as f64; let e = days.entry((s.t[i] / DAY) as i64).or_default(); e.0 += ok as u8 as f64 - 0.5; e.1 += 1.0; }
    if n == 0 { return (f64::NAN, 0, 0.0, 0.0); }
    let a = k as f64 / n as f64;
    let se = days.values().map(|(x, m)| (x - (a - 0.5) * m).powi(2)).sum::<f64>().sqrt() / n as f64;
    (a, n, (a - 0.5) / se.max(1e-9), bp / n as f64)
}
fn scores(s: &Set, idx: &[u32], m: &Model) -> Vec<f64> {
    std::thread::scope(|scp| { let hs: Vec<_> = idx.chunks(idx.len().div_ceil(14).max(1)).map(|c| scp.spawn(move || c.iter().map(|&i| m.score(&s.x[i as usize])).collect::<Vec<_>>())).collect(); hs.into_iter().flat_map(|h| h.join().unwrap()).collect() })
}
fn fit(s: &Set, idx: &[u32]) -> Model {
    let f: Vec<usize> = (0..NF).collect();
    let (mu, sd, w) = logistic(s, idx, &f);
    let mut m = Model { trees: boost(s, idx, &f, &Prm { trees: 150, depth: 4, lr: 0.05, l2: 300.0 }), mu, sd, w, t1: 0.0, t2: 0.0 };
    // 저장하는 자릿수로 맞춰서 시험하는 모델과 앱에 넣는 모델이 같게 한다
    let r = |v: &mut Vec<f64>| v.iter_mut().for_each(|x| *x = format!("{:.6e}", x).parse().unwrap());
    r(&mut m.mu); r(&mut m.sd); r(&mut m.w); r(&mut m.trees.leaf);
    m
}
fn show(tag: &str, r: (f64, usize, f64, f64), all: usize) { println!("  {tag:<30} {:.1}% · {}번(전체의 {:.1}%) · z {:.1} · 한 번 평균 {:+.1}bp", r.0 * 100.0, r.1, r.1 as f64 / all as f64 * 100.0, r.2, r.3); }
fn finale(dir: &Path, out: Option<&String>) {
    let mut js = serde_json::Map::new();
    for (tf, ms) in TFS {
        let s = build(dir, ms);
        let pick = |a: f64, b: f64, un: bool| -> Vec<u32> { (0..s.y.len()).filter(|&i| s.t[i] >= a && s.t[i] < b && s.unseen[i] == un).map(|i| i as u32).collect() };
        let (seen, uns) = (pick(T_TEST, f64::MAX, false), pick(T_TEST, f64::MAX, true));
        println!("== {tf} · 마지막 시험 2026-07-01 이후");
        for (nm, id) in [("학습한 코인", &seen), ("처음 보는 코인", &uns)] {
            show(&format!("예전 규칙 · {nm}"), hit(&s, id.iter().filter(|&&i| s.mom[i as usize].abs() > 1.5).map(|&i| (i as usize, s.mom[i as usize] < 0.0))), id.len());
        }
        if ms > 36e5 { continue; }
        let va = pick(T_VAL, T_TEST, false);
        let a = fit(&s, &pick(0.0, T_VAL, false));
        let mut z: Vec<f64> = scores(&s, &va, &a).iter().map(|x| x.abs()).collect();
        z.sort_by(|x, y| y.total_cmp(x));
        let mut m = fit(&s, &pick(0.0, T_TEST, false));
        m.t1 = format!("{:.4}", z[z.len() / 10]).parse().unwrap();
        m.t2 = format!("{:.4}", z[z.len() * 3 / 100]).parse().unwrap();
        let mut rec = serde_json::Map::new();
        for (nm, id, key) in [("학습한 코인", &seen, "seen"), ("처음 보는 코인", &uns, "unseen")] {
            let sc = scores(&s, id, &m);
            let br = sc.iter().zip(id).map(|(z, &i)| (1.0 / (1.0 + (-z).exp()) - s.y[i as usize] as f64).powi(2)).sum::<f64>() / id.len() as f64;
            println!("  {nm} 브라이어 {br:.5}");
            for (tn, th) in [("전체", 0.0), ("신호", m.t1), ("강한 신호", m.t2)] {
                let r = hit(&s, sc.iter().zip(id).filter(|(z, _)| z.abs() >= th).map(|(z, &i)| (i as usize, *z > 0.0)));
                let say = sc.iter().filter(|z| z.abs() >= th).map(|z| 1.0 / (1.0 + (-z.abs()).exp())).sum::<f64>() / r.1.max(1) as f64;
                show(&format!("새 모델 {tn} · {nm}(말한 확률 {:.1}%)", say * 100.0), r, id.len());
                rec.insert(format!("{key}_{}", if th == 0.0 { "all" } else if th == m.t1 { "t1" } else { "t2" }), serde_json::json!([format!("{:.4}", r.0).parse::<f64>().unwrap(), r.1]));
            }
            // 봉이 진행되는 동안의 마감 확률
            if ms > 3e5 { for q in 0..5 {
                let rem = 1.0 - (q + 1) as f64 / 6.0;
                let (mut n, mut ok, mut say, mut hn, mut hk, mut hs) = (0.0, 0.0, 0.0, 0.0, 0.0, 0.0);
                for (z, &i) in sc.iter().zip(id) { let i = i as usize; let x = s.mid[i][q] as f64; if !x.is_finite() { continue; }
                    let bp = s.sd[i] as f64 * 1e4;
                    let p = sq_core::engine::fair_value(1.0 / (1.0 + (-z).exp()), bp, 1.0, x.exp(), rem);
                    let (c, o) = (p.max(1.0 - p), ((p > 0.5) == (s.y[i] == 1)) as u8 as f64);
                    n += 1.0; ok += o; say += c; if c >= 0.8 { hn += 1.0; hk += o; hs += c; } }
                println!("    봉 {:.0}% 지났을 때 맞힘 {:.1}%(말한 확률 {:.1}%) · 80% 넘게 말한 때 {:.1}%(말한 확률 {:.1}%, 전체의 {:.0}%)", (1.0 - rem) * 100.0, ok / n * 100.0, say / n * 100.0, hk / hn * 100.0, hs / hn * 100.0, hn / n * 100.0);
                if key == "seen" { rec.insert(format!("mid{}", q + 1), serde_json::json!(format!("{:.3}", ok / n).parse::<f64>().unwrap())); }
            } }
        }
        let r6 = |v: &Vec<f64>| serde_json::json!(v);
        js.insert(format!("{ms}"), serde_json::json!({ "bias": m.trees.bias, "depth": m.trees.depth, "split": m.trees.split.iter().flat_map(|s| [s.0 as f64, s.1.to_string().parse::<f64>().unwrap()]).collect::<Vec<f64>>(), "leaf": r6(&m.trees.leaf), "mu": r6(&m.mu), "sd": r6(&m.sd), "w": r6(&m.w), "t1": m.t1, "t2": m.t2, "test": rec }));
    }
    if let Some(o) = out { fs::write(o, serde_json::to_string(&js).unwrap()).unwrap(); println!("저장 {o}"); }
}
fn main() {
    let a: Vec<String> = std::env::args().collect();
    match (a.get(1).map(|s| s.as_str()), a.get(2)) {
        (Some("fetch"), Some(d)) => fetch(Path::new(d)),
        (Some("final"), Some(d)) => finale(Path::new(d), a.get(3)),
        _ => eprintln!("fetch <캐시폴더> | final <캐시폴더> [모델 파일]"),
    }
}
