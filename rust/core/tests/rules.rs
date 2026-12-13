//! 규칙 검사: 계산은 Rust 안에서만 하고, 별도 프로그램(파이썬·Node 등)을 켜지 않는다.
//! 이 검사가 실패하면 `cargo test` 가 실패한다.
use std::path::Path;

fn rs_files(dir: &Path, out: &mut Vec<std::path::PathBuf>) {
    for e in std::fs::read_dir(dir).unwrap() {
        let p = e.unwrap().path();
        if p.is_dir() {
            rs_files(&p, out);
        } else if p.extension().map_or(false, |x| x == "rs") {
            out.push(p);
        }
    }
}

#[test]
fn no_external_programs() {
    let root = Path::new(env!("CARGO_MANIFEST_DIR")).parent().unwrap();
    let mut files = vec![];
    for d in ["core/src", "app/src"] {
        rs_files(&root.join(d), &mut files);
    }
    files.push(root.join("app/build.rs"));
    let banned = ["process::Command", "Command::new", "sidecar", "tauri_plugin_shell", "externalBin"];
    let mut bad = vec![];
    for f in &files {
        let s = std::fs::read_to_string(f).unwrap();
        for b in banned {
            if s.contains(b) {
                bad.push(format!("{}: {}", f.display(), b));
            }
        }
    }
    let conf = std::fs::read_to_string(root.join("app/tauri.conf.json")).unwrap();
    for b in ["externalBin", "sidecar"] {
        if conf.contains(b) {
            bad.push(format!("tauri.conf.json: {}", b));
        }
    }
    let cargo = std::fs::read_to_string(root.join("app/Cargo.toml")).unwrap();
    if cargo.contains("tauri-plugin-shell") {
        bad.push("app/Cargo.toml: tauri-plugin-shell".into());
    }
    assert!(bad.is_empty(), "별도 프로그램을 켜는 코드가 있어요: {:?}", bad);
}

#[test]
fn core_calc_is_rust() {
    // 앱이 화면에 보내는 계산 명령이 Rust 엔진을 부르는지 확인
    let root = Path::new(env!("CARGO_MANIFEST_DIR")).parent().unwrap();
    let main = std::fs::read_to_string(root.join("app/src/main.rs")).unwrap();
    assert!(main.contains("engine::analyze("), "analyze 명령이 Rust 엔진을 부르지 않아요");
    let k = sq_core::engine::demo_candles(7.0, 3000.0, 600, 300000.0, 1.7e12);
    let r = sq_core::engine::analyze(&k[..599], &sq_core::engine::Opt::default()).unwrap();
    assert_eq!(r["engine"], "rust");
}
