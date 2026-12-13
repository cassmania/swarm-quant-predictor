// 웹판(models.js)과 값 대조용: 캔들 JSON 파일 → 요약 JSON
use sq_core::engine::*;
fn main() {
    let p = std::env::args().nth(1).expect("파일");
    let v: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap();
    let k: Vec<Candle> = v.as_array().unwrap().iter().map(|x| Candle { t: x["t"].as_f64().unwrap(), o: x["o"].as_f64().unwrap(), h: x["h"].as_f64().unwrap(), l: x["l"].as_f64().unwrap(), c: x["c"].as_f64().unwrap(), v: x["v"].as_f64().unwrap() }).collect();
    let t = std::time::Instant::now();
    let r = analyze(&k, &Opt::default()).unwrap();
    let ms = t.elapsed().as_millis();
    println!("{}", serde_json::json!({"ms":ms,"pEns":r["pEns"],"ciLo":r["ciLo"],"ciHi":r["ciHi"],"live":r["live"],"cal":r["cal"]["k"],"gar":[r["P"]["gar"]["alpha"],r["P"]["gar"]["beta"]],"hmmva":r["P"]["hmm"]["va"],"bay":[r["P"]["bay"]["d"],r["P"]["bay"]["k0"]],"band0":r["mc"]["band"][0],"band23":r["mc"]["band"][23],"ens":r["met"]["ensemble"],"swm":r["swarm"]["run"]["mean"],"decision":r["decision"]}));
}
