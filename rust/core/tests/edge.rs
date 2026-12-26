//! 방향 모델: 웹판(src/models.js edgePredict)과 같은 값을 내는지, 말하면 안 될 때 안 말하는지.
use sq_core::{edge, engine::demo_candles};

#[test]
fn matches_js() {
    // node: Q.edgePredict(Q.demoCandles(seed, 3000, 400, 1.7e12, ms).slice(0, 399)). 모델을 다시 학습하면 값도 다시 뽑는다.
    for (seed, ms, p, sig) in [(7.0, 3e5, 0.4890696675295181, 21.47839556866235), (7.0, 18e5, 0.5114741020972504, 21.47839556866235), (11.0, 36e5, 0.5156995530813898, 18.944870740956524)] {
        let k = demo_candles(seed, 3000.0, 400, ms, 1.7e12);
        let r = edge::predict(&k[..399]).expect("모델이 있어야 함");
        assert!((r["p"].as_f64().unwrap() - p).abs() < 1e-6, "{ms}: {} vs {p}", r["p"]);
        assert!((r["sig"].as_f64().unwrap() - sig).abs() < 1e-6);
    }
}
#[test]
fn silent_when_unknown() {
    assert!(edge::predict(&demo_candles(7.0, 3000.0, 400, 144e5, 1.7e12)).is_none(), "4시간봉은 모델 없음");
    let mut k = demo_candles(7.0, 3000.0, 400, 3e5, 1.7e12);
    assert!(edge::predict(&k[..99]).is_none(), "봉 부족");
    k.remove(350);
    assert!(edge::predict(&k).is_none(), "빠진 봉");
}
