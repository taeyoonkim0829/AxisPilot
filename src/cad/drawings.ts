import { mountedTypeCode } from '../calc/axisSelection'
import type { Axis, AxisAdapter, AxisMounting, ConnectingShaft, Gearbox, GuideUnit, Kit, Motor, SensorPart } from '../data/types'
import { namesMotor } from '../data/names'
import type { Frame } from './geometry'
import type { StretchSpec } from './stretch'
import type { Vec3 } from './step'

// Manufacturer CAD files (STEP) live next to the product data: data/<kind>/<maker>/Drawings/…/<partNumber>_<model>.stp
// (Festo) or the maker's own file name (Mitsubishi `hg-kr13_.stp`), each with a JSON of the same name holding its
// mating frames (see data/README.md).

export type DrawingKind = 'axes' | 'motors' | 'gearboxes' | 'kits' | 'shafts' | 'adapters' | 'guides' | 'sensors'

/**
 * An order option's parts, from PARTdataManager (`Drawings/<family>/options/<module>_<type code at 500>.stp`, the
 * option alone; scripts/festo-cad/options.test.ts): what it adds to or replaces in the plain type's file at stroke 500
 */
export interface OptionMeta {
  option: string
  /** the plain file's slide origin: the parts' offset in another file of the type is its slide origin − this */
  origin: Vec3
  travel: Vec3
  /** mm the option moves the slide along `travel` at the start (a clamping unit on the start side) */
  shift: number
  /** profile: the profile body (stretched, in place of the file's own, whatever its name); slide: moves with the slide; long: along the profile, stretched with it; end: at the profile's moving end;
   *  fixed. `as`: the plain part it replaces, taken in under that name */
  parts: { name: string; role: 'profile' | 'slide' | 'long' | 'end' | 'fixed'; as?: string }[]
  /** plain parts the option leaves out */
  remove?: string[]
}

export interface AxisMeta {
  /** mm, stroke of the model in the file */
  stroke: number
  /** drive shaft: at the axis end face, `axis` pointing out towards the motor */
  drive: Frame
  /** slide mounting surface centre at the start position; `travel` = away from the motor; `pattern` = the centre of
   *  the slide's hole pattern on its surface where it is not on the profile centreline (EGC-TB/BS-KF: towards
   *  `front`), where a gantry kit sits */
  slide: { origin: Vec3; normal: Vec3; travel: Vec3; front?: Vec3; pattern?: Vec3 }
  /** how to change the length for other strokes */
  stretch?: StretchSpec
  /** the profile's mounting face (underside), middle of the length: where a gantry kit holds the axis; `length` mm,
   *  the profile body's; `span` the profile proper where the heads are merged into that body (ELGD, EGC-HD): middle
   *  and length of its underside, where the profile mountings go */
  profile?: { origin: Vec3; normal: Vec3; length?: number; span?: { origin: Vec3; length: number } }
  /** the jaw coupling hub on the drive shaft (ELGT-BS, ELGD-BS): its part name, the direction (across the shaft) of
   *  one of its `count` jaws; turned to the kit's `coupling` when assembled */
  coupling?: JawCoupling & { part: string }
  /** electric cylinder (ESBF): the front flange face on the rod axis, `axis` along the travel (out of the face),
   *  `up` = the slide normal; where a guide unit (EAGF) sits */
  front?: Frame
  /** position sensing (ELGD): `lug` = the switch lug's seat on the slide's side face (middle of its two threads,
   *  `axis` out of the face, `up` = slide normal); `slot` = the sensor slot's centre at that face beside the slide
   *  centre at the start position (`axis` out of the face, `up` = travel). ESBF (no lug, a magnet in the piston):
   *  `slot` = the top face's slot at the body's front face, `up` = towards the rod end. `bracket` = the slot an
   *  Omron sensor bracket's slot nuts go in (ELGT-BS: [2]), as `slot`; without it the bracket takes `slot` (ELGD).
   *  `limitsInwards`: Omron limit sensors facing the axis ends, their brackets reaching inwards (ELGD-60, whose heads
   *  and kits an outward bracket would reach) */
  sensor?: { lug?: Frame; slot: Frame; bracket?: Frame; limitsInwards?: boolean }
}
/** A switch lug, proximity switch or switch bracket (data/sensors): `seat` = lug: its face on the slide at its holes
 *  (`axis` away from the slide, `up` towards the slide surface); switch: its top face at the sensing end (`axis` out of
 *  the slot, `up` from the cable end to the sensing end); bracket: its underside at the inner face of the hook that
 *  grips the profile's side, at mid length (`axis` up from the profile's top face, `up` along the travel, the hook
 *  towards axis × up). `without` / `move`: parts of the file left out or moved (file mm) */
export interface SensorMeta {
  seat: Frame
  /** bracket: its sensor slot's opening at mid length, where a switch's seat goes (`axis` / `up` as the seat's); an
   *  Omron bracket (with a lug): where the sensor's seat goes, its `seat` the face on the profile at the slot nuts'
   *  middle (`axis` away from the profile, `up` along the travel); either hole pair (`up` towards the bracket's
   *  middle) */
  slot?: Frame
  /** Omron bracket: the sensor's fixing screws (part names), filed at the `slot` hole pair; moved to the other pair
   *  with the sensor */
  screws?: string[]
  /** Omron sensor: mm from its seat along `up` to its optical axis (the switching point) */
  beam?: number
  /** Omron sensor: its two fixing screws (the drawing named `model`), seated on its mounting ears at `at` (file mm),
   *  `axis` into the holes; drawn where the bracket brings none of its own (`screws`) */
  fixing?: { model: string; at: [number, number, number][]; axis: [number, number, number]; up: [number, number, number] }
  /** switch: its cable stub cut short (the model's runs straight on through the next switch), by `stretchPart` cuts
   *  of `by` mm each where `range` (file mm along `axis`) is clear, the far end (`dir`) moving in */
  trim?: { part: string; axis: 0 | 1 | 2; dir: 1 | -1; cuts: { range: [number, number]; by: number }[] }
  /** lug: how it is fixed with an Omron sensor bracket (EAPM-E24-60-SLS on its spacers, further out) */
  withBracket?: Pick<SensorMeta, 'seat' | 'without' | 'move'>
  /** lug: mm from its centre to its ends along the travel (it covers a switch within) */
  edge?: number
  /** lug sensed from below (SF-EGC-HD-2): mm from its seat along `up` to its flag's underside */
  flag?: number
  /** bracket holding round switches (HWS-EGC, one per axis end): its seat the face on the profile at the slot nuts'
   *  middle (`axis` away from the profile, `up` along its length), `hole` the middle hole's axis on top of its shelf
   *  (`axis` up through it), `holes` mm along `up` from the middle hole to each, `plate` the shelf's thickness there */
  hole?: Frame
  holes?: number[]
  plate?: number
  /** round switch: its two clamping nuts (part name), each `thickness` mm, stacked behind its sensing face in the file
   *  (placements at their faces towards the cable); moved to clamp the bracket's shelf from above and below */
  nuts?: { part: string; thickness: number }
  /** switch: mm from its sensing end to its switching point (the mark on its top face) / to its cable end;
   *  bracket: its length along the travel */
  switchPoint?: number
  length?: number
  without?: string[]
  move?: { parts: string[]; by: Vec3 }
}
/** A guide without drive (data/guides): guide axes take `slide`/`profile`/`stretch` like an axis; the EAGF `mount`,
 *  `yoke` and `stretch` (its guide rods) */
export interface GuideMeta {
  /** mm, stroke of the model in the file */
  stroke: number
  slide?: AxisMeta['slide']
  profile?: AxisMeta['profile']
  /** EAGF: the housing face on the cylinder's front flange, on the guide centre, `axis` towards the yoke plate,
   *  `up` across the guide rods (their plane) */
  mount?: Frame
  /** EAGF: out of the housing's mounting face (the wide face with the four blind holes, the data sheet's plan view) */
  top?: Vec3
  /** EAGF: centre of the yoke plate's front face (the payload's mounting face) at 0 stroke */
  yoke?: Vec3
  stretch?: StretchSpec
}
/** Jaw coupling hub: `jaw` = direction from the shaft line to the centre of one of its `count` jaws */
export interface JawCoupling {
  jaw: Vec3
  count: number
}
/** Gantry kit (data/adapters): the face on the base axis's slide and the one the carried axis's profile sits on */
export interface AdapterMeta {
  /** `axis` from the base slide into the kit, `up` across the carried travel */
  base: Frame
  /** `axis` from the kit towards the carried axis (its slide side), `up` along the carried travel */
  carried: Frame
  /** a profile mounting (EAHF-E24-60-P-B4, a pair of jaws in the file): one jaw (the file's first instance), seated
   *  by the centre of its hole pattern on its underside, `axis` away from the kit, its lip towards −(axis × up) */
  mounting?: Frame
  /** an angle kit's seats for its profile mountings (EHAM-AK-E24: one per B4 jaw on the wall's threads, as the jaw's
   *  `mounting` frame) */
  mountings?: Frame[]
  /** carried axis sizes the kit holds elsewhere than `carried` (EHAM-AK-E24-80-E24-80 with the WD axes): its own
   *  `carried` and `mountings`, and `pin` (file mm), how far the pin the profile rests on moves to that size's hole */
  bySize?: Record<string, { carried: Frame; mountings: Frame[]; pin: [number, number, number] }>
}
/** A custom cross beam (data/adapters/Custom, `joint: 'beam'`) at its reference `length` (mm, along file x from
 *  end A): `base` / `baseB` its end faces on the kits' profile centreline (as the carried profile's drive flange
 *  would sit), `carried` on its front face (the Z pad centre, or the Y drive flange on the Y centreline), `window` the
 *  span along x of the carried axis's holes (cut out before the length change), `yStroke` the Y stroke they are for */
export interface BeamMeta extends AdapterMeta {
  length: number
  baseB: Frame
  window: [number, number]
  yStroke?: number
}
export interface KitMeta {
  axisFace: Frame
  motorFace: Frame
  /** kits meeting the axis's own coupling hub: `jaw` = where one of the axis hub's jaws goes (between the jaws of the
   *  kit's hub facing the axis) */
  coupling?: JawCoupling
  /** the coupling as filed touches the axis: its parts (PRODUCT names) moved `by` mm along `axisFace.axis`, after a
   *  half turn about `axisFace.up` through `flip` (its centre) when its bores are the wrong way round. EAMM-A-D50/-D60/
   *  -S60 filed 43.5 mm beyond the axis face go to the middle between the two faces (`frames.mjs`); others the least
   *  that clears the axis (`couplings.mjs`) */
  couplingShift?: { parts: string[]; by: number; flip?: Vec3 }
  /** axial SA kits with an inspection window: the direction out of the housing face its cover sits on
   *  (`frames.mjs --window`) */
  window?: Vec3
}
export interface GearboxMeta {
  /** output flange (axis / kit side) and input flange (motor side) */
  output: Frame
  input: Frame
  /** Apex: the motors this file's adapter is for (compatibility codes as in `Gearbox.compatibleMotors`); files
   *  without the list carry the Mitsubishi adapter and serve every other motor */
  motors?: string[]
}
export interface ShaftMeta {
  /** mm, nominal length LN of the model in the file */
  length: number
  /** the end face on the motor-side axis (LN/2 from the middle), `axis` along the shaft towards the other end */
  end: Frame
  /** how to change the length for other nominal lengths (the tube between the couplings) */
  stretch: StretchSpec
}
export interface MotorMeta {
  flange: Frame
  /** direction the connector points to, ⟂ the shaft (default `flange.up`) */
  connector?: Vec3
}

export interface Drawing<M = unknown> {
  kind: DrawingKind
  maker: string
  /** data/… path, for messages */
  path: string
  url: string
  partNumber: string | null
  /** model name from the file name */
  model: string
  /** every model name the file stands for (`model` first) */
  names: string[]
  meta: M | null
}

const stepUrls = import.meta.glob<string>('../../data/*/*/Drawings/**/*.{stp,step,STP,STEP}', {
  query: '?url',
  import: 'default',
  eager: true,
})
const metaFiles = import.meta.glob<unknown>('../../data/*/*/Drawings/**/*.json', { import: 'default', eager: true })
// the custom brackets' shop drawings (committed, unlike the makers' PDFs)
const bracketPdfs = import.meta.glob<string>('../../data/adapters/Custom/Drawings/*.pdf', { query: '?url', import: 'default', eager: true })

/** URL of a custom bracket's drawing PDF (`AxisAdapter.drawing`, a data/… path); null when it is not there */
export const bracketDrawingUrl = (path: string | undefined): string | null => (path ? (bracketPdfs[`../../${path}`] ?? null) : null)

/**
 * Part number and model names from the file name: `<partNumber>_<model>` (CADENAS), else the model up to the first
 * `_`, upper case (Mitsubishi: `hg-kr13_`, `hg-ak0136_b_`); an optional `(4)` (400 V class) stands for both names
 * (`hg-jr12k1(4)_` = HG-JR12K1 and HG-JR12K14).
 */
export function parseDrawingPath(
  path: string,
): Pick<Drawing, 'kind' | 'maker' | 'partNumber' | 'model' | 'names' | 'path'> | null {
  const m = /data\/(axes|motors|gearboxes|kits|shafts|adapters|guides|sensors)\/([^/]+)\/Drawings\/(?:.*\/)?([^/]+)\.(?:stp|step)$/i.exec(path)
  if (!m) return null
  const [, kind, maker, base] = m
  const named = /^(\d{5,})_(.+)$/.exec(base)
  const model = named?.[2] ?? base.split('_')[0].toUpperCase()
  const optional = /\((\w+)\)/.exec(model)
  const names = optional
    ? [model.replace(optional[0], ''), model.replace(optional[0], optional[1])]
    : [model]
  return {
    kind: kind as DrawingKind,
    maker,
    path: path.slice(path.indexOf('data/')),
    partNumber: named?.[1] ?? null,
    model: names[0],
    names,
  }
}

export const drawings: Drawing[] = Object.entries(stepUrls).flatMap(([path, url]) => {
  const info = parseDrawingPath(path)
  if (!info) return []
  const meta = metaFiles[path.replace(/\.[^.]+$/, '.json')] ?? null
  return [{ ...info, url, meta }]
})

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** Axis drawings of the axis's type (any stroke), the one needing the least length change first; with a mounting
 *  type (ELGD M / M7) the files of that type only (the profile's underside differs). */
export function axisDrawingsFor(axis: Axis, stroke: number, all = drawings, mounting: AxisMounting | null = null): Drawing<AxisMeta>[] {
  const code = mounting ? mountedTypeCode(axis, mounting) : (axis.typeCode ?? axis.model)
  const re = new RegExp(`^${code.split('…').map(escape).join('\\d+')}$`)
  return (all.filter((d) => d.kind === 'axes' && d.meta && !d.path.includes('/options/') && d.names.some((n) => re.test(n))) as Drawing<AxisMeta>[]).sort(
    (a, b) => Math.abs(a.meta!.stroke - stroke) - Math.abs(b.meta!.stroke - stroke),
  )
}

/** The option files of these type codes (`optionDrawingCodes`), in order; null for a code without one */
export const optionDrawingsFor = (codes: string[], all = drawings): (Drawing<OptionMeta> | null)[] =>
  codes.map((code) => (all.find((d) => d.kind === 'axes' && d.meta && d.path.includes('/options/') && d.names.includes(code)) as Drawing<OptionMeta> | undefined) ?? null)

export interface MotorDrawingMatch {
  drawing: Drawing<MotorMeta>
  /** the file is another option of the same motor (encoder, shaft …), same size */
  otherOptions: boolean
  /** the file is another motor's with the same outline dimensions (`Motor.sameOutline`) */
  sameOutline?: boolean
}

/**
 * The motor's drawing: same model or order code, else (Festo) another option variant of the same motor —
 * the order code adds option letters after the model (EMMT-AS-60-S-HS-RS, -RMY), B = brake, which changes the length.
 */
export function motorDrawingFor(motor: Motor, all = drawings): MotorDrawingMatch | null {
  const list = all.filter((d) => d.kind === 'motors' && d.maker === motor.maker) as Drawing<MotorMeta>[]
  if (motor.maker === 'LS') {
    // LS files: one per outline (`apm-fe09a_k.stp` stands for FE09A, FE06D, FE05G, FE03M: `sameOutline`), keyed shaft,
    // `_k2` with brake; a 48 V motor takes its AC model's
    const base = (motor.sameOutline ?? motor.model).replace(/\s*\((brake|48V)\)/g, '')
    const file = list.find((d) => d.names.includes(base) && /_k2\.[^.]+$/i.test(d.path) === motor.brake)
    return file ? { drawing: file, otherOptions: false, ...(motor.sameOutline ? { sameOutline: true } : {}) } : null
  }
  const exact = list.find(
    (d) =>
      d.names.includes(motor.model) ||
      // Mitsubishi HK lists the voltage class in the model ("HK-KT13W (200V)"), the file name does not
      d.names.includes(motor.model.replace(/\s*\(\d+V\)$/, '')) ||
      (motor.orderCode != null && d.names.includes(motor.orderCode)) ||
      (motor.partNumber != null && d.partNumber === motor.partNumber),
  )
  if (exact) return { drawing: exact, otherOptions: false }
  const outline = motor.sameOutline ? list.find((d) => d.names.includes(motor.sameOutline!)) : null
  if (outline) return { drawing: outline, otherOptions: false, sameOutline: true }
  if (motor.maker === 'Siemens') {
    const variant = list.find((d) => d.names.some((n) => siemensVariant(motor.model, n)))
    return variant ? { drawing: variant, otherOptions: true } : null
  }
  if (motor.maker !== 'Festo') return null
  const base = motor.brake ? motor.model.replace(/-B$/, '') : motor.model
  const variant = list.find((d) => {
    if (!d.model.startsWith(`${base}-`)) return false
    const options = d.model.slice(base.length + 1)
    return !options.includes('-') && options.includes('B') === motor.brake
  })
  return variant ? { drawing: variant, otherOptions: true } : null
}

/**
 * Siemens files name the full order number (`1FK2102-1AG10-0MA0_3D_en.STP`), the 1FK2 data a shorter one: it stops
 * at the brake digit (`1FK2102-1AG1` = with brake; the file adds shaft end, protection and encoder). 1FL6 models are
 * matched exactly. A supply suffix (`1FK2104-4AF0 (230V)`, the motor's rating on the other supply) is left out.
 */
export function siemensVariant(motorModel: string, name: string): boolean {
  const model = motorModel.replace(/\s*\(\d+V\)$/, '')
  return /^1FK2/.test(model) && name.startsWith(model) && name.length > model.length
}

export const kitDrawingFor =(kit: Kit, all = drawings) =>
  (all.find(
    (d) => d.kind === 'kits' && (d.names.includes(kit.product) || (kit.partNumber != null && d.partNumber === kit.partNumber)),
  ) as Drawing<KitMeta> | undefined) ?? null

/** A guide's drawing (any of its part numbers: module number or a standard stroke's), the stroke nearest first */
export function guideDrawingFor(guide: GuideUnit, stroke: number, all = drawings): Drawing<GuideMeta> | null {
  const numbers = new Set([guide.moduleNumber, ...Object.values(guide.strokePartNumbers ?? {})])
  const list = all.filter((d) => d.kind === 'guides' && d.meta && d.partNumber && numbers.has(d.partNumber)) as Drawing<GuideMeta>[]
  return list.sort((a, b) => Math.abs(a.meta!.stroke - stroke) - Math.abs(b.meta!.stroke - stroke))[0] ?? null
}

/** A switch lug's or proximity switch's drawing by part number, else the drawing of the model with the same outline */
export const sensorDrawingFor = (part: SensorPart, all = drawings) => {
  const list = all.filter((d) => d.kind === 'sensors' && d.meta) as Drawing<SensorMeta>[]
  return (
    list.find((d) => d.partNumber === part.partNumber) ??
    // files named by model alone (Omron)
    list.find((d) => d.partNumber == null && d.maker === part.maker && d.names.includes(part.model)) ??
    (part.sameOutline ? list.find((d) => d.names.includes(part.sameOutline!)) : null) ??
    null
  )
}

export const shaftDrawingFor = (shaft: ConnectingShaft, all = drawings) =>
  (all.find((d) => d.kind === 'shafts' && d.meta && d.partNumber === shaft.partNumber) as Drawing<ShaftMeta> | undefined) ?? null

/**
 * By model or part number; Apex files are named by size, stage and motor adapter (`AB0421-P0401100102` = AB042,
 * 1 stage), not by ratio, so `AB042-3` takes the file starting `AB0421-`: the one whose adapter is for the motor
 * (`GearboxMeta.motors`), else the one without a motor list (Mitsubishi adapter, Apex Design Tool).
 */
export function gearboxDrawingFor(gearbox: Gearbox, motor: Motor | null = null, all = drawings): Drawing<GearboxMeta> | null {
  const apex = gearbox.maker === 'Apex' ? `${gearbox.model.replace(/-\d+$/, '')}${gearbox.stage ?? (gearbox.ratio > 10 ? 2 : 1)}-` : null
  const list = all.filter(
    (d) =>
      d.kind === 'gearboxes' &&
      (d.names.includes(gearbox.model) ||
        (gearbox.partNumber != null && d.partNumber === gearbox.partNumber) ||
        (apex != null && d.maker === 'Apex' && d.model.startsWith(apex))),
  ) as Drawing<GearboxMeta>[]
  const forMotor = (d: Drawing<GearboxMeta>) => motor != null && !!d.meta?.motors?.some((c) => namesMotor(motor.model, c))
  return list.find(forMotor) ?? list.find((d) => !d.meta?.motors) ?? null
}

/** A gantry kit's drawing by part number; a custom bracket (no part number) by its model (`<id>_<model>.stp`) */
export const adapterDrawingFor = (adapter: AxisAdapter, all = drawings) =>
  (all.find(
    (d) =>
      d.kind === 'adapters' &&
      d.meta &&
      (adapter.partNumber != null ? d.partNumber === adapter.partNumber : d.partNumber == null && d.names.includes(adapter.model)),
  ) as Drawing<AdapterMeta> | undefined) ?? null

/** The drawing of the profile mounting a gantry kit is ordered with (`accessories` or its `clamp`, by part number; a
 *  `mounting` frame in its JSON): EAHF-E24-60-P-B4 on an EHAM-AK-E24, EAHF-L2-45-P on an EHAM-AK-L9 */
export function mountingDrawingFor(adapter: AxisAdapter, all = drawings): { model: string; drawing: Drawing<AdapterMeta> } | null {
  for (const a of [...adapter.accessories, ...adapter.carried.flatMap((c) => c.clamp?.mountings ?? [])]) {
    const d = all.find((d) => d.kind === 'adapters' && d.partNumber === a.partNumber && (d.meta as AdapterMeta | null)?.mounting)
    if (d) return { model: a.model, drawing: d as Drawing<AdapterMeta> }
  }
  return null
}
