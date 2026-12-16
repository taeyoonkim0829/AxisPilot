// Axis sizing: motion profile, required force/torque at the axis drive shaft,
// guide load comparison value, deflection and life. Motor-independent.
import { axisSeries, type AdditionalSlide, type Axis, type AxisMounting, type BeltMaterial, type ConnectingShaft, type EncoderCode, type GuideUnit, type SensorContact, type SensorPart } from '../data/types'
import { curveAt } from './curve'
import { dwellPhase, jerkOf, moveProfile, samplePhases, type MoveProfile, type Phase } from './motionProfile'
import { cylinderGuideFor, eagfLoads, guideAxisFor, guideChecks, guideFv, type GuideFit } from './guideSelection'
import { connectingShaftFor, noShaftCheck, shaftChecks, type ShaftFit } from './shaftSelection'
import { check, guidePositions, verticalForward, worstStatus, type Check, type ParallelMode, type Requirements, type Settings, type Status } from './types'

export const G = 9.81
/** N/mm², aluminium profile (Excel deflection sheet) */
const YOUNGS_MODULUS = 70000
/** Reference distance of the guide load comparison value [km] */
const GUIDE_REFERENCE_LIFE_KM = 5000
/** Ball screw life below this is shown in red [km] */
export const SCREW_LIFE_MIN_KM = 5000

export interface AxisSample {
  /** m/s, signed (+ = forward; vertical: see `verticalForward`) */
  v: number
  /** m/s² */
  a: number
  dir: 1 | -1 | 0
  dt: number
  move: number
  /** rad/s and rad/s² at the axis drive shaft */
  omega: number
  alpha: number
  /** Nm at the axis drive shaft, before drive efficiency */
  torque: number
  /** N the drive must apply to the slide */
  force: number
  /** N, process force from pressing (`Phase.load`) */
  load: number
}

/** Drive-shaft load for one kinematic state */
export type DriveState = Pick<AxisSample, 'omega' | 'alpha' | 'torque' | 'force'>

/** ball screw diameter and pitch in one: Ø16×10 mm */
export const screwSize = (diameter: number, pitch: number) => `Ø${diameter}×${pitch} mm`

export interface InfoItem {
  label: string
  value: number
  unit: string
  /** Korean source text with `{name}` placeholders filled from `noteArgs` */
  note?: string
  noteArgs?: Record<string, string | number>
  /** shown in red (ball screw life under SCREW_LIFE_MIN_KM) */
  alert?: boolean
  /** shown in place of value and unit (ball screw Ø16×10 mm) */
  text?: string
}

export interface AxisEvaluation {
  axis: Axis
  /** Model and order number for the required stroke */
  order: AxisOrder
  /** ordered with its ball screw support (`Settings.spindleSupport`, above the stroke it is offered at) */
  spindleSupport: boolean
  status: Status
  checks: Check[]
  info: InfoItem[]
  /** Forward move (vertical: up, or down when pressing top-down); with pressing the approach move (the press move when there is none) */
  profile: MoveProfile
  /** Return move */
  backProfile: MoveProfile
  /** Press move and hold at the end of the forward move; null without pressing */
  press: { profile: MoveProfile; distance: number; force: number; holdTime: number } | null
  /** The cycle: forward, dwell, return, dwell; pressing: forward (approach, press, hold), dwell, return, dwell */
  cyclePhases: Phase[]
  /** One move with the dwell at its end, for the forward / return views */
  forwardPhases: Phase[]
  backPhases: Phase[]
  /** m/s, highest velocity of the cycle */
  peakVelocity: number
  /** Drive-shaft load at velocity v [m/s] and acceleration a [m/s²] while moving in direction dir, with process force load [N] */
  driveAt: (v: number, a: number, dir: 1 | -1 | 0, load?: number) => DriveState
  cycleTime: number
  /** payload + slide, kg */
  movingMass: number
  /** mm per revolution of the axis drive shaft */
  feed: number
  efficiency: number
  /** kg·cm² at the axis drive shaft (Festo J0 + JH·stroke + JL·payload); with a connecting shaft both axes and the shaft */
  inertia: number
  /** Drive-shaft samples of what the motor drives (both axes with a connecting shaft) */
  samples: AxisSample[]
  guideFv: number
  axisMass: number
  /** Axis arrangement (single axis, two axes, LM guides) */
  layout: ParallelLayout
  /** Additional slides and belt material; null for an axis without such options */
  options: AxisOptions | null
  /** the profile mounting the axis is held by (`profileMountingFor`), ordered by the support (`profileMountingCount`) */
  profileMounting: ProfileMounting | null
  /** Nm, no-load torque at the axis drive shaft (with the chosen belt) */
  noLoadTorque: number
  /** twinShaft: the Festo KSK connecting shaft fitted between the axes; null without one */
  shaft: ShaftFit | null
  /** the guide without drive: EAGF on an ESBF with the Festo guide (축 구성 가이드 축), or the guide axes (EGC-FA / ELFD) in place of
   *  the LM guides; null without one */
  guide: GuideFit | null
  /** position sensing (`Settings.sensors`): the switch lug on the slide and the proximity switches, one per end
   *  position; null when off or the axis has none */
  sensing: Sensing | null
}

/** − limit at the start end, + limit at the far end, home beside the − limit (towards +) */
export type SwitchRole = 'limitMinus' | 'limitPlus' | 'home'
export interface Sensing {
  /** the switch lug on the slide; null where the switches sense a magnet in the piston (ESBF) */
  lug: SensorPart | null
  /** the mounting kit holding each switch on the profile (ESBF: SMB-8-FENG, one per switch); null where the
   *  switches go into the profile's slot */
  bracket: SensorPart | null
  /** the proximity switches, − limit, + limit, then home when used */
  switches: { role: SwitchRole; part: SensorPart }[]
}

/**
 * The switch lug and the proximity switches listed for this axis (family, variant, size, drive) with the chosen
 * output and contacts: a limit switch at each end, a home switch when `homeContact` is set; null when there is none.
 * Axes whose switches sense the piston's magnet (ESBF) have no lug in the data. A maker without switches for the axis
 * (Omron, Festo M8 kept from another series or an old link) falls back to Festo's, so the sensors are still drawn.
 */
export function sensingFor(
  axis: Axis,
  sensors: SensorPart[],
  settings: Pick<Settings, 'sensorOutput' | 'limitContact' | 'homeContact'> & Partial<Pick<Settings, 'sensorMaker'>>,
): Sensing | null {
  const maker = settings.sensorMaker ?? 'Festo'
  // the switches of the chosen maker, the lug and bracket serving them
  const fits = (s: SensorPart) =>
    (s.systems ?? [s.role === 'sensor' ? s.maker : 'Festo']).includes(maker) &&
    s.axes.some((a) => a.family === axis.family && a.variant === axis.variant && a.size === axis.size && a.drive === axis.drive)
  const lug = sensors.find((s) => s.role === 'lug' && fits(s)) ?? null
  const bracket = sensors.find((s) => s.role === 'bracket' && fits(s)) ?? null
  const pick = (contact: SensorContact) =>
    sensors.find((s) => s.role === 'sensor' && fits(s) && s.output === settings.sensorOutput && (s.contact == null || s.contact === contact))
  const limit = pick(settings.limitContact)
  const home = settings.homeContact ? pick(settings.homeContact) : null
  if (!limit || (settings.homeContact && !home)) return maker === 'Festo' ? null : sensingFor(axis, sensors, { ...settings, sensorMaker: 'Festo' })
  return {
    lug,
    bracket,
    switches: [
      { role: 'limitMinus', part: limit },
      { role: 'limitPlus', part: limit },
      ...(home ? [{ role: 'home' as const, part: home }] : []),
    ],
  }
}

/** How many sensor brackets the sensing takes: one per switch, or one per axis end (`perEnd`, HWS-EGC) */
export const bracketCount = (sensing: Sensing) => (sensing.bracket?.perEnd ? 2 : sensing.switches.length)

const switchModels = (sensing: Sensing) => [...new Set(sensing.switches.map((s) => s.part.model))].join(' + ')

/** Order options of an axis from the settings */
export interface AxisOptions {
  /** type codes of the additional slides, in type code order (ZL; KL, KR) */
  slides: string[]
  /** mm the working stroke loses to them (slide length + gap each): the ordered stroke is that much longer */
  extension: number
  /** mm, per additional slide (as `slides`): its distance from the slide, from the entered centre spacing
   *  (`Settings.slidePitch`, KR of both: `slidePitchRight`), at least the axis minimum */
  gaps: number[]
  /** m, per additional slide: centre distance from the slide */
  pitches: number[]
  /** the chosen belt material; null when the axis has no choice */
  belt: BeltMaterial | null
  /** the chosen mounting type; null = the standard profile slots with clamping jaws */
  mounting: AxisMounting | null
  /** the lubrication adapter C (EGC) */
  lubrication: boolean
  /** EGC: the protected slide GP / GQ, the motor on the right (EGC-BS MR), the clamping unit; EGC, EGC-HD, ELGD: the
   *  displacement encoder and (EGC-HD, ELGD) its attachment position; ELGD: the lubrication nipple GN; ELGT: the coating */
  protectedSlide?: boolean
  motorRight?: boolean
  encoder?: EncoderCode | null
  encoderPosition?: 'B' | 'F' | null
  clamping?: '1HL' | '1HR' | '2H' | null
  nipple?: boolean
  coating?: string | null
  /** ELGT: Festo Korea special options (`Axis.saOptions`), only the combinations of its RFQ table; `special` when any
   *  makes it a special type (`number` its SA number where the table has one); the central lubrication is a kit of its own */
  sa?: {
    coating: 'CP1' | 'CP2' | null
    cover: boolean
    key: boolean
    lubrication: boolean
    special: boolean
    number: string | null
  } | null
}

/**
 * Whether an axis can be ordered with the chosen mounting type: only ELGD has one, so other families stay; ELGD axes
 * without it leave the list, unless none of the listed axes offers it (the choice hidden: it shows 표준 and nothing changes).
 */
export function offersMounting(axis: Axis, settings: Settings, listed: Axis[]): boolean {
  const code = settings.axisMounting
  if (!code || axis.family !== 'ELGD' || !listed.some((a) => a.mountings?.[code] != null)) return true
  return axis.mountings?.[code] != null
}

/**
 * A profile mounting holding the axis by its profile (ELGD on its standard mounting, EGC, EGC-HD; data sheets): its
 * order data (one order unit: a pair of clamps, or one central support), `mass` kg of one, `length` mm along the travel and, for a pair of clamps on the profile's sides, `spacing` = their hole
 * spacing B3 across the profile, with `fileSpacing` the B3 of the size its file is set for (moved apart in the drawing)
 */
export interface ProfileMounting {
  model: string
  partNumber: string
  mass: number
  length: number
  spacing: number | null
  fileSpacing: number | null
}
const clampPair = (model: string, partNumber: string, mass: number, length: number, fileSpacing: number) => (spacing: number): ProfileMounting => ({ model, partNumber, mass, length, spacing, fileSpacing })
const EAHF_E24 = clampPair('EAHF-E24-60-P', '8197132', 0.071, 70, 72.5)
// ELGT-BS / ELGT-TB data sheets: one type for every size (B3 103 / 133 / 173); its file is set to B3 58
const EAHF_L2 = clampPair('EAHF-L2-45-P', '4835728', 0.035, 53, 58)
// the short one (L1 19, no centre hole), same hole spacing B3
const EAHF_L2_S = clampPair('EAHF-L2-45-P-S', '5184133', 0.006, 19, 58)
const MUE_50 = clampPair('MUE-50', '558042', 0.02, 40, 54)
const MUE_70 = clampPair('MUE-70/80', '558043', 0.08, 52, 79)
const MUE_120 = clampPair('MUE-120/185', '558044', 0.29, 90, 135)
const centralSupport = (model: string, partNumber: string, mass: number, length: number): ProfileMounting => ({ model, partNumber, mass, length, spacing: null, fileSpacing: null })
/** by series (EGC: by the choice) and size */
const PROFILE_MOUNTINGS: Record<'ELGD' | Settings['elgtMounting'] | 'EGC-HD' | Settings['egcMounting'], Record<number, ProfileMounting>> = {
  ELGD: { 60: EAHF_E24(72.5), 80: EAHF_E24(92.5), 100: EAHF_E24(112.5), 120: EAHF_E24(132.5) },
  'EAHF-L2-45-P': { 90: EAHF_L2(103), 120: EAHF_L2(133), 160: EAHF_L2(173) },
  'EAHF-L2-45-P-S': { 90: EAHF_L2_S(103), 120: EAHF_L2_S(133), 160: EAHF_L2_S(173) },
  MUE: { 50: MUE_50(54), 70: MUE_70(79), 80: MUE_70(92), 120: MUE_120(135), 185: MUE_120(201) },
  'EGC-HD': { 125: MUE_70(134), 160: MUE_70(172), 220: MUE_120(239) },
  'EAHF-L5': {
    70: centralSupport('EAHF-L5-70-P', '2349256', 0.113, 35),
    80: centralSupport('EAHF-L5-80-P', '3535188', 0.123, 35),
    120: centralSupport('EAHF-L5-120-P', '2410274', 0.384, 50),
  },
}

/** The profile mounting an axis is held by: ELGD on its standard mounting (none with M / M7), EGC by
 *  `Settings.egcMounting` (MUE where no EAHF-L5 fits the size), EGC-HD MUE, ELGT by `Settings.elgtMounting`; none for the other families */
export function profileMountingFor(axis: Axis, settings: Pick<Settings, 'egcMounting'> & Partial<Pick<Settings, 'elgtMounting'>>, options: AxisOptions | null): ProfileMounting | null {
  const size = axis.size ?? 0
  const series = axisSeries(axis)
  if (series === 'ELGD') return options?.mounting ? null : (PROFILE_MOUNTINGS.ELGD[size] ?? null)
  if (series === 'ELGT') return PROFILE_MOUNTINGS[settings.elgtMounting ?? 'EAHF-L2-45-P'][size] ?? null
  if (series === 'EGC-HD') return PROFILE_MOUNTINGS['EGC-HD'][size] ?? null
  if (series === 'EGC') return (settings.egcMounting === 'EAHF-L5' ? PROFILE_MOUNTINGS['EAHF-L5'][size] : null) ?? PROFILE_MOUNTINGS.MUE[size] ?? null
  return null
}

/**
 * How many profile mountings (pairs) an ELGD on its standard mounting takes, by the support (the user's rule,
 * 2026-12-11; the data sheets give only the support spacing graphs): 바닥 지지 a pair at each end up to 500 mm stroke and
 * one more per further 500 mm started (501–1000 mm: 3, 1001–1500 mm: 4 …), 양단 지지 the two ends, 외팔보 one
 */
export function profileMountingCount(support: Settings['support'], stroke: number): number {
  if (support === 'cantilever') return 1
  return support === 'floor' ? 2 + Math.ceil(Math.max(0, stroke - 500) / 500) : 2
}

/** mm, the working stroke the axis takes with its options */
export const maxStrokeOf = (axis: Axis, options: AxisOptions | null) =>
  (options?.mounting && axis.mountings?.[options.mounting]) || axis.maxStroke

/**
 * Whether an axis can be ordered with the lubrication adapter: only EGC has one, so other families stay; EGC axes
 * without it (EGC-50) leave the list.
 */
export const offersLubrication = (axis: Axis, settings: Settings) =>
  !settings.lubricationAdapter || axis.family !== 'EGC' || axis.lubricationAdapter != null

/** Likewise the other order options: axes of a family offering the chosen one that lack it (EGC-50, EGC 185 and
 *  EGC-HD-125 for GP / GQ, EGC-50 for the encoder, GV and EGC-HD for the clamping unit …) leave the list; the families
 *  without the option at all stay */
export const offersEgcOptions = (axis: Axis, settings: Settings) =>
  (!settings.protectedSlide || axis.family !== 'EGC' || !!axis.protectedSlide) &&
  (settings.encoder === 'none' || (axis.family !== 'EGC' && axis.family !== 'ELGD') || axis.encoder != null) &&
  (settings.clamping === 'none' || axis.family !== 'EGC' || axis.id.startsWith('EGC-HD') || axis.clamping != null)

/** Axes of the chosen families and drive that offer an additional slide: the choice is shown (and applies) when any do */
export const slideAxes = (all: Axis[], settings: Settings) =>
  all.filter((a) => a.additionalSlide && settings.families.includes(axisSeries(a)) && settings.drives.includes(a.drive))

/**
 * Whether an axis can be ordered with the chosen additional slide: with one chosen, axes without it (ELGT-TB,
 * EGC-HD …) or, for both, without both leave the list. `choices` = `slideAxes`: while none of them offers the chosen
 * side (the choice hidden, or both on ELGT / ELGD only) it shows 없음 and nothing changes.
 */
export function offersSlides(axis: Axis, settings: Settings, choices: Axis[]): boolean {
  const side = settings.additionalSlide
  if (side === 'none' || !choices.some((a) => side !== 'both' || a.additionalSlide!.both)) return true
  return axis.additionalSlide != null && (side !== 'both' || axis.additionalSlide.both)
}

/** mm, the main and the additional slide's lengths, with the lubrication adapters when ordered (data sheet GK-C / L17) */
const slideLengths = (axis: Axis, lubrication: boolean) => {
  const adapter = lubrication ? axis.lubricationAdapter : null
  const extra = adapter?.additionalSlideLength ?? axis.additionalSlide!.length
  return { main: adapter?.slideLength ?? axis.slideLength ?? axis.additionalSlide!.length, extra }
}

/** mm, half of both slide lengths: the centre spacing of the main and an additional slide with no gap between them */
const halfSlides = (axis: Axis, lubrication: boolean) => {
  const { main, extra } = slideLengths(axis, lubrication)
  return (main + extra) / 2
}

/** mm, the closest centre spacing of the main and an additional slide (the axis minimum distance between them); null
 *  without the option */
export const minSlidePitch = (axis: Axis, lubrication = false): number | null =>
  axis.additionalSlide ? halfSlides(axis, lubrication) + axis.additionalSlide.gap : null

export function axisOptions(axis: Axis, settings: Settings): AxisOptions | null {
  const extra = axis.additionalSlide
  const materials = axis.beltMaterials
  const more = axis.encoder || axis.protectedSlide || axis.clamping || axis.lubricationNipple || axis.coating || axis.saOptions
  const coating = settings.coating ? (axis.coating ?? null) : null
  if (!extra && !materials?.length && !axis.mountings && !axis.lubricationAdapter && !more) return null
  const lubrication = settings.lubricationAdapter && axis.lubricationAdapter != null
  // the clamping unit goes with neither additional slides nor GV (its data only on GK); GP / GQ not with C
  const clamping = settings.clamping !== 'none' && axis.clamping ? settings.clamping : null
  const clamp = clamping ? axis.clamping![clamping === '2H' ? '2H' : '1H'] : null
  // the series' own code: a choice carried over from another series (M1 on an ELGD) takes the axis's first
  const encoder = axis.encoder && settings.encoder !== 'none' ? (axis.encoder.codes.includes(settings.encoder) ? settings.encoder : axis.encoder.codes[0]) : null
  // ELGD: no additional slide with the ball screw support (the user's rule, 2026-12-14)
  const supported = axis.family === 'ELGD' && settings.spindleSupport && axis.spindleSupport != null
  const side = clamping || supported ? 'none' : settings.additionalSlide
  const slides =
    !extra || side === 'none' ? [] : side === 'both' ? (extra.both ? [extra.left, extra.right] : []) : [side === 'left' ? extra.left : extra.right]
  const chosen = settings.beltMaterial[axis.family]
  // centre spacing = half of both slide lengths + the distance between them
  const half = extra ? halfSlides(axis, lubrication) : 0
  const extraLength = extra ? slideLengths(axis, lubrication).extra : 0
  const gaps = extra ? slides.map((_, i) => Math.max((i === 1 ? settings.slidePitchRight : settings.slidePitch) - half, extra.gap)) : []
  return {
    slides,
    extension: (extra ? gaps.reduce((sum, gap) => sum + extraLength + gap, 0) : 0) + (clamp?.length ?? 0),
    gaps,
    pitches: gaps.map((gap) => (half + gap) / 1000),
    belt: materials?.length ? (materials.find((m) => m.code === chosen) ?? materials[0]) : null,
    mounting: settings.axisMounting && axis.mountings?.[settings.axisMounting] != null ? settings.axisMounting : null,
    lubrication,
    protectedSlide: !!axis.protectedSlide && settings.protectedSlide && !lubrication,
    motorRight: settings.motorSide === 'MR' && /-ML-/.test(axis.typeCode ?? ''),
    encoder,
    encoderPosition: encoder && axis.encoder!.position ? settings.encoderPosition : null,
    clamping,
    nipple: !!axis.lubricationNipple && settings.lubricationNipple,
    coating,
    sa: saOptionsOf(axis, settings, coating, slides.length > 0),
  }
}

/** The special options chosen that the axis offers, as Festo Korea's table combines them (`saOptions.combinations` of
 *  coating, PC, DK and AR): DK, then PC, then the Raydent coating are dropped until the choice is one of them (AR
 *  stays); none with an additional slide (the table has no such combination); null when none applies */
function saOptionsOf(axis: Axis, settings: Settings, ar: string | null, slides: boolean): AxisOptions['sa'] {
  const sa = axis.saOptions
  if (!sa) return null
  let coating = !slides && settings.saCoating !== 'none' && sa.coatings?.includes(settings.saCoating) ? settings.saCoating : null
  let cover = !slides && !!sa.cover && settings.pcCover
  let key = !slides && !!sa.key && settings.shaftKey
  const combo = () => [coating, cover && 'PC', key && 'DK', ar].filter(Boolean).join('-')
  const fits = () => !combo() || !sa.combinations || sa.combinations.includes(combo())
  if (!fits()) key = false
  if (!fits()) cover = false
  if (!fits()) coating = null
  const lubrication = !!sa.lubricationPart && settings.centralLubrication === true
  const special = !!(coating || cover || key || (ar && sa.ar))
  if (!special && !lubrication) return null
  const number = special ? (sa.numbers?.[combo()] ?? null) : null
  return { coating, cover, key, lubrication, special, number }
}

type SaChoice = Pick<Settings, 'saCoating' | 'pcCover' | 'shaftKey' | 'coating'>

/** The special options with one of them changed and the others moved to the nearest combination of Festo Korea's
 *  table that holds the change (fewest other changes; no option at all is always one); a special option (not AR)
 *  clears the additional slide, which the table combines with none */
export function withSaChoice(sa: Axis['saOptions'], settings: Settings, change: Partial<SaChoice>): Settings {
  const next = { ...settings, ...change }
  if (!sa?.combinations) return next
  const parse = (combo: string): SaChoice => {
    const t = combo ? combo.split('-') : []
    return { saCoating: t.includes('CP2') ? 'CP2' : t.includes('CP1') ? 'CP1' : 'none', pcCover: t.includes('PC'), shaftKey: t.includes('DK'), coating: t.includes('AR') }
  }
  const fields = Object.keys(change) as (keyof SaChoice)[]
  const others = (['saCoating', 'pcCover', 'shaftKey', 'coating'] as const).filter((f) => !fields.includes(f))
  const fit = ['', ...sa.combinations]
    .map(parse)
    .filter((c) => fields.every((f) => c[f] === next[f]))
    .map((c) => ({ c, cost: others.filter((f) => c[f] !== next[f]).length }))
    .sort((a, b) => a.cost - b.cost)[0]?.c
  if (!fit) return settings
  const special = fit.saCoating !== 'none' || fit.pcCover || fit.shaftKey
  return { ...next, ...fit, ...(special && fields.some((f) => f !== 'coating') ? { additionalSlide: 'none' as const } : {}) }
}

/** Type code with the options in the data sheets' order: additional slides, (EGC-HD: the belt material), the
 *  lubrication nipple / adapter, the mounting type, the encoder and its position, the clamping unit, the coating, then
 *  the belt material (its last position) and ELGT-TB's -CS */
function optionCode(axis: Axis, template: string, options: AxisOptions | null): string {
  if (!options) return template
  const standard = axis.beltMaterials?.[0]?.code
  let base = standard && template.endsWith(`-${standard}`) ? template.slice(0, -standard.length - 1) : template
  const cs = base.endsWith('-CS')
  if (cs) base = base.slice(0, -3)
  const beltEarly = axisSeries(axis) === 'EGC-HD'
  if (options.motorRight) base = base.replace('-ML-', '-MR-')
  if (options.protectedSlide) base = base.replace(/-GK$/, '-GP').replace(/-GV$/, '-GQ')
  const belt = options.belt ? options.belt.code : standard
  const sa = options.sa
  // Festo Korea's special type: the RFQ table's configured type (ELGT-TB without -CS), no additional slide
  if (sa?.special)
    return [base, ...(sa.coating ? [sa.coating] : []), ...(sa.cover ? ['PC'] : []), ...(sa.key ? ['DK'] : []), ...(options.coating ? [options.coating] : [])].join('-')
  return [
    base,
    ...options.slides,
    ...(beltEarly && belt ? [belt] : []),
    ...(options.nipple ? ['GN'] : []),
    ...(options.lubrication ? ['C'] : []),
    ...(options.mounting ? [options.mounting] : []),
    ...(options.encoder ? [options.encoder] : []),
    ...(options.encoderPosition ? [options.encoderPosition] : []),
    ...(options.clamping ? [options.clamping, 'PN'] : []),
    ...(options.coating ? [options.coating] : []),
    ...(!beltEarly && belt ? [belt] : []),
    ...(cs ? ['CS'] : []),
  ].join('-')
}

/**
 * The option files to draw the ordered options from (scripts/festo-cad/options.test.ts): each option alone in the
 * type code at stroke 500, as PARTdataManager exported it; M2 drawn as M1 (the same head)
 */
export function optionDrawingCodes(axis: Axis, options: AxisOptions | null): string[] {
  if (!options || !axis.typeCode) return []
  const none: AxisOptions = { slides: [], extension: 0, gaps: [], pitches: [], belt: null, mounting: null, lubrication: false }
  const one = (o: Partial<AxisOptions>) => optionCode(axis, axis.typeCode!.replace('…', '500'), { ...none, ...o })
  return [
    ...(options.protectedSlide ? [one({ protectedSlide: true })] : []),
    ...(options.motorRight ? [one({ motorRight: true })] : []),
    ...(options.nipple ? [one({ nipple: true })] : []),
    ...(options.lubrication ? [one({ lubrication: true })] : []),
    ...(options.encoder && axis.encoder ? [one({ encoder: axis.encoder.codes[0], encoderPosition: options.encoderPosition ?? null })] : []),
    ...(options.clamping ? [one({ clamping: options.clamping })] : []),
    ...(options.coating ? [one({ coating: options.coating })] : []),
    // central lubrication: Festo Korea's file per size (the slide is the same for every pitch and stroke), filed as -LV
    ...(options.sa?.lubrication ? [`${axis.typeCode.split('-…')[0]}-LV`] : []),
  ]
}

/** The type code with a mounting type (ELGD `…-0H-M-PU2`, `…-0H-5P-M`), as ordered: its drawing's name */
export const mountedTypeCode = (axis: Axis, mounting: AxisMounting) =>
  optionCode(axis, axis.typeCode ?? axis.model, { slides: [], extension: 0, gaps: [], pitches: [], belt: null, mounting, lubrication: false })

/** Options that leave the standard product (no additional slide, the type code's belt, standard mounting) */
const customised = (axis: Axis, options: AxisOptions | null) =>
  !!options &&
  (options.slides.length > 0 ||
    options.mounting != null ||
    options.lubrication ||
    !!options.protectedSlide ||
    !!options.motorRight ||
    options.encoder != null ||
    options.clamping != null ||
    !!options.nipple ||
    options.coating != null ||
    !!options.sa?.special ||
    (options.belt != null && options.belt !== axis.beltMaterials?.[0]))

/**
 * Loads on the most loaded of several slides on one guide carrying the payload as a rigid plate: slides at
 * `positions` along the travel (m, centred on the payload's x reference). Pitch and yaw moments become opposing
 * normal and lateral forces across the slides; the rolling moment is shared.
 */
export function slideGroupLoads(loads: GuideLoads, positions: number[]): GuideLoads {
  const n = positions.length
  if (n < 2) return loads
  const spread = positions.reduce((s, p) => s + p * p, 0)
  const far = Math.max(...positions.map(Math.abs))
  return { Fy: loads.Fy / n + (loads.Mz * far) / spread, Fz: loads.Fz / n + (loads.My * far) / spread, Mx: loads.Mx / n, My: 0, Mz: 0 }
}

/** What to order for an axis and a required stroke. */
export interface AxisOrder {
  /** Type code with the ordered stroke filled in, else the data model name */
  model: string
  partNumber: string | null
  /** mm, the ordered stroke; null when the axis is not ordered by stroke here */
  stroke: number | null
  /** true when no standard stroke fits and the stroke is configured (modular product system) */
  modular: boolean
}

/**
 * Axes of the modular product system are ordered at the required stroke: a whole mm within its variable range,
 * else the next of its fixed strokes (ELGT-BS has only fixed ones, 50 mm apart). That stroke takes its standard
 * part number when it is a standard stroke, else the module number. Axes without a module number (ELGT-TB-…-CS)
 * round up to the next standard stroke, and so does every axis with `standardOnly` (the modular stroke only when no
 * standard stroke is long enough; with order options by module number, at the standard stroke). Axes without order data keep their data model name.
 */
export function axisOrder(axis: Axis, stroke: number, options: AxisOptions | null = null, standardOnly = false): AxisOrder {
  const template = axis.typeCode ?? axis.model
  if (!template.includes('…') || !(axis.strokePartNumbers || axis.moduleNumber)) {
    return { model: axis.model, partNumber: null, stroke: null, modular: false }
  }
  // Festo Korea's special type: at the next of the strokes its table lists (ELGT-BS: the fixed ones, ELGT-TB: the
  // standard ones), its SA number where one exists
  if (options?.sa?.special) {
    const lengths = axis.moduleStrokes?.fixed ?? Object.keys(axis.strokePartNumbers ?? {}).map(Number).sort((a, b) => a - b)
    const wanted = Math.max(stroke + options.extension, options.slides.length ? (axis.additionalSlide?.minStroke ?? 0) : 0)
    const ordered = lengths.find((s) => s >= wanted) ?? Math.ceil(wanted)
    return { model: optionCode(axis, template, options).replace('…', String(ordered)), partNumber: options.sa.number, stroke: ordered, modular: false }
  }
  // Options are configured in the modular product system; additional slides lengthen the ordered stroke.
  const parts = customised(axis, options) ? {} : (axis.strokePartNumbers ?? {})
  const strokes = Object.keys(parts)
    .map(Number)
    .sort((a, b) => a - b)
  const floor = options?.slides.length ? (axis.additionalSlide?.minStroke ?? 0) : 0
  const wanted = Math.max(stroke + (options?.extension ?? 0), floor)
  // with options (additional slides …) the axis is configured by module number; `standardOnly` still rounds its
  // stroke (lengthened by the slides) up to the next standard stroke
  const lengths = Object.keys(axis.strokePartNumbers ?? {})
    .map(Number)
    .sort((a, b) => a - b)
  const nextLength = standardOnly && axis.moduleNumber && customised(axis, options) ? lengths.find((s) => s >= wanted) : undefined
  if (nextLength != null)
    return { model: optionCode(axis, template, options).replace('…', String(nextLength)), partNumber: axis.moduleNumber!, stroke: nextLength, modular: false }
  const configured = axis.moduleNumber ? moduleStroke(axis.moduleStrokes, wanted) : null
  const next = strokes.find((s) => s >= stroke)
  const standard = configured == null || (standardOnly && next != null) ? next : strokes.find((s) => s === configured)
  const ordered = standard ?? configured ?? Math.ceil(stroke)
  return {
    model: optionCode(axis, template, options).replace('…', String(ordered)),
    partNumber: standard != null ? parts[String(standard)] : (axis.moduleNumber ?? null),
    stroke: ordered,
    modular: standard == null,
  }
}

/** Smallest stroke the modular product system takes for the required one (rounded up to a whole mm otherwise). */
function moduleStroke(strokes: Axis['moduleStrokes'], stroke: number) {
  const whole = Math.ceil(stroke)
  if (!strokes) return whole
  const [min, max] = strokes.variable ?? [Infinity, -Infinity]
  if (whole <= max) return Math.max(whole, min)
  return strokes.fixed.toSorted((a, b) => a - b).find((s) => s >= stroke) ?? whole
}

export function axisFeed(axis: Axis): number | null {
  if (axis.drive === 'spindle') return axis.spindlePitch
  return axis.feedConstant ?? (axis.pulleyDiameter ? Math.PI * axis.pulleyDiameter : null)
}

export function axisMass(axis: Axis, stroke: number): number {
  return axis.baseMass + (axis.massPer10mm * stroke) / 10
}

/** Ball screw load factor while pressing: Festo's operating coefficient fB for press-in operations (1.4–1.6, ESBF data
 *  sheet "Service life"), the speed's fw when that is higher */
export const PRESS_LOAD_FACTOR = 1.5
/** ESBF: the travel between the foremost and rearmost positions must be at least this many spindle pitches (data
 *  sheet "Service life") */
export const MIN_TRAVEL_PITCHES = 2.5

/** Ball screw load factor fw by speed (Excel "Ball Screw 수명계산"). */
export function screwLoadFactor(v: number): number {
  if (v <= 0.25) return 1.2
  if (v <= 1) return 1.5
  if (v <= 2) return 2
  return 3.5
}

/** Linear interpolation in a [x, y] curve, clamped to its ends. */
/**
 * Peak velocity vs the max speed. A ball screw's max speed falls above a stroke (critical speed of the screw):
 * the data sheet's speed-stroke curve is read at the built stroke.
 */
function speedCheck(axis: Axis, velocity: number, stroke: number, support = false): Check {
  if (!axis.speedCurve) return check('속도', velocity, axis.maxSpeed, 'm/s')
  const limit = Math.min(axis.maxSpeed, curveAt(axis.speedCurve, stroke))
  if (limit >= axis.maxSpeed) return { ...check('속도', velocity, limit, 'm/s'), ...(support ? { note: '스핀들 서포트 사용' } : {}) }
  return {
    ...check('속도', velocity, limit, 'm/s'),
    note: support ? '스핀들 서포트 사용, 스트로크 {stroke} mm의 속도-스트로크 선도 기준 (최대 {max} m/s)' : '스트로크 {stroke} mm의 속도-스트로크 선도 기준 (최대 {max} m/s)',
    noteArgs: { stroke: Math.round(stroke), max: axis.maxSpeed },
  }
}

/**
 * Peak feed force vs the max feed force. On ELGD-BS a force pushing the screw towards the motor is limited by
 * buckling above a stroke (data sheet curve, read at the built stroke). Which move pushes towards the motor
 * depends on where the motor sits, so the larger force of both directions is checked.
 */
function feedForceCheck(axis: Axis, force: number, stroke: number): Check {
  const buckling = axis.feedForceCurve ? curveAt(axis.feedForceCurve, stroke) : Infinity
  if (!(buckling < axis.maxFeedForce)) return check('이송력 Fx', force, axis.maxFeedForce, 'N')
  return {
    ...check('이송력 Fx', force, buckling, 'N'),
    note: '스트로크 {stroke} mm의 좌굴 한계 (모터 쪽으로 미는 힘, 최대 {max} N)',
    noteArgs: { stroke: Math.round(stroke), max: axis.maxFeedForce },
  }
}

export { curveAt }

/** Process force Fc along the travel (N) at its point in the slide frame (mm, z like the COG's) */
export interface ExternalForce {
  force: number
  y: number
  z: number
}

export interface GuideLoads {
  Fy: number
  Fz: number
  Mx: number
  My: number
  Mz: number
}

/** Members of the axis arrangement, side by side along the slide's lateral (y) direction. */
export interface ParallelLayout {
  mode: ParallelMode
  /** m, lateral position of each member relative to the centre of the arrangement (the COG y reference) */
  positions: number[]
  /** true for an axis, false for an LM guide */
  isAxis: boolean[]
  axes: number
  /** motors driving the arrangement */
  motors: number
  guides: number
  /** Share of the payload carried in the travel direction by the more loaded axis (lever rule; 1 with one axis) */
  share: number
  /** kg, moving mass of the LM guides in total */
  guideMass: number
  /** kg·cm², connecting shaft at the axis drive shaft (one motor driving two axes), as entered; a fitted KSK replaces it */
  shaftInertia: number
  /** m, lateral position of a drive that only pushes (ESBF between LM guides): `positions` are then the guides alone,
   *  which take every load, the travel forces' yaw about this line included */
  pushY?: number
}

const SINGLE: ParallelLayout = {
  mode: 'single',
  positions: [0],
  isAxis: [true],
  axes: 1,
  motors: 1,
  guides: 0,
  share: 1,
  guideMass: 0,
  shaftInertia: 0,
}

/**
 * The arrangement from the requirements, centred on y = 0 (the payload's y is measured from the centre). Two axes
 * or the axis and one LM guide sit at ∓spacing/2 (the first axis at −); an axis with more LM guides in a row
 * `spacing` apart, the axis in the middle or at the edge (−y) (`guidePositions`). With two axes the drive forces split by the lever rule about the payload's y position: half each
 * when centred, more on the axis on the payload side.
 */
export function parallelLayout(req: Requirements): ParallelLayout {
  const p = req.parallel
  const s = (p?.spacing ?? 0) / 1000
  if (!p || p.mode === 'single' || !(s > 0)) return SINGLE
  if (p.mode === 'guides') {
    const { guides, positions, axis } = guidePositions(p)
    return {
      ...SINGLE,
      mode: 'guides',
      positions: positions.map((k) => k * s),
      isAxis: positions.map((_, i) => i === axis),
      guides,
      guideMass: guides * Math.max(0, p.guideMass),
    }
  }
  const y = req.cog.y / 1000
  return {
    ...SINGLE,
    mode: p.mode,
    positions: [-s / 2, s / 2],
    isAxis: [true, true],
    axes: 2,
    motors: p.mode === 'twinMotor' ? 2 : 1,
    share: 0.5 + Math.abs(y) / s,
    shaftInertia: p.mode === 'twinShaft' ? Math.max(0, p.shaftInertia) : 0,
  }
}

/** Payload COG relative to the (first) axis slide centre, as the drawing places it (only that axis is drawn). */
export function axisCog(req: Requirements, layout = parallelLayout(req)): Requirements['cog'] {
  const axisY = (layout.pushY ?? layout.positions[layout.isAxis.indexOf(true)]) * 1000
  return { ...req.cog, y: req.cog.y - axisY }
}

/**
 * Forces on the payload and moving parts by direction in the slide frame (N, magnitudes): travel (x), lateral (y)
 * and normal (z). Weight acts along the normal (floor), lateral (wall) or travel (vertical) direction; the axis's
 * own inertial force along the travel; a gantry's other axes add inertial forces across it (`req.cross`).
 */
function slideForces(req: Requirements, mass: number, accel: number) {
  const weight = mass * G
  const inertial = mass * accel
  const lateral = mass * (req.cross?.lateral ?? 0)
  const normal = mass * (req.cross?.normal ?? 0)
  switch (req.mounting) {
    case 'floor':
      return { travel: inertial, lateral, normal: weight + normal }
    case 'wall':
      return { travel: inertial, lateral: weight + lateral, normal }
    case 'vertical':
      return { travel: weight + inertial, lateral, normal }
  }
}

/**
 * Loads on each member of a parallel arrangement (rigid payload plate, members of equal stiffness). The rolling
 * moment about the travel axis turns into normal forces across the members (linear distribution), so the members
 * see no Mx; pitch and yaw moments and in-plane forces are shared equally. With two axes the drives take the yaw
 * from forces in the travel direction (inertial force, and the weight on a vertical axis); with one axis that yaw
 * acts about the axis and is shared by the guides. One member: `guideLoads`.
 */
export function memberLoads(
  req: Requirements,
  mass: number,
  accel: number,
  layout: ParallelLayout,
  guideCentre = 0,
  external?: ExternalForce,
): GuideLoads[] {
  const n = layout.positions.length
  const x = Math.abs(req.cog.x) / 1000
  const y = req.cog.y / 1000
  const z = Math.abs(req.cog.z + guideCentre) / 1000
  const fc = external?.force ?? 0
  const ey = (external?.y ?? 0) / 1000
  const ez = Math.abs((external?.z ?? 0) + guideCentre) / 1000
  if (n === 1) {
    // the member at its position; a pushing drive beside it leaves it the yaw of the travel forces about the drive
    const shift = layout.positions[0] * 1000
    const one = guideLoads(
      { ...req, cog: { ...req.cog, y: req.cog.y - shift } },
      mass,
      accel,
      guideCentre,
      external && { ...external, y: external.y - shift },
    )
    if (layout.pushY == null) return [one]
    const f = slideForces(req, mass, accel)
    return [{ ...one, Mz: x * f.lateral + Math.abs(y - layout.pushY) * f.travel + Math.abs(ey - layout.pushY) * fc }]
  }
  const f = slideForces(req, mass, accel)
  const mean = layout.positions.reduce((a, b) => a + b, 0) / n
  const spread = layout.positions.reduce((sum, p) => sum + (p - mean) ** 2, 0)
  // Arm of the travel-direction forces about the single driving axis
  const driveY = layout.pushY ?? layout.positions[layout.isAxis.indexOf(true)]
  const yaw = layout.axes > 1 ? 0 : Math.abs(y - driveY)
  const externalYaw = layout.axes > 1 ? 0 : Math.abs(ey - driveY)
  return layout.positions.map((p) => {
    const d = p - mean
    return {
      Fy: f.lateral / n,
      // normal forces spread by the payload's lateral position; lateral forces at height z roll onto the members
      Fz: Math.abs(f.normal * (1 / n + ((y - mean) * d) / spread)) + (z * f.lateral * Math.abs(d)) / spread,
      Mx: 0,
      My: (x * f.normal + z * f.travel + ez * fc) / n,
      Mz: (x * f.lateral + yaw * f.travel + externalYaw * fc) / n,
    }
  })
}

/**
 * COG of the moving body of a moving-profile axis relative to the clamped slide, with the profile fully extended
 * (the free end farthest from the slide, the worst lever): payload beyond the free end (`req.cog` measured from
 * it), the profile's centre half a stroke out and the drive on the far end, half the base length behind the slide.
 */
export function movingProfileCog(req: Requirements, axis: Axis, profile: number, drive: number): Requirements['cog'] {
  const s = req.stroke
  const base = axis.baseLength ?? 0
  const total = req.payload + profile + drive
  if (!(total > 0)) return req.cog
  const x = (req.payload * (-(s + base / 2) + req.cog.x) - (profile * s) / 2 + (drive * base) / 2) / total
  return { x, y: (req.payload * req.cog.y) / total, z: (req.payload * req.cog.z) / total }
}

const round1 = (n: number) => Math.round(n * 10) / 10
const round2 = (n: number) => Math.round(n * 100) / 100

/** Labels of the LM guide loads (reference values for choosing the guides) */
const LM_LOAD_LABELS: [keyof GuideLoads, string, string][] = [
  ['Fy', 'LM 가이드 하중 Fy', 'N'],
  ['Fz', 'LM 가이드 하중 Fz', 'N'],
  ['My', 'LM 가이드 모멘트 My', 'Nm'],
  ['Mz', 'LM 가이드 모멘트 Mz', 'Nm'],
]

/**
 * Static + inertial guide loads from the payload centre of gravity (N, Nm). The COG's z is measured from the slide
 * surface; where the data sheet's forces and torques refer to the centre of the guide (ELGT, ELGD), `guideCentre`
 * [mm] below the surface, the lever of the forces along the surface is that much longer.
 */
export function guideLoads(req: Requirements, mass: number, accel: number, guideCentre = 0, external?: ExternalForce): GuideLoads {
  const x = Math.abs(req.cog.x) / 1000
  const y = Math.abs(req.cog.y) / 1000
  const z = Math.abs(req.cog.z + guideCentre) / 1000
  const f = slideForces(req, mass, accel)
  // Fc along the travel at its point: pitch and yaw moments by its height and lateral offset
  const fc = external?.force ?? 0
  const ey = Math.abs(external?.y ?? 0) / 1000
  const ez = Math.abs((external?.z ?? 0) + guideCentre) / 1000
  return {
    Fy: f.lateral,
    Fz: f.normal,
    Mx: z * f.lateral + y * f.normal,
    My: x * f.normal + z * f.travel + ez * fc,
    Mz: x * f.lateral + y * f.travel + ey * fc,
  }
}

export function guideComparisonValue(loads: GuideLoads, axis: Axis): { fv: number; missing: string[] } {
  const pairs: [keyof GuideLoads, number | null][] = [
    ['Fy', axis.FyMax],
    ['Fz', axis.FzMax],
    ['Mx', axis.MxMax],
    ['My', axis.MyMax],
    ['Mz', axis.MzMax],
  ]
  let fv = 0
  const missing: string[] = []
  for (const [key, max] of pairs) {
    if (loads[key] === 0) continue
    if (max && max > 0) fv += Math.abs(loads[key]) / max
    else missing.push(key)
  }
  return { fv, missing }
}

/** the mounting a guide axis's checks assume; stated as the calculation's premise, measured by the user */
export const GUIDE_MOUNTING_NOTE =
  '이 계산은 가이드 축과 구동 축이 바닥 평탄도 ±0.05 mm, 축 간 평행도 ±0.05 mm 이내로 설치된 것을 전제로 합니다. 실제 설치 상태는 계산에 반영되지 않으니 설치 후 측정해 확인하고, 설치 방법은 제조사 사용 설명서를 따르십시오.'
/** the same premise for third-party LM guides */
export const LM_GUIDE_MOUNTING_NOTE =
  '이 계산은 LM 가이드와 구동 축이 바닥 평탄도 ±0.05 mm, 축 간 평행도 ±0.05 mm 이내로 설치된 것을 전제로 합니다. 실제 설치 상태는 계산에 반영되지 않으니 설치 후 측정해 확인하고, 설치 방법은 제조사 사용 설명서를 따르십시오.'

function lifeYears(km: number, strokeMm: number, cycleTime: number, hoursPerDay: number): number {
  const kmPerYear = ((2 * strokeMm) / 1e6) * (3600 / cycleTime) * hoursPerDay * 365
  return km / kmPerYear
}

function lifeNote(km: number, strokeMm: number, cycleTime: number, hoursPerDay: number) {
  return { note: '약 {years}년', noteArgs: { years: lifeYears(km, strokeMm, cycleTime, hoursPerDay).toFixed(1) } }
}

/** Press move of the forward stroke, or null when pressing is off or its inputs are not positive. */
function pressCycle(req: Requirements, jerk: number): AxisEvaluation['press'] {
  const p = req.press
  if (!p?.enabled || !(p.distance > 0 && p.speed > 0 && p.force >= 0)) return null
  const distance = Math.min(p.distance, req.stroke)
  return {
    profile: moveProfile(distance / 1000, p.speed, req.acceleration, jerk, 1),
    distance,
    force: p.force,
    holdTime: Math.max(0, p.holdTime),
  }
}

export function evaluateAxis(
  axis: Axis,
  req: Requirements,
  settings: Settings,
  shafts: ConnectingShaft[] = [],
  guides: GuideUnit[] = [],
  sensors: SensorPart[] = [],
): AxisEvaluation | null {
  const feed = axisFeed(axis)
  if (!feed || !(req.stroke > 0 && req.velocity > 0 && req.acceleration > 0)) return null
  // An electric cylinder has no profile to move.
  if (req.movingProfile && axis.rodLateralForceCurve) return null

  const strokeM = req.stroke / 1000
  const jerk = jerkOf(req.acceleration, req.jerk, settings.jerkLevel)
  const press = pressCycle(req, jerk)
  const approachM = strokeM - (press?.distance ?? 0) / 1000
  const approach = approachM > 1e-9 ? moveProfile(approachM, req.velocity, req.acceleration, jerk, 1) : null
  const fwd = approach ?? press!.profile
  const back = moveProfile(strokeM, req.velocity, req.acceleration, jerk, -1)
  const dwell = settings.dwellTime > 0 ? [dwellPhase(settings.dwellTime)] : []
  // Pressing: the press move and the hold (pushing at standstill, dir +1) carry the press force.
  const pressPhases: Phase[] = press
    ? [
        ...press.profile.phases.map((p) => ({ ...p, load: press.force })),
        ...(press.holdTime > 0 ? [{ ...dwellPhase(press.holdTime), dir: 1 as const, load: press.force }] : []),
      ]
    : []
  const forwardMoves = [...(approach?.phases ?? []), ...pressPhases]
  const forwardPhases = [...forwardMoves, ...dwell]
  const backPhases = [...back.phases, ...dwell]
  // A dwell after each move, as Festo's Electric Motion Sizing pauses after every motion step
  const phases: Phase[] = [...forwardPhases, ...backPhases]
  const moves = [...forwardMoves.map(() => 0), ...dwell.map(() => -1), ...back.phases.map(() => 1), ...dwell.map(() => -1)]
  const cycleTime = phases.reduce((t, p) => t + p.duration, 0)
  // the return covers the whole stroke: with a short approach before a press move it is the faster move
  const peakVelocity = Math.max(fwd.peakVelocity, back.peakVelocity, press?.profile.peakVelocity ?? 0)
  const peakAcceleration = Math.max(fwd.peakAcceleration, back.peakAcceleration, press?.profile.peakAcceleration ?? 0)

  const vertical = req.mounting === 'vertical'
  const efficiency = settings.efficiency[axis.drive]
  const mu = settings.friction[axis.drive]
  // Mass and inertia follow the built stroke (the ordered one for ESBF), the motion the required one.
  const options = axisOptions(axis, settings)
  // Ball screw support: its own order type (no standard part numbers), speed curve and no-load torque
  const offered = settings.spindleSupport ? axis.spindleSupport : null
  const support = offered && req.stroke > (offered.minStroke ?? 0) ? offered : null
  const ordered = support ? { ...axis, typeCode: support.typeCode, strokePartNumbers: null, speedCurve: support.speedCurve } : axis
  const order = axisOrder(ordered, req.stroke, options, settings.standardStroke)
  const builtStroke = order.stroke ?? req.stroke
  // Additional slides move with the main one; the belt material changes the no-load torque.
  const extra: AdditionalSlide | null = options?.slides.length ? axis.additionalSlide! : null
  const slideCount = extra ? options!.slides.length : 0
  // the clamping unit rides on the guide rail beside the slide: it moves with it (data sheet weight and J_F)
  const clamp = options?.clamping ? axis.clamping![options.clamping === '2H' ? '2H' : '1H'] : null
  const extraMass = slideCount * (extra?.mass ?? 0) + (clamp?.mass ?? 0)
  const noLoad = options?.belt?.noLoadTorque ?? support?.noLoadTorque ?? axis.noLoadTorque
  // Parallel arrangement: with two axes each carries its share of the payload (the more loaded one is checked);
  // LM guides add their moving mass to the axis drive.
  const arranged = parallelLayout(req)
  const cylinder = axis.rodLateralForceCurve != null
  const festoGuide = arranged.mode === 'guides' && !!req.parallel?.guideAxis
  // Guides without drive: the guide axes of the axis's profile in place of the LM guides (their slides add to the
  // entered mass per guide), the EAGF on an electric cylinder (Festo guide: one, on its front flange, so the
  // arrangement is a single axis); both add their displacement force.
  const guideAxis = festoGuide && !cylinder ? guideAxisFor(axis, builtStroke, arranged.guides, guides) : null
  const cylinderGuide = festoGuide && cylinder ? cylinderGuideFor(axis, builtStroke, guides) : null
  // An electric cylinder between LM guides (3rd Party) only pushes: the guides take the loads.
  const pushOnly = cylinder && arranged.mode === 'guides' && !festoGuide
  const arrangement: ParallelLayout = festoGuide && cylinder
    ? SINGLE
    : pushOnly
      ? {
          ...arranged,
          positions: arranged.positions.filter((_, i) => !arranged.isAxis[i]),
          isAxis: arranged.positions.filter((_, i) => !arranged.isAxis[i]).map(() => false),
          pushY: arranged.positions[arranged.isAxis.indexOf(true)],
        }
      : arranged
  const layout = guideAxis ? { ...arrangement, guideMass: arrangement.guideMass + guideAxis.count * guideAxis.movingMass } : arrangement
  const guideDrag = cylinderGuide
    ? (cylinderGuide.guide.displacementForce ?? 0)
    : guideAxis
      ? guideAxis.count * (guideAxis.guide.displacementForce ?? 0)
      : 0
  const share = layout.share
  const slide = axis.slideMass + extraMass + ((axis.slideMassPer10mm ?? 0) * builtStroke) / 10
  const mAxis = axisMass(axis, builtStroke) + extraMass
  // the profile mountings it stands on (not on a gantry kit, nor a moving Z profile): in the axis mass, not moving nor
  // bending with it
  const held = req.onKit || req.movingProfile ? null : profileMountingFor(axis, settings, options)
  const heldCount = held ? profileMountingCount(settings.support, builtStroke) : 0
  const heldMass = held ? held.mass * heldCount : 0
  // Moving profile (gantry Z): the slide is clamped, the profile and the drive on it move instead.
  const profile = req.movingProfile ? mAxis - axis.slideMass - extraMass : 0
  const driveMass = req.movingProfile ? Math.max(0, req.movingProfile.driveMass) : 0
  const moved = req.movingProfile ? profile + driveMass : slide
  // the switch lug rides on the slide like a part of the payload
  const sensing = settings.sensors ? sensingFor(axis, sensors, settings) : null
  const axisPayload = share * req.payload + layout.guideMass + (cylinderGuide?.movingMass ?? 0) + (sensing?.lug?.mass ?? 0)
  const mass = axisPayload + moved
  const axisInertia =
    axis.inertiaJ0 +
    (axis.inertiaJHPerMeter * builtStroke) / 1000 +
    slideCount * (extra?.inertia ?? axis.inertiaJLPerKg * (extra?.mass ?? 0)) +
    (clamp?.inertia ?? 0)
  const inertia = axisInertia + axis.inertiaJLPerKg * (axisPayload + moved - slide)
  const toRad = (2 * Math.PI) / (feed / 1000)
  const down = verticalForward(req) === 'down'

  /** Drive-shaft load of a drive train moving m [kg] with inertia J [kg·cm²], taking share k of the external forces */
  // Speed-dependent friction torque on top of the no-load torque (ESBF's Mv; raised where Festo's tool takes more)
  const frictionCurve = support ? support.frictionCurve : axis.frictionCurve
  const speedFriction = (v: number) => (frictionCurve ? curveAt(frictionCurve, Math.abs(v)) : 0)
  // Signed Fc the drive works against: it resists both moves (like friction), or the forward / the return move only
  // (a process force while it works); at standstill it is held, against the forward move with 전진, the return with
  // 후진, with 모두 the way that adds to the weight (on the safe side)
  const fcOn = (sgn: number, gravity: number) => {
    const d = settings.externalForceDirection
    const hold = sgn !== 0 ? sgn : d === 'forward' ? 1 : d === 'back' ? -1 : gravity < 0 ? -1 : 1
    return d === 'opposing' || (d === 'forward' ? hold > 0 : hold < 0) ? hold * settings.externalForce : 0
  }
  const drive =
    (m: number, J: number, noLoad: number, k: number, axesDriven = 1) =>
    (v: number, a: number, dir: 1 | -1 | 0, load = 0): DriveState => {
      // Weight opposes the forward move when it goes up and helps it when it goes down (top-down pressing).
      const gravity = vertical ? (down ? -1 : 1) * m * G : 0
      const sgn = v !== 0 ? Math.sign(v) : dir
      const resistance = mu * m * G + k * settings.guideResistance + guideDrag
      const held = gravity + k * fcOn(sgn, gravity)
      const external = held + sgn * resistance + k * load
      // At standstill the no-load torque is still taken, with the weight (Festo's tool counts it in the RMS torque)
      const friction = noLoad + axesDriven * speedFriction(v)
      const torque = J * 1e-4 * a * toRad + (external * feed) / (2000 * Math.PI) + (sgn || (held < 0 ? -1 : 1)) * friction
      return { omega: v * toRad, alpha: a * toRad, torque, force: m * a + external }
    }
  const axisDriveAt = drive(mass, inertia, noLoad, share)
  // One motor driving both axes through a connecting shaft: the motor sees both axes, the payload and the shaft
  // (the KSK that fits the axis, else the entered inertia).
  const shaft = layout.mode === 'twinShaft'
  const ksk = shaft ? connectingShaftFor(axis, req.parallel?.spacing ?? 0, shafts) : null
  const shaftInertia = ksk?.inertia ?? layout.shaftInertia
  const trainInertia = shaft ? 2 * axisInertia + axis.inertiaJLPerKg * req.payload + shaftInertia : inertia
  const driveAt = shaft ? drive(req.payload + 2 * slide, trainInertia, 2 * noLoad, 1, 2) : axisDriveAt
  const sampled = samplePhases(phases, (i) => moves[i])
  const samples: AxisSample[] = sampled.map((s) => ({ ...s, ...driveAt(s.v, s.a, s.dir, s.load) }))
  const axisSamples: AxisSample[] = shaft ? sampled.map((s) => ({ ...s, ...axisDriveAt(s.v, s.a, s.dir, s.load) })) : samples

  const shaftTorque = (list: AxisSample[]) =>
    Math.max(
      ...list
        .filter((s) => s.dir !== 0)
        .map((s) => (s.torque * s.omega >= 0 ? Math.abs(s.torque) / efficiency : Math.abs(s.torque) * efficiency)),
    )
  const moving = axisSamples.filter((s) => s.dir !== 0)
  const peakForce = Math.max(...moving.map((s) => Math.abs(s.force)))
  const peakShaftTorque = shaftTorque(axisSamples)

  const belt = options?.belt
  const checks: Check[] = [
    extra
      ? {
          ...check('스트로크', req.stroke + options!.extension, maxStrokeOf(axis, options), 'mm'),
          note: '추가 슬라이드 {codes}: 슬라이드 길이 + 간격 {extension} mm 포함',
          noteArgs: { codes: options!.slides.join(' + '), extension: options!.extension },
        }
      : clamp
        ? {
            ...check('스트로크', req.stroke + options!.extension, maxStrokeOf(axis, options), 'mm'),
            note: '클램핑 유닛 {code}: 작업 스트로크 감소 {extension} mm 포함',
            noteArgs: { code: options!.clamping!, extension: options!.extension },
          }
        : options?.mounting
        ? { ...check('스트로크', req.stroke, maxStrokeOf(axis, options), 'mm'), note: '취부 방식 {code}의 최대 스트로크', noteArgs: { code: options.mounting } }
        : check('스트로크', req.stroke, axis.maxStroke, 'mm'),
    speedCheck(ordered, peakVelocity, builtStroke, support != null),
    check('가속도', peakAcceleration, axis.maxAcceleration, 'm/s²'),
    feedForceCheck(axis, peakForce, builtStroke),
  ]
  // displacement encoder: EGC / EGC-HD 4 m/s, ELGD 7 m/s (data sheets)
  if (options?.encoder) checks.push({ ...check('엔코더 최대 속도', peakVelocity, axis.encoder!.maxSpeed, 'm/s'), note: '변위 엔코더 {code}', noteArgs: { code: options.encoder } })
  // the clamping unit holds the load at standstill: on a vertical axis its static holding force against the weight
  if (clamp && vertical)
    checks.push({
      ...check('클램핑 유지력', mass * G, clamp.holdingForce, 'N'),
      note: '클램핑 유닛 {code}: 정적 유지력 (공압 해제 시 스프링 클램핑)',
      noteArgs: { code: options!.clamping! },
    })
  // 구동 토크 only where the data sheet gives a max. driving torque (the ball screw axes give none: left out)
  if (axis.maxDrivingTorque != null)
    checks.push(
      belt && belt.noLoadTorque == null
        ? {
            ...check('구동 토크', peakShaftTorque, axis.maxDrivingTorque, 'Nm'),
            note: '{belt} 벨트의 무부하 토크 데이터 없음 — 기본 벨트 값 사용',
            noteArgs: { belt: belt.code ?? '' },
          }
        : check('구동 토크', peakShaftTorque, axis.maxDrivingTorque, 'Nm'),
    )
  // The motor-side axis passes the second axis's torque on through its drive shaft.
  if (shaft) {
    const c = check('구동 토크 (연결축 포함)', shaftTorque(samples), axis.maxDrivingTorque, 'Nm')
    checks.push(
      c.status === 'fail'
        ? { ...c, status: 'warn', note: '모터 쪽 축의 구동축이 두 축의 토크를 전달합니다. 허용 여부를 Festo에 확인하세요' }
        : { ...c, note: '모터 쪽 축의 구동축이 두 축의 토크를 전달합니다' },
    )
    if (ksk) {
      // The shaft carries the second axis's drive torque (the more loaded share) and accelerates itself.
      const carried = Math.max(
        ...moving.map((s) => (s.torque * s.omega >= 0 ? Math.abs(s.torque) / efficiency : Math.abs(s.torque) * efficiency) + ksk.inertia * 1e-4 * Math.abs(s.alpha)),
      )
      const rpm = (Math.max(...moving.map((s) => Math.abs(s.omega))) * 60) / (2 * Math.PI)
      checks.push(...shaftChecks(ksk, carried, rpm))
    } else checks.push(noShaftCheck)
  }

  // Axes released for horizontal mounting only (ELGT-TB): vertical fails; side (wall) mounting is not covered.
  if (axis.mountingPosition === 'horizontal' && req.mounting !== 'floor') {
    checks.unshift({
      label: '설치 방향',
      value: Number.NaN, // shown as —
      limit: null,
      unit: '',
      ratio: null,
      status: req.mounting === 'vertical' ? 'fail' : 'warn',
      note: req.mounting === 'vertical' ? '수평 설치 전용 축입니다' : '수평 설치 전용 축입니다. 벽면(측면) 설치는 Festo에 확인하세요',
    })
  }

  // Electric cylinder: the pressure force is limited by buckling of the piston rod (rod length = stroke).
  // Positive force pushes in the forward direction, taken as the rod extending.
  if (axis.pressureForceCurve) {
    const compression = Math.max(0, ...axisSamples.map((s) => s.force))
    checks.push({
      ...check('압축력 (좌굴)', compression, curveAt(axis.pressureForceCurve, req.stroke), 'N'),
      note: '로드 길이 {stroke} mm 기준, 전진 = 로드가 나가는 방향',
      noteArgs: { stroke: req.stroke },
    })
  }

  if (settings.standardStroke && order.modular) {
    checks.push({
      label: '표준 스트로크',
      value: req.stroke,
      limit: null,
      unit: 'mm',
      ratio: null,
      status: 'warn',
      note: '맞는 표준 스트로크가 없어 모듈러 제품으로 주문합니다',
    })
  }

  // Without the data sheet curve only the stroke where the derating starts is known.
  if (!axis.speedCurve && axis.drive === 'spindle' && axis.speedLimitStroke && req.stroke > axis.speedLimitStroke) {
    checks.push({
      label: '스트로크별 속도 한계',
      value: req.stroke,
      limit: axis.speedLimitStroke,
      unit: 'mm',
      ratio: req.stroke / axis.speedLimitStroke,
      status: 'warn',
      note: '이 스트로크부터 볼스크류 최대 속도가 줄어듭니다. 카탈로그의 속도-스트로크 선도를 확인하세요.',
    })
  }

  // Guide loads: the whole moving system (payload, slides, LM guides) spread over the members; the more loaded
  // axis is checked.
  const systemMass = req.payload + layout.axes * moved + layout.guideMass
  const loadReq = req.movingProfile ? { ...req, cog: movingProfileCog(req, axis, profile, driveMass) } : req
  const external = settings.externalForce > 0 ? { force: settings.externalForce, ...settings.externalForcePoint } : undefined
  const members = memberLoads(loadReq, systemMass, peakAcceleration, layout, axis.guideCentre ?? 0, external)
  // Additional slides: the payload plate spans all slides of the axis, centred on the payload's x reference.
  // (ZL / KL on one side of the slide, ZR / KR on the other). A gantry kit sits on the main slide alone.
  const offsets = [0, ...(options?.slides ?? []).map((code, i) => (code === extra?.left ? -1 : 1) * options!.pitches[i])]
  const mean = offsets.reduce((a, b) => a + b, 0) / offsets.length
  const slidePositions = slideCount && !req.mainSlide ? offsets.map((x) => x - mean) : [0]
  const axisLoads = members.filter((_, i) => layout.isAxis[i]).map((l) => slideGroupLoads(l, slidePositions))
  // (none on a cylinder that only pushes)
  const loads = axisLoads.length
    ? axisLoads.reduce((a, b) => (guideComparisonValue(b, axis).fv > guideComparisonValue(a, axis).fv ? b : a))
    : { Fy: 0, Fz: 0, Mx: 0, My: 0, Mz: 0 }
  let fv = 0
  // fv of the guide without drive (EAGF, or the most loaded guide axis)
  let guideUnitFv = 0
  if (axis.rodLateralForceCurve) {
    // Electric cylinder: without an external guide the payload hangs on the piston rod.
    const lateral = Math.max(0, ...axisLoads.map((l) => Math.hypot(l.Fy, l.Fz)))
    checks.push(
      cylinderGuide
        ? { ...check('로드 횡하중 Fq', lateral, null, 'N', '{model}이 부하를 받음 — 검토 생략'), noteArgs: { model: cylinderGuide.model } }
        : pushOnly
          ? check('로드 횡하중 Fq', lateral, null, 'N', 'LM 가이드가 부하를 받음 — 검토 생략, 로드는 플로팅 조인트로 연결')
          : { ...check('로드 횡하중 Fq', lateral, curveAt(axis.rodLateralForceCurve, req.stroke), 'N'), note: '무게 중심 오프셋에 의한 모멘트는 포함하지 않음' },
    )
    // The EAGF carries the payload and its own moving mass at the rod fully extended
    if (cylinderGuide) {
      const total = req.payload + cylinderGuide.movingMass
      const unit = eagfLoads(cylinderGuide, req.payload, req.cog, req.stroke, slideForces(req, total, peakAcceleration))
      checks.push(...guideChecks(cylinderGuide, unit, peakVelocity, peakAcceleration))
      guideUnitFv = guideFv(unit, cylinderGuide.guide)
    }
  } else {
    const guide = guideComparisonValue(loads, axis)
    fv = guide.fv
    checks.push({
      ...check('가이드 하중 비교값 fv', fv, 1, ''),
      ...(guide.missing.length
        ? { note: '허용값 없음: {keys}', noteArgs: { keys: guide.missing.join(', ') } }
        : extra
          ? { note: '슬라이드 {n}개에 걸친 부하, 가장 큰 하중의 슬라이드 기준', noteArgs: { n: slideCount + 1 } }
          : {}),
    })
  }

  if (guideAxis) {
    const unit = members
      .filter((_, i) => !layout.isAxis[i])
      .reduce((a, b) => (guideFv(b, guideAxis.guide) > guideFv(a, guideAxis.guide) ? b : a))
    checks.push(...guideChecks(guideAxis, unit, peakVelocity, peakAcceleration))
    guideUnitFv = guideFv(unit, guideAxis.guide)
  }

  if (!vertical && settings.support === 'floor') {
    // held along its whole length: the profile does not bend
    checks.push(check('처짐', 0, axis.allowableDeflection ?? 0.5, 'mm', '바닥 지지 — 프로파일 굽힘 없음'))
  } else if (!vertical) {
    const cantilever = settings.support === 'cantilever'
    const totalLength = axis.baseLength ? req.stroke + (options?.extension ?? 0) + axis.baseLength : null
    const span = settings.supportSpan > 0 ? settings.supportSpan : totalLength
    const I = req.mounting === 'floor' ? axis.Iy : axis.Iz
    if (span && I) {
      const selfWeight = mAxis * G * (totalLength ? Math.min(1, span / totalLength) : 1)
      // Point load: the weight on this axis (its share in a parallel arrangement)
      const pointLoad = layout.positions.length > 1 ? (req.mounting === 'floor' ? loads.Fz : loads.Fy) : mass * G
      // simply supported: moving mass in the middle; cantilever: at the free end, the overhang's weight spread over it
      const deflection = cantilever
        ? (pointLoad * span ** 3) / (3 * YOUNGS_MODULUS * I) + (selfWeight * span ** 3) / (8 * YOUNGS_MODULUS * I)
        : (pointLoad * span ** 3) / (48 * YOUNGS_MODULUS * I) + (5 * selfWeight * span ** 3) / (384 * YOUNGS_MODULUS * I)
      const limit = axis.allowableDeflection ?? 0.5
      const basis = cantilever ? '외팔보 돌출 길이 {span} mm 기준' : '지지 간격 {span} mm 기준'
      const c = { ...check('처짐', deflection, limit, 'mm', basis), noteArgs: { span: Math.round(span) } }
      const fix = cantilever ? '외팔보 돌출 길이 {span} mm 기준 — 지지 추가 검토' : '지지 간격 {span} mm 기준 — 중간 지지 추가 또는 지지 간격 입력 검토'
      checks.push(c.status === 'fail' ? { ...c, status: 'warn', note: fix } : c)
    }
  }

  const info: InfoItem[] = [
    {
      label: '이동 질량',
      value: mass,
      unit: 'kg',
      ...(layout.axes > 1
        ? { note: '부하 + 슬라이드, 축 1개당, 부하 분담 {share}%', noteArgs: { share: Math.round(share * 100) } }
        : guideAxis
          ? { note: '부하 + 슬라이드, 가이드 축 {mass} kg 포함', noteArgs: { mass: round1(layout.guideMass) } }
          : layout.guides > 0
          ? { note: '부하 + 슬라이드, LM 가이드 {mass} kg 포함', noteArgs: { mass: layout.guideMass } }
          : cylinderGuide
          ? { note: '부하 + 슬라이드, {model} {mass} kg 포함', noteArgs: { model: cylinderGuide.model, mass: round1(cylinderGuide.movingMass) } }
          : req.movingProfile
            ? { note: '프로파일 이동: 축 프로파일 {profile} kg + 구동부 {drive} kg', noteArgs: { profile: round1(profile), drive: round1(driveMass) } }
            : { note: '부하 + 슬라이드' }),
    },
    { label: '축 질량', value: mAxis + heldMass, unit: 'kg', ...(held ? { note: '{model} {count}개 {mass} kg 포함', noteArgs: { model: held.model, count: heldCount, mass: round2(heldMass) } } : {}) },
    ...(axis.drive === 'spindle' && axis.spindleDiameter != null && axis.spindlePitch != null
      ? [
          { label: '볼스크류 직경 × 피치', value: axis.spindleDiameter, unit: 'mm', text: screwSize(axis.spindleDiameter, axis.spindlePitch) },
        ]
      : []),
    ...(extra
      ? [
          {
            label: '추가 슬라이드',
            value: slideCount,
            unit: '',
            note:
              options!.pitches.some((p, i) => (i === 1 ? settings.slidePitchRight : settings.slidePitch) < Math.round(p * 1000))
                ? '{codes}, 1개 {mass} kg, 슬라이드 사이 거리 {gap} mm (최소 거리), 중심 간격 {pitch} mm'
                : '{codes}, 1개 {mass} kg, 슬라이드 사이 거리 {gap} mm, 중심 간격 {pitch} mm',
            noteArgs: {
              codes: options!.slides.join(' + '),
              mass: extra.mass,
              gap: options!.gaps.join(' / '),
              pitch: options!.pitches.map((p) => Math.round(p * 1000)).join(' / '),
            },
          },
        ]
      : []),
    { label: '축 관성 모멘트', value: trainInertia, unit: 'kg·cm²', note: shaft ? '구동축 기준, 2축 + 연결축' : '구동축 기준' },
  ]
  if (ksk)
    info.push({
      label: '연결축 관성 모멘트',
      value: ksk.inertia,
      unit: 'kg·cm²',
      note: '{model}, 주문번호 {partNumber} (J0 + JL·LN)',
      noteArgs: { model: ksk.model, partNumber: ksk.shaft.partNumber },
    })
  // the support's no-load torque (taken by the motor checks) is not in the data sheet
  if (support && support.noLoadTorque == null)
    info.push({ label: '스핀들 서포트', value: Number.NaN, unit: '', note: '스핀들 서포트: 무부하 토크가 더 클 수 있음 (데이터시트 값 없음)' })
  if (offered && !support)
    info.push({ label: '스핀들 서포트', value: Number.NaN, unit: '', note: '{min} mm 초과 스트로크에서만 주문 가능 — 미적용', noteArgs: { min: offered.minStroke ?? 0 } })
  // Festo Korea's special type: an existing SA number, else a new one through the ELGT SA RFQ (TEC-PD)
  if (options?.sa?.special)
    info.push(
      options.sa.number
        ? { label: '특주 (SA)', value: Number.NaN, unit: '', note: 'SA 번호 {number} (Festo Korea)', noteArgs: { number: options.sa.number } }
        : { label: '특주 (SA)', value: Number.NaN, unit: '', note: '신규 SA: ELGT SA RFQ로 견적 요청' },
    )
  if (sensing)
    info.push({
      label: '위치 센서',
      value: sensing.switches.length,
      unit: '',
      ...(sensing.lug
        ? {
            note: '{lug} + {switches} (러그 {mass} kg 이동 질량 포함)',
            noteArgs: { lug: sensing.lug.model, switches: switchModels(sensing), mass: sensing.lug.mass ?? 0 },
          }
        : { note: '{switches} (피스톤 자석 감지)', noteArgs: { switches: switchModels(sensing) } }),
    })
  else if (settings.sensors) info.push({ label: '위치 센서', value: Number.NaN, unit: '', note: '이 축의 센서 · 센서 러그 데이터 없음' })
  // ESBF: the switch brackets side by side must fit the data sheet's sensor mounting area (L1 / L2 off the body ends)
  if (sensing?.bracket?.length && axis.sensorArea && axis.bodyLength != null) {
    // the limits sit symmetric about the body centre, both the larger of L1 / L2 off their ends (`bodySwitchPlacements`)
    const area = axis.bodyLength + builtStroke - 2 * Math.max(...axis.sensorArea)
    const needed = sensing.switches.length * sensing.bracket.length
    if (area < needed)
      checks.push({
        label: '센서 장착 구간',
        value: Math.max(area, 0),
        limit: needed,
        unit: 'mm',
        ratio: needed / Math.max(area, 1),
        status: 'warn',
        note: '센서 브라켓 {n}개가 장착 구간 (L1 ~ L2)에 들어가지 않음: 스트로크 {stroke} mm 이상 필요',
        noteArgs: { n: sensing.switches.length, stroke: Math.ceil(builtStroke + needed - area) },
      })
  }
  if (shaft) info.push({ label: '모터 구동 이동 질량 (2축 합계)', value: req.payload + 2 * slide, unit: 'kg' })
  // LM guides: the largest load on one guide, for choosing the guide blocks
  const guideMembers = members.filter((_, i) => !layout.isAxis[i])
  const guideFit = guideAxis ?? cylinderGuide
  if (guideFit)
    info.push({
      label: guideFit.guide.kind === 'axis' ? '가이드 축' : '가이드 유닛',
      value: guideFit.count,
      unit: '',
      note: '{model}, 주문번호 {partNumber}, 1개 {mass} kg (이동 질량 {moving} kg)',
      noteArgs: { model: guideFit.model, partNumber: guideFit.partNumber, mass: round1(guideFit.mass), moving: round1(guideFit.movingMass) },
    })
  else if (festoGuide && cylinder)
    info.push({ label: '가이드 유닛', value: Number.NaN, unit: '', note: '이 실린더에 맞는 EAGF가 없어 로드가 부하를 받는 것으로 계산' })
  else if (festoGuide)
    info.push({ label: '가이드 축', value: Number.NaN, unit: '', note: '이 축에 맞는 가이드 축(EGC-FA / ELFD)이 없어 LM 가이드로 계산' })
  // a guide axis without drive runs in line with the axis only when mounted true to it: the calculation assumes so
  if (guideFit?.guide.kind === 'axis') info.push({ label: '가이드 축 설치', value: Number.NaN, unit: '', note: GUIDE_MOUNTING_NOTE })
  else if (!guideFit && guideMembers.length > 0) info.push({ label: 'LM 가이드 설치', value: Number.NaN, unit: '', note: LM_GUIDE_MOUNTING_NOTE })
  if (guideUnitFv > 0) {
    const km = GUIDE_REFERENCE_LIFE_KM / guideUnitFv ** 3
    info.push({ label: '가이드 예상 수명 (가이드 축 · 유닛)', value: km, unit: 'km', ...lifeNote(km, req.stroke, cycleTime, settings.hoursPerDay) })
  }
  if (guideMembers.length && !guideAxis) {
    for (const [key, label, unit] of LM_LOAD_LABELS) {
      const value = Math.max(...guideMembers.map((l) => l[key]))
      if (value > 0) info.push({ label, value, unit, note: '1개당 최대 (정하중 + 가속)' })
    }
  }
  if (fv > 0) {
    const km = GUIDE_REFERENCE_LIFE_KM / fv ** 3
    info.push({ label: '가이드 예상 수명', value: km, unit: 'km', ...lifeNote(km, req.stroke, cycleTime, settings.hoursPerDay) })
  }
  if (axis.drive === 'spindle' && axis.screwDynamicLoadRating && axis.spindlePitch) {
    let num = 0
    let den = 0
    for (const s of moving) {
      const w = Math.abs(s.v) * s.dt
      num += Math.abs(s.force) ** 3 * w
      den += w
    }
    const meanLoad = Math.cbrt(num / den)
    // L = (C / (fw · Fxm))³ · pitch: Festo's Fxm–L curves are this with fw = 1 (ESBF data sheet)
    const fw = press ? Math.max(screwLoadFactor(peakVelocity), PRESS_LOAD_FACTOR) : screwLoadFactor(peakVelocity)
    const loadKm = (axis.screwDynamicLoadRating / (fw * meanLoad)) ** 3 * axis.spindlePitch
    // ESBF-BS: the life also ends after a number of switching cycles (one cycle = one round trip of the stroke).
    const cycleKm = axis.maxSwitchingCycles ? (axis.maxSwitchingCycles * 2 * req.stroke) / 1e6 : Infinity
    const km = Math.min(loadKm, cycleKm)
    const life = lifeNote(km, req.stroke, cycleTime, settings.hoursPerDay)
    info.push({
      label: '볼스크류 예상 수명',
      value: km,
      unit: 'km',
      ...(cycleKm < loadKm
        ? {
            note: '약 {years}년 · 왕복 {cycles}회 한계',
            noteArgs: { ...life.noteArgs, cycles: axis.maxSwitchingCycles!.toLocaleString('en-US') },
          }
        : life),
      alert: km < SCREW_LIFE_MIN_KM,
    })
    const minTravel = MIN_TRAVEL_PITCHES * axis.spindlePitch
    if (axis.family === 'ESBF' && req.stroke < minTravel) {
      checks.push({
        label: '최소 이동 거리',
        value: req.stroke,
        limit: minTravel,
        unit: 'mm',
        ratio: minTravel / req.stroke,
        status: 'warn',
        note: '스크류 리드의 {n}배 미만: 수명 보장 안 됨',
        noteArgs: { n: MIN_TRAVEL_PITCHES },
      })
    }
    if (km < SCREW_LIFE_MIN_KM) {
      checks.push({
        label: '볼스크류 수명',
        value: km,
        limit: SCREW_LIFE_MIN_KM,
        unit: 'km',
        ratio: SCREW_LIFE_MIN_KM / km,
        status: 'warn',
        note: '예상 수명 {min} km 미만',
        noteArgs: { min: SCREW_LIFE_MIN_KM },
      })
    }
  }

  return {
    axis,
    order,
    status: worstStatus(checks),
    checks,
    info,
    profile: fwd,
    backProfile: back,
    press,
    cyclePhases: phases,
    forwardPhases,
    backPhases,
    peakVelocity,
    driveAt,
    cycleTime,
    movingMass: mass,
    feed,
    efficiency,
    inertia: trainInertia,
    samples,
    guideFv: fv,
    axisMass: mAxis + heldMass,
    layout,
    options,
    profileMounting: held,
    noLoadTorque: noLoad,
    spindleSupport: support != null,
    shaft: ksk,
    guide: guideFit,
    sensing,
  }
}

const statusOrder: Record<Status, number> = { ok: 0, warn: 1, fail: 2 }

export function selectAxes(
  all: Axis[],
  req: Requirements,
  settings: Settings,
  shafts: ConnectingShaft[] = [],
  guides: GuideUnit[] = [],
  sensors: SensorPart[] = [],
): AxisEvaluation[] {
  const choices = slideAxes(all, settings)
  const listed = all.filter((a) => settings.families.includes(axisSeries(a)) && settings.drives.includes(a.drive))
  return listed
    .filter((a) => offersSlides(a, settings, choices) && offersMounting(a, settings, listed) && offersLubrication(a, settings) && offersEgcOptions(a, settings))
    .map((a) => evaluateAxis(a, req, settings, shafts, guides, sensors))
    .filter((e): e is AxisEvaluation => e !== null)
    // 표준 스트로크: only axes with a standard stroke long enough (no modular order)
    .filter((e) => !settings.standardStroke || !e.order.modular)
    // a mounting type (M / M7) the axis cannot take at this stroke: not offered, like a missing option
    .filter((e) => !e.options?.mounting || req.stroke + e.options.extension <= maxStrokeOf(e.axis, e.options))
    .sort((a, b) => statusOrder[a.status] - statusOrder[b.status] || a.axisMass - b.axisMass)
}
