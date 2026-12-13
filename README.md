# 군집 퀀트 예측기 (CoinPredict)

바이낸스 USDT 마켓 코인의 시세를 실시간으로 받아 5분봉~월봉 단위로 다음 봉의 방향을 확률로 계산하는 윈도우 앱입니다.
화면은 Tauri v2(WebView2)가 그리고, 시세 받기·모델 계산·저장은 러스트(`rust/core`)가 합니다. 별도 프로그램(파이썬·Node)은 쓰지 않습니다.

## 웹에서 보기
설치 없이 브라우저에서: https://cassmania.github.io/swarm-quant-predictor/
바이낸스 공개 시세(REST·웹소켓)를 브라우저가 직접 받고, 막히면 OKX·바이비트, 그것도 안 되면 저장해 둔 5분봉으로 계산합니다.
모의 투자 기록은 그 브라우저에만 저장됩니다. 웹판 파일은 `docs/` (`python3 tools/build.py` 뒤 `dist/`를 복사).

## 켜기
[릴리스](https://github.com/cassmania/swarm-quant-predictor/releases/latest)에서 `CoinPredict-windows.zip`을 받아 풀어 주세요.
`CoinPredict.exe`와 `WebView2Loader.dll`을 같은 폴더에 두고 `CoinPredict.exe`를 더블클릭합니다. 설치는 필요 없습니다.
윈도우 10/11에는 WebView2가 기본으로 들어 있습니다.

## 다시 빌드
```
python3 tools/build.py                       # src/ → dist/index.html (화면 파일 한 개)
cd rust
cargo build --release -p coinpredict --target x86_64-pc-windows-gnu
# 결과: rust/target/x86_64-pc-windows-gnu/release/CoinPredict.exe + WebView2Loader.dll
```
고치는 동안에는 `cargo test -p sq-core --release`만 돌립니다(엔진 시험 + 규칙 검사).

## 빌드 폴더 지우기
```
cd rust && cargo clean
```

## 폴더
- `src/` 화면(page.html, app.js)과 웹판 엔진(models.js)
- `tools/build.py` 화면을 한 파일로 묶음 → `dist/`
- `rust/core` 계산 엔진(engine.rs), 시세 받기(data.rs), 실시간 시세(live.rs: 바이낸스 웹소켓 → 보조 주소 → OKX → 바이비트 → 1.5초 조회), 저장(store.rs)
- `rust/app` Tauri 창과 명령(main.rs). 실시간 시세는 `live_open`(채널)·`live_watch`로 화면에 보냄. 켤 때마다 바탕화면·시작 메뉴 바로가기를 지금 exe로 맞춤(기본 켬, 저장 키 `shortcuts`, `shortcut_set`)
- 데이터: `%APPDATA%\CoinPredict` (환경 변수 `COINPREDICT_DATA`로 바꿀 수 있음)

## 화면에서 하는 일
- 차트 4개(가격, 예측 vs 실제, 백테스트 손익, 모의 자산)는 끌기·휠·더블클릭으로 움직인다(`panZoom`, `vpGet` in src/app.js).
- 모의 투자의 AI 자동 투자(`aiSignal`·`aiPlan`·`aiStep`): 가상 자금으로만, 2초마다 판단, 손절·익절·본전 보호, 판단 기록.
- 손익은 수수료(한쪽 0.05%)를 뺀 값이다.
