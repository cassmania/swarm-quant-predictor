//! 시세 불러오기: 바이낸스 → 바이낸스 공개 미러 → OKX → 바이비트 순서로 시도한다.
//! 거래소 계정·API 키는 쓰지 않는다 (공개 시세만 읽음, 주문 기능 없음).

use crate::engine::Candle;
use serde_json::{json, Value};
use std::time::Duration;

/// 지원하는 봉 단위
pub const TFS: [&str; 9] = ["5m", "30m", "1h", "4h", "8h", "12h", "1d", "1w", "1M"];

pub fn tf_ms(tf: &str) -> Option<f64> {
    Some(match tf {
        "5m" => 300_000.0,
        "30m" => 1_800_000.0,
        "1h" => 3_600_000.0,
        "4h" => 14_400_000.0,
        "8h" => 28_800_000.0,
        "12h" => 43_200_000.0,
        "1d" => 86_400_000.0,
        "1w" => 604_800_000.0,
        "1M" => 2_629_800_000.0,
        _ => return None,
    })
}

/// 봉 시작 시각 t 다음 봉의 시작 시각 (월봉은 달력 기준, UTC)
pub fn next_open(t: f64, tf: &str) -> f64 {
    if tf != "1M" {
        return t + tf_ms(tf).unwrap_or(300_000.0);
    }
    let days = (t / 86_400_000.0).floor() as i64;
    let (y, m, _) = civil_from_days(days);
    let (ny, nm) = if m == 12 { (y + 1, 1) } else { (y, m + 1) };
    days_from_civil(ny, nm, 1) as f64 * 86_400_000.0
}
fn days_from_civil(y: i64, m: u32, d: u32) -> i64 {
    let y = if m <= 2 { y - 1 } else { y };
    let era = if y >= 0 { y } else { y - 399 } / 400;
    let yoe = y - era * 400;
    let mp = (m as i64 + 9) % 12;
    let doy = (153 * mp + 2) / 5 + d as i64 - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146097 + doe - 719468
}
fn civil_from_days(z: i64) -> (i64, u32, u32) {
    let z = z + 719468;
    let era = if z >= 0 { z } else { z - 146096 } / 146097;
    let doe = z - era * 146097;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
    let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = (doy - (153 * mp + 2) / 5 + 1) as u32;
    let m = if mp < 10 { mp + 3 } else { mp - 9 } as u32;
    (if m <= 2 { y + 1 } else { y }, m, d)
}

pub(crate) fn agent() -> ureq::Agent {
    ureq::AgentBuilder::new().timeout_connect(Duration::from_secs(6)).timeout(Duration::from_secs(12)).user_agent("CoinPredict/1.0").build()
}
fn get(url: &str) -> Result<Value, String> {
    let r = agent().get(url).call().map_err(|e| short(&e.to_string()))?;
    r.into_json::<Value>().map_err(|e| short(&e.to_string()))
}
fn short(s: &str) -> String {
    s.chars().take(140).collect()
}
pub(crate) fn num(v: &Value) -> f64 {
    match v {
        Value::String(s) => s.parse().unwrap_or(f64::NAN),
        Value::Number(n) => n.as_f64().unwrap_or(f64::NAN),
        _ => f64::NAN,
    }
}
fn base_of(sym: &str) -> &str {
    sym.strip_suffix("USDT").unwrap_or(sym)
}
fn valid_sym(sym: &str) -> bool {
    !sym.is_empty() && sym.len() <= 24 && sym.chars().all(|c| c.is_ascii_uppercase() || c.is_ascii_digit())
}

/// 호가(가드 규칙용): 바이낸스 → 공개 미러. 최우선 호가·호가 차이·중간가 ±0.1% 안 물량(USDT)
pub fn book(sym: &str) -> Result<Value, String> {
    if !valid_sym(sym) {
        return Err("코인 이름이 이상해요".into());
    }
    let mut err = String::new();
    for h in ["https://api.binance.com", "https://data-api.binance.vision"] {
        match get(&format!("{}/api/v3/depth?symbol={}&limit=100", h, sym)) {
            Ok(v) => match book_sum(&v, 0.001) {
                Some(r) => return Ok(r),
                None => err = "호가 형식 오류".into(),
            },
            Err(e) => err = e,
        }
    }
    Err(err)
}
/// 웹판 Q.bookSum 과 같은 식
pub fn book_sum(v: &Value, band: f64) -> Option<Value> {
    let side = |k: &str| -> Vec<(f64, f64)> {
        v[k].as_array().map(|a| a.iter().map(|x| (num(&x[0]), num(&x[1]))).filter(|(p, q)| *p > 0.0 && *q >= 0.0).collect()).unwrap_or_default()
    };
    let (bids, asks) = (side("bids"), side("asks"));
    let (bid, ask) = (bids.first()?.0, asks.first()?.0);
    let mid = (bid + ask) / 2.0;
    let d_bid: f64 = bids.iter().filter(|(p, _)| *p >= mid * (1.0 - band)).map(|(p, q)| p * q).sum();
    let d_ask: f64 = asks.iter().filter(|(p, _)| *p <= mid * (1.0 + band)).map(|(p, q)| p * q).sum();
    Some(json!({ "bid": bid, "ask": ask, "spread": (ask - bid) / mid, "dBid": d_bid, "dAsk": d_ask }))
}

/// Kalshi(미국 규제 예측시장) 15분 "오를까?" 시장의 지금 회차. 공개 시세만 읽음(주문·계정 없음).
/// Polymarket 은 한국에서 막혀(HTTP 451) 이걸 쓴다.
pub fn kalshi(sym: &str) -> Result<Value, String> {
    let b = base_of(sym);
    if !KALSHI.contains(&b) {
        return Err("이 코인은 Kalshi 15분 시장이 없어요".into());
    }
    let v = get(&format!("https://api.elections.kalshi.com/trade-api/v2/markets?series_ticker=KX{}15M&status=open&limit=5", b))?;
    let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_err(|e| e.to_string())?.as_millis() as f64;
    parse_kalshi(&v, now).ok_or_else(|| "지금 열린 회차가 없어요".into())
}
pub const KALSHI: [&str; 5] = ["BTC", "ETH", "SOL", "XRP", "DOGE"];
pub fn parse_kalshi(v: &Value, now: f64) -> Option<Value> {
    for m in v["markets"].as_array()? {
        let (Some(o), Some(c)) = (m["open_time"].as_str().and_then(iso_ms), m["close_time"].as_str().and_then(iso_ms)) else { continue };
        if !(o <= now && now < c) {
            continue;
        }
        let (bid, ask) = (num(&m["yes_bid_dollars"]), num(&m["yes_ask_dollars"]));
        if !(bid >= 0.0 && ask > 0.0 && ask >= bid && ask <= 1.0) {
            continue;
        }
        return Some(json!({ "ticker": m["ticker"], "open": o, "close": c, "bid": bid, "ask": ask,
            "bidSz": num(&m["yes_bid_size_fp"]), "askSz": num(&m["yes_ask_size_fp"]), "strike": num(&m["floor_strike"]) }));
    }
    None
}
/// "2026-12-19T01:45:00Z" 또는 소수 초가 붙은 꼴 → 밀리초 (UTC)
fn iso_ms(s: &str) -> Option<f64> {
    let s = s.strip_suffix('Z')?;
    let (d, t) = s.split_once('T')?;
    let mut dp = d.split('-').map(|x| x.parse::<i64>().ok());
    let (y, mo, da) = (dp.next()??, dp.next()??, dp.next()??);
    let mut tp = t.split(':');
    let (h, mi) = (tp.next()?.parse::<f64>().ok()?, tp.next()?.parse::<f64>().ok()?);
    let sec = tp.next()?.parse::<f64>().ok()?;
    Some(days_from_civil(y, mo as u32, da as u32) as f64 * 86_400_000.0 + (h * 3600.0 + mi * 60.0 + sec) * 1000.0)
}

pub fn parse_binance(v: &Value) -> Vec<Candle> {
    v.as_array()
        .map(|a| a.iter().map(|x| Candle { t: num(&x[0]), o: num(&x[1]), h: num(&x[2]), l: num(&x[3]), c: num(&x[4]), v: num(&x[5]) }).collect())
        .unwrap_or_default()
}
pub fn parse_okx(v: &Value) -> Vec<Candle> {
    let mut o: Vec<Candle> = v["data"].as_array().map(|a| a.iter().map(|x| Candle { t: num(&x[0]), o: num(&x[1]), h: num(&x[2]), l: num(&x[3]), c: num(&x[4]), v: num(&x[5]) }).collect()).unwrap_or_default();
    o.reverse();
    o
}
pub fn parse_bybit(v: &Value) -> Vec<Candle> {
    let mut o: Vec<Candle> = v["result"]["list"].as_array().map(|a| a.iter().map(|x| Candle { t: num(&x[0]), o: num(&x[1]), h: num(&x[2]), l: num(&x[3]), c: num(&x[4]), v: num(&x[5]) }).collect()).unwrap_or_default();
    o.reverse();
    o
}
/// 4시간봉 두 개를 8시간봉 하나로 합친다 (UTC 0·8·16시 시작)
pub fn agg8h(k: &[Candle]) -> Vec<Candle> {
    let mut out: Vec<Candle> = vec![];
    for c in k {
        let b = (c.t / 28_800_000.0).floor() * 28_800_000.0;
        match out.last_mut() {
            Some(x) if x.t == b => {
                x.h = x.h.max(c.h);
                x.l = x.l.min(c.l);
                x.c = c.c;
                x.v += c.v;
            }
            _ => out.push(Candle { t: b, ..*c }),
        }
    }
    out
}

fn clean(mut k: Vec<Candle>) -> Vec<Candle> {
    k.retain(|c| c.t.is_finite() && c.c > 0.0 && c.o > 0.0 && c.h > 0.0 && c.l > 0.0 && c.v.is_finite());
    k.sort_by(|a, b| a.t.partial_cmp(&b.t).unwrap());
    k.dedup_by(|a, b| a.t == b.t);
    k
}

/// 캔들 불러오기. 돌려주는 값: (캔들, 출처 이름)
pub fn klines(sym: &str, tf: &str, limit: usize) -> Result<(Vec<Candle>, String), String> {
    if !valid_sym(sym) {
        return Err("코인 이름이 올바르지 않아요".into());
    }
    if tf_ms(tf).is_none() {
        return Err("지원하지 않는 봉 단위예요".into());
    }
    let limit = limit.clamp(50, 1000);
    let mut errs = vec![];
    for host in ["https://api.binance.com", "https://data-api.binance.vision"] {
        match get(&format!("{}/api/v3/klines?symbol={}&interval={}&limit={}", host, sym, tf, limit)) {
            Ok(v) => {
                let k = clean(parse_binance(&v));
                if k.len() >= 2 {
                    return Ok((k, if host.contains("vision") { "바이낸스 미러".into() } else { "바이낸스".into() }));
                }
                errs.push(format!("바이낸스: {}", short(&v.to_string())));
            }
            Err(e) => errs.push(format!("바이낸스: {}", e)),
        }
    }
    // OKX
    let okx_bar = match tf {
        "5m" => "5m",
        "30m" => "30m",
        "1h" => "1H",
        "4h" | "8h" => "4H",
        "12h" => "12Hutc",
        "1d" => "1Dutc",
        "1w" => "1Wutc",
        _ => "1Mutc",
    };
    let inst = format!("{}-USDT", base_of(sym));
    match get(&format!("https://www.okx.com/api/v5/market/candles?instId={}&bar={}&limit=300", inst, okx_bar)) {
        Ok(v) => {
            let mut k = clean(parse_okx(&v));
            if tf == "8h" {
                k = agg8h(&k);
            }
            if k.len() >= 2 {
                return Ok((k, "OKX".into()));
            }
            errs.push("OKX: 데이터 없음".into());
        }
        Err(e) => errs.push(format!("OKX: {}", e)),
    }
    // 바이비트
    let by = match tf {
        "5m" => "5",
        "30m" => "30",
        "1h" => "60",
        "4h" | "8h" => "240",
        "12h" => "720",
        "1d" => "D",
        "1w" => "W",
        _ => "M",
    };
    match get(&format!("https://api.bybit.com/v5/market/kline?category=spot&symbol={}&interval={}&limit={}", sym, by, limit)) {
        Ok(v) => {
            let mut k = clean(parse_bybit(&v));
            if tf == "8h" {
                k = agg8h(&k);
            }
            if k.len() >= 2 {
                return Ok((k, "바이비트".into()));
            }
            errs.push("바이비트: 데이터 없음".into());
        }
        Err(e) => errs.push(format!("바이비트: {}", e)),
    }
    Err(errs.join(" / "))
}

/// USDT 마켓 코인 목록 (거래대금 순)
/// 꺼져 있던 동안 따라잡기용: 시작~끝 사이 봉을 모두 받는다 (1m·15m·1h·4h, 최대 20쪽 × 1000개)
pub fn klines_range(sym: &str, iv: &str, start: f64, end: f64) -> Result<(Vec<Candle>, String), String> {
    if !valid_sym(sym) {
        return Err("코인 이름이 올바르지 않아요".into());
    }
    let ms = match iv {
        "1m" => 60_000.0,
        "15m" => 900_000.0,
        "1h" => 3_600_000.0,
        "4h" => 14_400_000.0,
        _ => return Err("지원하지 않는 봉 단위예요".into()),
    };
    if !(start.is_finite() && end.is_finite() && end > start) {
        return Err("기간이 올바르지 않아요".into());
    }
    let mut errs = vec![];
    for host in ["https://api.binance.com", "https://data-api.binance.vision"] {
        let mut all: Vec<Candle> = vec![];
        let mut from = (start / ms).floor() * ms;
        let mut ok = true;
        for _ in 0..20 {
            match get(&format!("{}/api/v3/klines?symbol={}&interval={}&startTime={}&endTime={}&limit=1000", host, sym, iv, from as i64, end as i64)) {
                Ok(v) => {
                    let k = parse_binance(&v);
                    let n = k.len();
                    if n == 0 && !v.is_array() {
                        errs.push(format!("바이낸스: {}", short(&v.to_string())));
                        ok = false;
                        break;
                    }
                    let last = k.last().map(|c| c.t).unwrap_or(end);
                    all.extend(k);
                    if n < 1000 || last + ms > end {
                        break;
                    }
                    from = last + ms;
                }
                Err(e) => {
                    errs.push(format!("바이낸스: {}", e));
                    ok = false;
                    break;
                }
            }
        }
        if ok {
            return Ok((clean(all), if host.contains("vision") { "바이낸스 미러".into() } else { "바이낸스".into() }));
        }
    }
    let code = match iv {
        "1m" => "1",
        "15m" => "15",
        "1h" => "60",
        _ => "240",
    };
    let mut all: Vec<Candle> = vec![];
    let mut to = end;
    for _ in 0..20 {
        match get(&format!("https://api.bybit.com/v5/market/kline?category=spot&symbol={}&interval={}&start={}&end={}&limit=1000", sym, code, start as i64, to as i64)) {
            Ok(v) => {
                let k = parse_bybit(&v);
                if k.is_empty() {
                    break;
                }
                let first = k[0].t;
                let n = k.len();
                all.extend(k);
                if n < 1000 || first - ms < start {
                    break;
                }
                to = first - 1.0;
            }
            Err(e) => {
                errs.push(format!("바이비트: {}", e));
                return Err(errs.join(" · "));
            }
        }
    }
    if all.is_empty() {
        return Err(if errs.is_empty() { "그 기간의 시세가 없어요".into() } else { errs.join(" · ") });
    }
    Ok((clean(all), "바이비트".into()))
}

pub fn tickers() -> Result<Value, String> {
    let mut rows: Vec<(String, f64, f64, f64)> = vec![];
    let mut src = String::new();
    for host in ["https://api.binance.com", "https://data-api.binance.vision"] {
        if let Ok(v) = get(&format!("{}/api/v3/ticker/24hr?type=MINI", host)) {
            if let Some(a) = v.as_array() {
                for x in a {
                    let s = x["symbol"].as_str().unwrap_or("");
                    if !s.ends_with("USDT") || s.len() < 5 {
                        continue;
                    }
                    let last = num(&x["lastPrice"]);
                    let open = num(&x["openPrice"]);
                    let qv = num(&x["quoteVolume"]);
                    if last > 0.0 && qv > 0.0 {
                        rows.push((s.to_string(), last, if open > 0.0 { (last / open - 1.0) * 100.0 } else { 0.0 }, qv));
                    }
                }
                src = "바이낸스".into();
                break;
            }
        }
    }
    if rows.is_empty() {
        if let Ok(v) = get("https://www.okx.com/api/v5/market/tickers?instType=SPOT") {
            for x in v["data"].as_array().cloned().unwrap_or_default() {
                let id = x["instId"].as_str().unwrap_or("");
                if let Some(b) = id.strip_suffix("-USDT") {
                    let last = num(&x["last"]);
                    let open = num(&x["sodUtc0"]);
                    let qv = num(&x["volCcy24h"]);
                    if last > 0.0 {
                        rows.push((format!("{}USDT", b), last, if open > 0.0 { (last / open - 1.0) * 100.0 } else { 0.0 }, qv));
                    }
                }
            }
            src = "OKX".into();
        }
    }
    if rows.is_empty() {
        return Err("코인 목록을 불러오지 못했어요".into());
    }
    rows.sort_by(|a, b| b.3.partial_cmp(&a.3).unwrap_or(std::cmp::Ordering::Equal));
    // 업비트 한글 이름 (없어도 됨)
    let mut ko = std::collections::HashMap::new();
    if let Ok(v) = get("https://api.upbit.com/v1/market/all") {
        for x in v.as_array().cloned().unwrap_or_default() {
            if let (Some(m), Some(n)) = (x["market"].as_str(), x["korean_name"].as_str()) {
                if let Some(b) = m.split('-').nth(1) {
                    ko.entry(b.to_string()).or_insert(n.to_string());
                }
            }
        }
    }
    let list: Vec<Value> = rows.iter().map(|r| json!({ "s": r.0, "b": base_of(&r.0), "ko": ko.get(base_of(&r.0)).cloned().unwrap_or_default(), "p": r.1, "ch": r.2, "qv": r.3 })).collect();
    Ok(json!({ "src": src, "list": list }))
}

/// 달러(USDT) → 원 환율 (업비트 KRW-USDT)
pub fn krw() -> Result<f64, String> {
    let v = get("https://api.upbit.com/v1/ticker?markets=KRW-USDT")?;
    let p = num(&v[0]["trade_price"]);
    if p > 0.0 { Ok(p) } else { Err("환율 없음".into()) }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn month_step() {
        // 2026-01-01 → 2026-02-01
        let jan = days_from_civil(2026, 1, 1) as f64 * 86_400_000.0;
        let feb = days_from_civil(2026, 2, 1) as f64 * 86_400_000.0;
        assert_eq!(next_open(jan, "1M"), feb);
        assert_eq!(civil_from_days(days_from_civil(2024, 12, 31)), (2024, 12, 31));
        let dec = days_from_civil(2025, 12, 1) as f64 * 86_400_000.0;
        assert_eq!(next_open(dec, "1M"), jan);
    }
    #[test]
    fn book_and_kalshi() {
        // 웹판 Q.bookSum 과 같은 값 (node 로 잰 값)
        let v = json!({"bids":[["100","1"],["99.95","2"],["99.8","5"]],"asks":[["100.02","3"],["100.1","1"],["100.3","9"]]});
        let r = book_sum(&v, 0.001).unwrap();
        assert!((r["dBid"].as_f64().unwrap() - 299.9).abs() < 1e-9);
        assert!((r["dAsk"].as_f64().unwrap() - 400.16).abs() < 1e-9);
        assert!((r["spread"].as_f64().unwrap() - 0.00019998000199976024).abs() < 1e-12);
        assert!(book_sum(&json!({"bids":[],"asks":[]}), 0.001).is_none());
        // Kalshi: 지금 시각이 열린 회차 안에 있을 때만 고른다
        let m = json!({"markets":[
            {"ticker":"OLD","open_time":"2026-12-19T01:15:00Z","close_time":"2026-12-19T01:30:00Z","yes_bid_dollars":"0.5","yes_ask_dollars":"0.52"},
            {"ticker":"NOW","open_time":"2026-12-19T01:30:00.5Z","close_time":"2026-12-19T01:45:00Z","yes_bid_dollars":"0.9170","yes_ask_dollars":"0.9180","yes_bid_size_fp":"482.01","floor_strike":46648.1}]});
        let open = iso_ms("2026-12-19T01:30:00Z").unwrap();
        assert_eq!(open, days_from_civil(2026, 12, 19) as f64 * 86_400_000.0 + 5_400_000.0);
        let k = parse_kalshi(&m, open + 60_000.0).unwrap();
        assert_eq!(k["ticker"], "NOW");
        assert_eq!(k["ask"].as_f64().unwrap(), 0.918);
        assert!(parse_kalshi(&m, open + 3_600_000.0).is_none());
    }
    /// 실제 네트워크 확인용: cargo test -p sq-core --release -- --ignored live_book_kalshi --nocapture
    #[test]
    #[ignore]
    fn live_book_kalshi() {
        let b = book("BTCUSDT").unwrap();
        println!("book {}", b);
        assert!(b["spread"].as_f64().unwrap() >= 0.0 && b["dAsk"].as_f64().unwrap() > 0.0);
        let k = kalshi("BTCUSDT").unwrap();
        println!("kalshi {}", k);
        assert!(k["ask"].as_f64().unwrap() > 0.0);
        assert!(kalshi("ADAUSDT").is_err());
    }
    #[test]
    fn parse_and_agg() {
        let v: Value = serde_json::from_str(r#"[[0,"1","2","0.5","1.5","10"],[14400000,"1.5","3","1","2","5"],[28800000,"2","2.5","1.8","2.2","1"]]"#).unwrap();
        let k = parse_binance(&v);
        assert_eq!(k.len(), 3);
        let a = agg8h(&k);
        assert_eq!(a.len(), 2);
        assert_eq!(a[0].h, 3.0);
        assert_eq!(a[0].c, 2.0);
        assert_eq!(a[0].v, 15.0);
        let okx: Value = serde_json::from_str(r#"{"data":[["2","1","1","1","1","1"],["1","1","1","1","1","1"]]}"#).unwrap();
        assert_eq!(parse_okx(&okx)[0].t, 1.0);
    }
    #[test]
    fn sym_check() {
        assert!(valid_sym("BTCUSDT"));
        assert!(!valid_sym("BTC/USDT&x=1"));
        assert!(klines("bad sym", "5m", 100).is_err());
    }
}
