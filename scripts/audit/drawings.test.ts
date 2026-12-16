// Drawing audit of every single-axis combination step 5 can draw (no test: run on demand):
//   AXISPILOT_AUDIT=tmp/audit [AXISPILOT_SHARD=i/n] npx vitest run scripts/audit/drawings.test.ts
// Each axis type (its shortest drawing) with every kit that fits it and has a drawing, and every motor / gearbox
// drawing that fits the kit (one motor per motor drawing, one per gearbox + motor drawing pair), built by buildCombo
// with the default assembly options (belt axes also with the other three motor positions), tessellated with
// OpenCascade and checked:
//   clash     a body of one part reaching more than DEPTH into a body of another (axis, kit, gearbox, motor);
//             screws and nuts left out (their threads overlap tapped holes)
//   gap       neighbouring parts (axis–kit, kit–gearbox / motor, gearbox–motor) not touching (> GAP)
//   engage    the shafts entering the kit coupling (motor or gearbox side, axis side) by less than ENGAGE mm
//   loose     a body of the kit, gearbox or motor touching nothing (> GAP from every other body): left over
//   double    two bodies of the same name in the same place
// Appends one JSON line per combination to <out>/drawings.jsonl (combinations already there are skipped).
import { appendFileSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, it } from 'vitest'
import { axes, gearboxes, kits, motors } from '../../src/data'
import { buildCombo, comboDrawings, defaultComboOptions, DRIVE_POSITIONS, type ComboOptions, type ComboSelection } from '../../src/cad/combo'
import { axisDrawingsFor, gearboxDrawingFor, kitDrawingFor, motorDrawingFor, parseDrawingPath, type Drawing, type MotorMeta } from '../../src/cad/drawings'
import { rotate, type Vec3 } from '../../src/cad/geometry'
import { gearboxesFor } from '../../src/data'

const out = process.env.AXISPILOT_AUDIT
const [shard, shards] = (process.env.AXISPILOT_SHARD ?? '0/1').split('/').map(Number)

const texts = import.meta.glob<string>('../../data/*/*/Drawings/**/*.{stp,STP}', { query: '?raw', import: 'default' })
const metas = import.meta.glob<unknown>('../../data/*/*/Drawings/**/*.json', { import: 'default', eager: true })
export const all: Drawing[] = Object.keys(texts).flatMap((key) => {
  const path = key.slice('../../'.length)
  const parsed = parseDrawingPath(path)
  return parsed ? [{ ...parsed, url: path, meta: metas[key.replace(/\.(stp|STP)$/, '.json')] ?? null }] : []
})
export const load = (d: Drawing) => texts[`../../${d.path}`]()

const DEPTH = 0.3
const GAP = 0.3
const ENGAGE = 5
const HARDWARE = /ISO|DIN|M\d+x\d|GUK|NBR|\bM\d+\b|screw|schraube|nut\b|washer|scheibe/i
const COUPLING = /SFC|ALS-|SJC|SOHM|SDW|SHDW|DISK|(^|\s)EAM[CD]-|coupling|kupplung/i

// ---------------------------------------------------------------- the combinations
export interface Case {
  key: string
  sel: ComboSelection
  options: ComboOptions
}
export function cases(): Case[] {
  const list: Case[] = []
  const seen = new Set<string>()
  const motorDrawing = new Map<string, string | null>()
  const motorPath = (m: (typeof motors)[number]) => {
    if (!motorDrawing.has(m.id)) motorDrawing.set(m.id, motorDrawingFor(m, all)?.drawing.path ?? null)
    return motorDrawing.get(m.id)!
  }
  // one motor per motor drawing on each gearbox drawing (the gearbox's motors, cached per gearbox)
  const byGearbox = new Map<string, { motor: (typeof motors)[number]; gearbox: (typeof gearboxes)[number]; key: string }[]>()
  const gearboxTrains = (g: (typeof gearboxes)[number]) => {
    if (!byGearbox.has(g.id)) {
      const seenPair = new Set<string>()
      const list = []
      for (const m of motors.filter((m) => gearboxesFor(m, [g]).length)) {
        const p = motorPath(m)
        const gp = p && gearboxDrawingFor(g, m, all)?.path
        if (!gp || seenPair.has(`${gp}+${p}`)) continue
        seenPair.add(`${gp}+${p}`)
        list.push({ motor: m, gearbox: g, key: `${gp}+${p}` })
      }
      byGearbox.set(g.id, list)
    }
    return byGearbox.get(g.id)!
  }
  // the smallest axis drawings first: the kit, gearbox and motor joints are checked on the first axis they fit
  const size = (a: (typeof axes)[number]) => {
    const d = axisDrawingsFor(a, 0, all)[0]
    return d ? statSync(d.path).size : Infinity
  }
  for (const axis of axes.toSorted((a, b) => size(a) - size(b))) {
    const drawing = axisDrawingsFor(axis, 0, all)[0]
    if (!drawing?.meta) continue
    const stroke = (drawing.meta as { stroke: number }).stroke
    const codes: [string | null | undefined, boolean][] = [[axis.interfaceCode, false], [axis.saOptions?.keyInterfaceCode, true]]
    for (const [code, keyShaft] of codes) {
      if (!code) continue
      for (const kit of kits.filter((k) => k.axisCode === code)) {
        const kd = kitDrawingFor(kit, all)
        if (!kd?.meta) continue
        const trains: { motor: (typeof motors)[number]; gearbox: (typeof gearboxes)[number] | null; key: string }[] = []
        for (const m of motors.filter((m) => m.interfaceCode === kit.motorCode)) {
          const p = motorPath(m)
          if (p) trains.push({ motor: m, gearbox: null, key: p })
        }
        for (const g of gearboxes.filter((g) => g.interfaceCode === kit.motorCode)) trains.push(...gearboxTrains(g))
        // heaviest direct motor first: the worst case for the axis–kit joint (a parallel kit's motor beside the profile)
        trains.sort((a, b) => Number(!!a.gearbox) - Number(!!b.gearbox) || (b.motor.mass ?? 0) - (a.motor.mass ?? 0))
        const positions = axis.drive === 'belt' ? DRIVE_POSITIONS : DRIVE_POSITIONS.slice(0, 1)
        const dk = keyShaft ? '|DK' : ''
        for (const t of trains)
          positions.forEach((drive, i) => {
            // what this combination checks that none before it did: the axis–kit joint (each motor position, the
            // heaviest motor), the kit–motor, kit–gearbox and gearbox–motor joints (default position)
            const [gp, mp] = t.gearbox ? t.key.split('+') : [null, t.key]
            const covers = [`AK|${drawing.path}|${kd.path}|${i}${dk}`]
            if (i === 0) covers.push(gp ? `KG|${kd.path}|${gp}` : `KM|${kd.path}|${mp}`, ...(gp ? [`GM|${gp}|${mp}`] : []))
            const fresh = covers.filter((k) => !seen.has(k))
            if (!fresh.length) return
            fresh.forEach((k) => seen.add(k))
            list.push({
              key: `${drawing.path}|${kd.path}|${t.key}|${i}${dk}`,
              sel: { axis, axisModel: axis.model, stroke, motor: t.motor, gearbox: t.gearbox, kit, ...(keyShaft ? { keyShaft: true } : {}) },
              options: { ...defaultComboOptions, drive },
            })
          })
      }
    }
  }
  return list
}

// ---------------------------------------------------------------- meshes
type OcctNode = { meshes: number[]; children: OcctNode[] }
type OcctMesh = { name: string; attributes: { position: { array: number[] } }; index: { array: number[] } }
type Occt = { ReadStepFile: (data: Uint8Array, params: object | null) => { success: boolean; root: OcctNode; meshes: OcctMesh[] } }
const occt = import('occt-import-js').then((m) => (m.default as () => Promise<Occt>)())

export interface Body {
  part: number
  name: string
  p: Float32Array
  t: Uint32Array
  lo: Vec3
  hi: Vec3
}
export async function bodies(step: string, partCount: number, fine = false): Promise<Body[]> {
  const r = (await occt).ReadStepFile(new TextEncoder().encode(step), fine ? { linearUnit: 'millimeter', linearDeflectionType: 'absolute_value', linearDeflection: 0.02, angularDeflection: 0.05 } : { linearUnit: 'millimeter', linearDeflectionType: 'bounding_box_ratio', linearDeflection: 0.002, angularDeflection: 0.3 })
  if (!r.success) throw new Error('STEP could not be read')
  let level: OcctNode[] = [r.root]
  while (level.length === 1 && level[0].children.length > 0 && level[0].meshes.length === 0) level = level[0].children
  const partOf = new Map<number, number>()
  const walk = (n: OcctNode, part: number) => {
    for (const m of n.meshes) partOf.set(m, part)
    n.children.forEach((c) => walk(c, part))
  }
  if (level.length === partCount) level.forEach((n, i) => walk(n, i))
  return r.meshes.map((m, i) => {
    const p = Float32Array.from(m.attributes.position.array)
    const lo: Vec3 = [Infinity, Infinity, Infinity]
    const hi: Vec3 = [-Infinity, -Infinity, -Infinity]
    for (let j = 0; j < p.length; j += 3)
      for (let k = 0; k < 3; k++) {
        lo[k] = Math.min(lo[k], p[j + k])
        hi[k] = Math.max(hi[k], p[j + k])
      }
    return { part: partOf.get(i) ?? -1, name: m.name, p, t: Uint32Array.from(m.index.array), lo, hi }
  })
}

const boxGap = (a: Body, b: Body) => Math.max(0, ...[0, 1, 2].map((k) => Math.max(a.lo[k] - b.hi[k], b.lo[k] - a.hi[k])))
const inBox = (q: Vec3, b: Body, m: number) => [0, 1, 2].every((k) => q[k] > b.lo[k] - m && q[k] < b.hi[k] + m)

/** squared distance from q to triangle abc */
function triDist2(q: Vec3, a: Vec3, b: Vec3, c: Vec3): number {
  const sub = (u: Vec3, v: Vec3): Vec3 => [u[0] - v[0], u[1] - v[1], u[2] - v[2]]
  const dot = (u: Vec3, v: Vec3) => u[0] * v[0] + u[1] * v[1] + u[2] * v[2]
  const ab = sub(b, a), ac = sub(c, a), ap = sub(q, a)
  const d1 = dot(ab, ap), d2 = dot(ac, ap)
  const at = (s: number, t: number): number => {
    const x = [a[0] + s * ab[0] + t * ac[0], a[1] + s * ab[1] + t * ac[1], a[2] + s * ab[2] + t * ac[2]] as Vec3
    const d = sub(q, x)
    return dot(d, d)
  }
  if (d1 <= 0 && d2 <= 0) return dot(ap, ap)
  const bp = sub(q, b), d3 = dot(ab, bp), d4 = dot(ac, bp)
  if (d3 >= 0 && d4 <= d3) return dot(bp, bp)
  const vc = d1 * d4 - d3 * d2
  if (vc <= 0 && d1 >= 0 && d3 <= 0) return at(d1 / (d1 - d3), 0)
  const cp = sub(q, c), d5 = dot(ab, cp), d6 = dot(ac, cp)
  if (d6 >= 0 && d5 <= d6) return dot(cp, cp)
  const vb = d5 * d2 - d1 * d6
  if (vb <= 0 && d2 >= 0 && d6 <= 0) return at(0, d2 / (d2 - d6))
  const va = d3 * d6 - d5 * d4
  if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) {
    const w = (d4 - d3) / (d4 - d3 + (d5 - d6))
    return at(1 - w, w)
  }
  const den = 1 / (va + vb + vc)
  return at(vb * den, vc * den)
}
const vert = (b: Body, i: number): Vec3 => [b.p[i * 3], b.p[i * 3 + 1], b.p[i * 3 + 2]]
/** triangles of b reaching the box [lo, hi] */
function trisNear(b: Body, lo: Vec3, hi: Vec3): Vec3[][] {
  const out: Vec3[][] = []
  for (let t = 0; t < b.t.length; t += 3) {
    const v = [vert(b, b.t[t]), vert(b, b.t[t + 1]), vert(b, b.t[t + 2])]
    if ([0, 1, 2].every((k) => Math.max(v[0][k], v[1][k], v[2][k]) >= lo[k] && Math.min(v[0][k], v[1][k], v[2][k]) <= hi[k])) out.push(v)
  }
  return out
}
/** smallest distance between the meshes of a and b (vertices of each to triangles of the other), up to `cap` */
function distance(a: Body, b: Body, cap: number, stop = 1e-3): number {
  if (boxGap(a, b) > cap) return Infinity
  let best = Infinity
  for (const [x, y] of [[a, b], [b, a]] as const) {
    const lo = [0, 1, 2].map((k) => Math.max(x.lo[k], y.lo[k]) - cap) as Vec3
    const hi = [0, 1, 2].map((k) => Math.min(x.hi[k], y.hi[k]) + cap) as Vec3
    const tris = trisNear(y, lo, hi)
    if (!tris.length) continue
    const cand: number[] = []
    for (let i = 0; i < x.p.length / 3; i++) {
      const q = vert(x, i)
      if ([0, 1, 2].every((k) => q[k] >= lo[k] && q[k] <= hi[k])) cand.push(i)
    }
    const stride = Math.max(1, Math.ceil(cand.length / 2500))
    for (let j = 0; j < cand.length; j += stride) {
      const q = vert(x, cand[j])
      for (const t of tris) {
        const d = triDist2(q, t[0], t[1], t[2])
        if (d < best * best || best === Infinity) best = Math.min(best, Math.sqrt(d))
        if (best <= stop) return best
      }
    }
  }
  return best
}
/** is q inside the closed mesh b (odd ray crossings along +x, nudged off the axis planes)? */
function inside(b: Body, q: Vec3, tris: Vec3[][]): boolean {
  const y = q[1] + 1.37e-4
  const z = q[2] + 2.91e-4
  let n = 0
  for (const [a, bb, c] of tris) {
    const d = (bb[1] - a[1]) * (c[2] - a[2]) - (c[1] - a[1]) * (bb[2] - a[2])
    if (Math.abs(d) < 1e-12) continue
    const l1 = ((bb[1] - y) * (c[2] - z) - (c[1] - y) * (bb[2] - z)) / d
    const l2 = ((c[1] - y) * (a[2] - z) - (a[1] - y) * (c[2] - z)) / d
    const l3 = 1 - l1 - l2
    if (l1 < 0 || l2 < 0 || l3 < 0) continue
    if (l1 * a[0] + l2 * bb[0] + l3 * c[0] > q[0]) n++
  }
  return n % 2 === 1
}
/** deepest vertex of a inside b (mm below b's surface), 0 when none is deeper than DEPTH */
/** where the last penetration() found its deepest point (world) */
export const deepestAt: { point: Vec3 | null } = { point: null }
export function penetration(a: Body, b: Body): number {
  if (boxGap(a, b) > 0) return 0
  const lo = [0, 1, 2].map((k) => Math.max(a.lo[k], b.lo[k])) as Vec3
  const hi = [0, 1, 2].map((k) => Math.min(a.hi[k], b.hi[k])) as Vec3
  if ([0, 1, 2].some((k) => hi[k] - lo[k] < DEPTH)) return 0
  // rays run along +x through the whole of b: take its triangles in the y/z band of the common box
  const ray = trisNear(b, [-Infinity, lo[1], lo[2]], [Infinity, hi[1], hi[2]])
  const near = trisNear(b, lo.map((v) => v - 5) as Vec3, hi.map((v) => v + 5) as Vec3)
  let deepest = 0
  let count = 0
  const cand: number[] = []
  for (let i = 0; i < a.p.length / 3; i++) {
    const q = vert(a, i)
    if ([0, 1, 2].every((k) => q[k] > lo[k] && q[k] < hi[k])) cand.push(i)
  }
  const stride = Math.max(1, Math.ceil(cand.length / 2500))
  for (let j = 0; j < cand.length; j += stride) {
    const q = vert(a, cand[j])
    if (!inside(b, q, ray)) continue
    let d2 = Infinity
    for (const t of near) d2 = Math.min(d2, triDist2(q, t[0], t[1], t[2]))
    const d = Math.sqrt(d2)
    if (d > DEPTH) {
      if (d > deepest) deepestAt.point = q
      deepest = Math.max(deepest, d)
      if (++count > 200) break
    }
  }
  return deepest
}

// ---------------------------------------------------------------- the checks
interface Finding {
  kind: 'clash' | 'gap' | 'engage' | 'loose' | 'double' | 'error'
  a: string
  b?: string
  mm?: number
}
async function audit(c: Case): Promise<{ findings: Finding[]; parts: string[] }> {
  const found = comboDrawings(c.sel, all)
  const t0 = Date.now()
  const combo = await buildCombo(c.sel, found, { mounting: 'floor', cog: { x: 0, y: 0, z: 0 } }, load, c.options)
  const parts = combo.parts
  const t1 = Date.now()
  const bs = await bodies(combo.step, parts.length)
  const t2 = Date.now()
  if (process.env.AXISPILOT_KEY)
    appendFileSync(join(out!, 'dump.txt'), bs.map((b) => `${parts[b.part]?.role}\t${b.name}\t${b.lo.map((v) => v.toFixed(1))}\t${b.hi.map((v) => v.toFixed(1))}`).join('\n') + '\n')
  const role = (b: Body) => parts[b.part]?.role
  const label = (b: Body) => `${parts[b.part]?.role}:${b.name}`
  const findings: Finding[] = []
  const lap: number[] = []
  let tl = Date.now()
  const train = ['axis', 'kit', 'gearbox', 'motor']
  const hw = (b: Body) => HARDWARE.test(b.name)

  // clashes between parts of the drive train
  const drive = bs.filter((b) => b.part >= 0 && train.includes(role(b)!) && !hw(b))
  const pairSeen = new Set<string>()
  for (const a of drive.filter((b) => role(b) !== 'axis'))
    for (const b of drive) {
      if (a.part === b.part || boxGap(a, b) > 0) continue
      const key = [label(a), label(b)].sort().join('|')
      if (pairSeen.has(key)) continue
      const mm = Math.max(penetration(a, b), penetration(b, a))
      if (mm > 0) {
        pairSeen.add(key)
        findings.push({ kind: 'clash', a: label(a), b: label(b), mm: +mm.toFixed(2) })
      }
    }

  lap.push(Date.now() - tl)
  tl = Date.now()
  // neighbouring parts touch
  const ofRole = (r: string) => bs.filter((b) => role(b) === r)
  const partDistance = (r1: string, r2: string) => {
    let best = Infinity
    for (const a of ofRole(r1))
      for (const b of ofRole(r2)) {
        best = Math.min(best, distance(a, b, 5, GAP))
        if (best <= GAP) return best
      }
    return best
  }
  const pairs: [string, string][] = c.sel.gearbox ? [['axis', 'kit'], ['kit', 'gearbox'], ['gearbox', 'motor']] : [['axis', 'kit'], ['kit', 'motor']]
  for (const [r1, r2] of pairs) {
    const d = partDistance(r1, r2)
    if (d > GAP) findings.push({ kind: 'gap', a: r1, b: r2, mm: Number.isFinite(d) ? +d.toFixed(2) : 99 })
  }

  lap.push(Date.now() - tl)
  tl = Date.now()
  // shafts in the kit coupling: how far the axis side and the motor (gearbox) side reach into the coupling along the
  // drive axis, from their vertices near the coupling's axis (a shaft's vertices are only on its end circles)
  const motorPart = parts.find((p) => p.role === 'motor')!
  const flange = ((found.motor?.meta as MotorMeta | null)?.flange ?? { axis: [0, 0, -1] as Vec3 }).axis as Vec3
  const d = rotate(motorPart.transform, flange)
  const couplings = ofRole('kit').filter((b) => COUPLING.test(b.name) && !hw(b))
  if (couplings.length) {
    const c0 = [0, 1, 2].map((k) => (Math.min(...couplings.map((b) => b.lo[k])) + Math.max(...couplings.map((b) => b.hi[k]))) / 2) as Vec3
    const along = (q: Vec3) => (q[0] - c0[0]) * d[0] + (q[1] - c0[1]) * d[1] + (q[2] - c0[2]) * d[2]
    const radial = (q: Vec3) => {
      const s = along(q)
      return Math.hypot(q[0] - c0[0] - s * d[0], q[1] - c0[1] - s * d[1], q[2] - c0[2] - s * d[2])
    }
    let cmin = Infinity, cmax = -Infinity, rc = 0
    for (const b of couplings)
      for (let i = 0; i < b.p.length / 3; i++) {
        const q = vert(b, i)
        cmin = Math.min(cmin, along(q))
        cmax = Math.max(cmax, along(q))
        rc = Math.max(rc, radial(q))
      }
    for (const r of ['axis', c.sel.gearbox ? 'gearbox' : 'motor']) {
      let min = Infinity, max = -Infinity
      for (const b of ofRole(r))
        for (let i = 0; i < b.p.length / 3; i++) {
          const q = vert(b, i)
          if (radial(q) > 0.6 * rc) continue
          min = Math.min(min, along(q))
          max = Math.max(max, along(q))
        }
      const e = Math.max(0, Math.min(max, cmax) - Math.max(min, cmin))
      if (e < ENGAGE) findings.push({ kind: 'engage', a: r, b: 'coupling', mm: +e.toFixed(1) })
    }
  }

  lap.push(Date.now() - tl)
  tl = Date.now()
  // bodies of the drive train touching nothing
  for (const a of bs.filter((b) => ['kit', 'gearbox', 'motor'].includes(role(b)!))) {
    let touch = false
    for (const b of bs) {
      if (b === a || boxGap(a, b) > GAP) continue
      if (distance(a, b, GAP, GAP) <= GAP) {
        touch = true
        break
      }
    }
    if (!touch) findings.push({ kind: 'loose', a: label(a) })
  }

  lap.push(Date.now() - tl)
  tl = Date.now()
  // the same body twice in the same place
  const where = new Map<string, number>()
  for (const b of bs.filter((x) => role(x) !== 'axis')) {
    const k = `${b.name}|${[...b.lo, ...b.hi].map((v) => v.toFixed(1)).join(',')}`
    where.set(k, (where.get(k) ?? 0) + 1)
  }
  for (const [k, n] of where) if (n > 1) findings.push({ kind: 'double', a: k.split('|')[0], mm: n })

  return { findings, parts: parts.map((p) => `${p.role}:${p.name}`), t: [t1 - t0, t2 - t1, Date.now() - t2, ...lap] }
}

describe.skipIf(!out)('drawing audit', () => {
  it('every combination', async () => {
    mkdirSync(out!, { recursive: true })
    const file = join(out!, 'drawings.jsonl')
    const done = new Set(existsSync(file) ? readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l).key) : [])
    const list = cases()
    if (process.env.AXISPILOT_COUNT) {
      appendFileSync(join(out!, 'drawings.log'), `count: ${list.length} (${list.filter((c) => c.sel.gearbox).length} with gearbox, ${list.filter((c) => !c.key.endsWith('|0') && !c.key.endsWith('|0|DK')).length} other motor positions)\n`)
      return
    }
    appendFileSync(join(out!, 'drawings.log'), `${new Date().toISOString()} shard ${shard}/${shards}: ${list.length} combinations, ${done.size} done\n`)
    writeFileSync(join(out!, `remaining${shard}.txt`), String(list.filter((c, i) => i % shards === shard && !done.has(c.key)).length))
    let ran = 0
    for (const [i, c] of list.entries()) {
      if (process.env.AXISPILOT_KEY ? c.key !== process.env.AXISPILOT_KEY : i % shards !== shard || done.has(c.key)) continue
      // the loaded drawing texts stay in the module cache: stop after AXISPILOT_MAX combinations, the caller runs again
      if (++ran > Number(process.env.AXISPILOT_MAX ?? Infinity)) break
      const t0 = Date.now()
      let row
      try {
        row = { key: c.key, axis: c.sel.axis.model, kit: c.sel.kit.product, gearbox: c.sel.gearbox?.model ?? null, motor: c.sel.motor.model, drive: c.key.split('|')[3], ...(await audit(c)) }
      } catch (e) {
        row = { key: c.key, axis: c.sel.axis.model, kit: c.sel.kit.product, gearbox: c.sel.gearbox?.model ?? null, motor: c.sel.motor.model, findings: [{ kind: 'error', a: String((e as Error).message) }] }
      }
      appendFileSync(file, JSON.stringify({ ...row, s: (Date.now() - t0) / 1000 }) + '\n')
    }
  }, 24 * 3600 * 1000)
})
