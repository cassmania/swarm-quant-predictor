// 윈도우용으로 빌드할 때 아이콘(app.ico)을 실행 파일에 넣는다.
use std::{env, path::PathBuf, process::Command};
fn main() {
    println!("cargo:rerun-if-changed=app.rc");
    println!("cargo:rerun-if-changed=app.ico");
    println!("cargo:rerun-if-changed=../dist/index.html");
    if env::var("CARGO_CFG_TARGET_OS").as_deref() != Ok("windows") { return; }
    let out = PathBuf::from(env::var("OUT_DIR").unwrap());
    if env::var("CARGO_CFG_TARGET_ENV").as_deref() == Ok("gnu") {
        let obj = out.join("app_res.o");
        let tool = if cfg!(windows) { "windres" } else { "x86_64-w64-mingw32-windres" };
        let ok = Command::new(tool).args(["app.rc", "-O", "coff", "-o"]).arg(&obj).status().map(|s| s.success()).unwrap_or(false);
        if ok { println!("cargo:rustc-link-arg={}", obj.display()); } else { println!("cargo:warning=아이콘 리소스를 만들지 못했어요"); }
    } else {
        let res = out.join("app.res");
        let ok = Command::new("rc.exe").args(["/nologo", "/fo"]).arg(&res).arg("app.rc").status().map(|s| s.success()).unwrap_or(false);
        if ok { println!("cargo:rustc-link-arg={}", res.display()); }
    }
}
