"""LS Xmotion catalog torque-speed charts, read from the rendered page (what is visible): the max. torque curve,
normalised: rpm / its end (max. speed), torque / the highest curve's plateau (peak torque)."""
import pymupdf, numpy as np, sys, re, json, collections
sys.stdout.reconfigure(encoding="utf-8")
f, out, first, last = sys.argv[1], sys.argv[2], int(sys.argv[3]), int(sys.argv[4])
DPI = 400; S = DPI / 72
d = pymupdf.open(f)
TITLE = re.compile(r"^(APMC?-[A-Z0-9]+)(-8)?\s*(?:\((.+?)\))?\s*$")
res = {}; problems = []
def runs(col):  # [start, end] of True runs
    idx = np.flatnonzero(col)
    if not len(idx): return []
    cuts = np.flatnonzero(np.diff(idx) > 1)
    return [(idx[a], idx[b]) for a, b in zip(np.r_[0, cuts + 1], np.r_[cuts, len(idx) - 1])]
for pno in range(first, last + 1):
    p = d[pno - 1]
    lines = [("".join(s["text"] for s in l["spans"]).strip(), pymupdf.Rect(l["bbox"])) for b in p.get_text("dict")["blocks"] for l in b.get("lines", [])]
    titles = [(m, r) for t, r in lines for m in [TITLE.match(t)] if m]
    for m, tr in titles:
        key, drive = m.group(1) + (" (48V)" if m.group(2) else ""), m.group(3) or f"p{pno}"
        cx = (tr.x0 + tr.x1) / 2
        bottom = min([r.y0 for _, r in titles if r.y0 > tr.y1 + 5 and abs((r.x0 + r.x1) / 2 - cx) < 60] + [tr.y1 + 110])
        R = pymupdf.Rect(tr.x0 - 30, tr.y1, tr.x1 + 40, bottom)
        pix = p.get_pixmap(dpi=DPI, clip=R)
        a = np.frombuffer(pix.samples, np.uint8).reshape(pix.height, pix.width, pix.n)[:, :, :3].astype(int)
        r, g, b = a[..., 0], a[..., 1], a[..., 2]
        light = (g > 175) & (r > 120) & (r < 215) & (b < 110) & (g - r > 15)
        dark = (g > 100) & (g < 180) & (r < 110) & (b < 110) & (g - r > 50)
        green = light | dark
        cols = np.flatnonzero(green.any(axis=0))
        if len(cols) < 20: problems.append((pno, key, drive, "no green")); continue
        left = cols[0]; base = np.flatnonzero(green.any(axis=1))[-1]
        lw = int(round(2 * S))  # the light line's width
        # per column: the lower supply's (dark) max. torque curve is the first dark run that is not the lowest green
        # run (the continuous curve); hidden under the light line where both coincide, the top band stands for it
        def darkPeakAt(c):
            gr = runs(green[:, c]); dr = runs(dark[:, c])
            if len(gr) < 2 or not dr: return None
            return dr[0] if dr[0][0] < gr[-1][0] else None
        cols_all = range(left, pix.width)
        darkBase = [c for c in cols_all if dark[base - 2:base + 1, c].any() and c > left + 10]
        greenBase = [c for c in cols_all if green[base - 2:base + 1, c].any() and c > left + 10]
        darkPeak = any(darkPeakAt(c) for c in cols_all if c < (greenBase[-1] if greenBase else pix.width) - 3 * lw)
        endc = (darkBase[-1] if darkPeak and darkBase else greenBase[-1] if greenBase else cols[-1])
        pts = []
        for c in range(left + 2 * lw, endc + 1):  # past the line's start cap
            gr = runs(green[:, c])
            if not gr: continue
            dk = darkPeakAt(c) if darkPeak else None
            # the line's top edge + half its width (a run's middle would sit low on the drop at the max. speed)
            pts.append((c, dk[0] + 0.5 * S if dk else gr[0][0] + 1.0 * S))
        # top: the highest curve's plateau (centre of the top band at the start)
        tb = runs(green[:, left + 2 * lw])[0]; topy = tb[0] + 1.0 * S
        # per column keep the curve's height; the drop column keeps its top
        prof = collections.OrderedDict()
        for c, y in pts: prof.setdefault(c, y)
        xs = np.array(list(prof)); ys = np.array(list(prof.values()))
        u = (xs - left) / (endc - left); t = (base - ys) / (base - topy)
        if t[0] > 0.95: t = t / t[0]  # the curve's own plateau is the peak torque (within the line width of the top)
        t = np.minimum.accumulate(t)  # the torque available never rises with speed
        u[0] = 0.0
        P = [[round(float(x), 4), round(float(y), 4)] for x, y in zip(u, t)]
        thin = [P[0]]
        for i in range(1, len(P) - 1):
            (ax, ay), (bx, by), (cx2, cy) = thin[-1], P[i], P[i + 1]
            if abs((by - ay) * (cx2 - ax) - (cy - ay) * (bx - ax)) > 3e-4: thin.append(P[i])
        thin.append(P[-1])
        res.setdefault(key, {})[drive] = {"page": pno, "R": [round(v, 1) for v in R], "dpi": DPI, "left": int(left), "end": int(endc), "base": int(base), "top": float(topy),
                                          "volts": "low" if darkPeak else "high", "start": thin[0][1], "points": thin}
json.dump(res, open(out, "w", encoding="utf-8"), ensure_ascii=False)
print(len(res), "models;", sum(len(v) for v in res.values()), "charts"); print("problems", problems)
