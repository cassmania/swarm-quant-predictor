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

윈도우 PC(msvc판 러스트)에서 빌드하면 링크 단계에서 `resource.lib: file format not recognized`가 납니다(아이콘 리소스 도구가 빌드 PC 기준으로 MS 형식을 만듦). 그때는 `target/x86_64-pc-windows-gnu/release/build/coinpredict-*/out/resource.rc`의 아이콘 경로를 영문 경로로 바꿔 `windres -c 65001 r.rc -O coff -o r.o`로 만든 뒤 `resource.lib`에 덮어쓰고 같은 cargo 명령을 다시 돌립니다(2026-12-19 확인). gnu판 러스트로 바꾸는 방법은 한글 경로 때문에 링크가 안 됩니다.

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

## 방향 모델 (2026-12-27)
화면의 상승·하락 판단은 미리 학습한 모델(`src/edge_model.json`, 웹·러스트 공용)이 합니다. 계산은 `rust/core/src/edge.rs` 와 `src/models.js` 의 `edgePredict` 두 벌이고 `tests/edge.rs` 가 같은 값인지 확인합니다. 칼만·GARCH 등 7개 모델은 참고 표시와 가격 범위에 씁니다.
- 입력: 마감한 봉 100개의 시세·거래량 특징 28개. 모델: 대칭 나무 150개 + 로지스틱 평균.
- 학습 2024-01~2026-06(14개 코인), 신호 기준은 2026 상반기에서 정함, 시험 2026-07~12 (한 번만). 시험 적중률(학습한 코인 / 처음 보는 5개 코인):

| 봉 | 예전 규칙 | 새 신호(약 10%) | 강한 신호(약 3%) |
|---|---|---|---|
| 5분 | 52.6% / 52.9% | 54.1% / 53.3% | 54.8% / 54.6% |
| 30분 | 53.3% / 55.2% | 54.4% / 54.7% | 56.9% / 54.3% |
| 1시간 | 52.4% / 53.6% | 54.6% / 57.1% | 58.2% / 57.8% |

- 4시간봉 이상은 어떤 후보도 50%와 다르다는 근거가 없어 관망만 표시합니다.
- 검증 기간에 나아지지 않아 뺀 것: 시장가 매수 비율, BTC 흐름, 선물 프리미엄, 봉 안쪽 5분 흐름, 더 큰 나무.
- 신호 한 번의 평균 이익은 0.2~9.2bp로 왕복 수수료(8~10bp)를 넘지 못합니다. 적중률이 수익을 뜻하지 않습니다.
- 다시 학습: `cargo run --release -p sq-core --example train -- fetch <캐시폴더>` 다음 `-- final <캐시폴더> ../src/edge_model.json`. 끝나면 `tests/edge.rs` 의 값을 다시 뽑고 화면 설명(page.html)의 숫자를 맞춥니다. 2026-07~12 는 이미 한 번 썼으니 다음 학습은 그 뒤 기간으로 시험합니다.

## 화면에서 하는 일
- 차트 4개(가격, 예측 vs 실제, 백테스트 손익, 모의 자산)는 끌기·휠·더블클릭으로 움직인다(`panZoom`, `vpGet` in src/app.js).
- 모의 투자의 AI 자동 투자(`aiSignal`·`aiPlan`·`aiStep`): 가상 자금으로만, 2초마다 판단, 손절·익절·본전 보호, 판단 기록.
- 손익은 수수료(한쪽 0.05%)를 뺀 값이다.
- 가드 규칙(AI 고급 설정, 기본 켬): 익절선에 먼저 닿을 확률 − 수수료 포함 본전 확률(엣지) ≥ 2.5%p, 켈리 > 0, 크기는 1/4 켈리(한 번 손절에 자산 2% 이하), 호가 차이 ≤ 0.05%, 가격 ±0.1% 안 물량 ≥ 거래 규모. 확률 식은 `engine::gate`(러스트)·`Q.gate`(웹), 호가는 `data::book`. AI 표는 엣지 큰 순서의 점수 사다리.
- 시장 비교(앱 전용, 5분봉·전문가 화면): Kalshi 15분 "오를까?" 시장 가격(`data::kalshi`, 읽기 전용)과 우리 15분 창 확률을 창 중간에 같이 기록하고 창이 끝나면 브라이어로 채점(저장 키 `kalshi`, 최대 500건). Polymarket은 한국에서 HTTP 451로 막혀 쓰지 않음. 실제 연결 확인: `cargo test -p sq-core --release --lib -- --ignored live_book_kalshi --nocapture`.
