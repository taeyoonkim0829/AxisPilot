"""SINAMICS V90 manual: 1FL6 torque-speed charts (one raster image per page, charts in a grid). The short-term
area's boundary (blue, B), or the lower supply's dashed red line where it lies below it (198 V / 380 V), read from
the image's pixels; normalised: rpm / the curve's end (max. speed), torque / the plateau (peak torque)."""
import pymupdf, numpy as np, sys, json
sys.stdout.reconfigure(encoding="utf-8")
f, out, ov = sys.argv[1], sys.argv[2], sys.argv[3]
PAGES = {68: ["1FL6022", "1FL6024", "1FL6032", "1FL6034", "1FL6042", "1FL6044", "1FL6052", "1FL6054"],
         73: ["1FL6042-1AF6", "1FL6044-1AF6", "1FL6061", "1FL6062", "1FL6064", "1FL6066", "1FL6067", "1FL6090", "1FL6092", "1FL6094", "1FL6096"]}
d = pymupdf.open(f); res = {}
def bands(mask, minlen, gap=1):
    idx = np.flatnonzero(mask)
    if not len(idx): return []
    cuts = np.flatnonzero(np.diff(idx) > gap)
    return [(idx[a], idx[b]) for a, b in zip(np.r_[0, cuts + 1], np.r_[cuts, len(idx) - 1]) if idx[b] - idx[a] >= minlen]
for pno, names in PAGES.items():
    xref = d[pno - 1].get_images()[0][0]
    pix = pymupdf.Pixmap(d, xref)
    if pix.n > 3: pix = pymupdf.Pixmap(pymupdf.csRGB, pix)
    a = np.frombuffer(pix.samples, np.uint8).reshape(pix.height, pix.width, pix.n)[:, :, :3].astype(int)
    r, g, b = a[..., 0], a[..., 1], a[..., 2]
    white = (r > 240) & (g > 240) & (b > 240)
    blue = (b > 150) & (r < 90) & (b - r > 90)
    red = (r > 170) & (g < 90) & (b < 90)
    dark = (np.maximum(np.maximum(r, g), b) < 130) & (np.abs(r - b) < 40)
    blocks = []  # each chart's blue line, then its axes: the dark lines left of and below it
    for R0, R1 in bands(blue.any(axis=1), 5, gap=40):
      for c0, c1 in bands(blue[R0:R1 + 1].any(axis=0), 20, gap=30):
        for r0, r1 in bands(blue[R0:R1 + 1, c0:c1 + 1].any(axis=1), 5, gap=40):
            r0, r1 = r0 + R0, r1 + R0
            if r1 - r0 < 30: continue  # the legend's sample line
            # x axis: the first dark row below the line that runs on past the curve's end (the A line stops there)
            ay = r1
            while ay < pix.height - 1:
                ay += 1
                run = 0
                while c0 + 2 + run < pix.width and dark[ay, c0 + 2 + run]: run += 1
                if c0 + 2 + run > c1 + 12: break
            # y axis: the dark column left of the line, half way up
            row = (r0 + ay) // 2
            ax = c0 + 2
            while ax > 0 and not dark[row, ax]: ax -= 1
            blocks.append((r0 - 5, ay - 1, ax + 1, c1 + 3))
    blocks.sort(key=lambda q: (round(q[0] / 50), q[2]))
    if len(blocks) != len(names): print("page", pno, "blocks", len(blocks), "names", len(names)); continue
    over = a.copy()
    for (r0, r1, c0, c1), name in zip(blocks, names):
        B = blue[r0:r1 + 1, c0:c1 + 1]; R = red[r0:r1 + 1, c0:c1 + 1]
        base = r1 - r0  # zero torque: the white area's bottom (the axis line below it)
        cols = np.flatnonzero(B.any(axis=0)); left, end = 0, cols[-1]
        pts = []
        for c in range(cols[0] + 3, end + 1):
            bys = np.flatnonzero(B[:, c])
            if not len(bys): continue
            y = (bys[0] + bys[min(len(bys) - 1, np.searchsorted(np.diff(bys), 2) if False else 0)]) / 2
            top_run_end = bys[0] + np.argmax(np.diff(np.r_[bys, 10 ** 6]) > 1)
            y = (bys[0] + top_run_end) / 2  # the blue line's middle
            # the lower supply's dashed line: thin red runs above the continuous area's thick red line
            rys = np.flatnonzero(R[:, c])
            if len(rys):
                runs = np.split(rys, np.flatnonzero(np.diff(rys) > 1) + 1)
                thin = [q for q in runs if len(q) <= 4 and q[0] < runs[-1][0] - 6]
                if thin: y = max(y, (thin[0][0] + thin[0][-1]) / 2)
            pts.append((c, y))
        xs = np.array([c for c, _ in pts], float); ys = np.array([y for _, y in pts])
        topy = np.median(ys[: max(3, len(ys) // 10)])
        u = (xs - left) / (end - left); t = (base - ys) / (base - topy)
        t = np.minimum.accumulate(t); u[0] = 0
        P = [[round(float(x), 4), round(float(y), 4)] for x, y in zip(u, t)]
        thinp = [P[0]]
        for i in range(1, len(P) - 1):
            (ax, ay), (bx, by), (cx, cy) = thinp[-1], P[i], P[i + 1]
            if abs((by - ay) * (cx - ax) - (cy - ay) * (bx - ax)) > 3e-4: thinp.append(P[i])
        thinp.append(P[-1])
        res.setdefault(name, {})[f"p{pno}"] = {"page": pno, "points": thinp, "zeroAt0": round(float(left), 1)}
        for c, y in pts: over[r0 + int(y), c0 + c] = [0, 255, 0]
        over[r0:r1 + 1, c0] = [255, 0, 255]; over[r0 + base, c0:c1 + 1] = [255, 0, 255]
    o = pymupdf.Pixmap(pymupdf.csRGB, pix.width, pix.height, over.astype(np.uint8).tobytes(), False); o.save(f"{ov}{pno}.png")
json.dump(res, open(out, "w", encoding="utf-8"), ensure_ascii=False)
print(len(res), "models", {k: [round(p[0], 3) for p in list(v.values())[0]["points"][-2:]] for k, v in res.items()})
