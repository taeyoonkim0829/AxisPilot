"""Mitsubishi MR-J5 / MR-J4 catalogs: 'Torque characteristics' charts (vector, tick labels as text). The
short-duration running range's boundary of the 'Standard torque' chart: 200 V amplifier 3-phase 200 V (thick grey) as
`points`, the lower of it and 1-phase 200 V (thin black) as `points1P`; 400 V the lower of 400 V (grey) and 380 V
(black); rpm from the ticks, torque / the curve's plateau.
python mitsubishi.py <catalog.pdf> <out.json> <pages, comma separated, 1-based>"""
import pymupdf, sys, re, json, collections
sys.stdout.reconfigure(encoding="utf-8")
f, out, pages = sys.argv[1], sys.argv[2], [int(x) for x in sys.argv[3].split(",")]
MODEL = re.compile(r"^(H[GK]-[A-Z]{2}\d[0-9A-Z]*?)(?:\(B\))?(?=$|[\s(])")
def num(t):
    t = t.strip()
    return float(t) if re.fullmatch(r"\d+(\.\d+)?", t) else None
def fit(pairs):
    n = len(pairs); sx = sum(c for c, v in pairs); sv = sum(v for c, v in pairs)
    sxx = sum(c * c for c, v in pairs); sxv = sum(c * v for c, v in pairs)
    a = (n * sxv - sx * sv) / (n * sxx - sx * sx); return a, (sv - a * sx) / n
def group(items, key, tol=2.0):
    gs = []
    for it in sorted(items, key=key):
        if gs and abs(key(it) - key(gs[-1][-1])) <= tol: gs[-1].append(it)
        else: gs.append([it])
    return gs
def envelope(segs, xs):
    out = []
    for x in xs:
        hs = [max(y0, y1) if abs(x1 - x0) < 0.3 else y0 + (x - x0) / (x1 - x0) * (y1 - y0) for (x0, y0), (x1, y1) in segs if min(x0, x1) - 0.3 <= x <= max(x0, x1) + 0.3]
        out.append(max(hs) if hs else None)
    return out
d = pymupdf.open(f); res = {}; problems = []
for pno in pages:
    p = d[pno - 1]
    lines = [("".join(s["text"] for s in l["spans"]).strip(), pymupdf.Rect(l["bbox"])) for b in p.get_text("dict")["blocks"] for l in b.get("lines", [])]
    titles = [(MODEL.match(t).group(1), r) for t, r in lines if MODEL.match(t) and r.height < 20]
    words = [(num(w[4]), pymupdf.Rect(w[:4])) for w in p.get_text("words")]
    words = [(v, r) for v, r in words if v is not None]
    draws = [dr for dr in p.get_drawings() if dr["type"] == "s" and dr.get("color")]
    for model, tr in titles:
        # 'Standard torque' (or the only chart) right under the model name
        kind = " ".join(t for t, r in lines if abs(r.x0 - tr.x0) < 3 and 0 < r.y0 - tr.y0 < 16)
        increased = "increased" in kind.lower() or "증가" in kind
        R = pymupdf.Rect(tr.x0 - 5, tr.y1, tr.x0 + 125, tr.y1 + 150)
        nxt = [r.y0 for _, r in titles if r.y0 > tr.y1 + 5 and abs(r.x0 - tr.x0) < 30]
        if nxt: R.y1 = min(R.y1, min(nxt))
        ws = [(v, r) for v, r in words if R.contains(r)]
        rows = [g for g in group(ws, lambda w: (w[1].y0 + w[1].y1) / 2) if len(g) >= 3]
        if not rows: problems.append((pno, model, "ticks")); continue
        xrow = max(rows, key=lambda g: (len(g), g[0][1].y0))
        ycols = [g for g in group([w for w in ws if w not in xrow], lambda w: w[1].x1) if len(g) >= 3]
        if not ycols: problems.append((pno, model, "yticks")); continue
        ycol = max(ycols, key=len)
        ax, bx = fit([((r.x0 + r.x1) / 2, v) for v, r in xrow]); ay, by = fit([((r.y0 + r.y1) / 2, v) for v, r in ycol])
        plot = pymupdf.Rect(min(r.x1 for _, r in ycol), min(r.y0 for _, r in ycol) - 4, max(r.x1 for _, r in xrow) + 4, xrow[0][1].y0)
        big = pymupdf.Rect(plot.x0 - 3, plot.y0 - 25, plot.x1 + 3, plot.y1 + 3)
        inPlot = lambda dr: big.contains(dr["rect"])
        def segsOf(dr):  # Bezier curves sampled (their chord would lie above a falling, convex curve)
            out = []
            for it in dr["items"]:
                if it[0] == "l": pts = [it[1], it[2]]
                elif it[0] == "c":
                    p0, p1, p2, p3 = it[1:5]
                    pts = [p0 * (1 - t) ** 3 + p1 * 3 * (1 - t) ** 2 * t + p2 * 3 * (1 - t) * t ** 2 + p3 * t ** 3 for t in [i / 16 for i in range(17)]]
                else: continue
                out += [((ax * a_.x + bx, ay * a_.y + by), (ax * b_.x + bx, ay * b_.y + by)) for a_, b_ in zip(pts, pts[1:])]
            return out
        grey = [segsOf(dr) for dr in draws if inPlot(dr) and dr["width"] > 1.5 and max(dr["color"]) - min(dr["color"]) < 0.1 and 0.3 < dr["color"][0] < 0.92]
        black = [segsOf(dr) for dr in draws if inPlot(dr) and 0.6 < dr["width"] <= 1.5 and max(dr["color"]) < 0.35 and dr["dashes"].startswith("[]")]  # dashed: 1-phase 230 V (MR-J4), above the 200 V line
        if not grey: problems.append((pno, model, "curves")); continue
        tops = sorted((max(max(a[1], b[1]) for a, b in s_) for s_ in grey), reverse=True)
        cap = None
        if len(tops) > 1 and 0.6 * tops[0] < tops[1] < 0.9 * tops[0]:
            # two short-duration boundaries: the upper one is the max. torque UP option (MR-J4 HG-JR, note 4); the
            # standard one is its plateau, then the common falling line
            cap = tops[1]
        top = cap or tops[0]
        peak = lambda paths: [q for s in paths if max(max(a[1], b[1]) for a, b in s) > 0.6 * top for q in s]
        G, B = peak(grey), peak(black)
        lo = min(min(a[0], b[0]) for a, b in G); hi = max(max(a[0], b[0]) for a, b in G)
        xs = sorted({round(x, 0) for a, b in G + B for x in (a[0], b[0])} | {lo + (hi - lo) * i / 300 for i in range(301)})
        eg, eb = envelope(G, xs), envelope(B, xs) if B else [None] * len(xs)
        if cap: eg = [min(g_, cap) if g_ is not None else None for g_ in eg]
        amp = "400" if re.search(r"400 ?V (class )?servo amplifier|400 V 서보", p.get_text()) else "200"
        def curve(lower):  # the grey line, or the lower of grey and black
            pts = [(x, min(g_, b_) if lower and b_ is not None else g_) for x, g_, b_ in zip(xs, eg, eb) if g_ is not None]
            while len(pts) > 2 and pts[-1][1] < 0.03 * top: pts.pop()
            P = [[max(0, round(x)), round(y / top, 4)] for x, y in pts]
            P[0][0] = 0
            for i in range(1, len(P)): P[i][1] = min(P[i][1], P[i - 1][1])
            th = [P[0]]
            for i in range(1, len(P) - 1):
                (a1, a2), (b1, b2), (c1, c2) = th[-1], P[i], P[i + 1]
                if abs((b2 - a2) * (c1 - a1) - (c2 - a2) * (b1 - a1)) > 2e-4 * (c1 - a1 + 1): th.append(P[i])
            th.append(P[-1])
            return pts, th
        # 200 V amplifier: grey = 3-phase 200 V, black = 1-phase 200 V (points1P); 400 V: black = 3-phase 380 V, the lower kept
        pts, th = curve(amp == "400")
        entry = {"R": [round(v, 1) for v in R], "poly": [[round((x - bx) / ax, 2), round((y - by) / ay, 2)] for x, y in pts], "page": pno, "absolute": True, "plateau": round(top, 3), "end": round(pts[-1][0]), "oneLine": not B, "points": th}
        if amp == "200" and B: entry["points1P"] = curve(True)[1]
        res.setdefault(model, {})[f"p{pno}|{amp}" + ("|inc" if increased else "")] = entry
json.dump(res, open(out, "w", encoding="utf-8"), ensure_ascii=False)
print(len(res), "models", problems)
