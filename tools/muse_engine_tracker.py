#!/usr/bin/env python3
"""Hourly accuracy tracking with the REAL swarm quant predictor engine.
- Downloads the engine (const Q ... module.exports = Q) from the public page and runs it with Node.
- Same call as the page: analyze(closed candles) -> P(up) for the bar that is forming now (open -> close).
- One record per symbol / timeframe / target bar (no overlapping duplicates).
- Scored when that bar closes, with the exchange's confirmed candle.
- Compared with: base-rate model (engine's own 'base'), always-down, always-up.
Candles: OKX public API (Binance is geo-blocked here); the page uses Binance, so numbers can differ slightly.
Files: predictions-engine.jsonl, accuracy-engine.json (old proxy files are left as they are).
"""
import hashlib, json, math, os, statistics, subprocess, time, urllib.request
from datetime import datetime, timezone, timedelta

BASE = os.path.dirname(os.path.abspath(__file__))
PRED = os.path.join(BASE, "predictions-engine.jsonl")
ACC = os.path.join(BASE, "accuracy-engine.json")
ENGINE = os.path.join(BASE, "sq_engine.js")
RUNNER = os.path.join(BASE, "sq_run.js")
PAGE = "https://cassmania.github.io/swarm-quant-predictor/"
KST = timezone(timedelta(hours=9))
SYMBOLS = ["BTC", "ETH"]
TF = {"1h": ("1H", 3600), "4h": ("4H", 4 * 3600), "1d": ("1Dutc", 86400)}
ENGINE_SHA = ""
N_BARS = 1000  # page uses up to 1000 bars
END = 'if (typeof module !== "undefined") module.exports = Q;'
RUN_JS = r"""
const Q = require(process.argv[2]);
let s = ""; process.stdin.on("data", (d) => (s += d)).on("end", () => {
  const { candles, opt } = JSON.parse(s);
  const r = Q.analyze(candles, opt);
  process.stdout.write(JSON.stringify({ pEns: r.pEns, ciLo: r.ciLo, ciHi: r.ciHi, decision: r.decision, why: r.why,
    live: r.live, dm: r.met.ensemble.dm, brBase: r.met.ensemble.brBase, ms: Math.round(r.ms) }));
});
"""

def get(url, raw=False):
    req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"})
    b = urllib.request.urlopen(req, timeout=30).read()
    return b.decode("utf-8") if raw else json.loads(b)

def ensure_engine():
    """Refresh the engine from the page every 6 hours; keep the old copy if the download fails."""
    if os.path.exists(ENGINE) and time.time() - os.path.getmtime(ENGINE) < 6 * 3600:
        return
    try:
        html = get(PAGE + "?v=" + str(int(time.time())), raw=True)
        a, b = html.find("const Q ="), html.find(END)
        if a < 0 or b < 0: raise ValueError("engine markers not found")
        tmp = ENGINE + ".tmp"
        with open(tmp, "w", encoding="utf-8") as f: f.write(html[a:b + len(END)] + "\n")
        os.replace(tmp, ENGINE)
    except Exception as e:
        if not os.path.exists(ENGINE): raise
        print("engine refresh failed, using cached copy:", e)
    with open(RUNNER, "w", encoding="utf-8") as f: f.write(RUN_JS)

def rows_to_candles(rows):
    return [{"t": int(r[0]), "o": float(r[1]), "h": float(r[2]), "l": float(r[3]), "c": float(r[4]),
             "v": float(r[5]), "done": r[8] == "1"} for r in rows]

def fetch(sym, bar, n=N_BARS):
    """Newest -> oldest pages from OKX, returned oldest first."""
    rows = get(f"https://www.okx.com/api/v5/market/candles?instId={sym}-USDT&bar={bar}&limit=300")["data"]
    while len(rows) < n and rows:
        time.sleep(0.12)
        more = get(f"https://www.okx.com/api/v5/market/history-candles?instId={sym}-USDT&bar={bar}&after={rows[-1][0]}&limit=100")["data"]
        if not more: break
        rows += more
    seen, out = set(), []
    for c in reversed(rows_to_candles(rows)):
        if c["t"] not in seen: seen.add(c["t"]); out.append(c)
    return out[-n - 1:]

def bar_at(sym, bar, start_ms, tf_ms):
    d = get(f"https://www.okx.com/api/v5/market/history-candles?instId={sym}-USDT&bar={bar}&after={start_ms + tf_ms}&limit=1")["data"]
    if not d: return None
    c = rows_to_candles(d)[0]
    return c if c["t"] == start_ms and c["done"] else None

def analyze(candles, tf_ms, horizon_s):
    vw = max(20, round(86400000 / tf_ms))
    opt = {"agents": 2000, "rounds": 30, "paths": 3000, "horizon": 24, "vwapN": vw,
           "seed": int(candles[-1]["t"] / tf_ms) % 1000000}
    inp = json.dumps({"candles": [{k: c[k] for k in "tohlcv"} for c in candles], "opt": opt})
    # downloaded code runs under Node's permission model: read-only access to this folder, no writes, no child processes, no workers
    r = subprocess.run(["node", "--permission", f"--allow-fs-read={BASE}", RUNNER, ENGINE], input=inp, capture_output=True, text=True, timeout=300)
    if r.returncode != 0: raise RuntimeError(r.stderr[-500:])
    return json.loads(r.stdout)

def load():
    if not os.path.exists(PRED): return []
    return [json.loads(l) for l in open(PRED, encoding="utf-8") if l.strip()]

def agg(rows):
    rows = [r for r in rows if r.get("actual_up") in (True, False)]
    n = len(rows)
    if not n: return {"n": 0}
    y = [1 if r["actual_up"] else 0 for r in rows]
    hit = [int((r["p_up"] > 0.5) == bool(t)) for r, t in zip(rows, y)]
    base = [int((r["base_up"] > 0.5) == bool(t)) for r, t in zip(rows, y)]
    acc = sum(hit) / n
    d = [h - b for h, b in zip(hit, base)]
    sd = statistics.stdev(d) if n > 1 else 0
    z = (sum(d) / n) / (sd / math.sqrt(n)) if sd > 0 else 0.0
    dec = [h for r, h in zip(rows, hit) if r["decision"] != "flat"]
    return {"n": n, "accuracy": round(acc, 4), "pm2se": round(2 * math.sqrt(max(acc * (1 - acc), 1e-9) / n), 4),
            "brier": round(sum((r["p_up"] - t) ** 2 for r, t in zip(rows, y)) / n, 4),
            "always_down": round(1 - sum(y) / n, 4), "always_up": round(sum(y) / n, 4),
            "vs_base": {"base_accuracy": round(sum(base) / n, 4), "edge": round(sum(d) / n, 4), "z": round(z, 2),
                        "verdict": "기본률보다 나음" if z >= 2 else ("기본률보다 못함" if z <= -2 else "기본률과 차이 없음")},
            "decided": {"n": len(dec), "accuracy": round(sum(dec) / len(dec), 4) if dec else None}}

def main():
    now = datetime.now(timezone.utc); nowms = int(now.timestamp() * 1000)
    ensure_engine()
    global ENGINE_SHA
    ENGINE_SHA = hashlib.sha256(open(ENGINE, "rb").read()).hexdigest()[:12]  # which engine version made each record
    preds = load(); scored = 0
    for p in preds:
        if p.get("scored") or nowms < p["bar_end"] + 60000: continue
        try: c = bar_at(p["symbol"], TF[p["timeframe"]][0], p["bar_ts"], TF[p["timeframe"]][1] * 1000)
        except Exception: c = None
        if c is None: continue
        p.update(scored=True, bar_open=c["o"], bar_close=c["c"],
                 actual_up=(True if c["c"] > c["o"] else False if c["c"] < c["o"] else None))
        if p["actual_up"] is not None: p["hit"] = (p["p_up"] > 0.5) == p["actual_up"]
        scored += 1
    new = []
    for sym in SYMBOLS:
        for tf, (bar, hs) in TF.items():
            tf_ms = hs * 1000
            candles = fetch(sym, bar)
            closed = [c for c in candles if c["done"]]
            target = closed[-1]["t"] + tf_ms  # the bar forming now
            if any(p["symbol"] == sym and p["timeframe"] == tf and p["bar_ts"] == target for p in preds): continue
            r = analyze(closed, tf_ms, hs)
            rec = {"symbol": sym, "timeframe": tf, "source": "OKX", "engine": "page",
                   "recorded_kst": now.astimezone(KST).strftime("%Y-%m-%d %H:%M"),
                   "bar_ts": target, "bar_end": target + tf_ms,
                   "bar_kst": datetime.fromtimestamp(target / 1000, KST).strftime("%Y-%m-%d %H:%M"),
                   "late_min": round((nowms - target) / 60000),
                   "p_up": round(r["pEns"], 4), "ci": [round(r["ciLo"], 4), round(r["ciHi"], 4)],
                   "decision": r["decision"], "why": r["why"], "base_up": round(r["live"]["base"], 4),
                   "dm": round(r["dm"], 2), "models": {k: round(v, 4) for k, v in r["live"].items()},
                   "n_bars": len(closed), "engine_ms": r["ms"], "engine_sha": ENGINE_SHA, "scored": False}
            preds.append(rec); new.append(rec)
    tmp = PRED + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        for p in preds: f.write(json.dumps(p, ensure_ascii=False) + "\n")
    os.replace(tmp, PRED)
    done = [p for p in preds if p.get("scored")]
    acc = {"updated_kst": now.astimezone(KST).strftime("%Y-%m-%d %H:%M"),
           "note": "real page engine; one record per target bar (no overlap). BTC and ETH move together, so treat n as smaller.",
           "total": len(preds), "scored": len(done), "overall": agg(done),
           "by_timeframe": {t: agg([p for p in done if p["timeframe"] == t]) for t in TF},
           "by_symbol": {s: agg([p for p in done if p["symbol"] == s]) for s in SYMBOLS}}
    with open(ACC, "w", encoding="utf-8") as f: json.dump(acc, f, ensure_ascii=False, indent=2)
    print(json.dumps({"new": new, "newly_scored": scored, "accuracy": acc}, ensure_ascii=False, indent=2))

if __name__ == "__main__":
    main()
