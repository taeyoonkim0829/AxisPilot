import { beforeAll, describe, expect, it } from 'vitest'
import { axes, gearboxes, kits, motors, sensors, shafts } from '../data'
import { bracketCount, profileMountingFor, sensingFor, type AxisOptions } from '../calc/axisSelection'
import type { Settings } from '../calc/types'
import {
  buildCombo,
  placeCoupling,
  withoutLooseFasteners,
  comboDrawings,
  defaultComboOptions,
  drivePositionWords,
  DRIVE_POSITIONS,
  sensorSides,
  twinPositionWords,
  type ComboOptions,
  type ComboSelection,
} from './combo'
import { gearboxDrawingFor, motorDrawingFor, parseDrawingPath, shaftDrawingFor, siemensVariant, type AxisMeta, type Drawing, type KitMeta, type ShaftMeta } from './drawings'
import { apply, invert, mate, sub, type Frame } from './geometry'
import { closure, parseStep, pointOf, refs, typeOf, writeStep, type StepFile } from './step'
import { stretchPart, type StretchSpec } from './stretch'
import { definitionByName, shapeOf, solidsOf } from './structure'

const files = [
  'data/axes/Festo/Drawings/ELGT/8124427_ELGT-BS-90-500-20P.stp',
  'data/kits/Festo/Drawings/EAMM-A/4824833_EAMM-A-T46-60P.stp',
  'data/motors/Festo/Drawings/EMMT-AS/8160632_EMMT-AS-60-S-HS-RMY.stp',
  'data/motors/Mitsubishi/Drawings/HG-KR/hg-kr43_.stp',
  'data/kits/Festo/Drawings/EAMM-U/4824069_EAMM-U-87-T46-60P-114.stp',
  'data/gearboxes/Apex/Drawings/AB/ab0601-p0401200402.stp',
]
// loaded on demand: the drawing folders hold gigabytes of STEP text
const texts = import.meta.glob<string>(
  [
    '../../data/*/Festo/Drawings/**/*.stp',
    '../../data/sensors/Omron/Drawings/**/*.stp',
    '../../data/motors/Mitsubishi/Drawings/HG-KR/hg-kr43_.stp',
    '../../data/gearboxes/Apex/Drawings/AB/ab0601-p0401200402.stp',
  ],
  { query: '?raw', import: 'default' },
)
// every drawing file's path, not loaded
const allPaths = Object.keys(import.meta.glob('../../data/*/*/Drawings/**/*.{stp,step,STP,STEP}'))
const metas = import.meta.glob<unknown>('../../data/*/*/Drawings/**/*.json', { import: 'default', eager: true })
const text = (path: string) => texts[`../../${path}`]()
const testDrawings: Drawing[] = files.map((path) => ({
  ...parseDrawingPath(path)!,
  url: path,
  meta: metas[`../../${path.replace(/\.stp$/, '.json')}`] ?? null,
}))
const load = (d: Drawing) => text(d.path)

const selection = (stroke: number, motor = 'EMMT-AS-60-S-HS', kit = 'EAMM-A-T46-60P'): ComboSelection => ({
  axis: axes.find((a) => a.model === 'ELGT-BS-90-…20P')!,
  axisModel: `ELGT-BS-90-${stroke}-20P`,
  stroke,
  motor: motors.find((m) => m.model === motor)!,
  gearbox: null,
  kit: kits.find((k) => k.product === kit && k.axisCode === 'T46-90')!,
})

type OcctMesh = { name: string; attributes: { position: { array: number[] } } }
type Occt = { ReadStepFile: (data: Uint8Array, params: null) => { success: boolean; meshes: OcctMesh[] } }
const occt = import('occt-import-js').then((m) => (m.default as () => Promise<Occt>)())

/** world x of each position switch's sensing end (its seat origin `at`), by role: − limit, home, + limit */
const switchEnds = (combo: { parts: { name: string; transform: Parameters<typeof apply>[0] }[] }, at: [number, number, number], model = /SIES-8M|SMT-8M/) =>
  ['(-LIMIT)', '(HOME)', '(+LIMIT)'].map((role) => apply(combo.parts.find((p) => model.test(p.name) && p.name.endsWith(role))!.transform, at)[0])

async function meshBox(step: string) {
  const result = (await occt).ReadStepFile(new TextEncoder().encode(step), null)
  expect(result.success).toBe(true)
  const lo = [Infinity, Infinity, Infinity]
  const hi = [-Infinity, -Infinity, -Infinity]
  // each mesh's own box, by name
  const parts: { name: string; lo: number[]; hi: number[] }[] = []
  for (const m of result.meshes) {
    const p = m.attributes.position.array
    const part = { name: m.name, lo: [Infinity, Infinity, Infinity], hi: [-Infinity, -Infinity, -Infinity] }
    for (let i = 0; i < p.length; i += 3)
      for (let k = 0; k < 3; k++) {
        part.lo[k] = Math.min(part.lo[k], p[i + k])
        part.hi[k] = Math.max(part.hi[k], p[i + k])
      }
    for (let k = 0; k < 3; k++) {
      lo[k] = Math.min(lo[k], part.lo[k])
      hi[k] = Math.max(hi[k], part.hi[k])
    }
    parts.push(part)
  }
  return { lo, hi, meshes: result.meshes.length, parts }
}

describe('STEP', () => {
  it('reads and writes a file without changing its entities', async () => {
    const file = parseStep(await text(files[1]))
    const again = parseStep(writeStep(file))
    expect(again.entities.size).toBe(file.entities.size)
    expect([...again.entities.values()]).toEqual([...file.entities.values()])
  })

  it('mates a child frame onto a parent frame', () => {
    const parent: Frame = { origin: [0, 57.5, 40], axis: [0, 0, 1], up: [0, 1, 0] }
    const child: Frame = { origin: [0, 0, 47], axis: [0, 0, -1], up: [0, 1, 0] }
    const t = mate({ r: [[1, 0, 0], [0, 1, 0], [0, 0, 1]], t: [0, 0, 0] }, parent, child)
    expect(apply(t, [0, 0, 47]).map((v) => Math.round(v * 1e6) / 1e6)).toEqual([0, 57.5, 40])
    // the child's axis turns onto the parent's
    const back = invert(t)
    expect(apply(back, [0, 57.5, 41]).map((v) => Math.round(v * 1e6) / 1e6)).toEqual([0, 0, 46])
  })
})

describe('axis stretch', () => {
  let axisFile: StepFile
  beforeAll(async () => {
    axisFile = parseStep(await text(files[0]))
  })
  const spec = testDrawings[0].meta as { stretch: StretchSpec }

  it.each([300, 200, -100, -250, -400])('changes the length by %i mm', async (delta) => {
    const { file, cut } = stretchPart(axisFile, spec.stretch, delta)
    expect(cut).toBeGreaterThan(-645)
    const box = await meshBox(writeStep(file))
    // the file is 738.5 mm long along z (−698.5 … 40)
    expect(box.hi[2]).toBeCloseTo(57.4, 0)
    expect(box.lo[2]).toBeCloseTo(-698.5 - delta, 0)
  })

  // the profile's mounting holes (x = 36, on the base y = 0) at z = −650 … −50, every 100 mm; the circle at −100
  // (fixed end) is another feature
  const holes = (file: StepFile) => {
    const rep = shapeOf(file, definitionByName(file, spec.stretch.part)!)!
    const z = new Set<number>()
    for (const solid of solidsOf(file, rep))
      for (const id of closure(file, solid)) {
        const body = file.entities.get(id)!
        if (typeOf(body) !== 'CIRCLE') continue
        const centre = pointOf(file.entities.get(refs(file.entities.get(refs(body)[0])!)[0])!)!
        if (Math.abs(centre[0] - 36) < 0.01 && Math.abs(centre[1]) < 0.01) z.add(Math.round(centre[2] * 10) / 10)
      }
    return [...z].filter((v) => v !== -100).sort((a, b) => a - b)
  }

  it.each([
    [137, 8],
    [300, 10],
    [-57, 6],
    [-130, 5],
  ])('keeps the hole pitch when the length changes by %i mm', async (delta, count) => {
    expect(holes(axisFile)).toEqual([-650, -550, -450, -350, -250, -150, -50])
    const { file, pitch } = stretchPart(axisFile, spec.stretch, delta)
    expect(pitch).toBe(100)
    const z = holes(file)
    expect(z.length).toBe(count)
    expect(z.slice(1).map((v, i) => v - z[i])).toEqual(Array(count - 1).fill(100))
    // the holes at the fixed end stay; the rest of the length goes between the pattern and the moving end
    expect(z.at(-1)).toBe(-50)
    const end = (await meshBox(writeStep(file))).lo[2]
    expect(end).toBeCloseTo(-698.5 - delta, 0)
    expect(z[0] - end).toBeGreaterThan(40)
  })

  it('keeps a one-off feature in place when whole pitches are removed', async () => {
    // ELGT-BS-160-500: mounting holes every 100 mm, a centring slot (x = 0, r 4, z ≈ −600) 126.5 mm from the moving
    // end; Festo's 300 model has it at −400
    const path = 'data/axes/Festo/Drawings/ELGT/8124517_ELGT-BS-160-500-10P'
    const meta = metas[`../../${path}.json`] as { stretch: StretchSpec }
    const slot = (file: StepFile) => {
      const rep = shapeOf(file, definitionByName(file, meta.stretch.part)!)!
      const z = new Set<number>()
      for (const solid of solidsOf(file, rep))
        for (const id of closure(file, solid)) {
          const body = file.entities.get(id)!
          if (typeOf(body) !== 'CIRCLE' || !/,4\.?\)/.test(body)) continue
          const centre = pointOf(file.entities.get(refs(file.entities.get(refs(body)[0])!)[0])!)!
          if (Math.abs(centre[0]) < 0.01) z.add(Math.round(centre[2]))
        }
      return [...z].sort((a, b) => a - b)
    }
    const file = parseStep(await text(`${path}.stp`))
    expect(slot(file)).toEqual([-601, -599, -201, -199, -100])
    const r = stretchPart(file, meta.stretch, -200)
    expect(r.pitch).toBe(100)
    expect(slot(r.file)).toEqual([-401, -399, -201, -199, -100])
  })

  it('moves the slanted lines of the end chamfers with the end (ELGD-BS-KF-120: their line points lie before the cut)', async () => {
    // before the fix the chamfer lines stayed while their vertices moved: from about +170 mm OpenCascade split the
    // profile, its four end screw holes drawn as solids of their own
    const path = 'data/axes/Festo/Drawings/ELGD/8192304_ELGD-BS-KF-120-1000-0H-10P'
    const meta = metas[`../../${path}.json`] as { stretch: StretchSpec }
    const file = parseStep(await text(`${path}.stp`))
    const before = await meshBox(writeStep(file))
    for (const delta of [200, 700, -300]) {
      const box = await meshBox(writeStep(stretchPart(file, meta.stretch, delta).file))
      expect(box.meshes).toBe(before.meshes)
      expect(box.parts.filter((p) => !p.name)).toEqual([])
    }
  })
})

describe('drawing files', () => {
  it('reads model names from Mitsubishi file names', () => {
    const name = (file: string) => parseDrawingPath(`data/motors/Mitsubishi/Drawings/${file}`)?.names
    expect(name('HG-KR/hg-kr13b_.stp')).toEqual(['HG-KR13B'])
    expect(name('HG-AK/x/hg-ak0136_b_.stp')).toEqual(['HG-AK0136'])
    expect(name('HG-JR/hg-jr12k1(4)_.stp')).toEqual(['HG-JR12K1', 'HG-JR12K14'])
    expect(name('HG-JR/hg-jr103b.stp')).toEqual(['HG-JR103B'])
  })

  it('finds the file every sameOutline names (Mitsubishi, Siemens 1FK2)', () => {
    const all = allPaths.map((path) => ({ ...parseDrawingPath(path)!, url: path, meta: null }))
    const linked = motors.filter((m) => m.sameOutline)
    expect(linked.filter((m) => motorDrawingFor(m, all)?.drawing.names.includes(m.sameOutline!) !== true).map((m) => m.model)).toEqual([])
    // 1FK2: the S210 manual's dimension tables ignore the winding letter; frame 30 keeps the M12 (AG) / M17 (AH, AK) split
    const ak = motorDrawingFor(motors.find((m) => m.model === '1FK2104-4AK0 (230V)')!, all)
    expect([ak?.drawing.model, ak?.sameOutline]).toEqual(['1FK2104-4AF00-0MA0', true])
  })

  it('has a drawing for every HG-KR, HG-SR and HG-JR motor', () => {
    const all = allPaths.map((path) => ({ ...parseDrawingPath(path)!, url: path, meta: null }))
    const hg = motors.filter((m) => /^HG-(KR|SR|JR)/.test(m.model))
    expect(hg.length).toBe(86)
    expect(hg.filter((m) => !motorDrawingFor(m, all)).map((m) => m.model)).toEqual([])
    // the 400 V class (…4) takes the 200 V file of its outline drawing, but HG-JR3534/5034, which have their own
    const jr534 = motorDrawingFor(motors.find((m) => m.model === 'HG-JR534B')!, all)
    expect([jr534?.drawing.model, jr534?.sameOutline]).toEqual(['HG-JR53B', true])
    expect(motorDrawingFor(motors.find((m) => m.model === 'HG-JR3534')!, all)?.drawing.model).toBe('HG-JR3534')
  })

  it('has an LS drawing per outline, the brake file for brake models', () => {
    const all = allPaths.map((path) => ({ ...parseDrawingPath(path)!, url: path, meta: null }))
    const ls = motors.filter((m) => m.maker === 'LS')
    // the catalog's zips have no file for EA015A, the brake versions of EF75G / FF75G / FFP75G and the 48 V FBL03A
    expect(ls.filter((m) => !motorDrawingFor(m, all)).map((m) => m.model)).toEqual([
      'APM-EA015A',
      'APM-EF75G (brake)',
      'APM-FF75G (brake)',
      'APM-FFP75G (brake)',
      'APMC-FBL03A (48V)',
      'APMC-FBL03A (48V) (brake)',
    ])
    const fe = (model: string) => motorDrawingFor(motors.find((m) => m.model === model)!, all)?.drawing.path.split('/').pop()
    // one file per outline: FE06D is drawn as FE09A; with brake the _k2 file
    expect([fe('APM-FE09A'), fe('APM-FE06D'), fe('APM-FE06D (brake)'), fe('APMC-FAL01A (48V)')]).toEqual([
      'apm-fe09a_k.stp',
      'apm-fe09a_k.stp',
      'apm-fe09a_k2.stp',
      'apmc-fal01a_k.stp',
    ])
  })

  it('matches HK motors without the voltage class in the model', () => {
    const all = allPaths.map((path) => ({ ...parseDrawingPath(path)!, url: path, meta: null }))
    const found = motors.filter((m) => /^HK-/.test(m.model) && motorDrawingFor(m, all))
    expect(motorDrawingFor(motors.find((m) => m.model === 'HK-KT13WB (200V)')!, all)?.drawing.model).toBe('HK-KT13WB')
    // every HK-MT (but the 10000 r/min …VW) and HK-RT; the rest of HK-KT/ST by `sameOutline`
    expect(motors.filter((m) => /^HK-(MTw+[^V]W|RT)/.test(m.model)).every((m) => found.includes(m))).toBe(true)
    expect(found.length).toBe(206)
    // without a file of its own: the model in the same row of the J5 catalog's outline table
    const kt634 = motorDrawingFor(motors.find((m) => m.model === 'HK-KT634WB (400V)')!, all)
    expect(kt634?.drawing.model).toBe('HK-KT63WB')
    expect(kt634?.sameOutline).toBe(true)
  })

  it('matches Apex gearboxes by size and stage, not ratio', () => {
    const all = allPaths.map((path) => ({ ...parseDrawingPath(path)!, url: path, meta: null }))
    const model = (id: string) => gearboxDrawingFor(gearboxes.find((g) => g.id === id)!, null, all)?.model ?? null
    expect(model('AB042-3')).toBe('AB0421-P0401100102')
    expect(model('AB042-15')).toBe('AB0422-P0401100102')
    expect(model('AE050-20')).toBe('AE0502-P0403101002')
    expect(model('AER090-9')).toBe('AER0901-P0403300202')
    // the Design Tool offers no 2-stage AB060 for these motors
    expect(model('AB060-15')).toBeNull()
  })

  it('takes the Apex file whose adapter is for the motor, else the Mitsubishi one', () => {
    const all = allPaths.map((path) => {
      const info = parseDrawingPath(path)!
      return { ...info, url: path, meta: metas[path.replace(/\.[^.]+$/, '.json')] ?? null }
    }) as Drawing[]
    const file = (gearbox: string, motor: string) =>
      gearboxDrawingFor(gearboxes.find((g) => g.id === gearbox)!, motors.find((m) => m.model === motor)!, all)?.model ?? null
    expect(file('AB090-5', '1FK2105-4AF0')).toBe('AB0901-P0401300601')
    expect(file('AB090-5', '1FK2104-4AF0')).toBe('AB0901-P0401300305')
    expect(file('AB090-5', 'HG-KR73')).toBe('AB0901-P0401300305')
    expect(file('AB090-5', '1FL6042-1AF61-2LG1')).toBe('AB0901-P0401300302')
    expect(file('AB090-5', '1FL6042-2AF21-1LG1')).toBe('AB0901-P0401300305')
    expect(file('AB180-5', 'APM-FF75D (brake)')).toBe('AB1801-P0403600502')
  })
})

describe('combination', () => {
  it('finds the drawings of the selection', () => {
    const found = comboDrawings(selection(500), testDrawings)
    expect(found.missing).toEqual([])
    expect(found.motorOtherOptions).toBe(true)
  })

  it('files the SA kits whose solids are named SOLID only along their shaft, the bolts', () => {
    // ET070A060G0E / EA070A042G0E: shaft, coupling and bolts along x in the file (their square housing has no thin side)
    for (const kit of ['ET070A060G0E-1000', 'EA070A042G0E-1000']) {
      const meta = metas[`../../data/kits/Festo/Drawings/SA/${kit}.json`] as KitMeta
      expect(meta.axisFace.axis).toEqual([1, 0, 0])
      expect(meta.motorFace.origin[0] - meta.axisFace.origin[0]).toBeGreaterThan(50)
    }
  })

  it('turns an axial kit with an inspection window so the window faces the chosen side', async () => {
    const sel = selection(500, 'EMMT-AS-60-S-HS', 'GT120A060M1A-1000')
    const path = 'data/kits/Festo/Drawings/SA/GT120A060M1A-1000.stp'
    const meta = metas[`../../${path.replace(/\.stp$/, '.json')}`] as KitMeta
    expect(meta.window).toEqual([0, 1, 0])
    const found = comboDrawings(sel, [...testDrawings, { ...parseDrawingPath(path)!, url: path, meta }])
    const facing = async (windowSide: ComboOptions['windowSide']) => {
      const combo = await buildCombo(sel, found, { mounting: 'floor', cog: { x: 0, y: 0, z: 50 } }, load, { ...defaultComboOptions, windowSide })
      const kit = combo.parts.find((p) => p.name === 'GT120A060M1A-1000')!
      return sub(apply(kit.transform, meta.window!), apply(kit.transform, [0, 0, 0])).map((v) => Math.round(v) + 0)
    }
    // floor: slide surface up, the motor end at −X (seen from there, right = −Y)
    expect(await facing(undefined)).toEqual([0, 0, 1])
    expect(await facing('down')).toEqual([0, 0, -1])
    expect(await facing('right')).toEqual([0, -1, 0])
    expect(await facing('left')).toEqual([0, 1, 0])
  })

  it.each(['floor', 'wall', 'vertical'] as const)('assembles axis, kit and motor (%s)', async (mounting) => {
    const sel = selection(800)
    const combo = await buildCombo(sel, comboDrawings(sel, testDrawings), { mounting, cog: { x: 0, y: 0, z: 50 } }, load)
    const box = await meshBox(combo.step)
    expect(box.meshes).toBe(7 + 12 + 1) // the kit without the four M4 nuts filed inside the motor
    // floor: motor end at −X; axis end face 730 + 300 mm from the far end (the shaft stub sits in the kit),
    // kit 47 mm, motor 114.5 mm behind its flange
    const length = 730 + 300 + 47 + 114.5
    const extent = box.hi.map((h, k) => h - box.lo[k])
    const along = mounting === 'vertical' ? 2 : 0
    expect(extent[along]).toBeCloseTo(length, 0)
    expect(combo.cog).toEqual(mounting === 'floor' ? [0, 0, 50] : [0, -50, 0])
  })

  it('places the second axis of a twin arrangement beside the first', async () => {
    const sel = selection(500)
    const found = comboDrawings(sel, testDrawings)
    const cog = { mounting: 'floor' as const, cog: { x: 0, y: 0, z: 0 } }
    const single = await meshBox((await buildCombo(sel, found, cog, load)).step)
    const shaft = await buildCombo(sel, found, cog, load, undefined, { spacing: 400, drive: false })
    expect(shaft.parts.map((p) => p.role)).toEqual(['axis', 'kit', 'motor', 'axis'])
    const box = await meshBox(shaft.step)
    expect(box.meshes).toBe(single.meshes + 7)
    // floor: +y is the lateral direction (normal × travel); the copy sits 400 mm over
    expect(box.hi[1] - box.lo[1]).toBeCloseTo(single.hi[1] - single.lo[1] + 400, 0)
    const motorSync = await buildCombo(sel, found, cog, load, undefined, { spacing: 400, drive: true })
    expect(motorSync.parts).toHaveLength(6)
  }, 30000)

  it('joins two belt axes with the KSK connecting shaft, lengthened to the spacing', async () => {
    const paths = [
      'data/axes/Festo/Drawings/EGC/3013354_EGC-80-500-TB-KF-0H-GK.stp',
      'data/kits/Festo/Drawings/EAMM-A/557983_EAMM-A-L48-60G.stp',
      files[2],
      'data/shafts/Festo/Drawings/562521_KSK-80-200.stp',
    ]
    const list: Drawing[] = paths.map((path) => ({
      ...parseDrawingPath(path)!,
      url: path,
      meta: metas[`../../${path.replace(/.stp$/, '.json')}`] ?? null,
    }))
    const sel: ComboSelection = {
      axis: axes.find((a) => a.id === 'EGC-80-...-TB-KF-GK')!,
      axisModel: 'EGC-80-500-TB-KF-0H-GK',
      stroke: 500,
      motor: motors.find((m) => m.model === 'EMMT-AS-60-S-HS')!,
      gearbox: null,
      kit: kits.find((k) => k.product === 'EAMM-A-L48-60G')!,
    }
    const found = comboDrawings(sel, list)
    const drawing = shaftDrawingFor(shafts.find((s) => s.model === 'KSK-80')!, list)!
    expect(drawing.path).toBe(paths[3])
    const cog = { mounting: 'floor' as const, cog: { x: 0, y: 0, z: 0 } }
    // spacing 400 − drive width 82 = LN 318
    const twin = { spacing: 400, drive: false }
    const plain = await buildCombo(sel, found, cog, load, undefined, twin)
    const combo = await buildCombo(sel, found, cog, load, undefined, { ...twin, shaft: { model: 'KSK-80-318', length: 318, drawing } })
    expect(combo.parts.map((p) => p.role)).toEqual(['axis', 'kit', 'motor', 'axis', 'shaft'])
    // the cover cap on the shaft side of the first axis is gone (the second's moved to its other head); the shaft
    // adds its two drive shafts and the tube part
    expect((await meshBox(combo.step)).meshes).toBe((await meshBox(plain.step)).meshes - 1 + 3)
    // the end faces sit on the drive covers facing each other (y = ±41 about each axis, the second 400 mm over)
    const meta = drawing.meta as ShaftMeta
    const shaft = combo.parts[4].transform
    expect(apply(shaft, meta.end.origin)[1]).toBeCloseTo(41, 1)
    expect(apply(shaft, [0, 0, meta.length / 2 + 118])[1]).toBeCloseTo(400 - 41, 1)
    // the motor went to the shaft end away from the second axis
    expect(apply(combo.parts[2].transform, [0, 0, 0])[1]).toBeLessThan(0)
    // the second axis is the first's mirror image: turned end for end, its slide (standing out to −y on the first)
    // at the far end of the travel, its drive at the head on the first's drive end (−x)
    const parts = (await meshBox(combo.step)).parts
    const [s1, s2] = parts.filter((p) => p.name.includes('GPTB1')).sort((a, b) => a.lo[1] - b.lo[1])
    expect(s1.lo[1] + s2.hi[1]).toBeCloseTo(400, 0)
    expect(s1.hi[1] + s2.lo[1]).toBeCloseTo(400, 0)
    expect(s2.lo[0]).toBeCloseTo(s1.lo[0], 0)
    // caps: none on the shaft side of either drive head, the second's outer side capped; both far ends capped
    const caps = parts.filter((p) => p.name.includes('(CUP)'))
    expect(caps.filter((c) => c.hi[0] < 0).map((c) => Math.round(c.lo[1]))).toEqual([440])
    expect(caps.filter((c) => c.lo[0] > 500)).toHaveLength(4)
    // the lengthened shaft alone: 318 mm plus the drive shafts reaching 24 mm into each axis
    const stretched = stretchPart(parseStep(await text(paths[3])), meta.stretch, 118).file
    const box = await meshBox(writeStep(stretched))
    expect(box.hi[2] - box.lo[2]).toBeCloseTo(318 + 2 * 24, 0)
  }, 60000)

  it('mounts a Mitsubishi motor by its flange (z = 0, shaft +z) without a JSON', async () => {
    const sel = selection(500, 'HG-KR43')
    const found = comboDrawings(sel, testDrawings)
    expect(found.motor?.path).toBe(files[3])
    const combo = await buildCombo(sel, found, { mounting: 'floor', cog: { x: 0, y: 0, z: 0 } }, load)
    const box = await meshBox(combo.step)
    // HG-KR43 is 98.3 mm behind its flange
    expect(box.hi[0] - box.lo[0]).toBeCloseTo(730 + 47 + 98.3, 0)
  })

  it('puts an Apex gearbox with its motor adapter between kit and motor', async () => {
    const sel = { ...selection(500, 'HG-KR43'), gearbox: gearboxes.find((g) => g.id === 'AB060-5')! }
    const found = comboDrawings(sel, testDrawings)
    expect(found.gearbox?.path).toBe(files[5])
    const combo = await buildCombo(sel, found, { mounting: 'floor', cog: { x: 0, y: 0, z: 0 } }, load)
    const box = await meshBox(combo.step)
    // output flange on the kit, motor flange on the adapter 76.5 mm behind it
    expect(box.hi[0] - box.lo[0]).toBeCloseTo(730 + 47 + 76.5 + 98.3, 0)
  })

  it('folds the motor back under the axis with the parallel kit', async () => {
    const sel = selection(800, 'EMMT-AS-60-S-HS', 'EAMM-U-87-T46-60P-114')
    const found = comboDrawings(sel, testDrawings)
    expect(found.kit?.path).toBe(files[4])
    const combo = await buildCombo(sel, found, { mounting: 'floor', cog: { x: 0, y: 0, z: 0 } }, load)
    const box = await meshBox(combo.step)
    expect(box.meshes).toBe(7 + 16 + 1) // the kit without the four M4 nuts filed inside the motor
    // the housing reaches 34.8 mm beyond the axis end face; the motor lies alongside the axis
    expect(box.hi[0] - box.lo[0]).toBeCloseTo(730 + 300 + 34.8, 0)
    // below the axis: kit 114 mm centre distance, motor connector pointing away from the axis (71 mm off centre);
    // above the drive shaft the kit housing (39.5 mm) stands out over the profile (37 mm)
    expect(box.hi[2] - box.lo[2]).toBeCloseTo(39.5 + 114 + 71, 0)
  })

  it('turns the parallel kit and the motor to the chosen sides', async () => {
    const sel = selection(800, 'EMMT-AS-60-S-HS', 'EAMM-U-87-T46-60P-114')
    const found = comboDrawings(sel, testDrawings)
    const options = { ...defaultComboOptions, kitSide: 'right', motorConnector: 'right' } as const
    const combo = await buildCombo(sel, found, { mounting: 'floor', cog: { x: 0, y: 0, z: 0 } }, load, options)
    const box = await meshBox(combo.step)
    // seen from the motor end (−X, looking +X, slide up), right is −Y: motor centre 114 mm off, connector 71 mm further
    expect(box.lo[1]).toBeCloseTo(-114 - 71, 0)
    expect(box.hi[1]).toBeCloseTo(58.1, 0)
    // nothing hangs below the axis profile any more
    expect(box.lo[2]).toBeCloseTo(-90, 0)
  })

  it("turns the second axis's parallel kit and motor on their own under motor sync", async () => {
    const sel = selection(800, 'EMMT-AS-60-S-HS', 'EAMM-U-87-T46-60P-114')
    const found = comboDrawings(sel, testDrawings)
    const twin = { spacing: 400, drive: true }
    const req = { mounting: 'floor', cog: { x: 0, y: 0, z: 0 } } as const
    const same = await meshBox((await buildCombo(sel, found, req, load, defaultComboOptions, twin)).step)
    const options = { ...defaultComboOptions, twinKitSide: 'left', twinMotorConnector: 'left' } as const
    const turned = await meshBox((await buildCombo(sel, found, req, load, options, twin)).step)
    // both motors below the axes; then the second one (at +y) turned to its left (+Y), the first one still below
    expect(same.hi[1]).toBeCloseTo(400 + 58.1, 0)
    expect(turned.hi[1]).toBeCloseTo(400 + 114 + 71, 0)
    expect(turned.lo[2]).toBeCloseTo(same.lo[2], 0)
    expect(turned.meshes).toBe(same.meshes)
  }, 60000)

  it('draws order options from their PARTdataManager files: encoder on the slide and in the profile, clamping unit', async () => {
    const axis = axes.find((a) => a.id === 'EGC-80-...-TB-KF-GK')!
    const sel = (options: string[], clampLength = 0): ComboSelection => ({
      axis,
      axisModel: 'EGC-80-800-TB-KF-0H-GK',
      stroke: 800,
      ...(options.length ? { options, clampLength } : {}),
      motor: motors.find((m) => m.model === 'EMMT-AS-60-S-HS')!,
      gearbox: null,
      kit: kits.find((k) => k.product === 'EAMM-A-L48-60P' && k.axisCode === 'L48')!,
    })
    const build = async (s: ComboSelection) => {
      const own = allPaths.map((p) => p.slice(6)).filter((p) => /EGC-80-500-TB-KF-0H-GK|_EAMM-A-L48-60P\.stp/.test(p))
      const found = comboDrawings(s, [...own, files[2]].map((p) => ({ ...parseDrawingPath(p)!, url: p, meta: metas[`../../${p.replace(/\.(stp|json)$/, '.json')}`] ?? null })))
      expect(found.missing).toEqual([])
      expect(found.optionsMissing ?? []).toEqual([])
      const combo = await buildCombo(s, found, { mounting: 'floor', cog: { x: 0, y: 0, z: 0 } }, load)
      return { combo, box: await meshBox(combo.step) }
    }
    const plain = await build(sel([]))
    const { box } = await build(sel(['EGC-80-500-TB-KF-0H-GK-M1', 'EGC-80-500-TB-KF-0H-GK-1HR-PN'], 87))
    const part = (re: RegExp) => box.parts.filter((p) => re.test(p.name))
    // the encoder's holder and head and the clamping unit with its parts, on the slide, which stays the frame's origin
    expect(part(/^1529504 EGC-80-M$/)).toHaveLength(1)
    expect(part(/^1428315 M1$/)).toHaveLength(1)
    const clamp = part(/EGS-80-1HR/)
    expect(clamp).toHaveLength(1)
    // PARTdataManager: the slide 73 mm in from the start, the unit 146 mm before and 60 mm after its centre
    expect(clamp[0].lo[0]).toBeCloseTo(-146, 0)
    expect(clamp[0].hi[0]).toBeCloseTo(60, 0)
    const slide = part(/TB1-{4,}/)[0]
    expect((slide.lo[0] + slide.hi[0]) / 2).toBeCloseTo(0, 0)
    // the profile with the encoder's measuring tape (4.5 mm on its side), at the plain profile's length
    const profile = (b: typeof box) => b.parts.find((p) => p.name.includes('TB65678GK0'))!
    expect(profile(box).hi[0] - profile(box).lo[0]).toBeCloseTo(profile(plain.box).hi[0] - profile(plain.box).lo[0], 0)
    expect(profile(box).hi[1] - profile(box).lo[1]).toBeCloseTo(profile(plain.box).hi[1] - profile(plain.box).lo[1] + 4.5, 0)
  }, 60000)

  it('keeps the position sensing off the side a displacement encoder takes (ELGD: F, EGC-HD: B on the filed side)', () => {
    const meta = (path: string) => metas[`../../data/axes/Festo/Drawings/${path}.json`] as AxisMeta
    for (const [path, clash] of [
      ['ELGD/8192356_ELGD-TB-KF-80-500-0H-PU2', 'F'],
      ['EGC/556823_EGC-HD-125-500-TB-0H-GK', 'B'],
    ] as const) {
      const other = clash === 'F' ? 'B' : 'F'
      const free = sensorSides(meta(path), other)!
      expect(free.encoder).not.toBe(free.filed)
      expect(free.preferred).toBe(free.filed)
      const taken = sensorSides(meta(path), clash)!
      expect(taken.encoder).toBe(taken.filed)
      expect(taken.preferred).not.toBe(taken.filed)
      expect(sensorSides(meta(path))!.encoder).toBeNull()
    }
  })

  it('draws the ELGD encoder tape at the ordered stroke, on the direct mounting file too, and EGC-BS MR from its own file', async () => {
    const build = async (axisId: string, files: RegExp, kit: string, code: string, s: Partial<ComboSelection>) => {
      const sel: ComboSelection = {
        axis: axes.find((a) => a.id === axisId)!,
        axisModel: axisId,
        stroke: 800,
        motor: motors.find((m) => m.model === 'EMMT-AS-60-S-HS')!,
        gearbox: null,
        kit: kits.find((k) => k.product === kit && k.axisCode === code)!,
        ...s,
      }
      const own = allPaths.map((p) => p.slice(6)).filter((p) => files.test(p) || p.endsWith(`_${kit}.stp`))
      const found = comboDrawings(sel, [...own, testDrawings[2].path].map((p) => ({ ...parseDrawingPath(p)!, url: p, meta: metas[`../../${p.replace(/\.stp$/, '.json')}`] ?? null })))
      expect(found.missing).toEqual([])
      expect(found.optionsMissing ?? []).toEqual([])
      const combo = await buildCombo(sel, found, { mounting: 'floor', cog: { x: 0, y: 0, z: 0 } }, load)
      return { found, combo, box: await meshBox(combo.step) }
    }
    // ELGD-TB-KF-80 M3 + GN on the M file: the tape (630 mm at stroke 500) 300 mm longer, the nipples on the slide
    const elgd = await build('ELGD-TB-KF-80', /ELGD-TB-KF-80-500-0H-(M-)?(M3-B-|GN-)?PU2/, 'EAMM-A-L48-60P', 'L48', {
      mounting: 'M',
      options: ['ELGD-TB-KF-80-500-0H-GN-PU2', 'ELGD-TB-KF-80-500-0H-M3-B-PU2'],
    })
    expect(elgd.found.axis!.path).toContain('-M-PU2')
    const tape = elgd.box.parts.filter((p) => /ELGA/.test(p.name))
    expect(tape).toHaveLength(1)
    expect(tape[0].hi[0] - tape[0].lo[0]).toBeCloseTo(930, 0)
    expect(elgd.box.parts.filter((p) => /Lubricating nipple/.test(p.name))).toHaveLength(1)
    expect(elgd.box.parts.filter((p) => /^8200750 M3$/.test(p.name))).toHaveLength(1)
    // EGC-80-BS MR: the drive drawn at the same end, so the slide stands out to the other side than ML's
    const bs = (options: string[]) => build('EGC-80-...-BS-10P-KF-GK', /EGC-80-500-BS-10P-KF-0H-M[LR]-GK/, 'EAMM-A-S48-60P-G3', 'S48', options.length ? { options } : {})
    const side = (b: Awaited<ReturnType<typeof bs>>) => {
      const y = (re: RegExp) => {
        const p = b.box.parts.find((q) => re.test(q.name))!
        return (p.lo[1] + p.hi[1]) / 2
      }
      return Math.sign(y(/BS\d[A-Z]?-{4,}/) - y(/BS65678/))
    }
    const ml = await bs([])
    const mr = await bs(['EGC-80-500-BS-10P-KF-0H-MR-GK'])
    expect(mr.found.axis!.path).toContain('-MR-GK')
    expect(side(mr)).toBe(-side(ml))
  }, 120000)

  it('draws additional slides as copies of the slide, the slide frame at the centre of the group', async () => {
    const build = async (axisId: string, path: string, kit: string, code: string, stroke: number, sides: ('left' | 'right')[], pitches = sides.map(() => 150)) => {
      const axis = axes.find((a) => a.id === axisId)!
      const sel: ComboSelection = {
        axis,
        axisModel: axisId,
        stroke,
        ...(sides.length ? { extraSlides: sides.map((side, i) => ({ side, pitch: pitches[i] })) } : {}),
        motor: motors.find((m) => m.model === 'EMMT-AS-60-S-HS')!,
        gearbox: null,
        kit: kits.find((k) => k.product === kit && k.axisCode === code)!,
      }
      const kitPath = allPaths.map((p) => p.slice(6)).find((p) => p.includes(`_${kit}.stp`))!
      const own = [path, kitPath, files[2]].map((p) => ({ ...parseDrawingPath(p)!, url: p, meta: metas[`../../${p.replace(/\.stp$/, '.json')}`] ?? null }))
      const found = comboDrawings(sel, own)
      expect(found.missing).toEqual([])
      const box = await meshBox((await buildCombo(sel, found, { mounting: 'floor', cog: { x: 0, y: 0, z: 0 } }, load)).step)
      // floor: the slides travel along x
      return { box, slides: box.parts.filter((p) => /(TB|BS)1-{4,}|high_?(0_)?s\)|\(Schli(_0)?\)/.test(p.name)).map((p) => (p.lo[0] + p.hi[0]) / 2).sort((a, b) => a - b) }
    }
    // EGC-BS-KF: an additional slide on both sides
    const egcBs = 'data/axes/Festo/Drawings/EGC/3013536_EGC-80-500-BS-10P-KF-0H-ML-GK.stp'
    const bsBoth = await build('EGC-80-...-BS-10P-KF-GK', egcBs, 'EAMM-A-S48-60P-G3', 'S48', 500, ['left', 'right'])
    expect(bsBoth.slides).toHaveLength(3)
    expect(bsBoth.slides[1] - bsBoth.slides[0]).toBeCloseTo(150, 0)
    expect(bsBoth.slides[2] - bsBoth.slides[1]).toBeCloseTo(150, 0)
    const egc = 'data/axes/Festo/Drawings/EGC/3012492_EGC-70-300-TB-KF-0H-GK.stp'
    const plain = await build('EGC-70-...-TB-KF-GK', egc, 'EAMM-A-L38-60P-G2', 'L38', 300, [])
    expect(plain.slides).toHaveLength(1)
    const both = await build('EGC-70-...-TB-KF-GK', egc, 'EAMM-A-L38-60P-G2', 'L38', 300, ['left', 'right'])
    expect(both.box.meshes).toBe(plain.box.meshes + 2)
    expect(both.slides).toHaveLength(3)
    expect(both.slides[1] - both.slides[0]).toBeCloseTo(150, 0)
    expect(both.slides[2] - both.slides[1]).toBeCloseTo(150, 0)
    expect(both.slides[1]).toBeCloseTo(0, 0)
    // a distance for each: 150 to one side, 200 to the other, the group centred on the slide frame
    const uneven = await build('EGC-70-...-TB-KF-GK', egc, 'EAMM-A-L38-60P-G2', 'L38', 350, ['left', 'right'], [150, 200])
    const gaps = [uneven.slides[1] - uneven.slides[0], uneven.slides[2] - uneven.slides[1]].sort((a, b) => a - b)
    expect(gaps[0]).toBeCloseTo(150, 0)
    expect(gaps[1]).toBeCloseTo(200, 0)
    expect(uneven.slides.reduce((a, b) => a + b, 0)).toBeCloseTo(0, 0)
    // ELGD, lengthened: one slide on either side, the pair centred on the slide frame
    const elgd = 'data/axes/Festo/Drawings/ELGD/8192344_ELGD-TB-KF-60-200-0H-PU2.stp'
    for (const side of ['left', 'right'] as const) {
      const one = await build('ELGD-TB-KF-60', elgd, 'EAMM-A-N48-60P', 'N48', 368, [side])
      expect(one.slides).toHaveLength(2)
      expect(one.slides[1] - one.slides[0]).toBeCloseTo(150, 0)
      expect(one.slides[0] + one.slides[1]).toBeCloseTo(0, 0)
    }
    // ELGT-BS (slide …---(high_0_s)): 150 mm slides 5 mm apart
    const elgt = await build('ELGT-BS-90-…20P', files[0], 'EAMM-A-T46-60P', 'T46-90', 500, ['right'], [155])
    expect(elgt.slides).toHaveLength(2)
    expect(elgt.slides[1] - elgt.slides[0]).toBeCloseTo(155, 0)
    // EGC-HD (slide …-GK---------(Schli_0)): KL beside the 200 mm slide
    const hd = await build('EGC-HD-125-…-TB-GK', 'data/axes/Festo/Drawings/EGC/556823_EGC-HD-125-500-TB-0H-GK.stp', 'EAMM-A-M43-60G', 'M43', 700, ['left'], [201])
    expect(hd.slides).toHaveLength(2)
    expect(hd.slides[1] - hd.slides[0]).toBeCloseTo(201, 0)
  }, 60000)

  it('adds a standard slide beside a long one (ELGD …-L), as PARTdataManager configures ELGD-TB-KF-60-500-0H-L-ZL', async () => {
    const axis = axes.find((a) => a.id === 'ELGD-TB-KF-60-…-L')!
    const standard = axes.find((a) => a.id === 'ELGD-TB-KF-60')!
    const kitPath = allPaths.map((p) => p.slice(6)).find((p) => p.includes('_EAMM-A-N48-60P.stp'))!
    const paths = ['data/axes/Festo/Drawings/ELGD/8176884_ELGD-TB-KF-60-500-0H-L-PU2.stp', 'data/axes/Festo/Drawings/ELGD/8192346_ELGD-TB-KF-60-500-0H-PU2.stp', kitPath, files[2]]
    const own = paths.map((p) => ({ ...parseDrawingPath(p)!, url: p, meta: metas[`../../${p.replace(/\.stp$/, '.json')}`] ?? null }))
    const sel: ComboSelection = {
      axis,
      axisModel: 'ELGD-TB-KF-60-500-0H-L-ZL-PU2',
      stroke: 500,
      // centres: half of both slides (159, 118) and the 50 mm minimum between them
      extraSlides: [{ side: 'left', pitch: 188.5 }],
      slideAxis: standard,
      motor: motors.find((m) => m.model === 'EMMT-AS-60-S-HS')!,
      gearbox: null,
      kit: kits.find((k) => k.product === 'EAMM-A-N48-60P' && k.axisCode === 'N48')!,
    }
    const found = comboDrawings(sel, own)
    expect(found.extraSlide?.model).toContain('ELGD-TB-KF-60-500')
    const box = await meshBox((await buildCombo(sel, found, { mounting: 'floor', cog: { x: 0, y: 0, z: 0 } }, load)).step)
    const slides = box.parts.filter((p) => /high_?s\)/.test(p.name)).map((p) => [p.lo[0], p.hi[0]]).sort((a, b) => a[0] - b[0])
    const axisParts = box.parts.filter((p) => p.name.includes('8176884'))
    const end = Math.min(...axisParts.map((p) => p.lo[0]))
    // the drive head at -x: ZL (118 mm, standard) 66.5 mm from the end, then 50 mm to the long slide (159 mm)
    expect(slides.map(([lo, hi]) => Math.round(hi - lo))).toEqual([118, 159])
    expect(slides[0][0] - end).toBeCloseTo(66.5, 0)
    expect(slides[1][0] - slides[0][1]).toBeCloseTo(50, 0)
  }, 60000)

  it('places the ELGD-BS additional slide as PARTdataManager configures ELGD-BS-KF-60-500-0H-10P-ZR', async () => {
    const axis = axes.find((a) => a.id === 'ELGD-BS-KF-60-…10P')!
    const kit = kits.find((k) => k.axisCode === axis.interfaceCode && !k.special && allPaths.some((p) => p.includes(`_${k.product}.stp`)))!
    const kitPath = allPaths.map((p) => p.slice(6)).find((p) => p.includes(`_${kit.product}.stp`))!
    const paths = ['data/axes/Festo/Drawings/ELGD/8192264_ELGD-BS-KF-60-500-0H-10P.stp', kitPath, files[2]]
    const own = paths.map((p) => ({ ...parseDrawingPath(p)!, url: p, meta: metas[`../../${p.replace(/\.stp$/, '.json')}`] ?? null }))
    const sel: ComboSelection = {
      axis,
      axisModel: 'ELGD-BS-KF-60-500-0H-10P-ZR',
      stroke: 500,
      // centres: 118 mm slides, 50 mm between them
      extraSlides: [{ side: 'right', pitch: 168 }],
      motor: motors.find((m) => m.model === 'EMMT-AS-60-S-HS')!,
      gearbox: null,
      kit,
    }
    const box = await meshBox((await buildCombo(sel, comboDrawings(sel, own), { mounting: 'floor', cog: { x: 0, y: 0, z: 0 } }, load)).step)
    const end = Math.min(...box.parts.filter((p) => p.name.includes('8176874')).map((p) => p.lo[0]))
    const slides = box.parts.filter((p) => /high_?s\)/.test(p.name)).map((p) => [p.lo[0] - end, p.hi[0] - end].map(Math.round)).sort((a, b) => a[0] - b[0])
    // PARTdataManager's file: both slides from the drive end (-x), axis 680 mm long
    expect(slides).toEqual([[45, 163], [213, 331]])
  }, 60000)

  it('puts the switch lug on the slide side, the limit switches 2 mm before the ends and the home switch beside the - limit', async () => {
    const axis = axes.find((a) => a.id === 'ELGD-TB-KF-60')!
    const sensing = sensingFor(axis, sensors, { sensorOutput: 'PNP', limitContact: 'NC', homeContact: 'NO' })!
    expect(sensing.lug!.model).toBe('EAPM-E24-60-SLS')
    expect(sensing.switches.map((s) => `${s.role} ${s.part.model}`)).toEqual([
      'limitMinus SIES-8M-PO-24V-K-7.5-OE',
      'limitPlus SIES-8M-PO-24V-K-7.5-OE',
      'home SIES-8M-PS-24V-K-7.5-OE',
    ])
    expect(sensingFor(axis, sensors, { sensorOutput: 'NPN', limitContact: 'NO', homeContact: null })!.switches.map((s) => s.part.model)).toEqual([
      'SIES-8M-NS-24V-K-7.5-OE',
      'SIES-8M-NS-24V-K-7.5-OE',
    ])
    const sel: ComboSelection = {
      axis,
      axisModel: 'ELGD-TB-KF-60-300',
      stroke: 300,
      motor: motors.find((m) => m.model === 'EMMT-AS-60-S-HS')!,
      gearbox: null,
      kit: kits.find((k) => k.product === 'EAMM-A-N48-60P' && k.axisCode === 'N48')!,
      sensing,
    }
    const kitPath = allPaths.map((p) => p.slice(6)).find((p) => p.includes('_EAMM-A-N48-60P.stp'))!
    const sensorPaths = allPaths.map((p) => p.slice(6)).filter((p) => p.startsWith('data/sensors/'))
    const own = ['data/axes/Festo/Drawings/ELGD/8192344_ELGD-TB-KF-60-200-0H-PU2.stp', kitPath, files[2], ...sensorPaths].map((p) => ({
      ...parseDrawingPath(p)!,
      url: p,
      meta: metas[`../../${p.replace(/\.stp$/, '.json')}`] ?? null,
    }))
    const found = comboDrawings(sel, own)
    // the N/C switches take the N/O model's drawing (same outline)
    expect(found.sensors?.switches.map((d) => d.partNumber)).toEqual(['551386', '551386', '551386'])
    const combo = await buildCombo(sel, found, { mounting: 'floor', cog: { x: 0, y: 0, z: 0 } }, load)
    expect(combo.parts.filter((p) => p.role === 'sensor').map((p) => p.name)).toEqual([
      'EAPM-E24-60-SLS',
      'SIES-8M-PO-24V-K-7.5-OE (-LIMIT)',
      'SIES-8M-PO-24V-K-7.5-OE (+LIMIT)',
      'SIES-8M-PS-24V-K-7.5-OE (HOME)',
    ])
    const { parts } = await meshBox(combo.step)
    // the file's alternative fixing (M3x20 through a spacer) left out, its M3x8 screws in the lug's holes
    expect(parts.some((p) => /M3x20|5,7X3,4/.test(p.name))).toBe(false)
    const screws = parts.filter((p) => /M3x8/.test(p.name))
    expect(screws).toHaveLength(2)
    const lug = parts.find((p) => /8196827 EAPM-E24-60-SLS/.test(p.name))!
    // floor: travel +x, slide surface at z = 0; ELGD-TB-60: side faces 30 mm from the centre, threads 11 mm down
    const side = Math.sign(lug.hi[1])
    const inner = side > 0 ? lug.lo[1] : -lug.hi[1]
    expect(inner).toBeCloseTo(30, 0)
    expect((lug.lo[0] + lug.hi[0]) / 2).toBeCloseTo(0, 0)
    expect(lug.hi[0] - lug.lo[0]).toBeCloseTo(42, 0)
    expect(lug.hi[2]).toBeCloseTo(-11 + 4, 0)
    for (const s of screws) expect((s.lo[2] + s.hi[2]) / 2).toBeCloseTo(-11, 0)
    // the switches in the slot 32 mm down on the lug's side, flush with the face; switching point 6.7 mm behind the
    // sensing end, the lug reaching 21 mm either side of the slide centre:
    // - limit: switching point at 2 - 21, so the lug's edge reaches it with the slide centre 2 mm from the start, the
    //   sensing end beyond it towards the middle, body and cable towards the start end; + limit at 300 - 2, its
    //   sensing end towards the end; home sensing end to sensing end with the - limit, its cable towards the middle
    for (const s of parts.filter((p) => /SIES-8M/.test(p.name))) {
      expect((s.lo[2] + s.hi[2]) / 2).toBeCloseTo(-32, 0)
      expect(side > 0 ? s.hi[1] : -s.lo[1]).toBeCloseTo(30, 0)
      // the 130 mm cable stub cut to 10 mm
      expect(s.hi[0] - s.lo[0]).toBeCloseTo(31.8 + 10, 1)
    }
    const [minus, home, plus] = switchEnds(combo, [0, 4.6, 0])
    expect(minus).toBeCloseTo(2 - 21 + 6.7, 1)
    expect(home).toBeCloseTo(minus, 1)
    // the - limit's cable end beside the slide at its start position, short of the head and kit
    expect(Math.min(...parts.filter((p) => /SIES-8M/.test(p.name)).map((p) => p.lo[0]))).toBeGreaterThan(Math.min(...parts.filter((p) => /\(high_s\)|\(high_0_s\)|TB1-/.test(p.name)).map((p) => p.lo[0])))
    expect(plus).toBeCloseTo(300 - 2 + 21 - 6.7, 1)
    // 센서 취부 방향: on the profile's other side, lug and switches turned (not mirrored), where they were along the travel
    const choice = sensorSides(found.axis!.meta as AxisMeta)!
    expect(choice.options).toEqual(['left', 'right'])
    const other = await buildCombo(sel, found, { mounting: 'floor', cog: { x: 0, y: 0, z: 0 } }, load, {
      ...defaultComboOptions,
      sensorSide: choice.filed === 'left' ? 'right' : 'left',
    })
    const turned = (await meshBox(other.step)).parts
    const lug2 = turned.find((p) => /8196827 EAPM-E24-60-SLS/.test(p.name))!
    expect(side > 0 ? -lug2.hi[1] : lug2.lo[1]).toBeCloseTo(30, 0)
    expect(lug2.hi[2]).toBeCloseTo(-11 + 4, 0)
    for (const s of turned.filter((p) => /SIES-8M/.test(p.name))) {
      expect((s.lo[2] + s.hi[2]) / 2).toBeCloseTo(-32, 0)
      expect(side > 0 ? -s.lo[1] : s.hi[1]).toBeCloseTo(30, 0)
    }
    expect(switchEnds(other, [0, 4.6, 0]).map((x) => Math.round(x * 10))).toEqual([minus, home, plus].map((x) => Math.round(x * 10)))
  }, 60000)

  it('senses an ELGD-BS with the lug where its slide has the threads, off the slide centre, the switches following it', async () => {
    const axis = axes.find((a) => a.id === 'ELGD-BS-KF-60-…5P')!
    const sensing = sensingFor(axis, sensors, { sensorOutput: 'PNP', limitContact: 'NC', homeContact: null })!
    const sel: ComboSelection = {
      axis,
      axisModel: 'ELGD-BS-KF-60-300-5P',
      stroke: 300,
      motor: motors.find((m) => m.model === 'EMMT-AS-60-S-HS')!,
      gearbox: null,
      kit: kits.find((k) => k.product === 'EAMM-A-T42-60P' && k.motorCode === '60P')!,
      sensing,
    }
    const kitPath = allPaths.map((p) => p.slice(6)).find((p) => p.includes('_EAMM-A-T42-60P.stp'))!
    const sensorPaths = allPaths.map((p) => p.slice(6)).filter((p) => p.startsWith('data/sensors/'))
    const own = ['data/axes/Festo/Drawings/ELGD/8192255_ELGD-BS-KF-60-300-0H-5P.stp', kitPath, files[2], ...sensorPaths].map((p) => ({
      ...parseDrawingPath(p)!,
      url: p,
      meta: metas[`../../${p.replace(/\.stp$/, '.json')}`] ?? null,
    }))
    const found = comboDrawings(sel, own)
    expect(found.sensors).not.toBeNull()
    const combo = await buildCombo(sel, found, { mounting: 'floor', cog: { x: 0, y: 0, z: 0 } }, load)
    const { parts } = await meshBox(combo.step)
    const lug = parts.find((p) => /8196827 EAPM-E24-60-SLS/.test(p.name))!
    // ELGD-BS-60: the threads' middle 4.1 mm from the slide centre away from the drive (floor: drive at -x, travel +x)
    const shift = (lug.lo[0] + lug.hi[0]) / 2
    expect(Math.abs(shift)).toBeCloseTo(4.1, 0)
    const [minus, plus] = parts.filter((p) => /SIES-8M/.test(p.name)).sort((a, b) => a.lo[0] - b.lo[0])
    // the - limit's sensing end towards the middle, its body (31.8) and cable stub (10) towards the start end
    expect(minus.lo[0]).toBeCloseTo(shift + 2 - 21 + 6.7 - 31.8 - 10, 1)
    expect(plus.hi[0]).toBeCloseTo(shift + 300 - 2 + 21 - 6.7 + 31.8 + 10, 1)
  }, 60000)

  it("draws Festo Korea's ELGT central lubrication on the slide", async () => {
    const build = async (model: string, axisFile: string, kit: string, kitFile: string, options: string[]) => {
      const sel: ComboSelection = { ...selection(500), axis: axes.find((a) => a.model === model)!, axisModel: model, kit: kits.find((k) => k.product === kit)!, options }
      const own = [axisFile, kitFile, files[2], ...allPaths.map((p) => p.slice(6)).filter((p) => options.some((o) => p.endsWith(`_${o}.stp`)))]
      const found = comboDrawings(sel, own.map((p) => ({ ...parseDrawingPath(p)!, url: p, meta: metas[`../../${p.replace(/\.stp$/, '.json')}`] ?? null })))
      expect(found.optionsMissing ?? []).toEqual([])
      const combo = await buildCombo(sel, found, { mounting: 'floor', cog: { x: 0, y: 0, z: 0 } }, load)
      return (await meshBox(combo.step)).parts
    }
    // ELGT-BS-90: the end plates at both slide ends (150 mm long, centre at x = 0), below the slide surface
    const bs = await build('ELGT-BS-90-…10P', 'data/axes/Festo/Drawings/ELGT/8124409_ELGT-BS-90-500-10P.stp', 'EAMM-A-T46-60P', files[1], ['ELGT-BS-90-LV'])
    const plates = bs.filter((p) => /^E07749444/.test(p.name))
    expect(plates).toHaveLength(2)
    expect(Math.min(...plates.map((p) => p.lo[0]))).toBeCloseTo(-85, 0)
    expect(Math.max(...plates.map((p) => p.hi[0]))).toBeCloseTo(85, 0)
    for (const p of plates) expect(p.hi[2]).toBeLessThan(0)
    expect(bs.filter((p) => /^00130831_DUMMY/.test(p.name))).toHaveLength(4)
    // ELGT-TB-120: its kit's lubrication nipple drawn
    const tb = await build('ELGT-TB-120', 'data/axes/Festo/Drawings/ELGT/TB/8208963_ELGT-TB-120-500-CS.stp', 'EAMM-A-N48-60P', 'data/kits/Festo/Drawings/EAMM-A/8197468_EAMM-A-N48-60P.stp', ['ELGT-TB-120-LV'])
    expect(tb.some((p) => /^E07795368/.test(p.name))).toBe(true)
  }, 120000)

  it('draws an ELGT-BS shaft + key (-DK) with a disk coupling kit and without the axis jaw hub', async () => {
    const kitFile = 'data/kits/Festo/Drawings/SA/GT120A060M1B-1000.stp'
    const sel: ComboSelection = { ...selection(500), kit: kits.find((k) => k.product === 'GT120A060M1B-1000')!, keyShaft: true }
    const own = [files[0], kitFile, files[2]].map((p) => ({ ...parseDrawingPath(p)!, url: p, meta: metas[`../../${p.replace(/\.stp$/, '.json')}`] ?? null }))
    const found = comboDrawings(sel, own)
    const names = async (keyShaft: boolean) =>
      (await meshBox((await buildCombo({ ...sel, keyShaft }, found, { mounting: 'floor', cog: { x: 0, y: 0, z: 0 } }, load)).step)).parts.map((p) => p.name)
    expect((await names(false)).some((n) => n.includes('EAMC-30-GB16'))).toBe(true)
    const keyed = await names(true)
    expect(keyed.some((n) => n.includes('EAMC-30-GB16'))).toBe(false)
    expect(keyed.some((n) => n.includes('SDWC-42C'))).toBe(true)
  }, 120000)

  it('senses an ELGT-BS with the EAPM-L9 lug on the slide side and the switches in the profile slot [1]', async () => {
    const sensing = sensingFor(selection(500).axis, sensors, { sensorOutput: 'PNP', limitContact: 'NC', homeContact: 'NO' })!
    expect(sensing.lug?.partNumber).toBe('8119853')
    const sel = { ...selection(500), sensing }
    const sensorPaths = allPaths.map((p) => p.slice(6)).filter((p) => p.startsWith('data/sensors/'))
    const own = [...files.slice(0, 3), ...sensorPaths].map((p) => ({ ...parseDrawingPath(p)!, url: p, meta: metas[`../../${p.replace(/\.stp$/, '.json')}`] ?? null }))
    const found = comboDrawings(sel, own)
    expect(found.sensors?.lug?.partNumber).toBe('8119853')
    const combo = await buildCombo(sel, found, { mounting: 'floor', cog: { x: 0, y: 0, z: 0 } }, load)
    const { parts } = await meshBox(combo.step)
    // floor: travel +x, slide surface at z = 0; ELGT-BS-90: the lug's plate on the slide side 50 mm out, its two M3x6
    // 10 mm down, its tongue joggled 4 mm in towards the profile side (45 mm out), 1 mm off it
    const lug = parts.find((p) => /EAPM-L9-90-SLS---\(high_p1\)/.test(p.name))!
    const side = Math.sign(lug.hi[1])
    const [inner, outer] = side > 0 ? [lug.lo[1], lug.hi[1]] : [-lug.hi[1], -lug.lo[1]]
    expect(inner).toBeCloseTo(46, 1)
    expect(outer).toBeCloseTo(52, 1)
    expect((lug.lo[0] + lug.hi[0]) / 2).toBeCloseTo(0, 0)
    for (const s of parts.filter((p) => /M3x6/.test(p.name))) expect((s.lo[2] + s.hi[2]) / 2).toBeCloseTo(-10, 0)
    // the switches flush with the profile side in the slot 46.5 mm down; the tongue 7.5 mm either side of the slide
    // centre, switching point 6.7 mm behind the sensing end
    for (const s of parts.filter((p) => /SIES-8M/.test(p.name))) {
      expect(side > 0 ? s.hi[1] : -s.lo[1]).toBeCloseTo(45, 0)
      expect((s.lo[2] + s.hi[2]) / 2).toBeCloseTo(-46.5, 0)
    }
    const [minus, home, plus] = switchEnds(combo, [0, 4.6, 0])
    expect(minus).toBeCloseTo(2 - 7.5 + 6.7, 1)
    expect(home).toBeCloseTo(minus, 1)
    // the - limit's cable end beside the slide at its start position, short of the head and kit
    expect(Math.min(...parts.filter((p) => /SIES-8M/.test(p.name)).map((p) => p.lo[0]))).toBeGreaterThan(Math.min(...parts.filter((p) => /\(high_s\)|\(high_0_s\)|TB1-/.test(p.name)).map((p) => p.lo[0])))
    expect(plus).toBeCloseTo(500 - 2 + 7.5 - 6.7, 1)
  }, 60000)

  it('senses an ELGT-TB-…-CS like an ELGT-BS of the size (the same slide and profile): EAPM-L9 lug, switches in slot [1]', async () => {
    const axis = axes.find((a) => a.model === 'ELGT-TB-120')!
    const sensing = sensingFor(axis, sensors, { sensorOutput: 'PNP', limitContact: 'NC', homeContact: 'NO' })!
    expect(sensing.lug?.partNumber).toBe('8119854')
    expect(sensingFor(axes.find((a) => a.model === 'ELGT-TB-160')!, sensors, { sensorOutput: 'PNP', limitContact: 'NC', homeContact: null, sensorMaker: 'Omron' })?.bracket?.model).toBe('EAPM-L9-SHE')
    const sel: ComboSelection = {
      axis,
      axisModel: 'ELGT-TB-120-300-CS',
      stroke: 300,
      motor: motors.find((m) => m.model === 'EMMT-AS-60-S-HS')!,
      gearbox: null,
      kit: kits.find((k) => k.product === 'EAMM-A-N48-60P')!,
      sensing,
    }
    const sensorPaths = allPaths.map((p) => p.slice(6)).filter((p) => p.startsWith('data/sensors/'))
    const own = ['data/axes/Festo/Drawings/ELGT/TB/8195618_ELGT-TB-120-300-CS.stp', 'data/kits/Festo/Drawings/EAMM-A/8197468_EAMM-A-N48-60P.stp', files[2], ...sensorPaths].map(
      (p) => ({ ...parseDrawingPath(p)!, url: p, meta: metas[`../../${p.replace(/\.stp$/, '.json')}`] ?? null }),
    )
    const found = comboDrawings(sel, own)
    expect(found.sensors?.lug?.partNumber).toBe('8119854')
    const combo = await buildCombo(sel, found, { mounting: 'floor', cog: { x: 0, y: 0, z: 0 } }, load)
    const { parts } = await meshBox(combo.step)
    // floor: travel +x, slide surface at z = 0; as on ELGT-BS-120: the lug's two M3x6 18 mm down on the slide side
    // (66 mm out), the switches flush with the profile side (65 mm out) in slot [1] 33.5 mm down
    for (const s of parts.filter((p) => /M3x6/.test(p.name))) expect((s.lo[2] + s.hi[2]) / 2).toBeCloseTo(-18, 0)
    const switches = parts.filter((p) => /SIES-8M/.test(p.name))
    expect(switches).toHaveLength(3)
    for (const s of switches) {
      expect(Math.max(s.hi[1], -s.lo[1])).toBeCloseTo(65, 0)
      expect((s.lo[2] + s.hi[2]) / 2).toBeCloseTo(-33.5, 0)
      // beside the slide (135 mm long) at either end of the travel, clear of the heads
      expect(s.lo[0]).toBeGreaterThan(-67.5)
      expect(s.hi[0]).toBeLessThan(300 + 67.5)
    }
    const [minus, home, plus] = switchEnds(combo, [0, 4.6, 0])
    expect(minus).toBeCloseTo(2 - 7.5 + 6.7, 1)
    expect(home).toBeCloseTo(minus, 1)
    expect(plus).toBeCloseTo(300 - 2 + 7.5 - 6.7, 1)
  }, 120000)

  it('mounts Omron EE-SX674 sensors on their brackets, the lug passing through their slots (ELGD, ELGT-BS)', async () => {
    // floor: travel +x, slide surface at z = 0. The sensors upright on their brackets (one each), the lug's tongue
    // reaching into their 5 mm slots (9 mm deep) between the arms; the optical axis (7 mm along the sensor from its
    // holes, 10.5 from its back) where the lug's edge is with the slide 2 mm from either end of the travel, `point` mm
    // in from its bracket's end; the limits on their brackets' inner hole pairs, connectors towards the axis ends, the
    // home sensor back to back with the - limit on the next bracket, its connector towards + (`inwards`, ELGD-60: the
    // limits the other way round, their brackets reaching inwards, home on the next bracket in, connector towards +);
    // each sensor's two M3 screws (ELGT-BS: the SHE's, else drawn with the sensor) at its hole pair, 3.5 mm from its back
    const checkOmron = async (step: string, lugName: RegExp, travel: number, edge: number, point: number, bracket: number, inwards: boolean) => {
      const { parts } = await meshBox(step)
      const lug = parts.find((p) => lugName.test(p.name))!
      const [minus, home, plus] = parts.filter((p) => /EE.SX674P/.test(p.name)).sort((a, b) => a.lo[0] - b.lo[0])
      // one bracket (its meshes) per sensor
      expect(new Set(parts.filter((p) => /^(8196830 EAPM-E24-60-SHO|8119256 EAPM-L9-SHE)---/.test(p.name)).map((p) => Math.round(p.lo[0]))).size).toBe(3)
      for (const s of [minus, home, plus]) {
        expect(s.hi[2] - s.lo[2]).toBeCloseTo(15.5, 1)
        expect(lug.lo[2]).toBeLessThan(s.hi[2] - 5)
        expect(lug.lo[2]).toBeGreaterThan(s.hi[2] - 9)
        const middle = (s.lo[1] + s.hi[1]) / 2
        // the tongue's outer face within the slot
        const outer = Math.abs(lug.lo[1]) > Math.abs(lug.hi[1]) ? lug.lo[1] : lug.hi[1]
        expect(Math.abs(outer - middle)).toBeLessThan(2.5)
      }
      // each sensor's back (+1: its high end), its optical axis 10.5 mm in from it
      const backs: [typeof minus, 1 | -1, number][] = [
        [minus, inwards ? -1 : 1, 2 - edge],
        [home, -1, 2 - edge + (inwards ? bracket : 2 * point)],
        [plus, inwards ? 1 : -1, travel - 2 + edge],
      ]
      const screws = parts.filter((p) => /ISO-4762 M3x6/.test(p.name) && p.hi[2] < minus.hi[2])
      expect(screws).toHaveLength(6)
      for (const [s, side, beam] of backs) {
        const back = side > 0 ? s.hi[0] : s.lo[0]
        expect(back - side * 10.5).toBeCloseTo(beam, 1)
        expect(screws.filter((c) => Math.abs((c.lo[0] + c.hi[0]) / 2 - (back - side * 3.5)) < 1)).toHaveLength(2)
      }
    }
    const sensorPaths = allPaths.map((p) => p.slice(6)).filter((p) => p.startsWith('data/sensors/'))
    const drawingsOf = (paths: string[]) =>
      [...paths, ...sensorPaths].map((p) => ({ ...parseDrawingPath(p)!, url: p, meta: metas[`../../${p.replace(/\.stp$/, '.json')}`] ?? null }))
    const omron = { sensorMaker: 'Omron' as const, sensorOutput: 'PNP' as const, limitContact: 'NC' as const, homeContact: 'NO' as const }
    // ELGD-TB-60: the SLS lug on its spacers, the EAPM-E24-60-SHO brackets in the upper sensor slot
    const elgd = axes.find((a) => a.id === 'ELGD-TB-KF-60')!
    const sensing = sensingFor(elgd, sensors, omron)!
    expect([sensing.lug?.partNumber, sensing.bracket?.partNumber, ...sensing.switches.map((s) => s.part.model)]).toEqual([
      '8197117',
      '8197121',
      'EE-SX674P',
      'EE-SX674P',
      'EE-SX674P',
    ])
    const sel: ComboSelection = {
      axis: elgd,
      axisModel: 'ELGD-TB-KF-60-300',
      stroke: 300,
      motor: motors.find((m) => m.model === 'EMMT-AS-60-S-HS')!,
      gearbox: null,
      kit: kits.find((k) => k.product === 'EAMM-A-N48-60P' && k.axisCode === 'N48')!,
      sensing,
    }
    const kitPath = allPaths.map((p) => p.slice(6)).find((p) => p.includes('_EAMM-A-N48-60P.stp'))!
    const found = comboDrawings(sel, drawingsOf(['data/axes/Festo/Drawings/ELGD/8192344_ELGD-TB-KF-60-200-0H-PU2.stp', kitPath, files[2]]))
    expect(found.sensors?.bracket?.partNumber).toBe('8197121')
    const combo = await buildCombo(sel, found, { mounting: 'floor', cog: { x: 0, y: 0, z: 0 } }, load)
    await checkOmron(combo.step, /EAPM-E24-60-SLS---/, 300, 21, 25.5, 77, true)
    const elgt = { ...selection(500), sensing: sensingFor(selection(500).axis, sensors, omron)! }
    expect([elgt.sensing.lug?.partNumber, elgt.sensing.bracket?.partNumber]).toEqual(['8120123', '8119255'])
    const combo2 = await buildCombo(elgt, comboDrawings(elgt, drawingsOf(files.slice(0, 3))), { mounting: 'floor', cog: { x: 0, y: 0, z: 0 } }, load)
    await checkOmron(combo2.step, /EAPM-L9-90-SLE---/, 500, 7.5, 12.5, 55, false)
    // the other side: brackets upright, the same placement along the travel
    const filed = sensorSides(comboDrawings(elgt, drawingsOf(files.slice(0, 3))).axis!.meta as AxisMeta)!.filed
    const combo3 = await buildCombo(elgt, comboDrawings(elgt, drawingsOf(files.slice(0, 3))), { mounting: 'floor', cog: { x: 0, y: 0, z: 0 } }, load, {
      ...defaultComboOptions,
      sensorSide: filed === 'left' ? 'right' : 'left',
    })
    await checkOmron(combo3.step, /EAPM-L9-90-SLE---/, 500, 7.5, 12.5, 55, false)
    const lugY = async (step: string) => {
      const lug = (await meshBox(step)).parts.find((p) => /EAPM-L9-90-SLE---/.test(p.name))!
      return Math.sign(lug.lo[1] + lug.hi[1])
    }
    expect(await lugY(combo3.step)).toBe(-(await lugY(combo2.step)))
  }, 60000)

  it('senses an EGC with the SF-EGC-1 lug on the slide side and the switches in the tilted corner slot', async () => {
    const axis = axes.find((a) => a.id === 'EGC-80-...-TB-KF-GK')!
    const sensing = sensingFor(axis, sensors, { sensorOutput: 'PNP', limitContact: 'NC', homeContact: 'NO' })!
    expect(sensing.lug?.partNumber).toBe('558048')
    expect(sensing.switches.map((s) => s.part.partNumber)).toEqual(['551391', '551391', '551386'])
    const sel: ComboSelection = {
      axis,
      axisModel: 'EGC-80-500-TB-KF-0H-GK',
      stroke: 500,
      motor: motors.find((m) => m.model === 'EMMT-AS-60-S-HS')!,
      gearbox: null,
      kit: kits.find((k) => k.product === 'EAMM-A-L48-60G')!,
      sensing,
    }
    const sensorPaths = allPaths.map((p) => p.slice(6)).filter((p) => p.startsWith('data/sensors/'))
    const own = ['data/axes/Festo/Drawings/EGC/3013354_EGC-80-500-TB-KF-0H-GK.stp', 'data/kits/Festo/Drawings/EAMM-A/557983_EAMM-A-L48-60G.stp', files[2], ...sensorPaths].map(
      (p) => ({ ...parseDrawingPath(p)!, url: p, meta: metas[`../../${p.replace(/\.stp$/, '.json')}`] ?? null }),
    )
    const found = comboDrawings(sel, own)
    expect(found.sensors?.lug?.partNumber).toBe('558048')
    const combo = await buildCombo(sel, found, { mounting: 'floor', cog: { x: 0, y: 0, z: 0 } }, load)
    const { parts } = await meshBox(combo.step)
    // floor: travel +x, slide surface at z = 0; the lug (90 mm, its flag 70) on the slide's side face 31.6 mm out, its
    // two M4 screws 16 mm down, the flag tilted out over the profile's corner
    const lug = parts.find((p) => /558048 SF-EGC-1-80_\(p\)/.test(p.name))!
    const side = Math.sign(lug.hi[1])
    const [inner, outer] = side > 0 ? [lug.lo[1], lug.hi[1]] : [-lug.hi[1], -lug.lo[1]]
    expect(inner).toBeCloseTo(31.6, 1)
    expect(outer).toBeCloseTo(31.6 + 10.79, 1)
    expect((lug.lo[0] + lug.hi[0]) / 2).toBeCloseTo(0, 0)
    expect(lug.hi[0] - lug.lo[0]).toBeCloseTo(90, 0)
    for (const s of parts.filter((p) => /M4x8/.test(p.name))) expect((s.lo[2] + s.hi[2]) / 2).toBeCloseTo(-16, 0)
    // the switches in the corner slot under the flag (opening centre 34.05 mm out, 28.2 mm down), on the lug's side;
    // the flag reaching 35 mm either side of the slide centre, switching point 6.7 mm behind the sensing end
    for (const s of parts.filter((p) => /SIES-8M/.test(p.name))) {
      const y = side * ((s.lo[1] + s.hi[1]) / 2)
      expect(y).toBeGreaterThan(26)
      expect(y).toBeLessThan(36)
      expect(s.hi[2]).toBeLessThan(-22)
      expect(s.lo[2]).toBeGreaterThan(-36)
    }
    const [minus, home, plus] = switchEnds(combo, [0, 4.6, 0])
    expect(minus).toBeCloseTo(2 - 35 + 6.7, 1)
    expect(home).toBeCloseTo(minus, 1)
    // the - limit's cable end (2 - 35 + 6.7 - 31.8 - 10) short of the profile end (-78), clear of the head and kit
    expect(Math.min(...parts.filter((p) => /SIES-8M/.test(p.name)).map((p) => p.lo[0]))).toBeCloseTo(-68.1, 1)
    expect(plus).toBeCloseTo(500 - 2 + 35 - 6.7, 1)
    // EGC-BS: its file has the slide at the end of the travel (past the profile's middle along `travel`), so the
    // travel starts a stroke back from it: the switches on the profile, not beyond its end (floor: travel +x)
    const bs: ComboSelection = {
      ...sel,
      axis: axes.find((a) => a.id === 'EGC-80-...-BS-10P-KF-GK')!,
      axisModel: 'EGC-80-500-BS-10P-KF-0H-ML-GK',
      motor: motors.find((m) => m.model === 'EMMT-AS-80-S-HS')!,
      kit: kits.find((k) => k.product === 'EAMM-A-S48-80P')!,
    }
    const bsFound = comboDrawings(
      bs,
      [
        'data/axes/Festo/Drawings/EGC/3013536_EGC-80-500-BS-10P-KF-0H-ML-GK.stp',
        'data/kits/Festo/Drawings/EAMM-A/8197480_EAMM-A-S48-80P.stp',
        'data/motors/Festo/Drawings/EMMT-AS/5255429_EMMT-AS-80-S-HS-RS.stp',
        ...sensorPaths,
      ].map((p) => ({ ...parseDrawingPath(p)!, url: p, meta: metas[`../../${p.replace(/\.stp$/, '.json')}`] ?? null })),
    )
    expect(bsFound.missing).toEqual([])
    const bsCombo = await buildCombo(bs, bsFound, { mounting: 'floor', cog: { x: 0, y: 0, z: 0 } }, load)
    const ends = switchEnds(bsCombo, [0, 4.6, 0])
    const bsParts = (await meshBox(bsCombo.step)).parts
    const profile = bsParts.find((p) => /EGC-80-BS65678GK0/.test(p.name))!
    // the slide drawn at one end: the switches 2 mm inside the travel either end (sensing ends towards the middle), all on the profile
    expect(Math.abs(ends[2] - ends[0])).toBeCloseTo(500 - 4 + 2 * (35 - 6.7), 1)
    for (const s of bsParts.filter((p) => /SIES-8M/.test(p.name))) {
      expect(s.lo[0]).toBeGreaterThan(profile.lo[0])
      expect(s.hi[0]).toBeLessThan(profile.hi[0])
    }
    // the stroke dimension from the slide towards the profile's middle
    const stroke = bsCombo.stroke!
    expect(Math.abs(stroke.to[0] - stroke.from[0])).toBeCloseTo(500, 1)
    expect(Math.min(stroke.from[0], stroke.to[0])).toBeGreaterThan(profile.lo[0])
    expect(Math.max(stroke.from[0], stroke.to[0])).toBeLessThan(profile.hi[0])
  }, 60000)

  it('senses an EGC-HD with the SF-EGC-HD-1 lug on the slide side and the switches in the tilted corner slot', async () => {
    const axis = axes.find((a) => a.id === 'EGC-HD-125-…-TB-GK')!
    const sensing = sensingFor(axis, sensors, { sensorOutput: 'PNP', limitContact: 'NC', homeContact: 'NO' })!
    expect(sensing.lug?.partNumber).toBe('570027')
    expect(sensingFor(axes.find((a) => a.id === 'EGC-HD-220-…-BS-25P-GK')!, sensors, { sensorOutput: 'PNP', limitContact: 'NC', homeContact: null })?.lug?.partNumber).toBe('1645866')
    const sel: ComboSelection = {
      axis,
      axisModel: 'EGC-HD-125-500-TB-0H-GK',
      stroke: 500,
      motor: motors.find((m) => m.model === 'EMMT-AS-60-S-HS')!,
      gearbox: null,
      kit: kits.find((k) => k.product === 'EAMM-A-M43-60G')!,
      sensing,
    }
    const sensorPaths = allPaths.map((p) => p.slice(6)).filter((p) => p.startsWith('data/sensors/'))
    const own = ['data/axes/Festo/Drawings/EGC/556823_EGC-HD-125-500-TB-0H-GK.stp', 'data/kits/Festo/Drawings/EAMM-A/1190076_EAMM-A-M43-60G.stp', files[2], ...sensorPaths].map(
      (p) => ({ ...parseDrawingPath(p)!, url: p, meta: metas[`../../${p.replace(/\.stp$/, '.json')}`] ?? null }),
    )
    const found = comboDrawings(sel, own)
    expect(found.sensors?.lug?.partNumber).toBe('570027')
    const combo = await buildCombo(sel, found, { mounting: 'floor', cog: { x: 0, y: 0, z: 0 } }, load)
    const { parts } = await meshBox(combo.step)
    // floor: travel +x, slide surface at z = 0; the lug (150 mm, its flag as long) on the slide's side face 60 mm out,
    // its two M4 screws 12 mm down, the flag bent in over the profile's corner slot
    const lug = parts.find((p) => /570027 SF-EGC-HD-1-125_\(p\)/.test(p.name))!
    const side = Math.sign(lug.hi[1])
    expect(side > 0 ? lug.hi[1] : -lug.lo[1]).toBeCloseTo(62, 1)
    expect((lug.lo[0] + lug.hi[0]) / 2).toBeCloseTo(0, 0)
    expect(lug.hi[0] - lug.lo[0]).toBeCloseTo(150, 0)
    for (const s of parts.filter((p) => /M4x8/.test(p.name))) expect((s.lo[2] + s.hi[2]) / 2).toBeCloseTo(-12, 0)
    // the switches in the corner slot under the flag (opening centre 58.15 mm out, 29.33 mm down), on the lug's side
    const profile = parts.find((p) => /EGC-HD-125-TB-500/.test(p.name))!
    for (const s of parts.filter((p) => /SIES-8M/.test(p.name))) {
      const y = side * ((s.lo[1] + s.hi[1]) / 2)
      expect(y).toBeGreaterThan(50)
      expect(y).toBeLessThan(60)
      expect(s.hi[2]).toBeLessThan(-25)
      expect(s.lo[2]).toBeGreaterThan(-40)
      expect(s.lo[0]).toBeGreaterThan(profile.lo[0])
      expect(s.hi[0]).toBeLessThan(profile.hi[0])
    }
    const [minus, home, plus] = switchEnds(combo, [0, 4.6, 0])
    expect(minus).toBeCloseTo(2 - 75 + 6.7, 1)
    expect(home).toBeCloseTo(minus, 1)
    expect(plus).toBeCloseTo(500 - 2 + 75 - 6.7, 1)
    // Festo M8: the round SIEN-M8B upright in two HWS-EGC-M5 brackets (one per end, in the profile's mounting slot
    // 44 mm down), under the SF-EGC-HD-2 lug's flag (7.25 mm above its seat 12 mm down), sensing faces 1 mm below it;
    // the switch axes where the flag's ends (75 mm either side) are with the slide 2 mm from the ends, home 20 mm in
    const m8 = sensingFor(axis, sensors, { sensorOutput: 'PNP', limitContact: 'NC', homeContact: 'NO', sensorMaker: 'Festo M8' })!
    expect([m8.lug?.partNumber, m8.bracket?.partNumber, ...m8.switches.map((s) => s.part.partNumber)]).toEqual(['570030', '558057', '150390', '150390', '150386'])
    expect(bracketCount(m8)).toBe(2)
    // EGC-50 has no round switches (Festo offers SF-EGC-2 / HWS-EGC from size 70): Festo M8 falls back to the SIES-8M
    // in the slot, so its sensors are still drawn
    const egc = sensingFor(axes.find((a) => a.id === 'EGC-50-...-TB-KF-GK')!, sensors, { sensorOutput: 'PNP', limitContact: 'NC', homeContact: 'NO', sensorMaker: 'Festo M8' })!
    expect([egc.lug?.model, egc.bracket, egc.switches[0].part.model]).toEqual(['SF-EGC-1-50', null, 'SIES-8M-PO-24V-K-7.5-OE'])
    const m8Sel = { ...sel, sensing: m8 }
    const m8Found = comboDrawings(m8Sel, own)
    expect(m8Found.sensors?.bracket?.partNumber).toBe('558057')
    const round = await buildCombo(m8Sel, m8Found, { mounting: 'floor', cog: { x: 0, y: 0, z: 0 } }, load)
    expect(round.parts.filter((p) => /HWS-EGC-M5/.test(p.name))).toHaveLength(2)
    const m8Parts = (await meshBox(round.step)).parts
    const flagUnder = -12 + 7.25
    const bodies = m8Parts.filter((p) => /SIEN-M8B-P.-K-Lp/.test(p.name)).sort((a, b) => a.lo[0] - b.lo[0])
    expect(bodies).toHaveLength(3)
    for (const b of bodies) expect(b.hi[2]).toBeCloseTo(flagUnder - 1, 1)
    expect(bodies.map((b) => Math.round((b.lo[0] + b.hi[0]) / 2))).toEqual([2 - 75, 2 - 75 + 20, 500 - 2 + 75])
    const m8Profile = m8Parts.find((p) => /EGC-HD-125-TB-500/.test(p.name))!
    for (const b of m8Parts.filter((p) => /HWS-EGC/.test(p.name))) {
      expect(b.lo[0]).toBeGreaterThan(m8Profile.lo[0])
      expect(b.hi[0]).toBeLessThan(m8Profile.hi[0])
    }
    // each switch's two M8x1 nuts (4 mm) clamp the bracket's 3 mm shelf, one on its top face, one against its underside
    const shelf = m8Parts.find((p) => /HWS-EGC-M5\(p\)/.test(p.name))!.hi[2]
    const nuts = m8Parts.filter((p) => /DIN-439A/.test(p.name))
    expect(nuts).toHaveLength(6)
    for (const b of bodies) {
      const own = nuts.filter((n) => Math.abs((n.lo[0] + n.hi[0]) / 2 - (b.lo[0] + b.hi[0]) / 2) < 1).sort((x, y) => x.lo[2] - y.lo[2])
      expect(own).toHaveLength(2)
      expect(own[1].lo[2]).toBeCloseTo(shelf, 1)
      expect(own[0].hi[2]).toBeCloseTo(shelf - 3, 1)
    }
  }, 60000)

  it('senses a plain EGC with Festo M8: SF-EGC-2 flag, SIEN-M8B in HWS-EGC at each end, both nuts on the shelf', async () => {
    const sensorPaths = allPaths.map((p) => p.slice(6)).filter((p) => p.startsWith('data/sensors/'))
    // size → axis, its file, kit, motor, bracket, lug flag's underside below the slide surface, half the flag, home's hole pitch
    const cases = [
      ['EGC-80-...-TB-KF-GK', 'data/axes/Festo/Drawings/EGC/3013354_EGC-80-500-TB-KF-0H-GK.stp', 'EAMM-A-L48-100A', 'EMMT-AS-100-H-HS', 'data/motors/Festo/Drawings/EMMT-AS/8182017_EMMT-AS-100-H-HS-RS.stp', 'HWS-EGC-M5', 16 - 6.65, 45, 20],
      ['EGC-185-...-TB-KF-GK', 'data/axes/Festo/Drawings/EGC/556817_EGC-185-500-TB-KF-0H-GK.stp', 'EAMM-A-L95-150A-G2', 'EMMT-AS-150-L-HS', 'data/motors/Festo/Drawings/EMMT-AS/8148324_EMMT-AS-150-L-HS-R3S.stp', 'HWS-EGC-M8:KURZ', 35.2 + 43, 115, 25],
    ] as const
    for (const [id, axisPath, kitName, motorName, motorPath, bracketModel, flagDown, edge, pitch] of cases) {
      const axis = axes.find((a) => a.id === id)!
      const sensing = sensingFor(axis, sensors, { sensorOutput: 'PNP', limitContact: 'NC', homeContact: 'NO', sensorMaker: 'Festo M8' })!
      expect([sensing.lug?.model.slice(0, 8), sensing.bracket?.model, sensing.switches[0].part.model]).toEqual(['SF-EGC-2', bracketModel, 'SIEN-M8B-PO-K-L'])
      const kitPath = allPaths.map((p) => p.slice(6)).find((p) => p.endsWith(`_${kitName}.stp`))!
      const sel: ComboSelection = {
        axis,
        axisModel: '',
        stroke: 500,
        motor: motors.find((m) => m.model === motorName)!,
        gearbox: null,
        kit: kits.find((k) => k.product === kitName && k.axisCode === axis.interfaceCode)!,
        sensing,
      }
      const own = [axisPath, kitPath, motorPath, ...sensorPaths].map((p) => ({ ...parseDrawingPath(p)!, url: p, meta: metas[`../../${p.replace(/\.stp$/, '.json')}`] ?? null }))
      const found = comboDrawings(sel, own)
      expect(found.sensors?.bracket?.partNumber).toBe(sensing.bracket!.partNumber)
      const combo = await buildCombo(sel, found, { mounting: 'floor', cog: { x: 0, y: 0, z: 0 } }, load)
      const parts = (await meshBox(combo.step)).parts
      // the switch faces 1 mm under the flag; the limits where the flag's ends are 2 mm before the travel ends, home a hole in
      const bodies = parts.filter((p) => /SIEN-M8B-P.-K-Lp/.test(p.name)).sort((a, b) => a.lo[0] - b.lo[0])
      expect(bodies).toHaveLength(3)
      for (const b of bodies) expect(b.hi[2]).toBeCloseTo(-flagDown - 1, 1)
      expect(bodies.map((b) => Math.round((b.lo[0] + b.hi[0]) / 2))).toEqual([2 - edge, 2 - edge + pitch, 500 - 2 + edge])
      // the 3 mm shelf clamped by each switch's two nuts
      const brackets = parts.filter((p) => /HWS-EGC-M[58]\(p\)/.test(p.name))
      expect(brackets).toHaveLength(2)
      const shelf = brackets[0].hi[2]
      const nuts = parts.filter((p) => /DIN-439A/.test(p.name))
      for (const b of bodies) {
        const own = nuts.filter((n) => Math.abs((n.lo[0] + n.hi[0]) / 2 - (b.lo[0] + b.hi[0]) / 2) < 1).sort((x, y) => x.lo[2] - y.lo[2])
        expect(own).toHaveLength(2)
        expect(own[1].lo[2]).toBeCloseTo(shelf, 1)
        expect(own[0].hi[2]).toBeCloseTo(shelf - 3, 1)
      }
      const profile = parts.find((p) => p.name === (found.axis!.meta as AxisMeta).stretch!.part)!
      for (const b of brackets) {
        expect(b.lo[0]).toBeGreaterThan(profile.lo[0])
        expect(b.hi[0]).toBeLessThan(profile.hi[0])
      }
    }
  }, 120000)

  it('draws an ELGD ordered with direct mounting M from its own file, the threads under the profile kept at 100 mm', async () => {
    const axis = axes.find((a) => a.id === 'ELGD-TB-KF-60')!
    const sel: ComboSelection = {
      axis,
      axisModel: 'ELGD-TB-KF-60-800-0H-M-PU2',
      stroke: 800,
      motor: motors.find((m) => m.model === 'EMMT-AS-60-S-HS')!,
      gearbox: null,
      kit: kits.find((k) => k.product === 'EAMM-A-N48-60P' && k.axisCode === 'N48')!,
      mounting: 'M',
    }
    const kitPath = allPaths.map((p) => p.slice(6)).find((p) => p.includes('_EAMM-A-N48-60P.stp'))!
    const axisPaths = allPaths.map((p) => p.slice(6)).filter((p) => p.includes('/ELGD/') && p.includes('ELGD-TB-KF-60-'))
    const own = [...axisPaths, kitPath, files[2]].map((p) => ({ ...parseDrawingPath(p)!, url: p, meta: metas[`../../${p.replace(/\.stp$/, '.json')}`] ?? null }))
    const found = comboDrawings(sel, own)
    expect(found.axis?.model).toBe('ELGD-TB-KF-60-500-0H-M-PU2')
    expect(found.mountingMissing).toBe(false)
    // without M the standard file of the nearest stroke
    expect(comboDrawings({ ...sel, mounting: null }, own).axis?.model).toBe('ELGD-TB-KF-60-800-0H-PU2')
    const combo = await buildCombo(sel, found, { mounting: 'floor', cog: { x: 0, y: 0, z: 0 } }, load)
    expect(combo.stretch).toBe(300)
  }, 60000)

  it('puts the motor of a belt axis on either shaft end and either end of the axis', async () => {
    const axis = axes.find((a) => a.id === 'EGC-70-...-TB-KF-GK')!
    const sel: ComboSelection = {
      axis,
      axisModel: 'EGC-70-300-TB-KF-0H-GK',
      stroke: 300,
      motor: motors.find((m) => m.model === 'EMMT-AS-60-S-HS')!,
      gearbox: null,
      kit: kits.find((k) => k.product === 'EAMM-A-L38-60P-G2' && k.axisCode === 'L38')!,
    }
    const paths = ['data/axes/Festo/Drawings/EGC/3012492_EGC-70-300-TB-KF-0H-GK.stp', 'data/kits/Festo/Drawings/EAMM-A/8197454_EAMM-A-L38-60P-G2.stp', files[2]]
    const own = paths.map((path) => ({ ...parseDrawingPath(path)!, url: path, meta: metas[`../../${path.replace(/\.stp$/, '.json')}`] ?? null }))
    const found = comboDrawings(sel, own)
    expect(found.missing).toEqual([])
    const boxes = []
    for (const drive of DRIVE_POSITIONS) {
      const combo = await buildCombo(sel, found, { mounting: 'floor', cog: { x: 0, y: 0, z: 0 } }, load, { ...defaultComboOptions, drive })
      boxes.push(await meshBox(combo.step))
    }
    const [plain, side, end, both] = boxes
    // the motor stands out sideways: the other shaft end mirrors it across the axis, the other end turns the axis
    // about the slide normal through the slide centre
    expect(side.lo[1]).toBeCloseTo(-plain.hi[1], 0)
    expect(end.lo[0]).toBeCloseTo(-plain.hi[0], 0)
    expect(end.lo[1]).toBeCloseTo(-plain.hi[1], 0)
    expect(both.lo[1]).toBeCloseTo(plain.lo[1], 0)
    // the shaft cover cap moves to the end the motor left
    expect(new Set(boxes.map((b) => b.meshes)).size).toBe(1)
    const meta = found.axis!.meta!
    const words = DRIVE_POSITIONS.map((p) => drivePositionWords(meta, 'floor', p))
    expect(new Set(words.map((w) => `${w.end} ${w.side}`)).size).toBe(4)
    // the EGC slide stands out to −x, the file's drive shaft end is at +x: 우측 is the slide side
    expect(words.map((w) => `${w.end} ${w.side}`)).toEqual(['앞 좌측', '앞 우측', '뒤 좌측', '뒤 우측'])
    expect(words.map((w) => w.order)).toEqual([0, 1, 2, 3])
    // motor sync: the second axis (at +y) is the first's mirror image, the EGC-TB-KF slide standing out to one side:
    // turned end for end with its slide at the far end of the travel and its drive at the other head
    const twin = { spacing: 400, drive: true }
    const mirrored = await meshBox((await buildCombo(sel, found, { mounting: 'floor', cog: { x: 0, y: 0, z: 0 } }, load, defaultComboOptions, twin)).step)
    // symmetric about the plane between the axes, along the same stretch of travel
    expect(mirrored.lo[1]).toBeCloseTo(plain.lo[1], 0)
    expect(mirrored.lo[1] + mirrored.hi[1]).toBeCloseTo(400, 0)
    expect(mirrored.lo[0]).toBeCloseTo(plain.lo[0], 0)
    expect(mirrored.hi[0]).toBeCloseTo(plain.hi[0], 0)
    const pair = (key: string) => mirrored.parts.filter((p) => p.name.includes(key)).sort((a, b) => a.lo[1] - b.lo[1])
    // the slides: the first stands out to −y, the second to +y, at the same place along the travel
    const [s1, s2] = pair('GPTB1')
    expect(s1.lo[1] + s1.hi[1]).toBeLessThan(-5)
    expect(s1.lo[1] + s2.hi[1]).toBeCloseTo(400, 0)
    expect(s2.lo[0]).toBeCloseTo(s1.lo[0], 0)
    // the motors at the same end, mirrored
    const [m1, m2] = pair('EMMT')
    expect(m2.lo[0]).toBeCloseTo(m1.lo[0], 0)
    expect(m1.lo[1] + m2.hi[1]).toBeCloseTo(400, 0)
    // caps: the drive heads open on the motor side only, the far heads capped on both sides
    const caps = mirrored.parts.filter((p) => p.name.includes('(CUP)'))
    expect(caps.filter((c) => Math.abs(c.lo[0] - m1.lo[0]) < 100)).toHaveLength(2)
    expect(caps).toHaveLength(6)
    // or its own position, here the other shaft end: the motor (inwards like the first) turns outwards
    const turned = await meshBox(
      (
        await buildCombo(sel, found, { mounting: 'floor', cog: { x: 0, y: 0, z: 0 } }, load, { ...defaultComboOptions, twinDrive: DRIVE_POSITIONS[1] }, twin)
      ).step,
    )
    expect(turned.hi[1]).toBeGreaterThan(mirrored.hi[1] + 100)
    expect(turned.meshes).toBe(mirrored.meshes)
    // the drive train is assembled on the turned axis, the sides meaning the same directions as on the first: a
    // connector to the left (along the travel, seen from the first's motor end) points the same way on both motors,
    // to the right on the second the other way
    const floor = { mounting: 'floor' as const, cog: { x: 0, y: 0, z: 0 } }
    const motorsOf = async (options: ComboOptions) =>
      (await meshBox((await buildCombo(sel, found, floor, load, options, twin)).step)).parts
        .filter((p) => p.name.includes('EMMT'))
        .sort((a, b) => a.lo[1] - b.lo[1])
    const [l1, l2] = await motorsOf({ ...defaultComboOptions, motorConnector: 'left' })
    expect(l1.hi[0] - l1.lo[0]).toBeGreaterThan(m1.hi[0] - m1.lo[0] + 30)
    expect(l2.lo[0]).toBeCloseTo(l1.lo[0], 0)
    expect(l2.hi[0]).toBeCloseTo(l1.hi[0], 0)
    const [, r2] = await motorsOf({ ...defaultComboOptions, motorConnector: 'left', twinMotorConnector: 'right' })
    expect(Math.abs(r2.lo[0] - l1.lo[0])).toBeGreaterThan(20)
    // the second axis's position named like the first's: the motor points the same way, its connector too
    const firstWords = `${words[0].end} ${words[0].side}`
    const like = DRIVE_POSITIONS.find((p) => {
      const w = twinPositionWords(meta, 'floor', p)
      return `${w.end} ${w.side}` === firstWords
    })!
    expect(like).not.toEqual(DRIVE_POSITIONS[0])
    const [a1, a2] = await motorsOf({ ...defaultComboOptions, motorConnector: 'left', twinDrive: like })
    const centre = (p: { lo: number[]; hi: number[] }) => (p.lo[1] + p.hi[1]) / 2
    expect(Math.sign(centre(a2) - 400)).toBe(Math.sign(centre(a1)))
    expect(a2.lo[0]).toBeCloseTo(a1.lo[0], 0)
    expect(a2.hi[0]).toBeCloseTo(a1.hi[0], 0)
    // facing: both axes turned on their sides, the slide surfaces facing each other across the spacing, still mirrored
    const facing = await meshBox((await buildCombo(sel, found, floor, load, { ...defaultComboOptions, twinFacing: true }, twin)).step)
    const [f1, f2] = facing.parts.filter((p) => p.name.includes('GPTB1')).sort((a, b) => a.lo[1] - b.lo[1])
    expect(f1.hi[1]).toBeCloseTo(0, 0)
    expect(f2.lo[1]).toBeCloseTo(400, 0)
    expect(facing.lo[1] + facing.hi[1]).toBeCloseTo(400, 0)
    expect(facing.hi[2] - facing.lo[2]).toBeGreaterThan(mirrored.hi[2] - mirrored.lo[2])
    expect(f2.lo[2]).toBeCloseTo(f1.lo[2], 0)
    // the COG turns with the first slide: z along its normal (towards the second axis), y from the slide centre
    const centred = { mounting: 'floor' as const, cog: { x: 10, y: 200 + 30, z: 50 } }
    const cog = (await buildCombo(sel, found, centred, load, { ...defaultComboOptions, twinFacing: true }, twin)).cog
    expect(cog[0]).toBeCloseTo(10)
    expect(cog[1]).toBeCloseTo(50)
    expect(Math.abs(cog[2])).toBeCloseTo(30)
  }, 60000)

  it("turns the axis's coupling hub so its jaws go between the kit hub's", async () => {
    // ELGT-BS-90 carries the axis-side EAMC hub; EAMM-A-T46-60P brings the spider and the motor-side hub. As filed
    // the hubs' jaws overlap by 30°; turned, each sits in the middle of a gap.
    const sel = selection(500)
    const combo = await buildCombo(sel, comboDrawings(sel, testDrawings), { mounting: 'floor', cog: { x: 0, y: 0, z: 0 } }, load)
    type Mesh = OcctMesh & { index: { array: number[] } }
    const meshes = (await occt).ReadStepFile(new TextEncoder().encode(combo.step), null).meshes as Mesh[]
    const hub = (name: string) => meshes.find((m) => m.name.includes(name))!
    const axisHub = hub('EAMC-30-GB16-D12x10-A')
    const kitHub = hub('EAMC-30-GB16-D14x10')
    // the shaft runs along X (floor mounting); its line through the axis hub's box centre
    const p0 = axisHub.attributes.position.array
    const mid = (k: number) => {
      const v = p0.filter((_, i) => i % 3 === k)
      return (Math.min(...v) + Math.max(...v)) / 2
    }
    const [cy, cz] = [mid(1), mid(2)]
    const xs = (m: Mesh) => m.attributes.position.array.filter((_, i) => i % 3 === 0)
    // where both hubs' jaws are: the overlap of their extents along the shaft, 1 mm in from each end
    const lo = Math.max(Math.min(...xs(axisHub)), Math.min(...xs(kitHub))) + 1
    const hi = Math.min(Math.max(...xs(axisHub)), Math.max(...xs(kitHub))) - 1
    expect(hi).toBeGreaterThan(lo + 4)
    // 5° sectors holding material of a hub in that span, outside 60 % of its radius (triangles sampled densely)
    const sectors = (m: Mesh) => {
      const p = m.attributes.position.array
      const idx = m.index.array
      const out = new Set<number>()
      for (let t = 0; t < idx.length; t += 3)
        for (let a = 0; a <= 8; a++)
          for (let b = 0; a + b <= 8; b++) {
            const w = [a / 8, b / 8, 1 - (a + b) / 8]
            const q = [0, 1, 2].map((k) => w.reduce((s, wj, j) => s + wj * p[idx[t + j] * 3 + k], 0))
            const r = Math.hypot(q[1] - cy, q[2] - cz)
            if (q[0] > lo && q[0] < hi && r > 9) out.add(Math.floor((((Math.atan2(q[2] - cz, q[1] - cy) * 180) / Math.PI + 360) % 360) / 5))
          }
      return out
    }
    const own = sectors(axisHub)
    const kit = sectors(kitHub)
    expect(own.size).toBeGreaterThan(12)
    expect(kit.size).toBeGreaterThan(12)
    expect([...own].filter((s) => kit.has(s))).toEqual([])
  }, 60000)

  it('moves a coupling filed reaching into the axis into the kit housing', async () => {
    // EAMM-A-D60-70A has its coupling 43.5 mm beyond the axis face, inside the ESBF-BS-63 head; it goes to the middle
    // between the kit's faces (63.2 mm apart), clear of the axis
    const paths = [
      'data/axes/Festo/Drawings/ESBF/574095_ESBF-BS-63-400-5P.stp',
      'data/kits/Festo/Drawings/EAMM-A/543161_EAMM-A-D60-70A.stp',
      files[2],
    ]
    const drawings = paths.map((path) => ({ ...parseDrawingPath(path)!, url: path, meta: metas[`../../${path.replace(/\.stp$/, '.json')}`] ?? null }))
    const sel: ComboSelection = {
      axis: axes.find((a) => a.model === 'ESBF-BS-63-…-5P')!,
      axisModel: 'ESBF-BS-63-400-5P',
      stroke: 400,
      motor: motors.find((m) => m.model === 'EMMT-AS-60-S-HS')!,
      gearbox: null,
      kit: kits.find((k) => k.product === 'EAMM-A-D60-70A')!,
    }
    const combo = await buildCombo(sel, comboDrawings(sel, drawings), { mounting: 'floor', cog: { x: 0, y: 0, z: 0 } }, load)
    const box = await meshBox(combo.step)
    const part = (name: string) => box.parts.find((p) => p.name.includes(name))!
    // floor: the shaft along X, the motor at −X; the kit housing runs from the axis face (its +X end) towards it
    const housing = part('EAMK-A-D60')
    const coupling = part('EAMC-42-50')
    expect(coupling.hi[0]).toBeLessThan(housing.hi[0] - 5)
    expect(coupling.lo[0]).toBeGreaterThan(housing.hi[0] - 63.2 + 5)
  }, 60000)

  it('puts the ESBF switches in brackets within the sensor area (L1 / L2) symmetric about the body centre, the home switch beside the + limit at the motor end', async () => {
    const axis = axes.find((a) => a.model === 'ESBF-BS-63-…-5P')!
    const sensing = sensingFor(axis, sensors, { sensorOutput: 'PNP', limitContact: 'NC', homeContact: 'NO' })!
    expect(sensing.lug).toBeNull()
    expect(sensing.bracket?.partNumber).toBe('175706')
    expect(sensing.switches.map((s) => `${s.part.model} ${s.part.partNumber}`)).toEqual([
      'SMT-8M-A-PO-24V-E-7,5-OE 574340',
      'SMT-8M-A-PO-24V-E-7,5-OE 574340',
      'SMT-8M-A-PS-24V-E-5,0-OE 574336',
    ])
    const sensorPaths = allPaths.map((p) => p.slice(6)).filter((p) => p.startsWith('data/sensors/'))
    const paths = ['data/axes/Festo/Drawings/ESBF/574095_ESBF-BS-63-400-5P.stp', 'data/kits/Festo/Drawings/EAMM-A/543161_EAMM-A-D60-70A.stp', files[2], ...sensorPaths]
    const drawings = paths.map((path) => ({ ...parseDrawingPath(path)!, url: path, meta: metas[`../../${path.replace(/\.stp$/, '.json')}`] ?? null }))
    const sel: ComboSelection = {
      axis,
      axisModel: 'ESBF-BS-63-300-5P',
      stroke: 300,
      motor: motors.find((m) => m.model === 'EMMT-AS-60-S-HS')!,
      gearbox: null,
      kit: kits.find((k) => k.product === 'EAMM-A-D60-70A')!,
      sensing,
    }
    const found = comboDrawings(sel, drawings)
    expect(found.sensors?.lug).toBeNull()
    const combo = await buildCombo(sel, found, { mounting: 'floor', cog: { x: 0, y: 0, z: 0 } }, load)
    const { parts } = await meshBox(combo.step)
    // the cable clips of the sensor file left out
    expect(parts.some((p) => /ASCF/.test(p.name))).toBe(false)
    // floor: rod end at +X, motor at -X; the body 571 - 100 mm long (stroke 400 -> 300); the brackets (27 mm) within
    // the sensor area, L1 = 33 from the front and L2 = 99 from the drive end: both limits' 99 off their body ends
    // (symmetric about the body centre), the home switch's right behind the + limit, the switch its mirror image (the
    // cables facing each other); each switch (26.3 mm) centred in its SMB-8-FENG-50/63 bracket, which rests on the top
    // face 37.25 mm above the rod axis and whose hook reaches down the profile's side (37.25 mm out)
    const [minus, home, plus] = switchEnds(combo, [0, 4.8, 26.3])
    // sensing ends towards the middle, cables towards the body ends; home's sensing end against the + limit's
    expect(minus - plus).toBeCloseTo(471 - 99 - 99 - 0.7 - 2 * 26.3, 1)
    expect(home - plus).toBeCloseTo(0.7, 1)
    for (const s of parts.filter((p) => /SMT-8M-A/.test(p.name))) {
      expect(s.hi[2]).toBeCloseTo(37.25 + 5.5 - 0.4, 1)
      // the 90 mm cable stub cut to 10 mm
      expect(s.hi[0] - s.lo[0]).toBeCloseTo(26.3 + 10, 1)
    }
    const brackets = parts.filter((p) => /SMB-8-FENG/.test(p.name)).sort((a, b) => a.lo[0] - b.lo[0])
    expect(brackets).toHaveLength(3)
    expect(brackets[2].hi[0] - brackets[0].lo[0]).toBeCloseTo(471 - 99 - 99, 1)
    // centred on the switch bodies (26.3 mm from their sensing ends, the cables leaving them)
    const centres = [plus - 13.15, home + 13.15, minus + 13.15]
    brackets.forEach((b, i) => {
      expect((b.lo[0] + b.hi[0]) / 2).toBeCloseTo(centres[i], 1)
      expect(b.lo[2]).toBeCloseTo(37.25 - 15.5 - 0.4 + 0.4, 0)
      // the hook on one side: 37.25 + its 2.7 mm wall
      expect(Math.max(-b.lo[1], b.hi[1])).toBeCloseTo(37.25 + 2.7, 1)
    })
    // 센서 취부 방향: on any face of the square profile, turned about the rod axis, the same places along it
    const choice = sensorSides(found.axis!.meta as AxisMeta)!
    expect([choice.filed, choice.options]).toEqual(['up', ['up', 'down', 'left', 'right']])
    const top = 37.25 + 5.5 - 0.4
    for (const sensorSide of ['down', 'left', 'right'] as const) {
      const turned = await buildCombo(sel, found, { mounting: 'floor', cog: { x: 0, y: 0, z: 0 } }, load, { ...defaultComboOptions, sensorSide })
      expect(switchEnds(turned, [0, 4.8, 26.3]).map((x) => Math.round(x * 10))).toEqual([minus, home, plus].map((x) => Math.round(x * 10)))
      for (const s of (await meshBox(turned.step)).parts.filter((p) => /SMT-8M-A/.test(p.name))) {
        const [y, z] = [Math.max(-s.lo[1], s.hi[1]), Math.max(-s.lo[2], s.hi[2])]
        if (sensorSide === 'down') expect(-s.lo[2]).toBeCloseTo(top, 1)
        else expect(y).toBeCloseTo(top, 1)
        expect(Math.min(y, z)).toBeLessThan(top - 5)
      }
    }
  }, 60000)

  it('leaves out the kit screws filed beyond the motor face, inside the motor', async () => {
    // EAMM-A-D32-40P parks four M6x12 47 mm beyond its motor face; the M6x20 into the axis and the M3 stay
    const path = 'data/kits/Festo/Drawings/EAMM-A/1976465_EAMM-A-D32-40P.stp'
    const file = parseStep(await text(path))
    const kept = withoutLooseFasteners(file, metas[`../../${path.replace(/\.stp$/, '.json')}`] as KitMeta)
    const count = (f: StepFile, name: string) => [...f.entities.values()].filter((b) => typeOf(b) === 'NEXT_ASSEMBLY_USAGE_OCCURRENCE' && b.includes(name)).length
    expect(count(file, 'M6x12')).toBe(4)
    expect(count(kept, 'M6x12')).toBe(0)
    expect(count(kept, 'M6x20')).toBe(4)
    expect(count(kept, 'M3x12')).toBe(count(file, 'M3x12'))
    expect(leftovers(kept, 'M6x12')).toEqual([])
    expect(dangling(kept)).toEqual([])
    // EAMM-A-T46-60P's four M4 nuts all go: no solid of theirs stays behind (eDrawings drew it at the origin)
    const t46 = 'data/kits/Festo/Drawings/EAMM-A/4824833_EAMM-A-T46-60P.stp'
    const nuts = withoutLooseFasteners(parseStep(await text(t46)), metas[`../../${t46.replace(/\.stp$/, '.json')}`] as KitMeta)
    expect(count(nuts, '8098119 M4')).toBe(0)
    expect(leftovers(nuts, '8098119 M4')).toEqual([])
    expect(dangling(nuts)).toEqual([])
  }, 60000)

  it('takes the cover cap off the shaft end the kit goes on when the head is capped on both sides', async () => {
    // EGC-HD-125-TB: both shaft ends of the drive head carry a cap (CUP); the kit's coupling goes where one sits
    const paths = ['data/axes/Festo/Drawings/EGC/556823_EGC-HD-125-500-TB-0H-GK.stp', 'data/kits/Festo/Drawings/EAMM-A/1190076_EAMM-A-M43-60G.stp', files[2]]
    const drawings = paths.map((path) => ({ ...parseDrawingPath(path)!, url: path, meta: metas[`../../${path.replace(/\.stp$/, '.json')}`] ?? null }))
    const sel: ComboSelection = {
      axis: axes.find((a) => a.model === 'EGC-HD-125-…-TB-GK')!,
      axisModel: 'EGC-HD-125-500-TB-GK',
      stroke: 500,
      motor: motors.find((m) => m.model === 'EMMT-AS-60-S-HS')!,
      gearbox: null,
      kit: kits.find((k) => k.product === 'EAMM-A-M43-60G')!,
    }
    const caps = (step: string) => [...parseStep(step).entities.values()].filter((b) => typeOf(b) === 'NEXT_ASSEMBLY_USAGE_OCCURRENCE' && b.includes('CUP')).length
    const combo = await buildCombo(sel, comboDrawings(sel, drawings), { mounting: 'floor', cog: { x: 0, y: 0, z: 0 } }, load)
    expect(caps(combo.step)).toBe(caps(await text(paths[0])) - 1)
  }, 60000)

  it('takes the cap off the ELGT-TB-…-CS shaft end too, named by its part number in the Creo file', async () => {
    const paths = ['data/axes/Festo/Drawings/ELGT/TB/8195618_ELGT-TB-120-300-CS.stp', 'data/kits/Festo/Drawings/EAMM-A/8197468_EAMM-A-N48-60P.stp', files[2]]
    const drawings = paths.map((path) => ({ ...parseDrawingPath(path)!, url: path, meta: metas[`../../${path.replace(/\.stp$/, '.json')}`] ?? null }))
    const sel: ComboSelection = {
      axis: axes.find((a) => a.model === 'ELGT-TB-120')!,
      axisModel: 'ELGT-TB-120-300-CS',
      stroke: 300,
      motor: motors.find((m) => m.model === 'EMMT-AS-60-S-HS')!,
      gearbox: null,
      kit: kits.find((k) => k.product === 'EAMM-A-N48-60P')!,
    }
    const caps = (step: string) => [...parseStep(step).entities.values()].filter((b) => typeOf(b) === 'NEXT_ASSEMBLY_USAGE_OCCURRENCE' && b.includes("'2493424'")).length
    const combo = await buildCombo(sel, comboDrawings(sel, drawings), { mounting: 'floor', cog: { x: 0, y: 0, z: 0 } }, load)
    expect(caps(await text(paths[0]))).toBe(4)
    expect(caps(combo.step)).toBe(3)
    // two ELGT-TB joined by a KSK-80 (same N48 interface as ELGD-60): LN = 400 − 132, the shaft end on the first
    // axis's free drive cover (y = 66), that cover's cap taken off too
    const ksk = 'data/shafts/Festo/Drawings/562521_KSK-80-200.stp'
    const drawing = shaftDrawingFor(shafts.find((s) => s.model === 'KSK-80')!, [
      { ...parseDrawingPath(ksk)!, url: ksk, meta: metas[`../../${ksk.replace(/\.stp$/, '.json')}`] ?? null },
    ])!
    const twin = await buildCombo(sel, comboDrawings(sel, drawings), { mounting: 'floor', cog: { x: 0, y: 0, z: 0 } }, load, undefined, {
      spacing: 400,
      drive: false,
      shaft: { model: 'KSK-80-268', length: 268, drawing },
    })
    expect(twin.parts.map((p) => p.role)).toEqual(['axis', 'kit', 'motor', 'axis', 'shaft'])
    expect(caps(twin.step)).toBe(3 + 2)
    const end = (drawing.meta as ShaftMeta).end.origin
    expect(Math.abs(apply(twin.parts[4].transform, end)[1])).toBeCloseTo(66, 0)
  }, 120000)

  it('turns a coupling filed with its bores the wrong way round end for end', async () => {
    // EAMM-A-D100-100A files EAMC-56-58-19-24 with its Ø19 bore towards the axis; the ESBF-BS-100 shaft is Ø24
    const path = 'data/kits/Festo/Drawings/EAMM-A/3356796_EAMM-A-D100-100A.stp'
    const meta = metas[`../../${path.replace(/\.stp$/, '.json')}`] as KitMeta
    expect(meta.couplingShift?.flip).toBeDefined()
    const file = parseStep(await text(path))
    placeCoupling(file, meta)
    const mesh = (await occt).ReadStepFile(new TextEncoder().encode(writeStep(file)), null).meshes.find((m) => m.name.includes('EAMC-56-58'))!
    // the smallest radius at the coupling's axis end (+z from the axis face): its bore there
    const p = mesh.attributes.position.array
    const z = p.filter((_, i) => i % 3 === 2)
    const lo = Math.min(...z)
    let r = Infinity
    for (let i = 0; i < p.length; i += 3) if (p[i + 2] < lo + 0.5) r = Math.min(r, Math.hypot(p[i], p[i + 1]))
    expect(2 * r).toBeCloseTo(24, 0)
  }, 60000)

  it('turns the motor of an axial kit to the chosen connector side', async () => {
    const sel = selection(800)
    const found = comboDrawings(sel, testDrawings)
    const options = { ...defaultComboOptions, kitSide: 'down', motorConnector: 'right' } as const
    const combo = await buildCombo(sel, found, { mounting: 'floor', cog: { x: 0, y: 0, z: 0 } }, load, options)
    const box = await meshBox(combo.step)
    // seen from the motor end, right is −Y: the connector reaches 71 mm off the shaft, past the profile (50 mm)
    expect(box.lo[1]).toBeCloseTo(-71, 0)
  })
})

describe('Siemens motor drawings', () => {
  it('match the full order number in the file name', () => {
    // 1FK2: the model ends at the brake digit
    expect(siemensVariant('1FK2102-1AG1', '1FK2102-1AG10-0MA0')).toBe(true)
    expect(siemensVariant('1FK2102-1AG0', '1FK2102-1AG10-0MA0')).toBe(false)
    // the 230 V rating of a dual-rated motor names the same motor
    expect(siemensVariant('1FK2104-4AF0 (230V)', '1FK2104-4AF00-0MA0')).toBe(true)
    expect(siemensVariant('1FK2104-4AF1 (230V)', '1FK2104-4AF00-0MA0')).toBe(false)
    // 1FL6 models have their own files: no other order number stands in
    expect(siemensVariant('1FL6064-1AC61-2LH1', '1FL6064-1AC61-2LB1')).toBe(false)
  })
})

/** Solids and shape representations of a part still in the file */
function leftovers(f: StepFile, name: string): number[] {
  return [...f.entities].filter(([, b]) => /^(MANIFOLD_SOLID_BREP|SHAPE_REPRESENTATION)$/.test(typeOf(b)) && b.includes(`'${name}'`)).map(([id]) => id)
}

/** References to entities the file no longer has */
function dangling(f: StepFile): number[] {
  return [...f.entities.values()].flatMap((b) => refs(b)).filter((r) => !f.entities.has(r))
}

describe('profile mountings', () => {
  const kitPath = (product: string) => 'data/kits/Festo/Drawings/EAMM-A/' + allPaths.map((p) => p.split('/').pop()!).find((p) => p.endsWith(`_${product}.stp`))
  /** the axis floor-mounted with its profile mountings by the support; boxes of the profile and of the mountings' parts */
  const build = async (
    axisId: string,
    path: string,
    kit: string,
    stroke: number,
    support: Settings['support'] | null,
    settings: Partial<Settings> = {},
    mounting: ComboSelection['mounting'] = null,
  ) => {
    const axis = axes.find((a) => a.id === axisId)!
    const held = profileMountingFor(axis, { egcMounting: 'MUE', ...settings }, mounting ? ({ mounting } as AxisOptions) : null)
    const sel: ComboSelection = {
      axis,
      axisModel: axisId,
      stroke,
      motor: motors.find((m) => m.model === 'EMMT-AS-60-S-HS')!,
      gearbox: null,
      kit: kits.find((k) => k.product === kit && k.axisCode === axis.interfaceCode)!,
      ...(held && support ? { profileMounting: { mounting: held, support } } : {}),
      mounting,
    }
    const mountingPath = held ? allPaths.map((p) => p.slice(6)).find((p) => p.includes(`/${held.partNumber}_`)) : null
    const own = [path, kitPath(kit), files[2], ...(mountingPath ? [mountingPath] : [])].map((p) => ({ ...parseDrawingPath(p)!, url: p, meta: metas[`../../${p.replace(/\.stp$/, '.json')}`] ?? null }))
    const combo = await buildCombo(sel, comboDrawings(sel, own), { mounting: 'floor', cog: { x: 0, y: 0, z: 0 } }, load)
    const box = await meshBox(combo.step)
    const profile = box.parts.reduce((a, b) => (b.hi[0] - b.lo[0] > a.hi[0] - a.lo[0] ? b : a))
    const names = new Set(combo.parts.filter((p) => p.role === 'adapter').map((p) => p.name))
    // the mountings' meshes: the parts of their files (by the product names in them)
    const jaws = box.parts.filter((p) => /EAHF|MUE|MUP|DIN-912/.test(p.name) && p.lo[2] < profile.lo[2] + 30)
    const xs = [...new Set(jaws.map((j) => Math.round((j.lo[0] + j.hi[0]) / 2 / 5) * 5))].sort((a, b) => a - b)
    return { combo, profile, jaws, xs, names, held }
  }

  it('draws EAHF-E24-60-P on ELGD by the support: pairs flush with the profile ends, one more per 500 mm on the floor', async () => {
    const path = 'data/axes/Festo/Drawings/ELGD/8192356_ELGD-TB-KF-80-500-0H-PU2.stp'
    const elgd = (stroke: number, support: Settings['support'] | null, mounting: ComboSelection['mounting'] = null) => build('ELGD-TB-KF-80', path, 'EAMM-A-L48-60P', stroke, support, {}, mounting)
    // 500 mm on the floor: a pair at each end, flush with the profile ends (inside the 67.5 mm heads the file merges
    // into the profile body, `profile.span`), either side of the 80 profile (B3 92.5)
    const short = await elgd(500, 'floor')
    expect(short.jaws).toHaveLength(4)
    expect(Math.min(...short.jaws.map((j) => j.lo[0]))).toBeCloseTo(short.profile.lo[0] + 67.5, 0)
    expect(Math.max(...short.jaws.map((j) => j.hi[0]))).toBeCloseTo(short.profile.hi[0] - 67.5, 0)
    for (const j of short.jaws) {
      // standing on the profile's underside, beside it, the lip over its edge
      expect(j.lo[2]).toBeCloseTo(short.profile.lo[2], 0)
      expect(Math.abs((j.lo[1] + j.hi[1]) / 2)).toBeGreaterThan(40)
      expect(Math.min(Math.abs(j.lo[1]), Math.abs(j.hi[1]))).toBeLessThan(40)
    }
    expect(short.combo.parts.filter((p) => p.name === 'EAHF-E24-60-P')).toHaveLength(2)
    // 1200 mm: two more pairs, evenly spaced
    const long = await elgd(1200, 'floor')
    expect(long.combo.parts.filter((p) => p.name === 'EAHF-E24-60-P')).toHaveLength(4)
    const at = long.combo.parts.filter((p) => p.name === 'EAHF-E24-60-P').map((p) => p.transform.t[0]).sort((a, b) => a - b)
    const gaps = at.slice(1).map((x, i) => x - at[i])
    expect(Math.max(...gaps) - Math.min(...gaps)).toBeLessThan(0.01)
    // held at both ends: two pairs; cantilever: one; direct mounting M or on a gantry kit: none
    expect((await elgd(1200, 'ends')).combo.parts.filter((p) => p.role === 'adapter')).toHaveLength(2)
    expect((await elgd(1200, 'cantilever')).combo.parts.filter((p) => p.role === 'adapter')).toHaveLength(1)
    expect((await elgd(500, 'floor', 'M')).jaws).toHaveLength(0)
    expect((await elgd(500, null)).jaws).toHaveLength(0)
  }, 120000)

  it('draws EAHF-L2-45-P on ELGT moved apart to the size\'s hole spacing, flush with the profile proper', async () => {
    // ELGT-BS-90: B3 103 (B1 115.6 overall) from the file's 58, a pair at each end of the 684 mm profile proper
    const elgt = await build('ELGT-BS-90-…20P', files[0], 'EAMM-A-T46-60P', 500, 'floor')
    expect(elgt.held).toMatchObject({ model: 'EAHF-L2-45-P', spacing: 103 })
    expect(elgt.combo.parts.filter((p) => p.name === 'EAHF-L2-45-P')).toHaveLength(2)
    const jaws = elgt.jaws.filter((j) => /EAHF-L2-45-P/.test(j.name))
    expect(jaws).toHaveLength(4)
    expect(Math.max(...jaws.map((j) => Math.max(Math.abs(j.lo[1]), Math.abs(j.hi[1]))))).toBeCloseTo(115.6 / 2, 0)
    // beside the 90 profile, the lip over its side
    for (const j of jaws) {
      expect(j.lo[2]).toBeCloseTo(elgt.profile.lo[2], 0)
      expect(Math.min(Math.abs(j.lo[1]), Math.abs(j.hi[1]))).toBeLessThan(45)
    }
    const span = Math.max(...jaws.map((j) => j.hi[0])) - Math.min(...jaws.map((j) => j.lo[0]))
    expect(span).toBeCloseTo(684, 0)
    // the short EAHF-L2-45-P-S chosen: the same hole spacing, 19 mm long
    const short = await build('ELGT-BS-90-…20P', files[0], 'EAMM-A-T46-60P', 500, 'floor', { elgtMounting: 'EAHF-L2-45-P-S' })
    expect([...short.names]).toEqual(['EAHF-L2-45-P-S'])
    const s = short.jaws.filter((j) => /EAHF-L2-45-P-S/.test(j.name))
    expect(s).toHaveLength(4)
    expect(Math.max(...s.map((j) => Math.max(Math.abs(j.lo[1]), Math.abs(j.hi[1]))))).toBeCloseTo(115.6 / 2, 0)
    for (const j of s) expect(j.hi[0] - j.lo[0]).toBeCloseTo(19, 0)
    expect(Math.max(...s.map((j) => j.hi[0])) - Math.min(...s.map((j) => j.lo[0]))).toBeCloseTo(684, 0)
  }, 120000)

  it('draws MUE clamp pairs on EGC and EGC-HD at the size\'s hole spacing, or the central support EAHF-L5 under the EGC profile', async () => {
    // EGC-70: MUE-70/80 as filed (B3 79), the clamps' lips over the profile's lower side grooves
    const egc70 = await build('EGC-70-...-TB-KF-GK', 'data/axes/Festo/Drawings/EGC/3012494_EGC-70-500-TB-KF-0H-GK.stp', 'EAMM-A-L38-60P-G2', 500, 'floor')
    expect([...egc70.names]).toEqual(['MUE-70/80'])
    const across = (r: typeof egc70) => {
      const clamps = r.jaws.filter((j) => /MUE-70\/80P1|MUE-120\/185P1/.test(j.name))
      return { inner: Math.min(...clamps.map((j) => Math.min(Math.abs(j.lo[1]), Math.abs(j.hi[1])))), outer: Math.max(...clamps.map((j) => Math.max(Math.abs(j.lo[1]), Math.abs(j.hi[1])))) }
    }
    const half = (r: typeof egc70) => Math.max(-r.profile.lo[1], r.profile.hi[1])
    expect(across(egc70).inner).toBeLessThan(half(egc70))
    expect(across(egc70).outer).toBeCloseTo(91 / 2, 0)
    // EGC-HD-125: the same MUE-70/80 moved apart to B3 134 (B1 146 overall)
    const hd = await build('EGC-HD-125-…-TB-GK', 'data/axes/Festo/Drawings/EGC/556823_EGC-HD-125-500-TB-0H-GK.stp', 'EAMM-A-M43-60G', 500, 'ends')
    expect(hd.held?.spacing).toBe(134)
    expect(across(hd).outer).toBeCloseTo(146 / 2, 0)
    expect(across(hd).inner).toBeLessThan(half(hd))
    // the end clamps flush with the profile's ends, not under the 57.5 mm heads (merged into the profile body)
    const mue = hd.jaws.filter((j) => /MUE/.test(j.name))
    expect(Math.min(...mue.map((j) => j.lo[0]))).toBeCloseTo(hd.profile.lo[0] + 57.5, 0)
    expect(Math.max(...mue.map((j) => j.hi[0]))).toBeCloseTo(hd.profile.hi[0] - 57.5, 0)
    // EGC-80 with EAHF-L5 chosen: one support under the profile, its top on the profile underside, across it
    const l5 = await build('EGC-80-...-TB-KF-GK', 'data/axes/Festo/Drawings/EGC/3013354_EGC-80-500-TB-KF-0H-GK.stp', 'EAMM-A-L48-60P', 500, 'floor', { egcMounting: 'EAHF-L5' })
    expect([...l5.names]).toEqual(['EAHF-L5-80-P'])
    const body = l5.jaws.filter((j) => /^\d+ EAHF-L5-80-P$/.test(j.name))
    expect(body).toHaveLength(2)
    for (const b of body) {
      expect(b.hi[2]).toBeGreaterThan(l5.profile.lo[2] - 0.5)
      expect(b.hi[1] - b.lo[1]).toBeCloseTo(112, 0)
      expect(b.hi[0] - b.lo[0]).toBeCloseTo(35, 0)
    }
  }, 120000)
})
