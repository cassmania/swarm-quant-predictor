# 군집 퀀트 예측기 (CoinPredict) 빌드 조건

- 화면은 Tauri v2, 계산·시세·저장은 러스트(rust/core). 파이썬·Node 같은 별도 프로그램을 켜는 코드(`Command`, sidecar)를 넣지 않는다. `rust/core/tests/rules.rs`가 막는다.
- 빌드 폴더는 `rust/target` 하나로 고정. `CARGO_TARGET_DIR`를 바꾸지 않는다.
- 빌드 설정(rust/Cargo.toml의 profile, features, RUSTFLAGS)은 바꾸지 않는다. 바꿔야 하면 먼저 묻는다.
- 윈도우 exe는 `x86_64-pc-windows-gnu`(mingw)로 만든다. cargo-xwin은 쓰지 않는다(마이크로소프트 약관 수락이 필요함).
- 고치는 동안에는 `cargo test -p sq-core --release`만. 릴리스 빌드는 기능이 다 된 뒤 한 번.
- 화면을 고치면 먼저 `python3 tools/build.py`로 dist/를 다시 만든다(tauri.conf.json의 frontendDist가 ../../dist).
- 빌드는 한 번에 하나만 돌린다.
- 진짜 주문·거래소 계정·지갑 기능은 넣지 않는다. 모의 투자는 가상 자금만.
- 실시간 시세는 러스트(`rust/core/src/live.rs`)가 받아 Tauri 채널로 화면에 보낸다. 순서: 바이낸스 웹소켓 → 보조 주소 → OKX → 바이비트 → 1.5초 조회. 시험: `rust/core/tests/live.rs`(가짜 서버).
- 바탕화면·시작 메뉴 바로가기는 기본값으로 켜 둔다. 켤 때마다 지금 실행한 exe로 다시 맞추므로 다시 빌드해도 유지된다. 이 동작을 빼지 않는다.
- 모의 투자 AI 자동 투자는 가상 자금만 쓴다. 손익은 수수료를 뺀 값으로 표시한다. 화면 글은 초보자도 읽게 쉬운 말·%·단위로 쓴다.
