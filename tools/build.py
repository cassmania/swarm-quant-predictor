import json, os, sys
root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
src = os.path.join(root, "src"); out = os.path.join(root, "dist"); os.makedirs(out, exist_ok=True)
page = open(os.path.join(src, "page.html"), encoding="utf-8").read()
models = "const EDGE_MODEL = " + open(os.path.join(src, "edge_model.json"), encoding="utf-8").read().strip() + ";\n" + open(os.path.join(src, "models.js"), encoding="utf-8").read()
app = open(os.path.join(src, "app.js"), encoding="utf-8").read()
meta = '<meta name="claude:search" content="비트코인 이더리움 솔라나 5분봉 상승 확률 예측 대시보드, 칼만·GARCH·HMM·몬테카를로·베이즈와 에이전트 군집 시뮬레이션">'
if "claude:search" not in page:
    page = page.replace("</title>", "</title>\n" + meta, 1)
html = page.replace("/*MODELS*/", models.replace("</script", "<\\/script")).replace("/*APP*/", app.replace("</script", "<\\/script"))
open(os.path.join(out, "index.html"), "w", encoding="utf-8").write(html)
# 스냅샷: 바이낸스 원본 → [t,o,h,l,c,v] 확정봉만
fx = sys.argv[1] if len(sys.argv) > 1 else "/tmp/fx"
if not os.path.isdir(fx):  # 새 원본이 없으면 지금 스냅샷을 그대로 둔다
    print("index.html", os.path.getsize(os.path.join(out, "index.html")), "스냅샷 유지"); sys.exit()
snap = {}
saved = 0
for s in ["BTC", "ETH", "SOL"]:
    a = json.load(open(os.path.join(fx, s + "USDT.json")))
    rows = [[int(r[0]), float(r[1]), float(r[2]), float(r[3]), float(r[4]), round(float(r[5]), 4)] for r in a]
    rows = rows[:-1]  # 마지막(진행 중) 봉 제외
    snap[s] = rows; saved = max(saved, rows[-1][0] + 300000)
snap["savedAt"] = saved; snap["source"] = "Binance 5m klines"
json.dump(snap, open(os.path.join(out, "snapshot.json"), "w"), separators=(",", ":"))
print("index.html", os.path.getsize(os.path.join(out, "index.html")), "snapshot.json", os.path.getsize(os.path.join(out, "snapshot.json")))
