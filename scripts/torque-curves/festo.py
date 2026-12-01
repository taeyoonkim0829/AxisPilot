"""Festo servo data sheets: 'Torque M as a function of rotational speed n' charts. The Mmax curve of the supply the
app sizes for (48 V DC, 325 V DC = 230 V AC, 565 V DC = 400 V AC), picked by its legend line's style; rpm from the
tick labels, torque relative to the curve's plateau."""
import pymupdf, sys, re, json, collections
sys.stdout.reconfigure(encoding="utf-8")
out, files = sys.argv[1], sys.argv[2:]
LEN = {"short": "S", "medium": "M", "long": "L", "very long": "H"}
WANT = {"48", "325", "565"}
def num(t):
    t = t.strip()
    return float(t) if re.fullmatch(r"\d+(\.\d+)?", t) else None
def fit(pairs):
    n = len(pairs); sx = sum(c for c, v in pairs); sv = sum(v for c, v in pairs)
    sxx = sum(c * c for c, v in pairs); sxv = sum(c * v for c, v in pairs)
    a = (n * sxv - sx * sv) / (n * sxx - sx * sx); b = (sv - a * sx) / n
    return a, b, max(abs(a * c + b - v) for c, v in pairs)
def group(items, key, tol=2.0):
    gs = []
    for it in sorted(items, key=key):
        if gs and abs(key(it) - key(gs[-1][-1])) <= tol: gs[-1].append(it)
        else: gs.append([it])
    return gs
def models(title):
    m = re.search(r"for (EMM[TB]-(?:AS|EC))-(\d+)(?:-(\d+))?(?:-[SMLH]-[A-Z]{2})?(?:, ([a-z ]+?), ([a-z -]+?)(?:, (without/with|with/without|without|with) brake)?)?$", title)
    if not m: return []
    fam, size, num_, length, volt, brake = m.groups()
    if fam == "EMMB-AS":
        base = f"EMMB-AS-{size}-{num_ or {'40': '01', '80': '07'}[size]}"
        return [base, base + "-B"]
    v = {"safety extra-low voltage": "ES", "low voltage": "LS", "high voltage": "HS", "high-voltage speed-optimised": "HV", "high-voltage torque-optimised": "HT"}[volt]
    base = f"{fam}-{size}-{LEN[length]}-{v}"
    return {"without": [base], "with": [base + "-B"]}.get(brake, [base, base + "-B"])
res = {}; problems = []
for f in files:
    d = pymupdf.open(f)
    for pno, p in enumerate(d, 1):
        lines = [("".join(s["text"] for s in l["spans"]).strip(), pymupdf.Rect(l["bbox"])) for b in p.get_text("dict")["blocks"] for l in b.get("lines", [])]
        titles = sorted([(t, r) for t, r in lines if re.match(r"Torque M as a function of (rotational )?speed n for", t)], key=lambda x: x[1].y0)
        words = [(num(w[4]), pymupdf.Rect(w[:4])) for w in p.get_text("words")]
        words = [(v, r) for v, r in words if v is not None]
        draws = [dr for dr in p.get_drawings() if dr["type"] == "s"]
        for i, (title, tr) in enumerate(titles):
            ms = models(title)
            if not ms: problems.append((f[-20:], pno, "title", title)); continue
            y1 = titles[i + 1][1].y0 if i + 1 < len(titles) else p.rect.y1
            R = pymupdf.Rect(20, tr.y1, 300, y1)
            ws = [(v, r) for v, r in words if R.contains(r)]
            rows = [g for g in group(ws, lambda w: (w[1].y0 + w[1].y1) / 2) if len(g) >= 3]
            xrow = max(rows, key=len); xs_ = [((r.x0 + r.x1) / 2, v) for v, r in xrow]
            rest = [w for w in ws if w not in xrow and w[1].y1 < xrow[0][1].y0]
            ycol = max([g for g in group(rest, lambda w: w[1].x1) if len(g) >= 3], key=len)
            ax, bx, ex = fit(xs_); ay, by, ey = fit([((r.y0 + r.y1) / 2, v) for v, r in ycol])
            plot = pymupdf.Rect(min(r.x0 for _, r in xrow), min(r.y0 for _, r in ycol) - 3, max(r.x1 for _, r in xrow) + 5, xrow[0][1].y0)
            legend = [(t, r) for t, r in lines if t.startswith("Mmax") and "peak" not in t and R.contains(r)]
            # legend samples are outlines: 1 piece = solid line, 2 = dashed [8 2], 3 = dash-dot [4 2 1 2 1 2]
            dashCount = lambda dr: 1 if dr["dashes"].startswith("[]") else 0  # the wanted supply is the solid line on every chart
            want = None
            for t, r in legend:
                v = re.search(r"\((\d+) V DC\)", t)
                if v and v.group(1) not in WANT: continue
                pieces = [dr for dr in draws if abs((dr["rect"].y0 + dr["rect"].y1) / 2 - (r.y0 + r.y1) / 2) < 3 and dr["rect"].x1 < r.x0 + 2 and dr["rect"].x0 > r.x0 - 40]
                if pieces: want = (len(pieces), t)
            if not want: problems.append((f[-20:], pno, "legend", title, [t for t, _ in legend])); continue
            curves = [dr for dr in draws if plot.intersects(dr["rect"]) and dr["width"] > 0.6 and dashCount(dr) == want[0] and dr["rect"].width > 10]
            if len(curves) != 1: problems.append((f[-20:], pno, "curves", title, len(curves), want)); continue
            segs = []
            for it in curves[0]["items"]:
                if it[0] == "l": segs.append((it[1], it[2]))
                elif it[0] == "c": segs.append((it[1], it[4]))
            segs = [((ax * p0.x + bx, ay * p0.y + by), (ax * p1.x + bx, ay * p1.y + by)) for p0, p1 in segs]
            xs = sorted({round(x, 1) for s_ in segs for x, _ in s_})
            env = []
            for x in xs:  # upper envelope at every vertex
                hs = []
                for (x0, y0), (x1, y1) in segs:
                    lo, hi = min(x0, x1), max(x0, x1)
                    if lo - 0.5 <= x <= hi + 0.5:
                        hs.append(max(y0, y1) if hi - lo < 1 else y0 + (min(max(x, lo), hi) - x0) / (x1 - x0) * (y1 - y0))
                env.append((x, max(hs)))
            top = max(y for _, y in env)
            end = env[-1][0]
            bottom = min(min(y0, y1) for (x0, y0), (x1, y1) in segs if max(x0, x1) >= end - 1)
            pts = [[max(0, round(x)), round(y / top, 4)] for x, y in env]
            pts[0][0] = 0
            thin = [pts[0]]
            for i in range(1, len(pts) - 1):
                (ax_, ay_), (bx_, by_), (cx_, cy_) = thin[-1], pts[i], pts[i + 1]
                if abs((by_ - ay_) * (cx_ - ax_) - (cy_ - ay_) * (bx_ - ax_)) > 2e-4 * (cx_ - ax_ + 1): thin.append(pts[i])
            thin.append(pts[-1])
            if bottom < 0.05 * top and thin[-1][1] > 0.01: thin.append([thin[-1][0], 0.0])  # the curve drops to zero at its end
            e = {"page": pno, "legend": want[1], "absolute": True, "tickErr": round(max(ex / max(v for _, v in xs_), ey / top), 4), "plateau": round(top, 4), "end": round(end), "points": thin}
            for m in ms: res.setdefault(m, {})[f"p{pno}"] = e
json.dump(res, open(out, "w", encoding="utf-8"), ensure_ascii=False, indent=0)
print(len(res), "models"); [print(" ", x) for x in problems]
