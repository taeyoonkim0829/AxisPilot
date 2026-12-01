"""SINAMICS S210 manual: 1FK2 torque-speed charts (one raster image per motor page, 12.2.x). The M_max line of the
lower supply (solid: 1 AC 230 V on the 230 / 240 V pages, 3 AC 400 V on the 400 / 480 V pages), followed from the
left and taking the lower line where the dashed one (higher supply) leaves it; normalised: rpm / n_max (the dashed
vertical line), torque / the plateau (peak torque)."""
import pymupdf, numpy as np, sys, re, json
sys.stdout.reconfigure(encoding="utf-8")
f, out, ov, first, last = sys.argv[1], sys.argv[2], sys.argv[3], int(sys.argv[4]), int(sys.argv[5])
d = pymupdf.open(f); res = {}; problems = []; sheet = []
for pno in range(first, last + 1):
    p = d[pno - 1]
    m = re.search(r"^12\.2\.\d+\.\d+\s+(1FK2\d{3}-\d[A-Z]{2})\s+connected\s+(.*)$", p.get_text(), re.M)
    if not m or not p.get_images(): continue
    key = f"{m.group(1)}|{'400' if '400' in m.group(2) else '230'}"
    # rendered, not the raw image: some carry a transparency mask (raw: black where transparent)
    pix = p.get_pixmap(dpi=200, clip=p.get_image_rects(p.get_images()[0][0])[0])
    a = np.frombuffer(pix.samples, np.uint8).reshape(pix.height, pix.width, 3).astype(int)
    r, g, b = a[..., 0], a[..., 1], a[..., 2]
    mx = np.maximum(np.maximum(r, g), b)
    dark = (mx < 150) & (b >= r)
    line = ((mx < 120) & (b - r > 15)) | (mx < 60)  # navy, or black on the older charts
    H, W = r.shape
    cols = [c for c in np.flatnonzero(dark.sum(axis=0) > 0.4 * H) if 0.02 * W < c < 0.5 * W]  # not the image's border
    rows = [y for y in np.flatnonzero(dark.sum(axis=1) > 0.4 * W) if 0.5 * H < y < 0.98 * H]
    left = int(cols[0]) if len(cols) else 0
    base = int(rows[-1]) if len(rows) else 0
    plot = line.copy(); plot[:, : left + 2] = False; plot[base:, :] = False; plot[: int(0.08 * H), :] = False
    tall = [c for c in np.flatnonzero(plot[: base].sum(axis=0) > 0.12 * base) if c > left + 0.15 * (W - left)]  # the dashed n_max line
    if not left or base < H / 2: problems.append((pno, key, "axes", left, base)); continue
    # n_max: the dashed vertical line; where it lies on the plot's right border, the curve's end
    nmax = int(tall[0]) if len(tall) else W - 1
    pts = []; prev = None; lastc = None
    for c in range(left + 3, nmax):
        ys = np.flatnonzero(plot[:, c])
        if not len(ys): continue
        runs = np.split(ys, np.flatnonzero(np.diff(ys) > 1) + 1)
        mids = [(q[0] + q[-1]) / 2 for q in runs if len(q) <= max(8, H // 50)]
        if not mids: continue
        if prev is None: y = mids[0]
        else:
            if c < left + 0.2 * (nmax - left):
                # near the start the M_max label's white box hides the line: only the line's own height counts
                near = [y for y in mids if abs(y - prev) <= 2]
                if not near: continue
                y = near[0]
            else:
                ok = [y for y in mids if y >= prev - 1.5]  # the lower supply's line never rises above the last point
                if not ok: continue
                y = min(ok, key=lambda y: y - prev)
                if y - prev > 6 + 3 * (c - lastc - 1): continue  # a label below the line, not the line
        prev = y; lastc = c; pts.append((c, y))
    if len(pts) < 20: problems.append((pno, key, "curve", len(pts))); continue
    if not len(tall): nmax = pts[-1][0] + 1  # no line found: the curve ends at n_max
    xs = np.array([c for c, _ in pts], float); ys = np.array([y for _, y in pts])
    topy = np.median(ys[: max(5, len(ys) // 8)])
    u = (xs - left) / (nmax - left); t = np.minimum.accumulate((base - ys) / (base - topy)); u[0] = 0
    if t[0] > 0.95: t = t / t[0]
    P = [[round(float(x), 4), round(float(y), 4)] for x, y in zip(u, t)]
    th = [P[0]]
    for i in range(1, len(P) - 1):
        (ax, ay), (bx, by), (cx, cy) = th[-1], P[i], P[i + 1]
        if abs((by - ay) * (cx - ax) - (cy - ay) * (bx - ax)) > 3e-4: th.append(P[i])
    th.append(P[-1])
    res[key] = {"page": pno, "points": th}
    over = a.copy()
    for c, y in pts: over[max(0, int(y) - 2):int(y) + 3, c] = [0, 220, 0]
    over[:, left:left + 3] = [255, 0, 255]; over[base - 1:base + 2, :] = [255, 0, 255]; over[:, nmax:nmax + 3] = [255, 0, 255]
    sheet.append((key, over))
json.dump(res, open(out, "w", encoding="utf-8"), ensure_ascii=False)
print(len(res), "charts", problems)
# contact sheets, 12 per image
for i in range(0, len(sheet), 12):
    tiles = [o[::2, ::2] for _, o in sheet[i:i + 12]]
    h = max(t.shape[0] for t in tiles); w = max(t.shape[1] for t in tiles)
    grid = np.full((h * 4, w * 3, 3), 255, np.uint8)
    for j, t in enumerate(tiles): grid[(j // 3) * h:(j // 3) * h + t.shape[0], (j % 3) * w:(j % 3) * w + t.shape[1]] = t
    pymupdf.Pixmap(pymupdf.csRGB, grid.shape[1], grid.shape[0], grid.tobytes(), False).save(f"{ov}{i // 12}.png")
