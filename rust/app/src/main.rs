#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
//! 군집 퀀트 예측기 (Windows 앱). 계산·시세·저장은 모두 sq-core(Rust)가 한다.

use serde_json::{json, Value};
use sq_core::live::{Live, Sources};
use sq_core::{candles_from, data, engine, opt_from, rows_from, store};
use std::sync::Mutex;
use tauri::ipc::Channel;

/// 실시간 시세를 화면으로 넘길 통로 (화면이 새로 열리면 바뀐다)
struct LiveState {
    live: Live,
    sink: std::sync::Arc<Mutex<Option<Channel<Value>>>>,
}
static SHORTCUT: Mutex<Option<Value>> = Mutex::new(None);

async fn blocking<T: Send + 'static>(f: impl FnOnce() -> Result<T, String> + Send + 'static) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(f).await.map_err(|e| e.to_string())?
}

#[tauri::command]
async fn analyze(k: Vec<[f64; 6]>, opt: Value) -> Result<Value, String> {
    blocking(move || engine::analyze(&candles_from(&k), &opt_from(&opt))).await
}
#[tauri::command]
async fn klines(sym: String, tf: String) -> Result<Value, String> {
    blocking(move || {
        let (k, src) = data::klines(&sym, &tf, 1000)?;
        Ok(json!({ "k": rows_from(&k), "src": src }))
    })
    .await
}
#[tauri::command]
async fn klines_range(sym: String, iv: String, start: f64, end: f64) -> Result<Value, String> {
    blocking(move || {
        let (k, src) = data::klines_range(&sym, &iv, start, end)?;
        Ok(json!({ "k": rows_from(&k), "src": src }))
    })
    .await
}
#[tauri::command]
async fn tickers() -> Result<Value, String> {
    blocking(data::tickers).await
}
#[tauri::command]
async fn krw() -> Result<f64, String> {
    blocking(data::krw).await
}
/// 호가 (AI 가드 규칙: 호가 차이·물량 확인)
#[tauri::command]
async fn book(sym: String) -> Result<Value, String> {
    blocking(move || data::book(&sym)).await
}
/// Kalshi 15분 "오를까?" 시장 (읽기 전용)
#[tauri::command]
async fn kalshi(sym: String) -> Result<Value, String> {
    blocking(move || data::kalshi(&sym)).await
}
#[tauri::command]
async fn store_get(key: String) -> Result<Value, String> {
    blocking(move || store::get(&key)).await
}
#[tauri::command]
async fn store_set(key: String, val: Value) -> Result<(), String> {
    blocking(move || store::set(&key, &val)).await
}
#[tauri::command]
fn app_info() -> Value {
    let sc = SHORTCUT.lock().unwrap().clone().unwrap_or(Value::Null);
    json!({ "version": env!("CARGO_PKG_VERSION"), "engine": "rust", "dataDir": store::dir().to_string_lossy(), "shortcut": sc })
}
/// 실시간 시세 통로 열기: 이후 시세·연결 상태가 이 채널로 계속 온다
#[tauri::command]
fn live_open(st: tauri::State<'_, LiveState>, on_event: Channel<Value>) {
    *st.sink.lock().unwrap() = Some(on_event);
}
/// 볼 코인(첫 번째 = 선택한 코인)과 봉 단위
#[tauri::command]
fn live_watch(st: tauri::State<'_, LiveState>, syms: Vec<String>, tf: String) -> usize {
    st.live.watch(&syms, &tf)
}
/// 바로가기 켜기/끄기 (기본: 켬)
#[tauri::command]
async fn shortcut_set(on: bool) -> Result<Value, String> {
    blocking(move || {
        store::set("shortcuts", &json!(on))?;
        let r = shortcut::apply(on);
        *SHORTCUT.lock().unwrap() = Some(r.clone());
        Ok(r)
    })
    .await
}

fn shortcuts_on() -> bool {
    store::get("shortcuts").ok().and_then(|v| v.as_bool()).unwrap_or(true)
}

/// 바탕화면·시작 메뉴 바로가기: 켤 때마다 지금 실행 중인 exe 를 가리키게 다시 쓴다 (아이콘은 exe 안의 아이콘)
mod shortcut {
    use serde_json::{json, Value};
    pub const NAME: &str = "군집 퀀트 예측기.lnk";

    #[cfg(windows)]
    pub fn apply(on: bool) -> Value {
        // COM 은 이 일만 하는 스레드에서 따로 연다 (창의 WebView 와 섞이지 않게)
        std::thread::spawn(move || imp::apply(on)).join().unwrap_or_else(|_| json!({ "on": on, "err": "바로가기 작업 중 오류" }))
    }
    #[cfg(not(windows))]
    pub fn apply(on: bool) -> Value {
        json!({ "on": on, "paths": [], "err": "윈도우에서만 만들어요" })
    }

    #[cfg(windows)]
    mod imp {
        use super::NAME;
        use serde_json::{json, Value};
        use std::path::PathBuf;
        use windows::core::{Interface, GUID, HSTRING};
        use windows::Win32::System::Com::{CoCreateInstance, CoInitializeEx, CoTaskMemFree, CoUninitialize, IPersistFile, CLSCTX_INPROC_SERVER, COINIT_APARTMENTTHREADED};
        use windows::Win32::UI::Shell::{IShellLinkW, SHGetKnownFolderPath, ShellLink, FOLDERID_Desktop, FOLDERID_Programs, KF_FLAG_DEFAULT};

        fn known(id: &GUID) -> Option<PathBuf> {
            unsafe {
                let p = SHGetKnownFolderPath(id, KF_FLAG_DEFAULT, None).ok()?;
                let s = p.to_string().ok();
                CoTaskMemFree(Some(p.0 as *const _));
                s.map(PathBuf::from)
            }
        }
        fn write(lnk: &PathBuf, exe: &PathBuf) -> windows::core::Result<()> {
            unsafe {
                let link: IShellLinkW = CoCreateInstance(&ShellLink, None, CLSCTX_INPROC_SERVER)?;
                link.SetPath(&HSTRING::from(exe.as_os_str()))?;
                if let Some(d) = exe.parent() {
                    link.SetWorkingDirectory(&HSTRING::from(d.as_os_str()))?;
                }
                link.SetDescription(&HSTRING::from("군집 퀀트 예측기 · 코인 실시간 분석"))?;
                link.SetIconLocation(&HSTRING::from(exe.as_os_str()), 0)?;
                let pf: IPersistFile = link.cast()?;
                pf.Save(&HSTRING::from(lnk.as_os_str()), true)?;
            }
            Ok(())
        }
        pub fn apply(on: bool) -> Value {
            let exe = match std::env::current_exe() {
                Ok(e) => e,
                Err(e) => return json!({ "on": on, "err": e.to_string() }),
            };
            let init = unsafe { CoInitializeEx(None, COINIT_APARTMENTTHREADED) };
            let mut paths = vec![];
            let mut errs = vec![];
            for (label, id) in [("바탕화면", &FOLDERID_Desktop), ("시작 메뉴", &FOLDERID_Programs)] {
                let Some(dir) = known(id) else {
                    errs.push(format!("{label} 폴더를 찾지 못함"));
                    continue;
                };
                let lnk = dir.join(NAME);
                if on {
                    match write(&lnk, &exe) {
                        Ok(()) => paths.push(lnk.to_string_lossy().to_string()),
                        Err(e) => errs.push(format!("{label}: {e}")),
                    }
                } else if lnk.exists() {
                    match std::fs::remove_file(&lnk) {
                        Ok(()) => paths.push(lnk.to_string_lossy().to_string()),
                        Err(e) => errs.push(format!("{label}: {e}")),
                    }
                }
            }
            if init.is_ok() {
                unsafe { CoUninitialize() };
            }
            json!({ "on": on, "exe": exe.to_string_lossy(), "paths": paths, "err": if errs.is_empty() { Value::Null } else { json!(errs.join(" · ")) } })
        }
    }
}

fn main() {
    if std::env::args().any(|a| a == "--selftest") {
        let r = sq_core::selftest();
        let d = store::dir();
        std::fs::create_dir_all(&d).ok();
        std::fs::write(d.join("selftest.txt"), &r).ok();
        println!("{}", r);
        std::process::exit(if r.contains("엔진 OK") { 0 } else { 1 });
    }
    // 바로가기는 창과 따로 뒤에서 만든다 (켜는 시간에 영향 없게)
    std::thread::spawn(|| {
        let r = shortcut::apply(shortcuts_on());
        *SHORTCUT.lock().unwrap() = Some(r);
    });
    let sink: std::sync::Arc<Mutex<Option<Channel<Value>>>> = Default::default();
    let s2 = sink.clone();
    let live = Live::start(Sources::real(), move |v| {
        if let Some(ch) = s2.lock().unwrap().as_ref() {
            let _ = ch.send(v);
        }
    });
    tauri::Builder::default()
        .manage(LiveState { live, sink })
        .invoke_handler(tauri::generate_handler![analyze, klines, klines_range, tickers, krw, book, kalshi, store_get, store_set, app_info, live_open, live_watch, shortcut_set])
        .run(tauri::generate_context!())
        .expect("실행 실패");
}
