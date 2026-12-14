#!/usr/bin/env python3
"""Hourly prediction recording/scoring for swarm quant predictor accuracy tracking.
Proxy ensemble (NOT the web engine itself) on OKX public candles.
2026-12-15 changes:
- score with the price AT maturity (1m candle), not the price when the cron happens to run
- record a base-rate prediction (recent 100-bar up ratio) and score it beside the ensemble
- aggregate on non-overlapping samples too (4h/1d records every hour share outcomes)
- report edge vs base rate with a paired z; proposals only on significant results
Never edits the GitHub repo.
"""
import json, math, os, statistics, urllib.request
from datetime import datetime, timezone, timedelta

BASE = os.path.dirname(os.path.abspath(__file__))
PRED = os.path.join(BASE, "predictions.jsonl")
ACC = os.path.join(BASE, "accuracy.json")
PROP = os.path.join(BASE, "improvement-proposals.md")
KST = timezone(timedelta(hours=9))
SYMBOLS = ["BTC", "ETH"]  # SOL excluded per user request 2026-12-14; old SOL records kept
TF = {"1h": ("1H", 3600), "4h": ("4H", 4 * 3600), "1d": ("1Dutc", 24 * 3600)}
BASE_N = 100  # base rate = up ratio of the last 100 closed bars

def get(url):
    req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"})
    return json.load(urllib.request.urlopen(req, timeout=20))

def fetch(sym, bar, limit=300):
    d = get(f"https://www.okx.com/api/v5/market/candles?instId={sym}-USDT&bar={bar}&limit={limit}")
    rows = list(reversed(d["data"]))  # oldest first
    return [{"ts": int(r[0]) // 1000, "o": float(r[1]), "h": float(r[2]),
             "l": float(r[3]), "c": float(r[4]), "v": float(r[5]), "done": r[8] == "1"} for r in rows]

def price_at(sym, t):
    """Open of the 1m candle that starts at floor(t/60)*60 = price at time t. None if not available yet."""
    m0 = (t // 60) * 60
    d = get(f"https://www.okx.com/api/v5/market/history-candles?instId={sym}-USDT&bar=1m&after={(m0 + 60) * 1000}&limit=1")
    if not d.get("data"): return None
    r = d["data"][0]
    return float(r[1]) if int(r[0]) // 1000 == m0 else None

def ema(vals, n):
    k = 2 / (n + 1); e = vals[0]
    for v in vals[1:]: e = v * k + e * (1 - k)
    return e

def sigmoid(x): return 1 / (1 + math.exp(-max(-8, min(8, x))))

def models(candles):
    closes = [c["c"] for c in candles]
    rets = [math.log(closes[i] / closes[i-1]) for i in range(1, len(closes))]
    price = closes[-1]
    vol = statistics.pstdev(rets[-50:]) or 1e-6
    out = {}
    slope = (ema(closes[-60:], 10) - ema(closes[-60:], 30)) / price
    out["kalman"] = sigmoid(slope / (vol * 2.5))
    w = [0.97 ** i for i in range(60)]
    mu = sum(r * wi for r, wi in zip(reversed(rets[-60:]), w)) / sum(w)
    out["bayes"] = sigmoid(mu / vol * 1.5)
    recent_vol = statistics.pstdev(rets[-14:]) or vol
    regime = "panic" if recent_vol > vol * 1.6 else ("trend" if abs(mu) > vol * 0.15 else "sideways")
    out["hmm"] = sigmoid((mu / vol) * (0.4 if regime == "panic" else 1.2))
    gains = [max(closes[i]-closes[i-1], 0) for i in range(len(closes)-14, len(closes))]
    losses = [max(closes[i-1]-closes[i], 0) for i in range(len(closes)-14, len(closes))]
    rsi = 100 - 100 / (1 + (sum(gains) / max(sum(losses), 1e-9)))
    votes = [1 if ema(closes, 20) > ema(closes, 50) else -1,
             1 if price > ema(closes, 50) else -1,
             1 if rsi > 50 else -1,
             1 if ema(closes, 12) > ema(closes, 26) else -1,
             1 if closes[-1] > closes[-6] else -1]
    out["swarm"] = sigmoid(sum(votes) * 0.25)
    garch_vol = math.sqrt(0.05 * vol**2 + 0.85 * recent_vol**2 + 0.10 * rets[-1]**2)
    out["montecarlo"] = sigmoid(mu / max(garch_vol, 1e-6) * 1.2)
    out = {k: min(0.95, max(0.05, v)) for k, v in out.items()}
    closed = [c for c in candles if c["done"]][-BASE_N:]
    up = sum(1 for c in closed if c["c"] > c["o"])
    base_up = (up + 1) / (len(closed) + 2)
    return out, {"price": price, "vol_pct": round(vol * 100, 3), "rsi": round(rsi, 1), "regime": regime, "base_up": round(base_up, 4)}

def load_preds():
    if not os.path.exists(PRED): return []
    return [json.loads(l) for l in open(PRED, encoding="utf-8") if l.strip()]

def independent(rows):
    """Per symbol/timeframe keep records whose horizons do not overlap (greedy in time order)."""
    keep, last = [], {}
    for r in sorted(rows, key=lambda p: p["ts"]):
        k = (r["symbol"], r["timeframe"])
        if k not in last or r["ts"] >= last[k] + TF[r["timeframe"]][1]:
            keep.append(r); last[k] = r["ts"]
    return keep

def agg(rows):
    if not rows: return {"n": 0}
    n = len(rows); acc = sum(r["hit"] for r in rows) / n
    a = {"n": n, "accuracy": round(acc, 4), "pm2se": round(2 * math.sqrt(max(acc * (1 - acc), 1e-9) / n), 4),
         "brier": round(sum(r["brier"] for r in rows) / n, 4)}
    dec = [r for r in rows if r.get("direction") != "관망"]
    a["decided"] = {"n": len(dec), "accuracy": round(sum(r["hit"] for r in dec) / len(dec), 4) if dec else None}
    b = [r for r in rows if "base_hit" in r]
    if len(b) >= 2:
        d = [int(r["hit"]) - int(r["base_hit"]) for r in b]
        m = sum(d) / len(d); sd = statistics.stdev(d)
        z = m / (sd / math.sqrt(len(d))) if sd > 0 else 0.0
        a["vs_base"] = {"n": len(b), "base_accuracy": round(sum(r["base_hit"] for r in b) / len(b), 4),
                        "edge": round(m, 4), "z": round(z, 2),
                        "verdict": "기본률보다 나음" if z >= 2 else ("기본률보다 못함" if z <= -2 else "기본률과 차이 없음")}
    return a

def main():
    now = datetime.now(timezone.utc)
    preds = load_preds()
    scored = 0
    for p in preds:
        if p.get("scored") or now.timestamp() < p["matures_at"] + 60: continue
        try: cur = price_at(p["symbol"], p["matures_at"])
        except Exception: cur = None
        if cur is None: continue
        actual_up = cur > p["price"]
        p["scored"] = True; p["actual_price"] = cur; p["actual_up"] = actual_up; p["scored_at_price_time"] = p["matures_at"]
        p["hit"] = (p["p_up"] >= 0.5) == actual_up
        p["brier"] = round((p["p_up"] - (1 if actual_up else 0)) ** 2, 4)
        p["model_hits"] = {m: (v >= 0.5) == actual_up for m, v in p["models"].items()}
        if "base_up" in p: p["base_hit"] = (p["base_up"] >= 0.5) == actual_up
        scored += 1
    new = []
    for sym in SYMBOLS:
        for tf, (bar, horizon) in TF.items():
            if any(p["symbol"] == sym and p["timeframe"] == tf and
                   now.timestamp() - p["ts"] < 3000 for p in preds):
                continue
            candles = fetch(sym, bar)
            m, meta = models(candles)
            p_up = round(sum(m.values()) / len(m), 4)
            rec = {"ts": int(now.timestamp()),
                   "time_kst": now.astimezone(KST).strftime("%Y-%m-%d %H:%M"),
                   "symbol": sym, "timeframe": tf, "source": "OKX",
                   "price": meta["price"], "p_up": p_up,
                   "direction": "상승" if p_up >= 0.55 else ("하락" if p_up <= 0.45 else "관망"),
                   "models": {k: round(v, 4) for k, v in m.items()}, "base_up": meta["base_up"],
                   "vol_pct": meta["vol_pct"], "rsi": meta["rsi"], "regime": meta["regime"],
                   "matures_at": int(now.timestamp()) + horizon, "scored": False}
            preds.append(rec); new.append(rec)
    tmp = PRED + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        for p in preds: f.write(json.dumps(p, ensure_ascii=False) + "\n")
    os.replace(tmp, PRED)
    done = [p for p in preds if p.get("scored")]
    ind = independent(done)
    acc = {"updated_kst": now.astimezone(KST).strftime("%Y-%m-%d %H:%M"),
           "note": "proxy ensemble (not the web engine). 'independent' = non-overlapping horizons; trust it over 'all'.",
           "total_predictions": len(preds), "scored": len(done),
           "all": {"overall": agg(done), "by_timeframe": {t: agg([p for p in done if p["timeframe"] == t]) for t in TF}},
           "independent": {"overall": agg(ind),
                           "by_symbol": {s: agg([p for p in ind if p["symbol"] == s]) for s in SYMBOLS},
                           "by_timeframe": {t: agg([p for p in ind if p["timeframe"] == t]) for t in TF}},
           "by_model": {}}
    for m in ["kalman", "bayes", "hmm", "swarm", "montecarlo"]:
        rows = [p for p in ind if m in p.get("model_hits", {})]
        acc["by_model"][m] = {"n": len(rows),
            "accuracy": round(sum(p["model_hits"][m] for p in rows) / len(rows), 4) if rows else None}
    with open(ACC, "w", encoding="utf-8") as f: json.dump(acc, f, ensure_ascii=False, indent=2)
    lines = []
    for tf, a in acc["independent"]["by_timeframe"].items():
        v = a.get("vs_base")
        if v and v["n"] >= 30 and v["z"] <= -2:
            lines.append(f"- 시간봉 {tf}: 기본률보다 못함 (적중 {a['accuracy']:.1%} vs 기본률 {v['base_accuracy']:.1%}, z={v['z']}, 독립 n={v['n']}) → 관망 기준 상향 검토")
        elif v and v["n"] >= 30 and v["z"] >= 2:
            lines.append(f"- 시간봉 {tf}: 기본률보다 나음 (z={v['z']}, 독립 n={v['n']}) → 유지")
    if lines:
        with open(PROP, "a", encoding="utf-8") as f:
            f.write(f"\n## {acc['updated_kst']} KST 조정안\n" + "\n".join(lines) + "\n")
    print(json.dumps({"new": new, "newly_scored": scored, "accuracy": acc}, ensure_ascii=False, indent=2))

if __name__ == "__main__":
    main()
