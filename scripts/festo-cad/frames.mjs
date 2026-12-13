// Writes the frame JSON (data/README.md, "Drawings") for Festo axis, kit and gearbox STEP files and Apex gearbox files
// (`apexFrames`) that have none, from their geometry:
//   node scripts/festo-cad/frames.mjs [--dry-run] [--force] [file.stp …]
// Festo's CADENAS models share one layout: length along z, base at y = 0, slide on top (+y), centred on x = 0.
// Per family: the motor end (+z for ELGT, ELGD and EGC/EGC-HD spindle axes, −z for ESBF; belt axes: the head and
// side where a shaft cover cap (CUP) is missing), the drive face (largest planar face at that end, facing out;
// belt axes: on the head's side face), the shaft centre (spindle: the outermost small face at that end, i.e. the
// shaft tip; belt: the cover cap on the other side of that head), the slide mounting surface (top of the slide
// part; ESBF: the piston rod end) and the length change (the profile's longest stretch without end features, the
// parts beyond it moving along). Prints what it found; check new families in the 3D preview.
// Mounting kits (EAMM-A axial: axis face below, motor face on top, at the coupling; EAMM-U parallel: both faces on
// +z, the axis shaft at the lower y — the pulley kits' axis pulley at the origin, the coupling kits' motor coupling at
// the origin with the axis the centre distance towards −y) take the outermost housing face around each shaft that
// the bolts crossing it pass through. Gearboxes (EMGA: output flange on top, input below or, -A- angle gearboxes, on
// the side the body reaches out to) take the outermost flange face with no wider face right behind it. Festo Korea's
// SA kits (`saKitFrames`, BF…/EB…/GD… in any orientation) find the shaft from the coupling or base plate and the sides
// from the screws: tips out of the axis face, heads outside the motor face.
// Jaw couplings (`couplingOf`, also `--coupling` for existing JSONs): the EAMC hub on an axis's drive shaft (ELGT-BS,
// ELGD-BS) and the kit hub facing it (EAMM-A, SA GT…/GD…), their jaws found in a section near the jaw tips; and
// `couplingShift` for the EAMM-A-D50/-D60/-S60 kits whose coupling is filed inside the axis.
// Guides without drive (data/guides): the guide axes EGC-FA / ELFD as an axis without a drive (slide, length change,
// profile; the slide's travel points from the end it starts at); the EAGF guide unit (`eagfFrames`): the housing face
// on the ESBF's front flange (`mount`), the yoke plate's front face (`yoke`), the guide rods' length change behind the
// housing. ESBF axes also get `front` (the front flange face, largest +z face of the cylinder profile at its front),
// where the EAGF sits; `--front` adds it to existing ESBF JSONs.
// Position sensing (`--sensor`, ELGD-TB / -BS, ELGT-BS, EGC-TB-KF / -BS-KF and EGC-HD JSONs; `ELGT_SENSOR_SEATS`, `EGC_SENSOR_SEATS`, `EGC_HD_SENSOR_SEATS`): `sensor.lug`, the switch lug's seat on the slide's side face
// (the middle of its two M3 threads, `axis` out of the face, `up` = slide normal), and `sensor.slot`, the SIES-8M slot
// at the face (its centre, beside the slide centre, `up` = travel), from `SENSOR_SEATS` (measured on the STEP models).
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'
import { root } from './parts.mjs'

const args = process.argv.slice(2)
const dryRun = args.includes('--dry-run')
const force = args.includes('--force')
const only = args.filter((a) => !a.startsWith('--'))

const require = createRequire(import.meta.url)
const occt = await require(join(root, 'node_modules/occt-import-js'))()

const axesDir = join(root, 'data/axes/Festo/Drawings')
const walk = (dir) =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? walk(join(dir, e.name)) : /\.stp$/i.test(e.name) ? [join(dir, e.name)] : [],
  )
const axes = readdirSync(join(root, 'data/axes/festo'))
  .filter((f) => f.endsWith('.json'))
  .flatMap((f) => JSON.parse(readFileSync(join(root, 'data/axes/festo', f), 'utf8')).items)
/** kits with an inspection window (data/kits `window`) */
const windowKits = new Set(
  readdirSync(join(root, 'data/kits/Festo'))
    .filter((f) => f.endsWith('.json'))
    .flatMap((f) => JSON.parse(readFileSync(join(root, 'data/kits/Festo', f), 'utf8')).items)
    .filter((k) => k.window)
    .map((k) => k.product),
)
const guidesDir = join(root, 'data/guides/Festo/Drawings')
const guideItems = readdirSync(join(root, 'data/guides/Festo'))
  .filter((f) => f.endsWith('.json'))
  .flatMap((f) => JSON.parse(readFileSync(join(root, 'data/guides/Festo', f), 'utf8')).items)

const round = (v, step = 0.05) => Math.round(v / step) * step + 0 // + 0: no -0
const fixed = (v) => Number(round(v).toFixed(2))
/** direction components: 4 decimals (0.05 steps would turn a jaw by up to 3°) */
const unitFixed = (v) => Number(v.toFixed(4)) + 0

// ---- STEP: part instances with their placement and transform ----
function parseEntities(text) {
  const map = new Map()
  const data = text.slice(text.indexOf('DATA;'))
  for (const m of data.matchAll(/#(\d+)\s*=\s*([\s\S]*?);\s*(?=#\d+\s*=|ENDSEC)/g)) map.set(Number(m[1]), m[2].replace(/\s+/g, ' '))
  return map
}
const refsOf = (body) => [...body.matchAll(/#(\d+)/g)].map((m) => Number(m[1]))
const numbers = (body) => body.match(/\(([^()]*)\)\s*\)\s*$/)[1].split(',').map(Number)

function placementTransform(e, id) {
  const [loc, z, x] = refsOf(e.get(id))
  const p = numbers(e.get(loc))
  const zz = z ? numbers(e.get(z)) : [0, 0, 1]
  const xx = x ? numbers(e.get(x)) : [1, 0, 0]
  const yy = [zz[1] * xx[2] - zz[2] * xx[1], zz[2] * xx[0] - zz[0] * xx[2], zz[0] * xx[1] - zz[1] * xx[0]]
  return { p, cols: [xx, yy, zz] }
}

/** Instances of the top assembly: child placement id, transform, and the points of the child's geometry. */
function instances(text) {
  const e = parseEntities(text)
  const out = []
  for (const [id, body] of e) {
    if (!body.startsWith('ITEM_DEFINED_TRANSFORMATION')) continue
    const [p1, p2] = refsOf(body)
    // the representation relationship using this transformation names the child representation
    let child = null
    for (const b of e.values())
      if (b.includes(`REPRESENTATION_RELATIONSHIP_WITH_TRANSFORMATION(#${id})`)) {
        child = refsOf(b.slice(b.indexOf('REPRESENTATION_RELATIONSHIP(')))[0]
        break
      }
    const t1 = placementTransform(e, p1)
    const t2 = placementTransform(e, p2)
    const name = child && /^SHAPE_REPRESENTATION\(\s*'([^']*)'/.exec(e.get(child) ?? '')?.[1]
    out.push({ placement: p2, child, name: name?.trim() ?? null, identity: isIdentity(t1) && isIdentity(t2), t2 })
  }
  return out
}
const isIdentity = (t) =>
  t.p.every((v) => Math.abs(v) < 1e-6) && t.cols.every((c, i) => c.every((v, j) => Math.abs(v - (i === j ? 1 : 0)) < 1e-9))

// ---- meshes (occt): names, boxes, planar faces ----
function meshes(text) {
  const r = occt.ReadStepFile(new TextEncoder().encode(text), null)
  if (!r.success) throw new Error('occt could not read the file')
  return r.meshes.map((m) => {
    const p = m.attributes.position.array
    const idx = m.index.array
    const lo = [Infinity, Infinity, Infinity]
    const hi = [-Infinity, -Infinity, -Infinity]
    for (let i = 0; i < p.length; i += 3)
      for (let k = 0; k < 3; k++) {
        lo[k] = Math.min(lo[k], p[i + k])
        hi[k] = Math.max(hi[k], p[i + k])
      }
    // planar faces perpendicular to a coordinate axis k
    const faces = []
    for (const f of m.brep_faces) {
      let area = 0
      const n = [0, 0, 0]
      const flo = [Infinity, Infinity, Infinity]
      const fhi = [-Infinity, -Infinity, -Infinity]
      let ok = true
      let normal = null
      for (let t = f.first; t <= f.last; t++) {
        const [a, b, c] = [idx[3 * t] * 3, idx[3 * t + 1] * 3, idx[3 * t + 2] * 3]
        const u = [p[b] - p[a], p[b + 1] - p[a + 1], p[b + 2] - p[a + 2]]
        const v = [p[c] - p[a], p[c + 1] - p[a + 1], p[c + 2] - p[a + 2]]
        const cr = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]]
        const len = Math.hypot(...cr)
        area += len / 2
        if (len > 1e-9) {
          const unit = cr.map((x) => x / len)
          if (!normal) normal = unit
          else if (unit[0] * normal[0] + unit[1] * normal[1] + unit[2] * normal[2] < 0.9999) ok = false
          for (let k = 0; k < 3; k++) n[k] = unit[k]
        }
        for (const q of [a, b, c])
          for (let k = 0; k < 3; k++) {
            flo[k] = Math.min(flo[k], p[q + k])
            fhi[k] = Math.max(fhi[k], p[q + k])
          }
      }
      if (!ok || !normal || area < 1) continue
      for (const k of [0, 1, 2])
        if (Math.abs(Math.abs(normal[k]) - 1) < 1e-4) faces.push({ k, sign: Math.sign(normal[k]), pos: flo[k], area, lo: flo, hi: fhi })
    }
    return { name: m.name ?? '', lo, hi, faces, points: p, index: idx, brepFaces: m.brep_faces }
  })
}

// ---- jaw couplings (EAMC hubs): where the jaws are ----
/**
 * Jaw centres of an EAMC hub on the line of frame `f` (the axis's drive, a kit's axis face) at the end its jaws point
 * to (`end` +1: along f.axis, −1: against it): the hub's section 2–4 mm in from that end, cut at its outer part
 * (radius > 60 %), split into jaws at angular gaps; null when that end has no jaws (a closed ring) or no hub is there.
 * Returns the jaw count and one jaw's direction (file coordinates).
 */
function hubJaws(ms, f, end) {
  const w = [f.axis[1] * f.up[2] - f.axis[2] * f.up[1], f.axis[2] * f.up[0] - f.axis[0] * f.up[2], f.axis[0] * f.up[1] - f.axis[1] * f.up[0]]
  const local = (p) => {
    const q = [p[0] - f.origin[0], p[1] - f.origin[1], p[2] - f.origin[2]]
    return [0, 1, 2].map((i) => q[0] * [f.axis, f.up, w][i][0] + q[1] * [f.axis, f.up, w][i][1] + q[2] * [f.axis, f.up, w][i][2])
  }
  const placed = (m) => {
    const pts = []
    for (let i = 0; i < m.points.length; i += 3) pts.push(local([m.points[i], m.points[i + 1], m.points[i + 2]]))
    const span = (k) => [Math.min(...pts.map((q) => q[k])), Math.max(...pts.map((q) => q[k]))]
    const [y, z] = [span(1), span(2)]
    return { m, pts, along: span(0), off: Math.hypot((y[0] + y[1]) / 2, (z[0] + z[1]) / 2), r: Math.max(...pts.map((q) => Math.hypot(q[1], q[2]))) }
  }
  let hubs = ms.filter((m) => /(^|\s)EAMC-\S*-GB/.test(m.name)).map(placed).filter((h) => h.off < 2)
  // Festo Korea's SA kits name their coupling's spider (SJC-30S-…) but not its hubs: the unnamed parts on the shaft
  // line no wider than the spider
  const spider = ms.filter((m) => SA_COUPLING.test(m.name)).map(placed).filter((h) => h.off < 2)
  if (!hubs.length && spider.length) {
    const r = Math.max(...spider.map((s) => s.r))
    hubs = ms.filter((m) => !SA_COUPLING.test(m.name) && !hardware(m.name)).map(placed).filter((h) => h.off < 2 && h.r < 1.3 * r)
  }
  if (!hubs.length) return null
  // the hub at the jaw end: the one reaching farthest that way
  const hub = hubs.reduce((a, b) => (b.along[end > 0 ? 1 : 0] * end > a.along[end > 0 ? 1 : 0] * end ? b : a))
  const R = Math.max(...hub.pts.map((q) => Math.hypot(q[1], q[2])))
  const tip = hub.along[end > 0 ? 1 : 0]
  for (const depth of [2, 3, 4]) {
    const t0 = tip - end * depth
    const angles = []
    const idx = hub.m.index
    for (let t = 0; t < idx.length; t += 3) {
      const v = [0, 1, 2].map((j) => hub.pts[idx[t + j]])
      // the triangle's cut: a segment between two edge crossings, sampled every 0.25 mm (a coarse outer face is
      // one long triangle)
      const cut = []
      for (let i = 0; i < 3; i++) {
        const [p, q] = [v[i], v[(i + 1) % 3]]
        const [a, b] = [p[0] - t0, q[0] - t0]
        if (a < 0 === b < 0) continue
        const s = a / (a - b)
        cut.push([p[1] + s * (q[1] - p[1]), p[2] + s * (q[2] - p[2])])
      }
      if (cut.length !== 2) continue
      const n = Math.ceil(Math.hypot(cut[1][0] - cut[0][0], cut[1][1] - cut[0][1]) / 0.25)
      for (let j = 0; j <= n; j++) {
        const y = cut[0][0] + ((cut[1][0] - cut[0][0]) * j) / n
        const z = cut[0][1] + ((cut[1][1] - cut[0][1]) * j) / n
        if (Math.hypot(y, z) > 0.6 * R) angles.push(((Math.atan2(z, y) * 180) / Math.PI + 360) % 360)
      }
    }
    angles.sort((a, b) => a - b)
    const runs = []
    for (const a of angles) {
      const r = runs.at(-1)
      if (r && a - r[1] <= 8) r[1] = a
      else runs.push([a, a])
    }
    if (runs.length > 1 && runs[0][0] + 360 - runs.at(-1)[1] <= 8) runs[0][0] = runs.pop()[0] - 360
    const widths = runs.map(([a, b]) => b - a)
    // jaws: two or more alike, gaps between them
    if (runs.length < 2 || Math.max(...widths) - Math.min(...widths) > 6 || Math.max(...widths) > 300 / runs.length) continue
    const c = ((runs[0][0] + runs[0][1]) / 2) * (Math.PI / 180)
    const dir = [0, 1, 2].map((i) => unitFixed(Math.cos(c) * f.up[i] + Math.sin(c) * w[i]))
    return { count: runs.length, jaw: dir, centre: c, part: hub.m.name.trim() }
  }
  return null
}
const turned = (f, c, count) => {
  // the direction half a jaw pitch on from c (the gap between two jaws)
  const w = [f.axis[1] * f.up[2] - f.axis[2] * f.up[1], f.axis[2] * f.up[0] - f.axis[0] * f.up[2], f.axis[0] * f.up[1] - f.axis[1] * f.up[0]]
  const a = c + Math.PI / count
  return [0, 1, 2].map((i) => unitFixed(Math.cos(a) * f.up[i] + Math.sin(a) * w[i]))
}
/** `coupling` for a frame JSON: an axis's hub (jaws towards the motor), a kit's hub facing the axis (the gap its jaws
 *  leave for the axis hub's); none without such a hub */
function couplingOf(file, json) {
  const ms = meshes(readFileSync(file, 'latin1'))
  if (json.drive) {
    const h = hubJaws(ms, json.drive, 1)
    return h && { part: h.part.replace(/^\d+\s+/, ''), jaw: h.jaw, count: h.count }
  }
  if (!json.axisFace) return null
  const h = hubJaws(ms, json.axisFace, -1)
  return h && { jaw: turned(json.axisFace, h.centre, h.count), count: h.count }
}

/**
 * EAMM-A-D50/-D60/-S60 (ESBF-BS-50/63, ELGD-BS-120): Festo files the coupling 43.5 mm beyond the axis face, so
 * assembled it lies inside the axis head (a clash check over every axis–kit pair found these alone). `couplingShift`
 * moves it to the middle between the axis and motor faces. Other kits' couplings reaching beyond the face go into
 * the axis's recess or hollow shaft (EGC) and stay.
 */
const BURIED_COUPLING = /^EAMM-A-(D50|D60|S60)-/
function couplingShiftOf(file, json) {
  const model = /^\d+_(.+)\.stp$/i.exec(file.split(/[\\/]/).pop())?.[1] ?? ''
  if (!BURIED_COUPLING.test(model) || !json.axisFace) return null
  const f = json.axisFace
  const along = (p) => (p[0] - f.origin[0]) * f.axis[0] + (p[1] - f.origin[1]) * f.axis[1] + (p[2] - f.origin[2]) * f.axis[2]
  const parts = meshes(readFileSync(file, 'latin1')).filter((m) => /(^|\s)EAM[CD]-/.test(m.name))
  if (!parts.length) return null
  let lo = Infinity
  let hi = -Infinity
  for (const m of parts)
    for (let i = 0; i < m.points.length; i += 3) {
      const t = along([m.points[i], m.points[i + 1], m.points[i + 2]])
      lo = Math.min(lo, t)
      hi = Math.max(hi, t)
    }
  // the other kits of these series have it in the housing already
  if (lo > -10) return null
  return { parts: [...new Set(parts.map((m) => m.name.trim()))], by: fixed(along(json.motorFace.origin) / 2 - (lo + hi) / 2) }
}

const centre = (lo, hi, k) => (lo[k] + hi[k]) / 2
/** fasteners, couplings, fittings: never the drive face or the slide */
const hardware = (name) => /EAMC|ISO|DIN|GUK|AEVU|M\d+x/i.test(name)

function frames(file, model) {
  const text = readFileSync(file, 'latin1')
  const ms = meshes(text)
  // the body: largest box (an ESBF piston rod is as long as the cylinder)
  const volume = (m) => (m.hi[0] - m.lo[0]) * (m.hi[1] - m.lo[1]) * (m.hi[2] - m.lo[2])
  const profile = ms.reduce((a, b) => (volume(b) > volume(a) ? b : a))
  const length = profile.hi[2] - profile.lo[2]
  const width = profile.hi[0] - profile.lo[0]
  const x0 = centre(profile.lo, profile.hi, 0)
  const family = /^ESBF/.test(model) ? 'ESBF' : /-TB-/.test(model) ? 'TB' : 'BS'
  // guide axes (EGC-FA, ELFD): no drive; the slide's travel points from the end it starts at
  const guide = /-FA-|^ELFD-/.test(model)
  const others = ms.filter((m) => m !== profile)

  // motor end (±z) and, for belt axes, the kit side (±x)
  // (EGC-BS MR, the motor on the right: the drive head at the other end, −z)
  let motor = /^ESBF/.test(model) || /-BS-.*-MR-/.test(model) ? -1 : 1
  let side = 1
  // shaft cover caps: CADENAS names them (CUP); the ELGT-TB-…-CS models (Creo, from Festo) name no parts, so there
  // a cap is a thin square-boxed disc across x at the profile's side
  const named = others.some((m) => /CUP/.test(m.name))
  const isCap = (m) => {
    if (named) return /CUP/.test(m.name)
    const [dx, dy, dz] = [0, 1, 2].map((k) => m.hi[k] - m.lo[k])
    return dx < 3 && dy > 20 && Math.abs(dy - dz) < 2 && Math.abs(centre(m.lo, m.hi, 0) - x0) > 0.4 * width
  }
  if (family === 'TB') {
    const caps = others.filter(isCap)
    const at = (end, s) => caps.some((c) => Math.sign(centre(c.lo, c.hi, 2) - centre(profile.lo, profile.hi, 2)) === end && Math.sign(centre(c.lo, c.hi, 0) - x0) === s)
    const open = [1, -1].flatMap((end) => [1, -1].filter((s) => !at(end, s)).map((s) => ({ end, s })))
    if (open.length === 1) {
      motor = open[0].end
      side = open[0].s
    } else if (open.length === 0) {
      // every shaft end capped (EGC-HD-TB): the drive head is the one the slide starts at, as on the other belt axes
      const slides = others.filter((m) => !hardware(m.name) && !isCap(m) && !/AK\)/.test(m.name) && m.hi[0] - m.lo[0] > 0.6 * width)
      const s = slides.reduce((a, b) => (b.hi[1] > a.hi[1] ? b : a))
      motor = Math.sign(centre(s.lo, s.hi, 2) - centre(profile.lo, profile.hi, 2))
      side = 1
    } else throw new Error(`belt axis: ${open.length} open shaft ends, cannot tell the drive head`)
  }

  // slide
  let slide
  if (family === 'ESBF') {
    const rod = others.filter((m) => !hardware(m.name)).reduce((a, b) => (b.hi[2] > a.hi[2] ? b : a))
    slide = { origin: [fixed(x0), fixed(centre(rod.lo, rod.hi, 1)), fixed(rod.hi[2])], normal: [0, 1, 0], travel: [0, 0, 1] }
  } else {
    // wide, on top, within the profile's length (end caps reach beyond it)
    const candidates = others.filter(
      (m) =>
        !hardware(m.name) &&
        m.hi[0] - m.lo[0] > 0.6 * width &&
        m.hi[2] - m.lo[2] < 0.9 * length &&
        m.lo[2] > profile.lo[2] &&
        m.hi[2] < profile.hi[2] &&
        m.hi[1] > 0.8 * profile.hi[1],
    )
    if (candidates.length === 0) throw new Error('no slide part found')
    const s = candidates.reduce((a, b) => (b.hi[1] > a.hi[1] ? b : a))
    if (guide) motor = Math.sign(centre(s.lo, s.hi, 2) - centre(profile.lo, profile.hi, 2)) || 1
    slide = { origin: [fixed(x0), fixed(s.hi[1]), fixed(centre(s.lo, s.hi, 2))], normal: [0, 1, 0], travel: [0, 0, -motor], part: s }
  }

  // drive
  let drive
  const structural = ms.filter((m) => !hardware(m.name) && m !== slide.part)
  if (guide) {
    drive = null
  } else if (family === 'TB') {
    const caps = others.filter((m) => isCap(m) && Math.sign(centre(m.lo, m.hi, 2) - centre(profile.lo, profile.hi, 2)) === motor)
    const cap = caps[0]
    const shaft = [centre(cap.lo, cap.hi, 1), centre(cap.lo, cap.hi, 2)]
    const faces = structural
      .flatMap((m) => m.faces)
      .filter((f) => f.k === 0 && f.sign === side && f.lo[2] < shaft[1] && f.hi[2] > shaft[1] && f.lo[1] < shaft[0] && f.hi[1] > shaft[0])
    if (faces.length === 0) throw new Error('no side face at the drive shaft')
    const face = faces.reduce((a, b) => (b.pos * side > a.pos * side ? b : a))
    drive = { origin: [fixed(face.pos), fixed(shaft[0]), fixed(shaft[1])], axis: [side, 0, 0], up: [0, 1, 0] }
  } else {
    const out = structural.flatMap((m) => m.faces).filter((f) => f.k === 2 && f.sign === motor)
    const extreme = Math.max(...out.map((f) => f.pos * motor))
    const near = out.filter((f) => f.pos * motor > extreme - 80)
    // the outermost face of a quarter of the cross-section or more: the end face the kit sits on (not the shaft,
    // the centering collar or, further in, the profile end hidden in an end cap)
    const section = width * (profile.hi[1] - profile.lo[1])
    // a face reaching the profile's outline counts at any area: the ESBF-80/-100 cylinder's shoulder around the
    // centering collar is a thin square ring (corner bores cut it), the larger face inside lies 5.5 mm deeper
    const outline = (f) => [0, 1].every((k) => f.hi[k] - f.lo[k] > 0.95 * (profile.hi[k] - profile.lo[k]))
    const face = near.filter((f) => f.area > 0.25 * section || (outline(f) && f.area > 0.1 * section)).reduce((a, b) => (b.pos * motor > a.pos * motor ? b : a))
    const tips = near.filter((f) => f.area < 0.2 * face.area && f.pos * motor > face.pos * motor)
    if (tips.length === 0) throw new Error('no shaft beyond the drive face')
    const tip = tips.reduce((a, b) => (b.pos * motor > a.pos * motor ? b : a))
    drive = {
      origin: [fixed(centre(tip.lo, tip.hi, 0)), fixed(centre(tip.lo, tip.hi, 1)), fixed(face.pos)],
      axis: [0, 0, motor],
      up: [0, 1, 0],
    }
  }

  // length change: the longest stretch of the profile without end features (its own faces across the length,
  // other parts that do not run along it), parts beyond it on the far side move along
  const dir = family === 'ESBF' ? motor : -motor
  const blocked = [
    ...profile.faces.filter((f) => f.k === 2).map((f) => [f.pos, f.pos]),
    ...others.filter((m) => m.hi[2] - m.lo[2] < 0.6 * length).map((m) => [m.lo[2], m.hi[2]]),
  ].sort((a, b) => a[0] - b[0])
  let best = null
  let at = profile.lo[2]
  for (const [lo, hi] of [...blocked, [profile.hi[2], profile.hi[2]]]) {
    if (lo > at && (!best || lo - at > best[1] - best[0])) best = [at, lo]
    at = Math.max(at, hi)
  }
  const range = [Math.ceil(best[0] + 5), Math.floor(best[1] - 5)]
  const edge = dir > 0 ? range[1] : range[0]
  const beyond = (m) => (dir > 0 ? m.lo[2] > edge : m.hi[2] < edge)

  // the length change needs the profile as a part of its own (CADENAS: "<partNumber> <model>…"); the ELGT-TB-…-CS
  // models name no parts, but ELGT-TB is ordered at its standard strokes only and each one has its own file
  const stretchable = /\d{5,}/.test(profile.name)
  // placements of the moving parts, matched to the meshes by the box of their geometry
  let move = []
  if (stretchable) {
    const inst = instances(text)
    const profileInst = matchInstance(inst, profile, text)
    if (!profileInst) throw new Error('no placement for the profile')
    move = others.filter(beyond).map((m) => {
      const i = matchInstance(inst, m, text)
      if (!i) throw new Error(`no placement for ${m.name}`)
      return i.placement
    })
  }

  // parts running along the whole axis change length with it (ESBF piston rod)
  const also = family === "ESBF" ? others.filter((m) => m.hi[2] - m.lo[2] >= 0.6 * length).map((m) => m.name) : []
  const stroke = strokeOf(model)
  // ESBF: the front flange face (largest +z face of the cylinder profile at its front), on the rod axis
  let front = null
  if (family === 'ESBF') {
    const ends = profile.faces.filter((f) => f.k === 2 && f.sign === 1 && f.pos > profile.hi[2] - 40)
    const face = ends.reduce((a, b) => (b.area > a.area ? b : a))
    front = { origin: [slide.origin[0], slide.origin[1], fixed(face.pos)], axis: [0, 0, 1], up: [0, 1, 0] }
  }
  const json = {
    stroke,
    ...(drive ? { drive } : {}),
    slide: {
      origin: slide.origin,
      normal: slide.normal,
      travel: slide.travel,
      // belt axes and EGC: the side across the profile the slide stands out to (its front), when it is not centred
      ...((family === 'TB' || /^EGC-\d/.test(model)) && Math.abs(centre(slide.part.lo, slide.part.hi, 0) - x0) > 1
        ? { front: [Math.sign(centre(slide.part.lo, slide.part.hi, 0) - x0), 0, 0] }
        : {}),
    },
    ...(stretchable
      ? { stretch: { part: profile.name, ...(also.length ? { also } : {}), axis: 2, dir, range, ...(move.length ? { move } : {}) } }
      : {}),
    // the profile's mounting face (underside), middle of its length (and the length): where a gantry kit holds a
    // carried axis, where the ELGD profile mountings go
    profile: { origin: [fixed(x0), fixed(profile.lo[1]), fixed(centre(profile.lo, profile.hi, 2))], normal: [0, -1, 0], length: fixed(length) },
    ...(front ? { front } : {}),
  }
  // `span`: the profile proper, where its underside runs (the profile mountings go there). EGC-HD and ELGD files merge
  // the heads into the profile body, the heads' undersides standing a little higher, so the body's box reaches under them
  const under = profile.faces.filter((f) => f.k === 1 && f.sign === -1 && f.pos < profile.lo[1] + 0.01)
  if (under.length) {
    const [lo, hi] = [Math.min(...under.map((f) => f.lo[2])), Math.max(...under.map((f) => f.hi[2]))]
    if (hi - lo < length - 0.01)
      json.profile.span = { origin: [json.profile.origin[0], json.profile.origin[1], fixed((lo + hi) / 2)], length: fixed(hi - lo) }
  }
  return { json, info: `${guide ? 'guide axis' : family} motor ${motor > 0 ? '+z' : '-z'}${family === 'TB' ? ` side ${side > 0 ? '+x' : '-x'}` : ''}, ${stretchable ? `range ${range}, moving ${move.length}` : 'no length change'}, profile ${fixed(length)} mm` }
}

// ---- mounting kits and gearboxes ----
/** screws (their thread runs into the mating part) */
const screw = (name) => /(ISO|DIN)[- ]?\d+.*M\d+x/i.test(name)
/** not the housing: fasteners, nuts, sealing washers (NBR), couplings (EAMC/EAMD), pulleys (EAMH), the centring
 * ring going into the axis (EAML), the counter bearing (EAMG) */
const kitHardware = (name) => hardware(name) || /(^|\s)M\d+(-\w+)?\s*$|NBR|(^|\s)EAM[CDGHL]-/i.test(name)
const contains = (f, c, k) => [0, 1, 2].filter((j) => j !== k).every((j, i) => f.lo[j] - 0.5 <= c[i] && f.hi[j] + 0.5 >= c[i])
const fill = (f, k) => {
  const [a, b] = [0, 1, 2].filter((j) => j !== k)
  return f.area / Math.max(1e-9, (f.hi[a] - f.lo[a]) * (f.hi[b] - f.lo[b]))
}

/**
 * Kit flange face at shaft centre c = [x, y] facing `sign` along z: the outermost housing face around the centre
 * that the bolts crossing it pass through (a centring spigot is smaller than the bolt pattern, a raised pad the
 * partner sits on is not), and not a thin ring (a spigot without bolts nearby)
 */
function kitFace(ms, c, sign, bolts, k = 2, housing = (m) => !kitHardware(m.name)) {
  const [a, b] = [0, 1, 2].filter((j) => j !== k)
  const faces = ms
    .filter(housing)
    .flatMap((m) => m.faces)
    .filter((f) => f.k === k && f.sign === sign && contains(f, c, k))
  if (faces.length === 0) throw new Error(`no face at ${c} facing ${sign > 0 ? '+z' : '-z'}`)
  const largest = Math.max(...faces.map((f) => f.area))
  const ok = faces.filter((f) => {
    if (f.area < 0.05 * largest || fill(f, k) < 0.2) return false
    const crossing = bolts.filter((s) => s.lo[k] < f.pos - 0.1 && s.hi[k] > f.pos + 0.1)
    return crossing.every((s) => contains(f, [centre(s.lo, s.hi, a), centre(s.lo, s.hi, b)], k))
  })
  if (ok.length === 0) throw new Error(`no flange face at ${c}`)
  return ok.reduce((a, b) => (b.pos * sign > a.pos * sign ? b : a))
}

function kitFrames(file, model) {
  const ms = meshes(readFileSync(file, 'latin1'))
  const screws = ms.filter((m) => screw(m.name))
  const xy = (m) => [centre(m.lo, m.hi, 0), centre(m.lo, m.hi, 1)]
  const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1])
  const frame = (c, pos, axis, up) => ({ origin: [fixed(c[0]), fixed(c[1]), fixed(pos)], axis, up })
  if (/^EAMM-U-/.test(model)) {
    // parallel: both flanges face +z, the axis at the lower y (pulley kits: the two pulleys, the axis one at the
    // origin with the centring ring and counter bearing; coupling kits (T42/T46): the motor coupling at the origin,
    // the axis the centre distance (last number of the type) towards −y)
    const pulleys = ms.filter((m) => /(^|\s)EAMH-/.test(m.name)).map(xy).sort((a, b) => a[1] - b[1])
    let axis, motor
    if (pulleys.length === 2) [axis, motor] = pulleys
    else {
      const coupling = ms.find((m) => /(^|\s)EAMC-/.test(m.name))
      if (!coupling) throw new Error('no pulleys or coupling')
      motor = xy(coupling)
      axis = [motor[0], motor[1] - Number(/-(\d+)(-S1)?$/.exec(model)[1])]
    }
    const near = (c, other) => screws.filter((s) => dist(xy(s), c) < dist(xy(s), other))
    const a = kitFace(ms, axis, 1, near(axis, motor))
    const m = kitFace(ms, motor, 1, near(motor, axis))
    const json = { axisFace: frame(axis, a.pos, [0, 0, -1], [0, -1, 0]), motorFace: frame(motor, m.pos, [0, 0, 1], [0, 1, 0]) }
    return { json, info: `parallel, axis at y ${fixed(axis[1])}, motor at y ${fixed(motor[1])}, faces z ${fixed(a.pos)} / ${fixed(m.pos)}` }
  }
  // axial: the axis below (−z), the motor on top, the shaft through the coupling
  const coupling = ms.find((m) => /(^|\s)EAM[CD]-/.test(m.name))
  // the shaft centre: the coupling's, unless its box is lopsided (clamping screw heads standing out of one side,
  // EAMM-A-S62-60G/H-G2 by 1.35 mm): then the housing's (EAMK)
  const lopsided = coupling && Math.abs(coupling.hi[0] - coupling.lo[0] - (coupling.hi[1] - coupling.lo[1])) > 1
  const housing = lopsided && ms.find((m) => /(^|\s)EAMK-/.test(m.name))
  const c = housing ? xy(housing) : coupling ? xy(coupling) : [0, 0]
  const a = kitFace(ms, c, -1, screws)
  const m = kitFace(ms, c, 1, screws)
  if (m.pos <= a.pos) throw new Error('motor face not above the axis face')
  const json = { axisFace: frame(c, a.pos, [0, 0, 1], [0, 1, 0]), motorFace: frame(c, m.pos, [0, 0, 1], [0, 1, 0]) }
  return { json, info: `axial, faces z ${fixed(a.pos)} / ${fixed(m.pos)}` }
}

/**
 * Festo Korea's SA kits (`<axis><size><A|U><flange>…-1000`, e.g. BF032A040M1B-1000; Creo exports in any orientation,
 * parts mostly unnamed): the shaft runs along the coupling (axial) or across the base plate (parallel). The screws
 * tell the sides: those holding the kit on the axis go in from inside the kit, their tips standing out of the axis
 * face; the motor's go in from the motor side, their heads outside the motor face. Axial: the axis end is where the
 * tips point out, the shaft centre the coupling's (else the screws'). Parallel: both faces lie on the side the screws
 * stand out of the housing; the axis shaft is at the screw group pointing out there (its pulley, else the group's
 * centre), the motor at the other group.
 */
const SA_COUPLING = /SFC|ALS-|SJC|SOHM|SDW|SHDW|DISK/i
const SA_PULLEY = /SAPL/i
/**
 * An axial SA kit's inspection window: the side (file direction, out of the housing) its cover plate sits on, a thin
 * plate (≤ 6 mm) at least 12 × 12 mm on a radial face of the housing, well out from the shaft. Null when there is
 * none or covers on more than one side.
 */
function saWindowOf(ms, json, k) {
  const ext = (m, j) => m.hi[j] - m.lo[j]
  const volume = (m) => ext(m, 0) * ext(m, 1) * ext(m, 2)
  const housing = ms.reduce((a, b) => (volume(b) > volume(a) ? b : a))
  const o = json.axisFace.origin
  const sides = new Set()
  for (const m of ms) {
    if (m === housing || ext(m, k) < 12) continue
    for (const j of [0, 1, 2].filter((j) => j !== k)) {
      const other = 3 - k - j
      if (ext(m, j) > 6 || ext(m, other) < 12) continue
      const c = centre(m.lo, m.hi, j) - o[j]
      if (Math.abs(c) < 0.5 * (ext(housing, j) / 2)) continue
      sides.add(`${j}${Math.sign(c)}`)
    }
  }
  if (sides.size !== 1) return null
  const [j, s] = [Number([...sides][0][0]), Number([...sides][0].slice(1))]
  return [0, 1, 2].map((i) => (i === j ? s : 0))
}

function saKitFrames(file, model) {
  const ms = meshes(readFileSync(file, 'latin1'))
  const parallel = /^[A-Z]{2}\d{3}U/.test(model)
  const ext = (m, j) => m.hi[j] - m.lo[j]
  const volume = (m) => ext(m, 0) * ext(m, 1) * ext(m, 2)
  const coupling = ms.filter((m) => SA_COUPLING.test(m.name))
  const pulleys = ms.filter((m) => SA_PULLEY.test(m.name))
  // along the coupling: the extent that differs from the other two (its diameter twice)
  const odd = (e) =>
    [
      [0, 1, 2],
      [0, 2, 1],
      [1, 2, 0],
    ]
      .map(([a, b, c]) => [Math.abs(e[a] - e[b]), c])
      .sort((x, y) => x[0] - y[0])[0][1]
  const big = ms.reduce((a, b) => (volume(b) > volume(a) ? b : a))
  let k
  if (!parallel && coupling.length) k = odd([0, 1, 2].map((j) => Math.max(...coupling.map((m) => m.hi[j])) - Math.min(...coupling.map((m) => m.lo[j]))))
  // axial without a coupling by name (files naming their solids SOLID only, ET070A060G0E, EA070A042G0E): along most
  // of the bolts (round, long parts), not the housing's thin direction, which a square housing does not have
  else if (!parallel) {
    const along = (m, j) => {
      const [p, q] = [0, 1, 2].filter((i) => i !== j)
      return Math.abs(ext(m, p) - ext(m, q)) < 1.5 && ext(m, p) >= 2.5 && ext(m, j) >= 1.8 * ext(m, p)
    }
    k = [0, 1, 2].reduce((a, b) => (ms.filter((m) => along(m, b)).length > ms.filter((m) => along(m, a)).length ? b : a))
  }
  // parallel: the base plate's thin direction
  else k = [0, 1, 2].reduce((a, b) => (ext(big, b) < ext(big, a) ? b : a))
  const [a, b] = [0, 1, 2].filter((j) => j !== k)
  // slender parts along k; a screw's head is the end with the larger radius
  const slender = (m) => Math.abs(ext(m, a) - ext(m, b)) < 1.5 && ext(m, a) <= 24 && ext(m, k) >= 1.8 * ext(m, a)
  const screws = []
  for (const m of ms) {
    if (!slender(m) || ext(m, a) < 2.5 || SA_COUPLING.test(m.name) || SA_PULLEY.test(m.name)) continue
    const c = [centre(m.lo, m.hi, a), centre(m.lo, m.hi, b)]
    let rLo = 0
    let rHi = 0
    for (let i = 0; i < m.points.length; i += 3) {
      const t = (m.points[i + k] - m.lo[k]) / ext(m, k)
      const r = Math.hypot(m.points[i + a] - c[0], m.points[i + b] - c[1])
      if (t < 0.12) rLo = Math.max(rLo, r)
      else if (t > 0.88) rHi = Math.max(rHi, r)
    }
    if (Math.abs(rLo - rHi) >= 0.4) screws.push({ ...m, c, tip: rLo > rHi ? 1 : -1 })
  }
  if (screws.length === 0) throw new Error('no screws to tell the axis side')
  const housing = (m) => !slender(m) && !SA_COUPLING.test(m.name) && !SA_PULLEY.test(m.name)
  const body = ms.filter(housing)
  const lo = Math.min(...body.map((m) => m.lo[k]))
  const hi = Math.max(...body.map((m) => m.hi[k]))
  const mean = (list) => [0, 1].map((i) => list.reduce((s, x) => s + x.c[i], 0) / list.length)
  const unit = (j, sign) => [0, 1, 2].map((i) => (i === j ? sign : 0))
  const at = (c, pos) => {
    const o = [0, 0, 0]
    o[a] = fixed(c[0])
    o[b] = fixed(c[1])
    o[k] = fixed(pos)
    return o
  }
  if (!parallel) {
    const mid = (lo + hi) / 2
    const endOf = (x) => (centre(x.lo, x.hi, k) < mid ? -1 : 1)
    // + for a screw pointing out of its end (axis side), − for one with its head out (motor side)
    const vote = screws.reduce((s, x) => s + (x.tip === endOf(x) ? endOf(x) : -endOf(x)), 0)
    if (vote === 0) throw new Error('screws do not tell the axis side')
    const axisEnd = Math.sign(vote)
    const span = (j) => (Math.min(...coupling.map((m) => m.lo[j])) + Math.max(...coupling.map((m) => m.hi[j]))) / 2
    const c = coupling.length ? [span(a), span(b)] : mean(screws)
    const fa = kitFace(ms, c, axisEnd, screws.filter((x) => endOf(x) === axisEnd), k, housing)
    const fm = kitFace(ms, c, -axisEnd, screws.filter((x) => endOf(x) !== axisEnd), k, housing)
    const axis = unit(k, -axisEnd)
    const up = unit(b, 1)
    const json = { axisFace: { origin: at(c, fa.pos), axis, up }, motorFace: { origin: at(c, fm.pos), axis, up } }
    const win = windowKits.has(model) ? saWindowOf(ms, json, k) : null
    if (win) json.window = win
    const info = `SA axial along ${'xyz'[k]}, axis end ${axisEnd > 0 ? '+' : '-'}, faces ${fixed(fa.pos)} / ${fixed(fm.pos)}, screw vote ${vote}${win ? `, window ${JSON.stringify(win)}` : ''}`
    return { json, info }
  }
  // the side the screws stand out of the housing: both faces lie there
  const out = screws.reduce((s, x) => s + (x.lo[k] < lo - 0.5 ? -1 : 0) + (x.hi[k] > hi + 0.5 ? 1 : 0), 0)
  if (out === 0) throw new Error('screws do not stand out on one side')
  const n = Math.sign(out)
  const axisScrews = screws.filter((x) => x.tip === n)
  const motorScrews = screws.filter((x) => x.tip === -n)
  if (!axisScrews.length || !motorScrews.length) throw new Error('no axis or no motor screws')
  const dist = (u, v) => Math.hypot(u[0] - v[0], u[1] - v[1])
  const pulleyNear = (g) => {
    const p = pulleys.map((m) => [centre(m.lo, m.hi, a), centre(m.lo, m.hi, b)]).sort((u, v) => dist(u, g) - dist(v, g))[0]
    return p && dist(p, g) < 15 ? p : g
  }
  const ca = pulleyNear(mean(axisScrews))
  const cm = pulleyNear(mean(motorScrews))
  const fa = kitFace(ms, ca, n, axisScrews, k, housing)
  const fm = kitFace(ms, cm, n, motorScrews, k, housing)
  const d = dist(ca, cm)
  const dir = (u, v) => {
    const o = [0, 0, 0]
    o[a] = fixed((v[0] - u[0]) / d)
    o[b] = fixed((v[1] - u[1]) / d)
    return o
  }
  const json = {
    axisFace: { origin: at(ca, fa.pos), axis: unit(k, -n), up: dir(cm, ca) },
    motorFace: { origin: at(cm, fm.pos), axis: unit(k, n), up: dir(ca, cm) },
  }
  const info = `SA parallel across ${'xyz'[k]}, faces facing ${n > 0 ? '+' : '-'}${'xyz'[k]}, centre distance ${fixed(d)}, faces ${fixed(fa.pos)} / ${fixed(fm.pos)}`
  return { json, info }
}

/**
 * EMGA: output flange at the top (shaft +z), input at the bottom (−z) or, for the angle gearboxes (-A-), on the side
 * the body reaches out to; each the largest face there (not the output spigot or shaft)
 */
function gearboxFrames(file, model) {
  const ms = meshes(readFileSync(file, 'latin1'))
  const body = ms.filter((m) => !hardware(m.name))
  const faces = body.flatMap((m) => m.faces)
  const lo = [0, 1, 2].map((k) => Math.min(...body.map((m) => m.lo[k])))
  const hi = [0, 1, 2].map((k) => Math.max(...body.map((m) => m.hi[k])))
  // flange face: the outermost face of half the body width or more with no wider face right behind it (a centring
  // spigot sits on the flange, a pocket for the partner's spigot lies behind it; either may have the larger area)
  const width = (f) => f.hi[0] - f.lo[0]
  const flangeFace = (k, sign, centred) => {
    const list = faces.filter((f) => f.k === k && f.sign === sign && (!centred || contains(f, [0, 0], k)) && width(f) >= 0.5 * (hi[0] - lo[0]))
    const ok = list.filter((f) => !list.some((g) => (f.pos - g.pos) * sign > 0 && (f.pos - g.pos) * sign <= 15 && width(g) > 1.1 * width(f)))
    if (ok.length === 0) throw new Error(`no flange face facing ${sign > 0 ? '+' : '-'}${'xyz'[k]}`)
    return ok.reduce((a, b) => (b.pos * sign > a.pos * sign ? b : a))
  }
  const output = flangeFace(2, 1, true)
  let input
  if (/^EMGA-\d+-A-/.test(model)) {
    const [k, sign] = [[0, 1], [0, -1], [1, 1], [1, -1]].reduce((a, b) =>
      (b[1] > 0 ? hi[b[0]] : -lo[b[0]]) > (a[1] > 0 ? hi[a[0]] : -lo[a[0]]) ? b : a,
    )
    const f = flangeFace(k, sign, false)
    const origin = [0, 1, 2].map((j) => fixed(j === k ? f.pos : centre(f.lo, f.hi, j)))
    input = { origin, axis: [0, 1, 2].map((j) => (j === k ? sign : 0)), up: [0, 0, 1] }
  } else {
    const f = flangeFace(2, -1, true)
    input = { origin: [0, 0, fixed(f.pos)], axis: [0, 0, -1], up: [0, 1, 0] }
  }
  const json = { output: { origin: [0, 0, fixed(output.pos)], axis: [0, 0, -1], up: [0, 1, 0] }, input }
  return { json, info: `output z ${fixed(output.pos)}, input ${JSON.stringify(input.origin)} → ${JSON.stringify(input.axis)}` }
}

/**
 * Apex (Design Tool downloads, gearbox + motor adapter): the output shaft lies on a coordinate axis through the origin,
 * its tip the smallest face at a box end; the output flange is the outermost face towards the tip of half the widest
 * face's width or more with no wider face up to 20 mm behind it (the centring spigot: AB115 Ø110 on □115,
 * AE120 17.5 mm long), the input the outermost such
 * face at the other end or, right-angle gearboxes (…R), on the side the body reaches out to farthest.
 */
function apexFrames(file, model) {
  const faces = meshes(readFileSync(file, 'latin1')).flatMap((m) => m.faces)
  const lo = [0, 1, 2].map((k) => Math.min(...faces.map((f) => f.lo[k])))
  const hi = [0, 1, 2].map((k) => Math.max(...faces.map((f) => f.hi[k])))
  const width = (f) => Math.max(...[0, 1, 2].filter((j) => j !== f.k).map((j) => f.hi[j] - f.lo[j]))
  const end = (k, sign) => faces.filter((f) => f.k === k && f.sign === sign && Math.abs(f.pos - (sign > 0 ? hi[k] : lo[k])) < 0.1)
  const tips = [0, 1, 2].flatMap((k) => [1, -1].flatMap((sign) => end(k, sign).filter((f) => contains(f, [0, 0], k))))
  const tip = tips.reduce((a, b) => (width(b) < width(a) ? b : a))
  const flangeFace = (k, sign, centred) => {
    const side = faces.filter((f) => f.k === k && f.sign === sign && (!centred || contains(f, [0, 0], k)))
    const list = side.filter((f) => width(f) >= 0.5 * Math.max(...side.map(width)))
    const ok = list.filter((f) => !list.some((g) => (f.pos - g.pos) * sign > 0 && (f.pos - g.pos) * sign <= 20 && width(g) > 1.05 * width(f)))
    return ok.reduce((a, b) => (b.pos * sign > a.pos * sign ? b : a))
  }
  const k = tip.k
  const motorward = [0, 1, 2].map((j) => (j === k ? -tip.sign : 0))
  const output = flangeFace(k, tip.sign, true)
  let input, up
  if (/^A[BE]R/.test(model)) {
    const [kk, sign] = [0, 1, 2].filter((j) => j !== k).flatMap((j) => [[j, 1], [j, -1]])
      .reduce((a, b) => ((b[1] > 0 ? hi[b[0]] : -lo[b[0]]) > (a[1] > 0 ? hi[a[0]] : -lo[a[0]]) ? b : a))
    const f = flangeFace(kk, sign, false)
    const origin = [0, 1, 2].map((j) => fixed(j === kk ? f.pos : centre(f.lo, f.hi, j)))
    input = { origin, axis: [0, 1, 2].map((j) => (j === kk ? sign : 0)), up: motorward.map((v) => -v + 0) }
    up = input.axis // as on EMGA-…-A-: the output's up points to the side the input sits on
  } else {
    const f = flangeFace(k, -tip.sign, true)
    up = k === 1 ? [0, 0, 1] : [0, 1, 0]
    input = { origin: [0, 1, 2].map((j) => (j === k ? fixed(f.pos) : 0)), axis: motorward, up }
  }
  const json = { output: { origin: [0, 1, 2].map((j) => (j === k ? fixed(output.pos) : 0)), axis: motorward, up }, input }
  return { json, info: `output ${'xyz'[k]} ${fixed(output.pos)}, input ${JSON.stringify(input.origin)} → ${JSON.stringify(input.axis)}` }
}

/** The instance whose child geometry, transformed, has the box closest to the mesh's. */
function matchInstance(inst, mesh, text) {
  const e = (matchInstance.cache ??= new Map()).get(text) ?? parseEntities(text)
  matchInstance.cache.set(text, e)
  // same part name, nearest box centre: vertex boxes stay inside the tessellated ones (rounded faces bulge out,
  // a disc has a single vertex)
  const named = inst.filter((i) => i.name === mesh.name.trim())
  let best = null
  for (const i of named.length ? named : inst) {
    const box = (i.box ??= childBox(e, i))
    if (!box) continue
    const d = Math.hypot(...[0, 1, 2].map((k) => (box.lo[k] + box.hi[k] - mesh.lo[k] - mesh.hi[k]) / 2))
    if ((named.length || d < 6) && (!best || d < best.d)) best = { ...i, d }
  }
  return best
}

/** Box of the vertices of an instance's geometry, in assembly coordinates. */
function childBox(e, i) {
  if (!i.child) return null
  // shape representation → (relationship) → brep representation(s) → vertex points
  const reps = [i.child]
  for (const b of e.values())
    if (b.startsWith('SHAPE_REPRESENTATION_RELATIONSHIP') && refsOf(b).includes(i.child)) reps.push(...refsOf(b))
  const lo = [Infinity, Infinity, Infinity]
  const hi = [-Infinity, -Infinity, -Infinity]
  const seen = new Set()
  const stack = [...new Set(reps)]
  let count = 0
  while (stack.length) {
    const id = stack.pop()
    if (seen.has(id)) continue
    seen.add(id)
    const body = e.get(id)
    if (!body) continue
    if (body.startsWith('VERTEX_POINT')) {
      const p = numbers(e.get(refsOf(body)[0]))
      const [x, y, z] = i.t2.cols
      const w = [0, 1, 2].map((k) => i.t2.p[k] + x[k] * p[0] + y[k] * p[1] + z[k] * p[2])
      for (let k = 0; k < 3; k++) {
        lo[k] = Math.min(lo[k], w[k])
        hi[k] = Math.max(hi[k], w[k])
      }
      count++
      continue
    }
    if (/^(SHAPE_REPRESENTATION|PRODUCT|NEXT_ASSEMBLY|CONTEXT_DEPENDENT|ITEM_DEFINED|\(|GEOMETRIC_REPRESENTATION_CONTEXT|PRESENTATION|STYLED|MECHANICAL_DESIGN)/.test(body) && id !== reps[0] && !reps.includes(id)) continue
    for (const r of refsOf(body)) stack.push(r)
  }
  return count ? { lo, hi } : null
}

/**
 * EAGF guide unit (CADENAS: length along z, yoke plate at +z, guide rods across x): `mount` = the housing's face
 * against the cylinder's front flange (the largest −z face round the bore), `axis` +z, `up` across the rods
 * (+x, their plane); `yoke` = the yoke plate's front face centre; the rods (`(FST)`, one part) change length behind
 * the housing.
 */
function eagfFrames(file, model) {
  const text = readFileSync(file, 'latin1')
  const ms = meshes(text)
  const housing = ms.find((m) => /---\(F\)$/.test(m.name.trim()) && /EAGF/.test(m.name))
  const yoke = ms.find((m) => /---\(J\)$/.test(m.name.trim()))
  const rods = ms.filter((m) => /\(FST\)$/.test(m.name.trim()))
  if (!housing || !yoke || rods.length === 0) throw new Error('housing, yoke plate or guide rods not found')
  const width = housing.hi[0] - housing.lo[0]
  const x0 = centre(housing.lo, housing.hi, 0)
  const y0 = centre(housing.lo, housing.hi, 1)
  const bore = housing.faces.filter((f) => f.k === 2 && f.sign === -1 && Math.abs(centre(f.lo, f.hi, 0) - x0) < 0.3 * width && f.area > 50)
  if (bore.length === 0) throw new Error('no mounting face round the bore')
  const face = bore.reduce((a, b) => (b.area > a.area ? b : a))
  // the rods' length change: behind the housing (its back face), clear of their ends
  const tail = Math.min(...rods.map((r) => r.lo[2]))
  const range = [Math.ceil(tail + 10), Math.floor(housing.lo[2] - 5)]
  if (range[1] - range[0] < 20) throw new Error('rods too short behind the housing')
  // the mounting face (data sheet plan view): the wide face (±y, across the rods' plane) its four blind holes open on,
  // found by their walls: small round faces along y, in the housing's half on that side, opening near its face
  const { points: p, index: idx } = housing
  const walls = housing.brepFaces.map((f) => {
    const lo = [Infinity, Infinity, Infinity]
    const hi = [-Infinity, -Infinity, -Infinity]
    for (let t = 3 * f.first; t < 3 * f.last + 3; t++)
      for (let k = 0; k < 3; k++) {
        lo[k] = Math.min(lo[k], p[idx[t] * 3 + k])
        hi[k] = Math.max(hi[k], p[idx[t] * 3 + k])
      }
    return { lo, hi }
  })
  const holes = (s) =>
    walls.filter(({ lo, hi }) => {
      const [dx, dy, dz] = [0, 1, 2].map((k) => hi[k] - lo[k])
      const end = s > 0 ? hi[1] - housing.hi[1] : housing.lo[1] - lo[1]
      return dx > 2 && dz > 2 && dx < 30 && dz < 30 && Math.abs(dx - dz) < 0.5 && dy > 3 && s * (lo[1] + hi[1] - 2 * y0) > 0 && end > -3 && s * (s > 0 ? lo[1] - y0 : hi[1] - y0) > 0
    }).length
  const [plus, minus] = [holes(1), holes(-1)]
  if ((plus >= 4) === (minus >= 4)) throw new Error(`mounting holes not found on one wide face (+y ${plus}, −y ${minus})`)
  const json = {
    stroke: strokeOf(model),
    mount: { origin: [fixed(x0), fixed(y0), fixed(face.pos)], axis: [0, 0, 1], up: [1, 0, 0] },
    top: [0, plus >= 4 ? 1 : -1, 0],
    yoke: [fixed(x0), fixed(y0), fixed(yoke.hi[2])],
    stretch: { part: rods[0].name, axis: 2, dir: -1, range },
  }
  return { json, info: `EAGF mount z ${fixed(face.pos)}, yoke z ${fixed(yoke.hi[2])}, ${rods.length} rods, range ${range}, holes +y ${plus} −y ${minus}` }
}

const typeRe = (code) => new RegExp(`^${code.split('…').map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('(\\d+)')}$`, 'i')

function strokeOf(model) {
  // ELGD with a mounting type (direct mounting M, front end M7) in the type code: the axis type without it
  // (EGC-BS MR, the motor on the right: the type with ML)
  model = model.replace(/^(ELGD-.*)-M7?(?=-|$)/, '$1').replace(/^(EGC-.*-BS-.*)-MR-/, '$1-ML-')
  for (const g of guideItems) {
    const m = typeRe(g.typeCode).exec(model)
    if (m) return Number(m[1])
  }
  for (const a of axes) {
    const code = a.typeCode ?? a.model
    const re = new RegExp(`^${code.split('…').map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('(\\d+)')}$`, 'i')
    const m = re.exec(model)
    if (m) return Number(m[1])
  }
  throw new Error(`no axis type in data/ for ${model}`)
}

/** one line per top-level key, as in the hand-written files */
const inline = (v) =>
  Array.isArray(v)
    ? `[${v.map(inline).join(', ')}]`
    : v && typeof v === 'object'
      ? `{ ${Object.entries(v)
          .map(([k, x]) => `${JSON.stringify(k)}: ${inline(x)}`)
          .join(', ')} }`
      : JSON.stringify(v)
const format = (json) =>
  `{\n${Object.entries(json)
    .map(([k, v]) => `  ${JSON.stringify(k)}: ${inline(v)}`)
    .join(',\n')}\n}\n`

const files = only.length
  ? only
  : [axesDir, guidesDir, join(root, 'data/kits/Festo/Drawings'), join(root, 'data/gearboxes/Festo/Drawings'), join(root, 'data/gearboxes/Apex/Drawings')].flatMap(walk)
let written = 0
// --profile: add the `profile` frame to existing axis JSONs, keeping everything else
// (--span: only its `span`, the profile proper without the heads, into JSONs that have a profile frame)
const spanOnly = args.includes('--span')
const profileOnly = args.includes('--profile') || spanOnly
// --coupling: add the jaw coupling hub (`coupling`) to existing axis and kit JSONs, keeping everything else
const couplingOnly = args.includes('--coupling')
// --front: add the front flange frame (`front`) to existing ESBF JSONs, keeping everything else
const frontOnly = args.includes('--front')
// --window: add the inspection window side (`window`) to existing axial SA kit JSONs (the window kits; others are
// passed over by their name in data/kits), keeping everything else
const windowOnly = args.includes('--window')
// --sensor: add the position sensing seats (`sensor`) to existing ELGD-TB / -BS and ESBF JSONs, keeping everything else
const sensorOnly = args.includes('--sensor')
/** ELGD drive + size (+ `-L` for the long slide) → mm from the slide surface centre: the side face (slide and
 *  profile flush), the depth of the lug's M3 threads (17 either side of their middle), the upper sensor slot's centre
 *  below the surface, and how far the threads' middle lies from the slide centre along the travel (the BS slides
 *  have them off centre), measured on the STEP models */
const SENSOR_SEATS = {
  'TB-60': [30, 11, 32, 0], 'TB-80': [40, 12, 33, 0], 'TB-120': [60, 12, 34.5, 0], 'TB-WD-100': [50, 11, 32, 0], 'TB-WD-120': [60, 13, 34, 0],
  'BS-60': [30, 11, 32, 4.1], 'BS-60-L': [30, 11, 32, -3], 'BS-80': [40, 12, 33, 0], 'BS-80-L': [40, 12, 33, 0],
  'BS-120': [60, 13, 34.5, 2], 'BS-120-L': [60, 13, 34.5, 0], 'BS-WD-100-L': [50, 11, 32, 15], 'BS-WD-120-L': [60, 13, 34, 0],
}
/** ESBF size → mm from the cylinder axis to the top face with the sensor slot (measured on the STEP models, which
 *  leave the slot out; the data sheet's sensor mounting L3) */
/** ELGD drive-size keys whose Omron limit sensors face the axis ends (`sensor.limitsInwards`), found by the interference
 *  check: an outward bracket reaches the size-60 heads and kits, the TB-80 heads, a parallel kit's motor on BS-WD-120 */
const ELGD_LIMITS_INWARDS = ['TB-60', 'BS-60', 'TB-80', 'BS-WD-120']
const ESBF_SLOT_TOP = { 32: 22.25, 40: 26.75, 50: 31.75, 63: 37.25, 80: 46.25, 100: 54.75 }
/** EGC-HD-TB / -BS size → mm from the slide surface centre along travel × normal: the slide's side face with the
 *  switch lug SF-EGC-HD-1's two threads (their middle on the slide centre), their depth below the surface, and the
 *  sensor slot's opening centre out from the middle and below the surface (the upper corner slot, tilted 25° like
 *  EGC's, its 5.2 mm neck's middle + 1.12 mm along the slot axis as on EGC), and the profile's side face with the
 *  mounting slot [2] and that slot's centre below the surface, where the sensor bracket HWS-EGC's slot nuts go
 *  (measured on the STEP models, the profile symmetric, TB and BS slides alike) */
const EGC_HD_SENSOR_SEATS = { 125: [60, 12, 58.15, 29.33, 61, 44], 160: [75.35, 16.5, 78.75, 40.32, 80, 56.5], 220: [102.1, 26.6, 106.5, 55.26, 110, 91.5] }
/** EGC-TB-KF / EGC-BS-KF size → mm from the slide surface centre, on the side away from `slide.front` (TB) / along
 *  travel × normal (BS), where the switch lug SF-EGC-1's threads are: the slide's side face, the threads' depth below
 *  the surface (their middle on the slide centre), the profile's top face below the surface and where it ends at that
 *  side (measured on the STEP models; GK, GV and BS slides alike). The sensor slot (data sheet profile [1]) lies in the
 *  profile's upper corner face, tilted 25° from vertical, its opening's centre 2.6 mm out from and 4.22 mm below
 *  that end at every size; and (70 … 185) the profile's side face on the lug side and the centre of its mounting
 *  slot [2] below the surface (185: the upper of its two), where the sensor bracket HWS-EGC's slot nuts go (the slot
 *  opening's lips on the STEP models: 5.56 mm wide on 70 / 80, 9.08 mm on 120 / 185) */
const EGC_SENSOR_SEATS = {
  50: [15, 7.2, 13.5, 15.13],
  70: [24.1, 11.7, 19.7, 24.41, 33.5, 44],
  80: [31.6, 16, 24, 31.44, 40, 56.5],
  120: [48, 24.5, 35.8, 47.71, 58, 91.5],
  185: [77, 35.2, 48.5, 77.31, 91, 112.5],
}
/** ELGT-BS size → mm from the slide surface centre along travel × normal: the slide's side face with the switch lug
 *  EAPM-L9-…-SLS's two M3 threads (their middle on the slide centre), their depth, the profile's side face with the
 *  sensor slot [1] and the slot's centre below the surface, and the centre of slot [2] below it, where the Omron
 *  sensor bracket EAPM-L9-SHE goes (measured on the STEP models; the slide stands 1 to 4 mm out from the profile, the
 *  lugs of 90 / 160 joggled in by that) */
const ELGT_SENSOR_SEATS = { 90: [50, 10, 45, 46.5, 61.5], 120: [66, 18, 65, 33.5, 56], 160: [89, 25, 85, 40.5, 63] }
const EGC_SLOT = { out: 2.6, down: 4.22, tilt: (25 * Math.PI) / 180 }
for (const file of files) {
  const out = file.replace(/\.stp$/i, '.json')
  const esbfSize = sensorOnly && /ESBF-BS-(\d+)-/.exec(file)?.[1]
  if (esbfSize) {
    // the slot at the body's front face (the `front` frame), on the top face, `up` = towards the rod end
    if (!existsSync(out) || !ESBF_SLOT_TOP[esbfSize]) continue
    const old = JSON.parse(readFileSync(out, 'utf8'))
    if ((old.sensor && !force) || !old.front) continue
    const n = old.slide.normal
    const sensor = { slot: { origin: old.front.origin.map((v, i) => fixed(v + ESBF_SLOT_TOP[esbfSize] * n[i])), axis: n, up: old.front.axis } }
    if (dryRun) console.log(out, JSON.stringify(sensor))
    else writeFileSync(out, format({ ...old, sensor }))
    written++
    continue
  }
  // ELGT-TB-…-CS: the slide and profile are ELGT-BS's (sections and slide threads compared on the STEP models)
  const elgtSize = sensorOnly && /_ELGT-(?:BS-(\d+)-\d+-\d+P|TB-(\d+)-\d+-CS)\.stp$/i.exec(file)?.slice(1).find(Boolean)
  if (elgtSize) {
    if (!existsSync(out) || !ELGT_SENSOR_SEATS[elgtSize]) continue
    const old = JSON.parse(readFileSync(out, 'utf8'))
    if (old.sensor && !force) continue
    const [lugSide, lug, slotSide, slot, bracket] = ELGT_SENSOR_SEATS[elgtSize]
    const { origin: o, normal: n, travel: t } = old.slide
    const lateral = [t[1] * n[2] - t[2] * n[1], t[2] * n[0] - t[0] * n[2], t[0] * n[1] - t[1] * n[0]]
    const at = (side, depth) => o.map((v, i) => fixed(v + side * lateral[i] - depth * n[i]))
    const sensor = {
      lug: { origin: at(lugSide, lug), axis: lateral, up: n },
      slot: { origin: at(slotSide, slot), axis: lateral, up: t },
      bracket: { origin: at(slotSide, bracket), axis: lateral, up: t },
    }
    if (dryRun) console.log(out, JSON.stringify(sensor))
    else writeFileSync(out, format({ ...old, sensor }))
    written++
    continue
  }
  const hdSize = sensorOnly && /_EGC-HD-(\d+)-\d+-(?:TB|BS-\d+P)-/.exec(file)?.[1]
  if (hdSize) {
    if (!existsSync(out) || !EGC_HD_SENSOR_SEATS[hdSize]) continue
    const old = JSON.parse(readFileSync(out, 'utf8'))
    if (old.sensor && !force) continue
    const [side, lug, slotOut, slotDown, profileSide, mountingSlot] = EGC_HD_SENSOR_SEATS[hdSize]
    const { origin: o, normal: n, travel: t } = old.slide
    const lateral = [t[1] * n[2] - t[2] * n[1], t[2] * n[0] - t[0] * n[2], t[0] * n[1] - t[1] * n[0]]
    const at = (out, down) => o.map((v, i) => fixed(v + out * lateral[i] - down * n[i]))
    const { tilt } = EGC_SLOT
    const slotAxis = lateral.map((v, i) => unitFixed(Math.cos(tilt) * v + Math.sin(tilt) * n[i]))
    const sensor = {
      lug: { origin: at(side, lug), axis: lateral, up: n },
      slot: { origin: at(slotOut, slotDown), axis: slotAxis, up: t },
      bracket: { origin: at(profileSide, mountingSlot), axis: lateral, up: t },
    }
    if (dryRun) console.log(out, JSON.stringify(sensor))
    else writeFileSync(out, format({ ...old, sensor }))
    written++
    continue
  }
  const egcSize = sensorOnly && /_EGC-(\d+)-\d+-(?:TB|BS-\d+P)-KF-/.exec(file)?.[1]
  if (egcSize) {
    if (!existsSync(out) || !EGC_SENSOR_SEATS[egcSize]) continue
    const old = JSON.parse(readFileSync(out, 'utf8'))
    if (old.sensor && !force) continue
    const [side, lug, top, end, profileSide, mountingSlot] = EGC_SENSOR_SEATS[egcSize]
    const { origin: o, normal: n, travel: t } = old.slide
    const lateral = old.slide.front ? old.slide.front.map((v) => -v) : [t[1] * n[2] - t[2] * n[1], t[2] * n[0] - t[0] * n[2], t[0] * n[1] - t[1] * n[0]]
    const at = (out, down) => o.map((v, i) => fixed(v + out * lateral[i] - down * n[i]))
    const { out: so, down: sd, tilt } = EGC_SLOT
    const slotAxis = lateral.map((v, i) => unitFixed(Math.cos(tilt) * v + Math.sin(tilt) * n[i]))
    const sensor = {
      lug: { origin: at(side, lug), axis: lateral, up: n },
      slot: { origin: at(end + so, top + sd), axis: slotAxis, up: t },
      ...(profileSide != null ? { bracket: { origin: at(profileSide, mountingSlot), axis: lateral, up: t } } : {}),
    }
    if (dryRun) console.log(out, JSON.stringify(sensor))
    else writeFileSync(out, format({ ...old, sensor }))
    written++
    continue
  }
  if (sensorOnly) {
    const m = /ELGD-(TB|BS)-KF-((?:WD-)?\d+)-\d+-0H(?:-\d+P)?(-L)?/.exec(file)
    const key = m && `${m[1]}-${m[2]}${m[1] === 'BS' ? (m[3] ?? '') : ''}`
    if (!existsSync(out) || !key || !SENSOR_SEATS[key]) continue
    const old = JSON.parse(readFileSync(out, 'utf8'))
    if (old.sensor && !force) continue
    const [side, lug, slot, shift] = SENSOR_SEATS[key]
    const { origin: o, normal: n, travel: t } = old.slide
    const lateral = [t[1] * n[2] - t[2] * n[1], t[2] * n[0] - t[0] * n[2], t[0] * n[1] - t[1] * n[0]]
    const at = (depth, along = 0) => o.map((v, i) => fixed(v + side * lateral[i] - depth * n[i] + along * t[i]))
    const sensor = {
      lug: { origin: at(lug, shift), axis: lateral, up: n },
      slot: { origin: at(slot), axis: lateral, up: t },
      // Omron brackets reaching outwards would run into the size-60 heads and kits: the limits face the axis ends
      ...(ELGD_LIMITS_INWARDS.includes(`${m[1]}-${m[2]}`) ? { limitsInwards: true } : {}),
    }
    if (dryRun) console.log(out, JSON.stringify(sensor))
    else writeFileSync(out, format({ ...old, sensor }))
    written++
    continue
  }
  if (windowOnly) {
    const model = file.split(/[\\/]/).pop().replace(/\.stp$/i, '')
    if (!existsSync(out) || !/^[A-Z]{2}\d{3}A\d{3}/.test(model)) continue
    const old = JSON.parse(readFileSync(out, 'utf8'))
    if (old.window && !force) continue
    try {
      const { json } = saKitFrames(file, model)
      console.log(`${model}: window ${JSON.stringify(json.window ?? null)}`)
      if (!json.window) continue
      if (!dryRun) writeFileSync(out, format({ ...old, window: json.window }))
      written++
    } catch (err) {
      console.log(`${model}: FAILED ${err.message}`)
    }
    continue
  }
  if (frontOnly) {
    if (!existsSync(out) || !/ESBF-/.test(file)) continue
    const old = JSON.parse(readFileSync(out, 'utf8'))
    if (old.front && !force) continue
    try {
      const { json } = frames(file, /^\d+_(.+)\.stp$/i.exec(file.split(/[\\/]/).pop())[1])
      console.log(`${file.split(/[\\/]/).pop()}: front ${JSON.stringify(json.front)}`)
      if (!dryRun) writeFileSync(out, format({ ...old, front: json.front }))
      written++
    } catch (err) {
      console.log(`${file}: FAILED ${err.message}`)
    }
    continue
  }
  if (couplingOnly) {
    if (!existsSync(out) || /[\\/]gearboxes[\\/]/.test(resolve(file))) continue
    const old = JSON.parse(readFileSync(out, 'utf8'))
    if ((old.coupling || old.couplingShift) && !force) continue
    try {
      const add = Object.fromEntries(
        [['coupling', couplingOf(file, old)], ['couplingShift', couplingShiftOf(file, old)]].filter(([, v]) => v),
      )
      if (!Object.keys(add).length) continue
      console.log(`${file.split(/[\\/]/).pop()}: ${JSON.stringify(add)}`)
      if (!dryRun) writeFileSync(out, format({ ...old, ...add }))
      written++
    } catch (err) {
      console.log(`${file}: FAILED ${err.message}`)
    }
    continue
  }
  if (profileOnly) {
    if (!existsSync(out) || !resolve(file).startsWith(axesDir)) continue
    const old = JSON.parse(readFileSync(out, 'utf8'))
    if (spanOnly ? !old.profile : old.profile && !force) continue
    try {
      const { json } = frames(file, /^\d+_(.+)\.stp$/i.exec(file.split(/[\\/]/).pop())[1])
      if (spanOnly) {
        if (!json.profile.span) continue
        json.profile = { ...old.profile, span: json.profile.span }
      }
      if (!dryRun) writeFileSync(out, format({ ...old, profile: json.profile }))
      else console.log(out, JSON.stringify(json.profile))
      written++
    } catch (err) {
      console.log(`${file}: FAILED ${err.message}`)
    }
    continue
  }
  if (existsSync(out) && !force && !dryRun) continue
  const name = file.split(/[\\/]/).pop()
  // Apex files have no part number: `ab0421-p0401100102.stp`
  const model = /^\d+_(.+)\.stp$/i.exec(name)?.[1] ?? name.replace(/\.stp$/i, '').toUpperCase()
  const make = /^EAGF-/.test(model) ? eagfFrames : /^EAMM-/.test(model) ? kitFrames : /^[A-Z]{2}\d{3}[AU]\d{3}/.test(model) ? saKitFrames : /^EMGA-/.test(model) ? gearboxFrames : /^A[BE]/.test(model) ? apexFrames : frames
  try {
    const { json: frameJson, info } = make(file, model)
    const coupling = (make === frames && !/-FA-|^ELFD-/.test(model)) || make === kitFrames || make === saKitFrames ? couplingOf(file, frameJson) : null
    const couplingShift = make === kitFrames ? couplingShiftOf(file, frameJson) : null
    const json = { ...frameJson, ...(coupling ? { coupling } : {}), ...(couplingShift ? { couplingShift } : {}) }
    console.log(`${model}: ${info}`)
    if (dryRun) console.log(JSON.stringify(json))
    else {
      writeFileSync(out, format(json))
      written++
    }
  } catch (err) {
    console.log(`${model}: FAILED ${err.message}`)
  }
}
console.log(`${written} written`)
