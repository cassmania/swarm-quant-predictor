//! 실시간 시세 받기 (Rust 스레드 하나).
//! 순서: 바이낸스 웹소켓(캔들) → 바이낸스 미러 웹소켓 → OKX 웹소켓(현재가) → 바이비트 웹소켓(현재가)
//! → 전부 막히면 1.5초마다 REST 조회(바이낸스 → 미러 → OKX → 바이비트), 30초 뒤 웹소켓 다시 시도.
//! 받은 것은 emit(JSON) 으로 화면에 넘긴다:
//!   {"type":"k","s":"BTCUSDT","tf":"5m","k":[t,o,h,l,c,v],"x":봉마감여부,"src":이름}
//!   {"type":"px","s":"BTCUSDT","p":가격,"src":이름}
//!   {"type":"st","state":"ok|retry|poll|idle","src":이름,"msg":설명,"at":ms}
use crate::data::num;
use serde_json::{json, Value};
use std::io::ErrorKind;
use std::net::{TcpStream, ToSocketAddrs};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use tungstenite::client::IntoClientRequest;
use tungstenite::stream::MaybeTlsStream;
use tungstenite::{Message, WebSocket};

#[derive(Clone, Debug)]
pub enum Src {
    /// 바이낸스 결합 스트림 주소 (예: wss://stream.binance.com:9443)
    BinanceWs(String),
    OkxWs(String),
    BybitWs(String),
    /// 바이낸스 REST 주소 (예: https://api.binance.com)
    BinanceRest(String),
    OkxRest(String),
    BybitRest(String),
}

pub struct Sources {
    pub ws: Vec<(String, Src)>,
    pub poll: Vec<(String, Src)>,
    pub poll_every: Duration,
    /// 이 시간 동안 아무것도 안 오면 끊긴 것으로 보고 다음 곳으로
    pub silence: Duration,
    /// REST 조회만 하다가 웹소켓을 다시 시도하는 간격
    pub poll_round: Duration,
}

impl Sources {
    pub fn real() -> Self {
        let n = |s: &str| s.to_string();
        Sources {
            ws: vec![
                (n("바이낸스 웹소켓"), Src::BinanceWs(n("wss://stream.binance.com:9443"))),
                (n("바이낸스 미러 웹소켓"), Src::BinanceWs(n("wss://data-stream.binance.vision"))),
                (n("OKX 웹소켓"), Src::OkxWs(n("wss://ws.okx.com:8443/ws/v5/public"))),
                (n("바이비트 웹소켓"), Src::BybitWs(n("wss://stream.bybit.com/v5/public/spot"))),
            ],
            poll: vec![
                (n("바이낸스 조회"), Src::BinanceRest(n("https://api.binance.com"))),
                (n("바이낸스 미러 조회"), Src::BinanceRest(n("https://data-api.binance.vision"))),
                (n("OKX 조회"), Src::OkxRest(n("https://www.okx.com"))),
                (n("바이비트 조회"), Src::BybitRest(n("https://api.bybit.com"))),
            ],
            poll_every: Duration::from_millis(1500),
            silence: Duration::from_secs(20),
            poll_round: Duration::from_secs(30),
        }
    }
}

#[derive(Clone, Default, Debug)]
struct Watch {
    syms: Vec<String>,
    tf: String,
    gen: u64,
}

pub struct Live {
    w: Arc<Mutex<Watch>>,
    stop: Arc<AtomicBool>,
}

type Emit = Arc<dyn Fn(Value) + Send + Sync>;

fn now_ms() -> f64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as f64).unwrap_or(0.0)
}
fn valid(s: &str) -> bool {
    (5..=24).contains(&s.len()) && s.ends_with("USDT") && s.chars().all(|c| c.is_ascii_uppercase() || c.is_ascii_digit())
}
fn base(s: &str) -> &str {
    s.strip_suffix("USDT").unwrap_or(s)
}

impl Live {
    pub fn start(src: Sources, emit: impl Fn(Value) + Send + Sync + 'static) -> Live {
        let w = Arc::new(Mutex::new(Watch::default()));
        let stop = Arc::new(AtomicBool::new(false));
        let (w2, s2) = (w.clone(), stop.clone());
        let emit: Emit = Arc::new(emit);
        std::thread::Builder::new()
            .name("live".into())
            .spawn(move || run(src, w2, s2, emit))
            .expect("live thread");
        Live { w, stop }
    }
    /// 볼 코인과 봉 단위를 바꾼다. 첫 코인(선택한 코인)은 REST 조회 때 캔들까지 받는다.
    pub fn watch(&self, syms: &[String], tf: &str) -> usize {
        let mut list: Vec<String> = Vec::new();
        for s in syms {
            let u = s.to_ascii_uppercase();
            if valid(&u) && !list.contains(&u) && list.len() < 30 {
                list.push(u);
            }
        }
        let tf = if crate::data::TFS.contains(&tf) { tf.to_string() } else { "5m".to_string() };
        let mut g = self.w.lock().unwrap();
        if g.syms != list || g.tf != tf {
            g.syms = list;
            g.tf = tf;
            g.gen += 1;
        }
        g.syms.len()
    }
    pub fn stop(&self) {
        self.stop.store(true, Ordering::SeqCst);
    }
}

fn cur(w: &Arc<Mutex<Watch>>) -> Watch {
    w.lock().unwrap().clone()
}
fn status(emit: &Emit, state: &str, src: &str, msg: &str) {
    emit(json!({ "type": "st", "state": state, "src": src, "msg": msg, "at": now_ms() }));
}

enum End {
    Changed,
    Stopped,
    /// 연결 자체가 안 됨
    Failed(String),
    /// 받다가 끊김
    Dropped(String),
}

fn run(src: Sources, w: Arc<Mutex<Watch>>, stop: Arc<AtomicBool>, emit: Emit) {
    let mut idle_sent = false;
    'outer: loop {
        if stop.load(Ordering::SeqCst) {
            return;
        }
        let wt = cur(&w);
        if wt.syms.is_empty() {
            if !idle_sent {
                status(&emit, "idle", "", "볼 코인이 없어요");
                idle_sent = true;
            }
            std::thread::sleep(Duration::from_millis(250));
            continue;
        }
        idle_sent = false;
        for (name, s) in &src.ws {
            match run_ws(name, s, &wt, &src, &w, &stop, &emit) {
                End::Stopped => return,
                End::Changed => continue 'outer,
                End::Dropped(m) => {
                    status(&emit, "retry", name, &format!("끊겨서 다시 연결해요 · {m}"));
                    std::thread::sleep(Duration::from_millis(800));
                    continue 'outer;
                }
                End::Failed(m) => status(&emit, "retry", name, &format!("연결 안 됨 · {m}")),
            }
        }
        // 웹소켓이 모두 막힘 → REST 조회
        match run_poll(&src, &wt, &w, &stop, &emit) {
            End::Stopped => return,
            _ => continue 'outer,
        }
    }
}

fn changed(w: &Arc<Mutex<Watch>>, gen: u64) -> bool {
    w.lock().unwrap().gen != gen
}

fn connect(url: &str) -> Result<WebSocket<MaybeTlsStream<TcpStream>>, String> {
    let req = url.into_client_request().map_err(|e| e.to_string())?;
    let uri = req.uri().clone();
    let host = uri.host().ok_or("주소 없음")?.to_string();
    let port = uri.port_u16().unwrap_or(if uri.scheme_str() == Some("ws") { 80 } else { 443 });
    let addrs: Vec<_> = (host.as_str(), port).to_socket_addrs().map_err(|e| format!("이름 찾기 실패 {e}"))?.collect();
    let mut last = String::from("주소 없음");
    for a in addrs {
        match TcpStream::connect_timeout(&a, Duration::from_secs(6)) {
            Ok(tcp) => {
                tcp.set_nodelay(true).ok();
                tcp.set_read_timeout(Some(Duration::from_secs(8))).ok();
                tcp.set_write_timeout(Some(Duration::from_secs(8))).ok();
                let keep = tcp.try_clone().map_err(|e| e.to_string())?;
                let (ws, _) = tungstenite::client_tls_with_config(req, tcp, None, None).map_err(|e| e.to_string())?;
                // 이후에는 0.4초마다 깨어나서 설정 변경·종료를 확인
                keep.set_read_timeout(Some(Duration::from_millis(400))).ok();
                return Ok(ws);
            }
            Err(e) => last = e.to_string(),
        }
    }
    Err(last)
}

fn ws_url_and_subs(s: &Src, wt: &Watch) -> (String, Vec<String>) {
    match s {
        Src::BinanceWs(b) => {
            let streams: Vec<String> = wt.syms.iter().map(|x| format!("{}@kline_{}", x.to_ascii_lowercase(), wt.tf)).collect();
            (format!("{}/stream?streams={}", b.trim_end_matches('/'), streams.join("/")), vec![])
        }
        Src::OkxWs(u) => {
            let args: Vec<Value> = wt.syms.iter().map(|x| json!({ "channel": "tickers", "instId": format!("{}-USDT", base(x)) })).collect();
            (u.clone(), vec![json!({ "op": "subscribe", "args": args }).to_string()])
        }
        Src::BybitWs(u) => {
            let args: Vec<String> = wt.syms.iter().map(|x| format!("tickers.{x}")).collect();
            (u.clone(), args.chunks(10).map(|c| json!({ "op": "subscribe", "args": c }).to_string()).collect())
        }
        _ => (String::new(), vec![]),
    }
}

/// 웹소켓 글 하나 → 화면에 넘길 사건들
pub fn parse_ws(s: &Src, text: &str, src: &str) -> Vec<Value> {
    let v: Value = match serde_json::from_str(text) {
        Ok(v) => v,
        Err(_) => return vec![],
    };
    match s {
        Src::BinanceWs(_) => {
            let d = v.get("data").unwrap_or(&v);
            let k = match d.get("k") {
                Some(k) => k,
                None => return vec![],
            };
            let sym = k.get("s").or(d.get("s")).and_then(|x| x.as_str()).unwrap_or("");
            let row = [num(&k["t"]), num(&k["o"]), num(&k["h"]), num(&k["l"]), num(&k["c"]), num(&k["v"])];
            if sym.is_empty() || row.iter().any(|x| !x.is_finite()) {
                return vec![];
            }
            vec![json!({ "type": "k", "s": sym, "tf": k["i"], "k": row, "x": k["x"].as_bool().unwrap_or(false), "src": src })]
        }
        Src::OkxWs(_) => v
            .get("data")
            .and_then(|d| d.as_array())
            .map(|a| {
                a.iter()
                    .filter_map(|t| {
                        let id = t.get("instId")?.as_str()?;
                        let p = num(t.get("last")?);
                        (p.is_finite() && p > 0.0).then(|| json!({ "type": "px", "s": id.replace('-', ""), "p": p, "src": src }))
                    })
                    .collect()
            })
            .unwrap_or_default(),
        Src::BybitWs(_) => {
            let d = match v.get("data") {
                Some(d) => d,
                None => return vec![],
            };
            let sym = d.get("symbol").and_then(|x| x.as_str()).unwrap_or("");
            let p = d.get("lastPrice").map(num).unwrap_or(f64::NAN);
            if sym.is_empty() || !p.is_finite() || p <= 0.0 {
                return vec![];
            }
            vec![json!({ "type": "px", "s": sym, "p": p, "src": src })]
        }
        _ => vec![],
    }
}

fn run_ws(name: &str, s: &Src, wt: &Watch, src: &Sources, w: &Arc<Mutex<Watch>>, stop: &Arc<AtomicBool>, emit: &Emit) -> End {
    let (url, subs) = ws_url_and_subs(s, wt);
    let mut ws = match connect(&url) {
        Ok(ws) => ws,
        Err(e) => return End::Failed(e.chars().take(120).collect()),
    };
    for m in subs {
        if let Err(e) = ws.send(Message::text(m)) {
            return End::Failed(e.to_string());
        }
    }
    let mut got = false;
    let mut last_data = Instant::now();
    let mut last_ping = Instant::now();
    let end = |got: bool, m: String| if got { End::Dropped(m) } else { End::Failed(m) };
    loop {
        if stop.load(Ordering::SeqCst) {
            let _ = ws.close(None);
            return End::Stopped;
        }
        if changed(w, wt.gen) {
            let _ = ws.close(None);
            return End::Changed;
        }
        match ws.read() {
            Ok(Message::Text(t)) => {
                let evs = parse_ws(s, t.as_str(), name);
                if !evs.is_empty() {
                    last_data = Instant::now();
                    if !got {
                        got = true;
                        status(emit, "ok", name, &format!("{}개 코인 실시간 연결", wt.syms.len()));
                    }
                    for e in evs {
                        emit(e);
                    }
                }
            }
            Ok(Message::Close(_)) => return end(got, "서버가 연결을 닫음".into()),
            Ok(_) => {}
            Err(tungstenite::Error::Io(e)) if matches!(e.kind(), ErrorKind::WouldBlock | ErrorKind::TimedOut) => {}
            Err(e) => return end(got, e.to_string().chars().take(120).collect()),
        }
        if last_ping.elapsed() > Duration::from_secs(15) {
            last_ping = Instant::now();
            let r = match s {
                Src::OkxWs(_) => ws.send(Message::text("ping")),
                Src::BybitWs(_) => ws.send(Message::text(r#"{"op":"ping"}"#)),
                _ => ws.flush(),
            };
            if let Err(e) = r {
                if !matches!(&e, tungstenite::Error::Io(x) if matches!(x.kind(), ErrorKind::WouldBlock | ErrorKind::TimedOut)) {
                    return end(got, e.to_string());
                }
            }
        }
        if last_data.elapsed() > src.silence {
            let _ = ws.close(None);
            return end(got, format!("{}초 동안 시세가 안 옴", src.silence.as_secs()));
        }
    }
}

fn poll_agent() -> ureq::Agent {
    ureq::AgentBuilder::new().timeout_connect(Duration::from_secs(4)).timeout(Duration::from_secs(5)).user_agent("CoinPredict/1.0").build()
}
fn get(a: &ureq::Agent, url: &str) -> Result<Value, String> {
    a.get(url).call().map_err(|e| e.to_string().chars().take(120).collect::<String>())?.into_json::<Value>().map_err(|e| e.to_string())
}

/// REST 한 번 조회 → 사건들
fn poll_once(a: &ureq::Agent, s: &Src, wt: &Watch, name: &str) -> Result<Vec<Value>, String> {
    let mut out = Vec::new();
    match s {
        Src::BinanceRest(b) => {
            let b = b.trim_end_matches('/');
            // 선택한 코인(첫 번째)은 캔들까지
            if let Some(sel) = wt.syms.first() {
                let v = get(a, &format!("{b}/api/v3/klines?symbol={sel}&interval={}&limit=2", wt.tf))?;
                let rows = v.as_array().ok_or("캔들 형식이 달라요")?;
                for (i, r) in rows.iter().enumerate() {
                    let row = [num(&r[0]), num(&r[1]), num(&r[2]), num(&r[3]), num(&r[4]), num(&r[5])];
                    if row.iter().all(|x| x.is_finite()) {
                        out.push(json!({ "type": "k", "s": sel, "tf": wt.tf, "k": row, "x": i + 1 < rows.len(), "src": name }));
                    }
                }
            }
            let list = format!("[{}]", wt.syms.iter().map(|x| format!("%22{x}%22")).collect::<Vec<_>>().join(","));
            let v = get(a, &format!("{b}/api/v3/ticker/price?symbols={list}"))?;
            for t in v.as_array().ok_or("현재가 형식이 달라요")? {
                let (sym, p) = (t["symbol"].as_str().unwrap_or(""), num(&t["price"]));
                if !sym.is_empty() && p.is_finite() && p > 0.0 {
                    out.push(json!({ "type": "px", "s": sym, "p": p, "src": name }));
                }
            }
        }
        Src::OkxRest(b) => {
            for x in &wt.syms {
                let v = get(a, &format!("{}/api/v5/market/ticker?instId={}-USDT", b.trim_end_matches('/'), base(x)))?;
                let p = num(&v["data"][0]["last"]);
                if p.is_finite() && p > 0.0 {
                    out.push(json!({ "type": "px", "s": x, "p": p, "src": name }));
                }
            }
        }
        Src::BybitRest(b) => {
            for x in &wt.syms {
                let v = get(a, &format!("{}/v5/market/tickers?category=spot&symbol={x}", b.trim_end_matches('/')))?;
                let p = num(&v["result"]["list"][0]["lastPrice"]);
                if p.is_finite() && p > 0.0 {
                    out.push(json!({ "type": "px", "s": x, "p": p, "src": name }));
                }
            }
        }
        _ => return Err("조회 주소가 아니에요".into()),
    }
    if out.is_empty() {
        Err("받은 시세가 없어요".into())
    } else {
        Ok(out)
    }
}

fn run_poll(src: &Sources, wt: &Watch, w: &Arc<Mutex<Watch>>, stop: &Arc<AtomicBool>, emit: &Emit) -> End {
    if src.poll.is_empty() {
        std::thread::sleep(Duration::from_secs(2));
        return End::Failed("조회할 곳 없음".into());
    }
    let a = poll_agent();
    let started = Instant::now();
    let mut idx = 0usize;
    let mut announced = usize::MAX;
    while started.elapsed() < src.poll_round {
        if stop.load(Ordering::SeqCst) {
            return End::Stopped;
        }
        if changed(w, wt.gen) {
            return End::Changed;
        }
        let t0 = Instant::now();
        let mut ok = false;
        for k in 0..src.poll.len() {
            let i = (idx + k) % src.poll.len();
            let (name, s) = &src.poll[i];
            match poll_once(&a, s, wt, name) {
                Ok(evs) => {
                    if announced != i {
                        announced = i;
                        status(emit, "poll", name, &format!("웹소켓이 막혀 {:.1}초마다 조회해요", src.poll_every.as_secs_f64()));
                    }
                    for e in evs {
                        emit(e);
                    }
                    idx = i;
                    ok = true;
                    break;
                }
                Err(e) => {
                    if announced == i || announced == usize::MAX {
                        status(emit, "retry", name, &format!("조회 실패 · {e}"));
                        announced = usize::MAX - 1;
                    }
                }
            }
            if changed(w, wt.gen) || stop.load(Ordering::SeqCst) {
                break;
            }
        }
        if !ok {
            status(emit, "retry", "", "모든 거래소에 연결할 수 없어요 · 인터넷을 확인해 주세요");
        }
        let wait = src.poll_every.saturating_sub(t0.elapsed());
        let until = Instant::now() + if ok { wait } else { wait.max(Duration::from_secs(3)) };
        while Instant::now() < until {
            if stop.load(Ordering::SeqCst) || changed(w, wt.gen) {
                break;
            }
            std::thread::sleep(Duration::from_millis(100));
        }
    }
    End::Failed("다시 웹소켓 시도".into())
}
