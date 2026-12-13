//! 설정·모의 투자·정확도 기록을 JSON 파일로 저장한다.
//! 위치: %APPDATA%\CoinPredict (COINPREDICT_DATA 로 바꿀 수 있음)

use serde_json::Value;
use std::path::PathBuf;

pub fn dir() -> PathBuf {
    if let Ok(d) = std::env::var("COINPREDICT_DATA") {
        return PathBuf::from(d);
    }
    if let Ok(a) = std::env::var("APPDATA") {
        return PathBuf::from(a).join("CoinPredict");
    }
    let home = std::env::var("HOME").unwrap_or_else(|_| ".".into());
    PathBuf::from(home).join(".coinpredict")
}
fn key_ok(k: &str) -> bool {
    !k.is_empty() && k.len() <= 40 && k.chars().all(|c| c.is_ascii_alphanumeric() || c == '_')
}
pub fn get(key: &str) -> Result<Value, String> {
    if !key_ok(key) {
        return Err("저장 이름이 올바르지 않아요".into());
    }
    match std::fs::read_to_string(dir().join(format!("{}.json", key))) {
        Ok(s) => Ok(serde_json::from_str(&s).unwrap_or(Value::Null)),
        Err(_) => Ok(Value::Null),
    }
}
pub fn set(key: &str, v: &Value) -> Result<(), String> {
    if !key_ok(key) {
        return Err("저장 이름이 올바르지 않아요".into());
    }
    let d = dir();
    std::fs::create_dir_all(&d).map_err(|e| e.to_string())?;
    let tmp = d.join(format!("{}.json.tmp", key));
    std::fs::write(&tmp, serde_json::to_vec(v).map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
    std::fs::rename(&tmp, d.join(format!("{}.json", key))).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    #[test]
    fn roundtrip() {
        let d = std::env::temp_dir().join(format!("cp_store_{}", std::process::id()));
        std::env::set_var("COINPREDICT_DATA", &d);
        super::set("paper", &serde_json::json!({"cash": 1000000.0})).unwrap();
        assert_eq!(super::get("paper").unwrap()["cash"], 1000000.0);
        assert!(super::get("../x").is_err());
        assert!(super::get("none").unwrap().is_null());
        std::fs::remove_dir_all(&d).ok();
    }
}
