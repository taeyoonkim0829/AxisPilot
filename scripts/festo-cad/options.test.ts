// Files the axes' order options from PARTdataManager exports (export-gui.ps1 -TypeCode, list from the option codes):
// each option exported alone at stroke 500 (EGC-80-500-TB-KF-0H-GK-M1 …) is compared, part by part, with the plain
// type's file at 500, and what the option adds or replaces is kept as an option file the drawing takes its parts
// from (combo.ts `withOptions`). Runs only when asked (it is no test):
//   AXISPILOT_OPTIONS=<export folder> AXISPILOT_OPTIONS_LIST=<list.csv> npx vitest run scripts/festo-cad/options.test.ts
// The list's rows: type code, "<axis id>;<option>" ("plain": the type itself, filed next to the other strokes; run
// frames.mjs on it, then this again for the options of that type).
// Writes data/axes/Festo/Drawings/<family>/options/<module>_<type code>.stp with only those parts, and its JSON:
//   origin  the plain file's slide origin (the parts' offset in another file of the type: its slide origin − this)
//   travel  the slide's travel direction; shift  mm the option moves the slide along it at the start (clamping 1HR)
//   parts   { name, role, as? }: role slide (moves with the slide), long (along the profile: stretched with it), end
//           (at the profile's moving end), fixed; `as` = the plain part it replaces (taken in under that name)
//   remove  plain parts the option leaves out
import { appendFileSync, copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { it } from 'vitest'
import { axes } from '../../src/data'
import { axisDrawingsFor, type AxisMeta } from '../../src/cad/drawings'
import { args, parseStep, writeStep, type StepFile, type Vec3 } from '../../src/cad/step'
import { definitionByName, placementIdsOf, shapeOf } from '../../src/cad/structure'
import { withoutInstances } from '../../src/cad/combo'

const folder = process.env.AXISPILOT_OPTIONS
const list = process.env.AXISPILOT_OPTIONS_LIST
const say = (line: string) => appendFileSync(join(folder!, 'options-log.txt'), line + String.fromCharCode(10))

type Node = { name: string; meshes: number[]; children: Node[] }
type Occt = { ReadStepFile: (data: Uint8Array, params: null) => { success: boolean; meshes: { attributes: { position: { array: number[] } } }[]; root: Node } }
type Part = { name: string; lo: number[]; hi: number[] }

const SLIDE = /(TB|BS)\d[A-Z]?-{4,}|---\(high_?(0_)?s\)|-{4,}\(Schli(_0)?\)|\(high_?s\)/

/** the file's top-level parts with their boxes (file mm) */
function partsOf(occt: Occt, text: string): Part[] {
  const r = occt.ReadStepFile(new TextEncoder().encode(text), null)
  const top = r.root.children.length === 1 && r.root.meshes.length === 0 ? r.root.children[0] : r.root
  return top.children.map((c) => {
    const lo = [Infinity, Infinity, Infinity]
    const hi = [-Infinity, -Infinity, -Infinity]
    const walk = (n: Node) => {
      for (const i of n.meshes) {
        const p = r.meshes[i].attributes.position.array
        for (let j = 0; j < p.length; j += 3)
          for (let k = 0; k < 3; k++) {
            lo[k] = Math.min(lo[k], p[j + k])
            hi[k] = Math.max(hi[k], p[j + k])
          }
      }
      n.children.forEach(walk)
    }
    walk(c)
    return { name: c.name, lo, hi }
  })
}

const sameBox = (a: Part, b: Part, tol = 0.5) => [0, 1, 2].every((k) => Math.abs(a.lo[k] - b.lo[k]) < tol && Math.abs(a.hi[k] - b.hi[k]) < tol)
const overlap = (a: Part, b: Part) => {
  let inter = 1
  let va = 1
  let vb = 1
  for (let k = 0; k < 3; k++) {
    inter *= Math.max(0, Math.min(a.hi[k], b.hi[k]) - Math.max(a.lo[k], b.lo[k]))
    va *= a.hi[k] - a.lo[k]
    vb *= b.hi[k] - b.lo[k]
  }
  return inter / Math.max(va, vb, 1e-9)
}

/** the file with only the named top-level parts */
function only(file: StepFile, names: string[]): StepFile {
  const keep = new Set(names.map((n) => `'${n}'`))
  for (const [, b] of file.entities) {
    if (!/^\s*PRODUCT\s*\(/.test(b) || keep.has(args(b)[0])) continue
    const pd = definitionByName(file, args(b)[0])
    const rep = pd != null ? shapeOf(file, pd) : null
    if (rep != null) file = withoutInstances(file, placementIdsOf(file, rep))
  }
  return file
}

it.runIf(folder && list)('files option drawings', async () => {
  const occt = await ((await import('occt-import-js')).default as () => Promise<Occt>)()
  const rows = readFileSync(list!, 'utf8').trim().split(/\r?\n/).slice(1).map((l) => l.split(','))
  for (const [code, tagged] of rows) {
    const [id, option] = tagged.split(';')
    const axis = axes.find((a) => a.id === id)
    const path = join(folder!, `${code}.stp`)
    if (!axis || !existsSync(path)) continue
    const text = readFileSync(path, 'latin1')
    const module = /PRODUCT\('(\d+) /.exec(text)?.[1]
    const dir = join('data/axes/Festo/Drawings', axis.family)
    // the motor on the right (EGC-BS MR) puts the drive at the other end: a type of its own, like the plain one
    if (option === 'plain' || code.includes('-MR-')) {
      if (!existsSync(join(dir, `${module}_${code}.stp`))) copyFileSync(path, join(dir, `${module}_${code}.stp`))
      continue
    }
    const plain = axisDrawingsFor(axis, 500).find((d) => d.meta!.stroke === 500)
    if (!plain) {
      say(`${code}: no plain file at 500 (frames.mjs first)`)
      continue
    }
    const meta = plain.meta as AxisMeta
    const k = meta.stretch?.axis ?? meta.slide.travel.findIndex((v) => Math.abs(v) > 0.5)
    const base = partsOf(occt, readFileSync(plain.path, 'latin1'))
    const opt = partsOf(occt, text)
    const baseNames = new Set(base.map((p) => p.name))
    const optNames = new Set(opt.map((p) => p.name))
    const gone = base.filter((p) => !optNames.has(p.name))
    const slideOf = (ps: Part[]) => ps.find((p) => SLIDE.test(p.name))
    const profile = base.find((p) => meta.stretch && p.name.includes(meta.stretch.part))
    const parts: { name: string; role: string; as?: string }[] = []
    let optSlide = slideOf(opt)
    for (const p of opt) {
      if (baseNames.has(p.name) || parts.some((q) => q.name === p.name)) continue
      const renamed = gone.find((g) => sameBox(g, p))
      if (renamed) {
        gone.splice(gone.indexOf(renamed), 1)
        continue
      }
      const replaced = gone.find((g) => overlap(g, p) > 0.5)
      if (replaced) gone.splice(gone.indexOf(replaced), 1)
      if (replaced && SLIDE.test(replaced.name)) optSlide = p
      const s = optSlide ?? slideOf(base)!
      const role =
        replaced && profile && replaced.name === profile.name
          ? 'profile'
          : replaced && SLIDE.test(replaced.name)
            ? 'slide'
            : // along the profile: longer than the stroke (a measuring tape; a clamping unit EGS rides on the slide)
              !/EGS-/.test(p.name) && p.hi[k] - p.lo[k] > meta.stroke
              ? 'long'
              : p.hi[k] > s.lo[k] - 5 && p.lo[k] < s.hi[k] + 5
                ? 'slide'
                : meta.stretch && (meta.stretch.dir > 0 ? p.lo[k] > meta.stretch.range[1] : p.hi[k] < meta.stretch.range[0])
                  ? 'end'
                  : 'fixed'
      parts.push({ name: p.name, role, ...(replaced ? { as: replaced.name } : {}) })
    }
    const before = slideOf(base)
    const after = optSlide && !parts.some((q) => q.name === optSlide!.name) ? optSlide : null
    const shift = before && after ? Math.round(((after.lo[k] + after.hi[k]) / 2 - (before.lo[k] + before.hi[k]) / 2) * meta.slide.travel[k] * 10) / 10 : 0
    const remove = gone.map((g) => g.name).filter((n, i, a) => a.indexOf(n) === i)
    say(`${code}: ${parts.map((q) => `${q.name} ${q.role}${q.as ? ` as ${q.as}` : ''}`).join('; ') || 'nothing'}${shift ? `; slide ${shift}` : ''}${remove.length ? `; remove ${remove.join(', ')}` : ''}`)
    if (!parts.length && !shift && !remove.length) continue
    mkdirSync(join(dir, 'options'), { recursive: true })
    const out = join(dir, 'options', `${module}_${code}`)
    writeFileSync(`${out}.stp`, writeStep(only(parseStep(text), parts.map((q) => q.name))))
    const json = { option: option.includes('-500-') ? (/-(GP|GQ|MR)(-|$)/.exec(code)?.[1] ?? option) : option, origin: meta.slide.origin as Vec3, travel: meta.slide.travel, shift, parts, ...(remove.length ? { remove } : {}) }
    writeFileSync(`${out}.json`, JSON.stringify(json, null, 2) + '\n')
  }
}, 3_600_000)
