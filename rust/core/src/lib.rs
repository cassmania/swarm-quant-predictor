//! 군집 퀀트 예측기 핵심 계산 (Rust).
//! engine: 예측 모델 계산 · data: 공개 시세 불러오기 · store: 기록 저장
pub mod data;
pub mod edge;
pub mod engine;
pub mod live;
pub mod store;

use engine::{Candle, Opt};
use serde_json::Value;

/// 화면에서 받은 [[t,o,h,l,c,v], …] 를 캔들로
pub fn candles_from(rows: &[[f64; 6]]) -> Vec<Candle> {
    rows.iter().map(|r| Candle { t: r[0], o: r[1], h: r[2], l: r[3], c: r[4], v: r[5] }).collect()
}
pub fn rows_from(k: &[Candle]) -> Vec<[f64; 6]> {
    k.iter().map(|c| [c.t, c.o, c.h, c.l, c.c, c.v]).collect()
}
/// 화면 설정(JSON) → 계산 설정
pub fn opt_from(v: &Value) -> Opt {
    let d = Opt::default();
    let u = |k: &str, dv: usize, lo: usize, hi: usize| v.get(k).and_then(|x| x.as_f64()).map(|x| (x as usize).clamp(lo, hi)).unwrap_or(dv);
    Opt {
        agents: u("agents", d.agents, 50, 20000),
        rounds: u("rounds", d.rounds, 1, 100),
        paths: u("paths", d.paths, 100, 50000),
        horizon: u("horizon", d.horizon, 1, 60),
        vwap_n: u("vwapN", d.vwap_n, 5, 2000),
        seed: v.get("seed").and_then(|x| x.as_f64()).unwrap_or(d.seed),
        lite: v.get("lite").and_then(|x| x.as_bool()).unwrap_or(false),
    }
}

/// 실행 파일 점검: 가상 데이터로 엔진을 돌리고, 가능하면 실제 시세도 받아 본다.
pub fn selftest() -> String {
    let mut out = vec![];
    let k = engine::demo_candles(101.0, 48000.0, 1000, 300000.0, 1.7e12);
    let t = std::time::Instant::now();
    match engine::analyze(&k[..999], &Opt::default()) {
        Ok(r) => out.push(format!("엔진 OK · 가상 데이터 상승 확률 {:.4} · {}ms", r["pEns"].as_f64().unwrap_or(0.0), t.elapsed().as_millis())),
        Err(e) => out.push(format!("엔진 오류: {}", e)),
    }
    let t = std::time::Instant::now();
    match data::klines("BTCUSDT", "5m", 1000) {
        Ok((k, src)) => {
            out.push(format!("시세 OK · {} · BTCUSDT 5분봉 {}개 · 마지막 종가 {} · {}ms", src, k.len(), k.last().map(|c| c.c).unwrap_or(0.0), t.elapsed().as_millis()));
            let t = std::time::Instant::now();
            if let Ok(r) = engine::analyze(&k[..k.len() - 1], &Opt::default()) {
                out.push(format!("실제 시세 분석 OK · 상승 확률 {:.4} · 판단 {} · {}ms", r["pEns"].as_f64().unwrap_or(0.0), r["decision"].as_str().unwrap_or(""), t.elapsed().as_millis()));
            }
        }
        Err(e) => out.push(format!("시세 받기 실패: {}", e)),
    }
    out.join("\n")
}
