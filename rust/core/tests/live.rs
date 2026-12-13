//! 실시간 시세 시험: 가짜 거래소(웹소켓·REST)를 이 컴퓨터 안에 띄워서
//! Rust 스레드가 실제로 시세를 계속 받아 넘기는지, 막히면 조회로 바뀌는지, 코인을 바꾸면 다시 구독하는지 본다.
use serde_json::{json, Value};
use sq_core::live::{Live, Sources, Src};
use std::io::{Read, Write};
use std::net::TcpListener;
use std::sync::mpsc;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

fn collect(rx: &mpsc::Receiver<Value>, dur: Duration) -> Vec<Value> {
    let t = Instant::now();
    let mut out = vec![];
    while t.elapsed() < dur {
        if let Ok(v) = rx.recv_timeout(Duration::from_millis(50)) {
            out.push(v);
        }
    }
    out
}

/// 바이낸스처럼 캔들을 0.1초마다 보내는 가짜 웹소켓 서버. 받은 주소(path)를 기록한다.
fn fake_binance_ws() -> (String, Arc<Mutex<Vec<String>>>) {
    let l = TcpListener::bind("127.0.0.1:0").unwrap();
    let addr = format!("ws://{}", l.local_addr().unwrap());
    let paths = Arc::new(Mutex::new(vec![]));
    let p2 = paths.clone();
    std::thread::spawn(move || {
        for s in l.incoming().flatten() {
            let p3 = p2.clone();
            std::thread::spawn(move || {
                let mut path = String::new();
                let cb = |req: &tungstenite::handshake::server::Request, resp| {
                    path = req.uri().to_string();
                    Ok(resp)
                };
                let mut ws = match tungstenite::accept_hdr(s, cb) {
                    Ok(ws) => ws,
                    Err(_) => return,
                };
                p3.lock().unwrap().push(path.clone());
                let sym = if path.contains("ethusdt") { "ETHUSDT" } else { "BTCUSDT" };
                let t0 = 1_800_000_000_000f64;
                for i in 0..200 {
                    let c = 100.0 + i as f64 * 0.5;
                    let closed = i == 4;
                    let t = if i > 4 { t0 + 300_000.0 } else { t0 };
                    let m = json!({"stream": format!("{}@kline_5m", sym.to_lowercase()), "data": {"e":"kline","s":sym,"k":{"t":t,"s":sym,"i":"5m","o":"100","h":format!("{}", c.max(100.0)),"l":"99","c":format!("{c}"),"v":format!("{}", i),"x":closed}}});
                    if ws.send(tungstenite::Message::text(m.to_string())).is_err() {
                        return;
                    }
                    std::thread::sleep(Duration::from_millis(100));
                }
            });
        }
    });
    (addr, paths)
}

/// 바이낸스 REST 처럼 답하는 가짜 HTTP 서버
fn fake_binance_rest() -> (String, Arc<Mutex<usize>>) {
    let l = TcpListener::bind("127.0.0.1:0").unwrap();
    let addr = format!("http://{}", l.local_addr().unwrap());
    let hits = Arc::new(Mutex::new(0usize));
    let h2 = hits.clone();
    std::thread::spawn(move || {
        for mut s in l.incoming().flatten() {
            let mut buf = [0u8; 4096];
            let n = s.read(&mut buf).unwrap_or(0);
            let req = String::from_utf8_lossy(&buf[..n]).to_string();
            let mut h = h2.lock().unwrap();
            *h += 1;
            let p = 200.0 + *h as f64;
            let body = if req.contains("/klines") {
                json!([[1_800_000_000_000u64, "199", "210", "198", "205", "10"], [1_800_000_300_000u64, "205", format!("{p}"), "204", format!("{p}"), "1"]]).to_string()
            } else {
                json!([{"symbol":"BTCUSDT","price":format!("{p}")},{"symbol":"ETHUSDT","price":"10.5"}]).to_string()
            };
            let _ = write!(s, "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}", body.len(), body);
        }
    });
    (addr, hits)
}

fn dead_ws() -> String {
    // 열었다 바로 닫은 포트 → 연결 거부
    let l = TcpListener::bind("127.0.0.1:0").unwrap();
    let a = format!("ws://{}", l.local_addr().unwrap());
    drop(l);
    a
}

#[test]
fn websocket_streams_ticks_and_resubscribes() {
    let (url, paths) = fake_binance_ws();
    let src = Sources { ws: vec![("가짜 바이낸스".into(), Src::BinanceWs(url))], poll: vec![], poll_every: Duration::from_millis(300), silence: Duration::from_secs(5), poll_round: Duration::from_secs(2) };
    let (tx, rx) = mpsc::channel();
    let tx = Mutex::new(tx);
    let live = Live::start(src, move |v| {
        let _ = tx.lock().unwrap().send(v);
    });
    live.watch(&["BTCUSDT".into(), "ETHUSDT".into()], "5m");
    let evs = collect(&rx, Duration::from_millis(1500));
    let ks: Vec<&Value> = evs.iter().filter(|v| v["type"] == "k").collect();
    let closes: Vec<f64> = ks.iter().map(|v| v["k"][4].as_f64().unwrap()).collect();
    println!("[실시간] 1.5초 동안 캔들 {}개 받음 · 종가 {:?}", ks.len(), &closes[..closes.len().min(8)]);
    assert!(ks.len() >= 8, "캔들이 계속 와야 함");
    assert!(closes.windows(2).any(|w| w[1] != w[0]), "가격이 바뀌어야 함");
    assert!(ks.iter().any(|v| v["x"] == true), "봉 마감 신호가 와야 함");
    assert!(evs.iter().any(|v| v["type"] == "st" && v["state"] == "ok"), "연결됨 상태");
    let p0 = paths.lock().unwrap()[0].clone();
    println!("[실시간] 구독 주소 {p0}");
    assert!(p0.contains("btcusdt@kline_5m") && p0.contains("ethusdt@kline_5m"));

    // 코인·봉 단위를 바꾸면 새로 구독
    live.watch(&["ETHUSDT".into()], "1h");
    let evs = collect(&rx, Duration::from_millis(1200));
    let ps = paths.lock().unwrap().clone();
    println!("[실시간] 바꾼 뒤 구독 주소 {}", ps.last().unwrap());
    assert!(ps.len() >= 2 && ps.last().unwrap().contains("ethusdt@kline_1h") && !ps.last().unwrap().contains("btcusdt"));
    assert!(evs.iter().any(|v| v["type"] == "k" && v["s"] == "ETHUSDT"));
    live.stop();
}

#[test]
fn falls_back_to_polling_when_websockets_blocked() {
    let (rest, hits) = fake_binance_rest();
    let src = Sources {
        ws: vec![("막힌 웹소켓1".into(), Src::BinanceWs(dead_ws())), ("막힌 웹소켓2".into(), Src::OkxWs(dead_ws()))],
        poll: vec![("가짜 조회".into(), Src::BinanceRest(rest))],
        poll_every: Duration::from_millis(250),
        silence: Duration::from_secs(5),
        poll_round: Duration::from_secs(30),
    };
    let (tx, rx) = mpsc::channel();
    let tx = Mutex::new(tx);
    let live = Live::start(src, move |v| {
        let _ = tx.lock().unwrap().send(v);
    });
    live.watch(&["BTCUSDT".into(), "ETHUSDT".into()], "5m");
    let evs = collect(&rx, Duration::from_millis(2000));
    let px: Vec<f64> = evs.iter().filter(|v| v["type"] == "px" && v["s"] == "BTCUSDT").map(|v| v["p"].as_f64().unwrap()).collect();
    let st: Vec<String> = evs.iter().filter(|v| v["type"] == "st").map(|v| format!("{}:{}", v["state"].as_str().unwrap(), v["src"].as_str().unwrap())).collect();
    println!("[조회] 상태 {:?}", st);
    println!("[조회] 2초 동안 BTC 현재가 {}번 · {:?} · 요청 {}번", px.len(), &px[..px.len().min(6)], hits.lock().unwrap());
    assert!(st.iter().any(|s| s.starts_with("retry:막힌 웹소켓1")));
    assert!(st.iter().any(|s| s == "poll:가짜 조회"));
    assert!(px.len() >= 4 && px.windows(2).any(|w| w[1] != w[0]), "조회로 가격이 계속 바뀌어야 함");
    assert!(evs.iter().any(|v| v["type"] == "k" && v["x"] == false), "선택 코인은 진행 중인 봉까지");
    live.stop();
}

#[test]
fn parses_okx_and_bybit() {
    let o = sq_core::live::parse_ws(&Src::OkxWs(String::new()), r#"{"arg":{"channel":"tickers","instId":"BTC-USDT"},"data":[{"instId":"BTC-USDT","last":"91234.5"}]}"#, "OKX");
    assert_eq!(o[0]["s"], "BTCUSDT");
    assert_eq!(o[0]["p"], 91234.5);
    let b = sq_core::live::parse_ws(&Src::BybitWs(String::new()), r#"{"topic":"tickers.ETHUSDT","type":"snapshot","data":{"symbol":"ETHUSDT","lastPrice":"3011.2"}}"#, "BYB");
    assert_eq!(b[0]["s"], "ETHUSDT");
    assert_eq!(b[0]["p"], 3011.2);
    assert!(sq_core::live::parse_ws(&Src::OkxWs(String::new()), r#"{"event":"subscribe"}"#, "OKX").is_empty());
}
