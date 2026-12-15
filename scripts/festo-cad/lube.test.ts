// Files Festo Korea's central lubrication slides of ELGT (Creo exports, one kit per size as the ELGT SA RFQ lists it: the slide body with the
// lubrication block, its nipples and elbow fittings, no guide carriages) as axis option files the drawing takes in
// (combo.ts `withOptions`): the slide body is left out (the axis file keeps its own slide), the rest goes in as one
// part moving with the slide. Runs only when asked (it is no test):
//   AXISPILOT_LUBE=<folder with the .stp files> npx vitest run scripts/festo-cad/lube.test.ts
// Writes data/axes/Festo/Drawings/ELGT/options/<number>_ELGT-<BS|TB>-<size>-LV.stp + JSON (-LV only names the file). `origin` is the
// slide body's top face centre in the file: the slides are filed as in the axis files (y up, travel −z), compared on
// the STEP models (same width, length and top face; ELGT-TB-120's body shares 76 % of its vertices with the axis's).
// The RFQ names no side: only the asm files are filed (ELGT-TB's mir files, the block on the other side, are not).
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { it } from 'vitest'
import { parseStep, writeStep } from '../../src/cad/step'
import { definitionByName, placementIdsOf, shapeOf } from '../../src/cad/structure'
import { withoutInstances } from '../../src/cad/combo'

const folder = process.env.AXISPILOT_LUBE
const out = 'data/axes/Festo/Drawings/ELGT/options'

// <number>_elgt-<bs|tb>-<size>_asm.stp
const FILE = /^(\d+)_elgt-(bs|tb)-(\d+)_asm\.stp$/i
// the slide body (Festo part number), left out
const BODY = /^'(8120483|8120484|8120485|8194512|8194513)_/

type Occt = { ReadStepFile: (data: Uint8Array, params: null) => { meshes: { attributes: { position: { array: number[] } } }[] } }

it.skipIf(!folder)('files the ELGT central lubrication slides', { timeout: 600_000 }, async () => {
  const occt = (await (await import('occt-import-js')).default()) as Occt
  mkdirSync(out, { recursive: true })
  for (const name of readdirSync(folder!)) {
    const m = FILE.exec(name)
    if (!m) continue
    const [, number, kind, size] = m
    const option = 'LV'
    const text = readFileSync(join(folder!, name), 'latin1')
    // the body: the mesh with the most vertices; its top face centre is the origin
    const meshes = occt.ReadStepFile(new TextEncoder().encode(text), null).meshes
    const body = meshes.reduce((a, b) => (b.attributes.position.array.length > a.attributes.position.array.length ? b : a))
    const p = body.attributes.position.array
    const lo = [Infinity, Infinity, Infinity]
    const hi = [-Infinity, -Infinity, -Infinity]
    for (let i = 0; i < p.length; i += 3)
      for (let k = 0; k < 3; k++) {
        lo[k] = Math.min(lo[k], p[i + k])
        hi[k] = Math.max(hi[k], p[i + k])
      }
    let file = parseStep(text)
    const bodyName = [...file.entities.values()].map((b) => /^PRODUCT\s*\(\s*('[^']*')/.exec(b)?.[1]).find((n) => n && BODY.test(n))
    if (!bodyName) throw new Error(`${name}: no slide body`)
    const pd = definitionByName(file, bodyName)
    const rep = pd != null ? shapeOf(file, pd) : null
    file = withoutInstances(file, rep != null ? placementIdsOf(file, rep) : [])
    // the AP203 approval / date lists still name the body's removed entities
    for (const [id, b] of file.entities)
      if (/^CC_DESIGN_/.test(b)) file.entities.set(id, b.replace(/#(\d+)\s*,|,\s*#(\d+)(?=\s*\))/g, (s, a, c) => (file.entities.has(Number(a ?? c)) ? s : '')))
    // the one assembly under the root: everything that moves with the slide
    const top = [...file.entities.values()].map((b) => /^PRODUCT\s*\(\s*'([^']*_ASM_[^']*)'/.exec(b)?.[1]).find((n) => n != null)
    if (!top) throw new Error(`${name}: no slide assembly`)
    const model = `ELGT-${kind.toUpperCase()}-${size}-${option}`
    writeFileSync(join(out, `${number}_${model}.stp`), writeStep(file))
    const meta = { option, origin: [(lo[0] + hi[0]) / 2, hi[1], (lo[2] + hi[2]) / 2].map((v) => Math.round(v * 100) / 100), travel: [0, 0, -1], shift: 0, parts: [{ name: top, role: 'slide' }] }
    writeFileSync(join(out, `${number}_${model}.json`), JSON.stringify(meta, null, 2) + '\n')
    console.log(model, meta.origin, existsSync(join(out, `${number}_${model}.stp`)))
  }
})
