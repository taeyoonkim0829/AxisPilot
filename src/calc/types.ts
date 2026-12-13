import type { AxisFamily, AxisSeries, AxisMounting, DriveKind, EncoderCode, MotorMaker, SensorContact, SensorMaker, SensorOutput } from '../data/types'
import type { JerkLevel } from './motionProfile'

export type Mounting = 'floor' | 'wall' | 'vertical'

export type AdditionalSlideSide = 'none' | 'left' | 'right' | 'both'

/** User-entered transport conditions (UI units). */
export interface Requirements {
  /** mm */
  stroke: number
  /** m/s */
  velocity: number
  /** m/s² */
  acceleration: number
  /** m/s³; 0 = unlimited (trapezoidal profile) */
  jerk: number
  /** kg */
  payload: number
  /** Payload centre of gravity relative to the slide centre, mm.
   *  x = travel direction, y = lateral on the slide surface, z = normal to the slide surface. */
  cog: { x: number; y: number; z: number }
  mounting: Mounting
  /** Pressing at the end of the forward move; absent or disabled = plain point-to-point move */
  press?: PressConditions
  /** Second axis or LM guides parallel to the axis; absent = single axis */
  parallel?: ParallelConfig
  /** Gantry: accelerations across the travel from the other axes; absent = none */
  cross?: CrossAcceleration
  /** Gantry Z axis with a moving profile: the slide is clamped, the profile moves with its drive and the payload.
   *  The COG is then measured from the centre of the profile's free end (the end away from the drive). */
  movingProfile?: { /** kg, motor, gearbox and kit on the profile */ driveMass: number }
  /** Gantry: the load sits on the main slide (the kit carrying the next axis is bolted to it); additional slides do
   *  not share it */
  mainSlide?: boolean
  /** Gantry: the axis is carried on a gantry kit, so it stands on no profile mountings of its own */
  onKit?: boolean
}

/**
 * Peak accelerations (m/s², magnitudes) of the payload and the moving parts in the slide's lateral (y) and normal (z)
 * directions, caused by the other axes of a gantry. Taken as acting together with the axis's own acceleration.
 */
export interface CrossAcceleration {
  lateral: number
  normal: number
}

/**
 * Axis arrangement. Parallel members (axes, LM guides) sit side by side along the slide's lateral (y) direction,
 * rigidly connected by the payload plate: single axis, two axes driven by two synchronised motors (gantry) or by
 * one motor through a connecting shaft, or the axis with one or two LM guides.
 */
export type ParallelMode = 'single' | 'twinMotor' | 'twinShaft' | 'guides'

export interface ParallelConfig {
  mode: ParallelMode
  /** mm between neighbouring centrelines (axis–axis, axis–guide); the payload y is measured from the centre of the arrangement, the second axis or guide on the +y side */
  spacing: number
  /** guides: LM guides added (1–`MAX_GUIDES`), axis and guides `spacing` apart in a row (`guidePositions`) */
  guideCount: number
  /** guides, two or more: the axis at the edge (−y, the default) instead of in the middle */
  guideAxisEdge?: boolean
  /** kg, moving mass per LM guide (carriages and bracket); with `guideAxis` added to the guide axis's slide */
  guideMass: number
  /** guides: guide axes of the axis's profile (EGC-FA beside EGC, ELFD beside ELGD) instead of LM guides */
  guideAxis?: boolean
  /** twinShaft: kg·cm², connecting shaft and its couplings, at the axis drive shaft */
  shaftInertia: number
}

/** Most LM guides beside one axis */
export const MAX_GUIDES = 6

/**
 * Axis and LM guides in a row, `spacing` apart and centred on 0: member positions in units of the spacing and the
 * axis's index. The axis sits at the −y edge, or in the middle (left of centre when the count of members is even;
 * with one guide both are the same).
 */
export function guidePositions(p: Pick<ParallelConfig, 'guideCount' | 'guideAxisEdge'>) {
  const guides = Math.min(MAX_GUIDES, Math.max(1, Math.round(p.guideCount)))
  const positions = Array.from({ length: guides + 1 }, (_, i) => i - guides / 2)
  return { guides, positions, axis: p.guideAxisEdge ? 0 : Math.floor(guides / 2) }
}

export const defaultParallel: ParallelConfig = {
  mode: 'single',
  spacing: 300,
  guideCount: 1,
  guideAxisEdge: true,
  guideAxis: true,
  guideMass: 0,
  shaftInertia: 0,
}

/** Press cycle: approach at the set velocity, press over the last `distance` at `speed`, hold, return. */
export interface PressConditions {
  enabled: boolean
  /** N, pressing force over the press distance and the hold */
  force: number
  /** mm, travel at press speed at the end of the stroke */
  distance: number
  /** m/s */
  speed: number
  /** s, force held at standstill */
  holdTime: number
  /** Vertical axis only: pressing upward (bottom-up) or downward (top-down); the forward move goes this way */
  direction: VerticalDirection
}

export type VerticalDirection = 'up' | 'down'

export const defaultPress: PressConditions = {
  enabled: false,
  force: 1000,
  distance: 10,
  speed: 0.01,
  holdTime: 1,
  direction: 'down',
}

/** Direction of the forward move on a vertical axis: up, or down when pressing top-down; null when not vertical. */
export function verticalForward(req: Requirements): VerticalDirection | null {
  if (req.mounting !== 'vertical') return null
  return req.press?.enabled && req.press.direction === 'down' ? 'down' : 'up'
}

export type ExternalForceDirection = 'opposing' | 'forward' | 'back'

/** Advanced parameters; defaults follow the Excel calc sheets. */
/** ELGT i-marking: the screws marked blue, red, yellow, green */
export type Marking = 'IBL' | 'IRD' | 'IYE' | 'IGR'

export interface Settings {
  /** s, after each move (forward and return), as Festo's sizing tool pauses after every motion step */
  dwellTime: number
  /** jerk by its ramp time (Festo EMS 소프트 / 미디엄 / 하드) or the entered `Requirements.jerk`; the app starts on
   *  'medium' (`initialSettings`), links from before and the calc tests use the entered jerk */
  jerkLevel: JerkLevel
  efficiency: Record<DriveKind, number>
  friction: Record<DriveKind, number>
  /** N, process force opposing the motion (Excel Fc) */
  externalForce: number
  /** which moves Fc resists: both (like friction, the default), the forward move only or the return only; held at
   *  standstill too (with 모두 the way that adds to the weight) */
  externalForceDirection: ExternalForceDirection
  /** mm, where Fc acts, in the slide frame like the COG (y across, z along the slide normal); x gives a travel force no lever */
  externalForcePoint: { y: number; z: number }
  /** N, guide seal resistance (Excel FG) */
  guideResistance: number
  /** kg·cm², coupling inertia at the motor side */
  couplingInertia: number
  /** h/day, for converting life in km to years */
  hoursPerDay: number
  /** mm between supports for the deflection check; 0 = supported only at both ends. Cantilever: the overhang from
   *  the support to the free end; 0 = the whole axis length */
  supportSpan: number
  /** how the axis is held, for the deflection check: on the floor along its length (no bending), at both ends
   *  (`supportSpan` between supports) or at one point (cantilever, its free end overhanging) */
  support: 'floor' | 'ends' | 'cantilever'
  /** used when a motor has no allowable inertia ratio in the data */
  defaultInertiaRatio: number
  families: AxisSeries[]
  drives: DriveKind[]
  makers: MotorMaker[]
  /** power supplies the motors may run on (`motorSupplies`); motors without supply data are always listed */
  supplies: Supply[]
  /** motor families (`Motor.family`) turned off; families not listed are included */
  excludedMotorFamilies: string[]
  requireBrake: boolean
  /** false = motors are checked in direct drive only; true = with a compatible gearbox only */
  useGearbox: boolean
  /** motor mounting kits offered: both, axial (직렬) or parallel (병렬) only (kit step header; motor and kit selection follow) */
  kitType: 'all' | 'axial' | 'parallel'
  /** Additional slide on axes that offer one (`Axis.additionalSlide`); 'both' only where both sides can be ordered */
  additionalSlide: AdditionalSlideSide
  /** mm, centre-to-centre spacing of the main and the additional slide (KL of both); below the axis minimum (half of
   *  both slide lengths + `AdditionalSlide.gap`, so 0 = the closest) the minimum */
  slidePitch: number
  /** mm, likewise for KR when both additional slides are ordered */
  slidePitchRight: number
  /** Toothed belt material by family (`BeltMaterial.code`; null = EGC chloroprene rubber) */
  beltMaterial: Partial<Record<AxisFamily, string | null>>
  /** ELGD mounting type (`Axis.mountings`); null = the standard profile slots with clamping jaws */
  axisMounting: AxisMounting | null
  /** EGC (not EGC-HD) mounting: the profile mountings MUE on the profile's sides or the central supports EAHF-L5
   *  under it (sizes 70, 80, 120; the others take MUE) */
  egcMounting: 'MUE' | 'EAHF-L5'
  /** EGC: order the lubrication adapter C (`Axis.lubricationAdapter`) */
  lubricationAdapter: boolean
  /** EGC, EGC-HD: the protected slide GP / GQ in place of GK / GV (`Axis.protectedSlide`; not with C) */
  protectedSlide: boolean
  /** EGC-BS: the motor attachment position, left (the standard part numbers) or right */
  motorSide: 'ML' | 'MR'
  /** EGC, EGC-HD, ELGD: the displacement encoder (`Axis.encoder`; an axis without the code takes its first) and, on
   *  EGC-HD / ELGD, its attachment position B (rear) / F (front) */
  encoder: 'none' | EncoderCode
  encoderPosition: 'B' | 'F'
  /** ELGD: the lubrication nipple adapters GN (`Axis.lubricationNipple`) */
  lubricationNipple: boolean
  /** ELGT: the surface coating, ELGT-BS AR / ELGT-TB CP1 (`Axis.coating`) */
  coating: boolean
  /** ELGT: Festo Korea special options (`Axis.saOptions`): Raydent coating, PC cover, shaft + key, extended slide,
   *  central lubrication, no grease, i-marking colour */
  saCoating: 'none' | 'CP1' | 'CP2'
  pcCover: boolean
  shaftKey: boolean
  extendedSlide: boolean
  centralLubrication: 'none' | 'LV' | 'LH'
  noGrease: boolean
  marking: 'none' | Marking
  /** EGC: the pneumatic clamping unit (`Axis.clamping`; not with GV / GQ nor additional slides) */
  clamping: 'none' | '1HL' | '1HR' | '2H'
  /** m, motor cable length for the cable selection (Festo drives) */
  cableLength: number
  /** Order the axis at the next standard stroke (standard part number) instead of the modular product system's */
  standardStroke: boolean
  /** Order ball screw axes with their ball screw support (`Axis.spindleSupport`) where offered */
  spindleSupport: boolean
  /** Position sensing where the axis has it (`SensorPart`): a switch lug on the slide, a limit switch at each end and
   *  optionally a home switch beside the − limit */
  sensors: boolean
  /** the switches' maker (Festo; Omron EE-SX674 on a sensor bracket where the axis takes them), their output, the
   *  limit switches' contact, the home switch's (null = no home switch) */
  sensorMaker: SensorMaker
  sensorOutput: SensorOutput
  limitContact: SensorContact
  homeContact: SensorContact | null
}

export const defaultSettings: Settings = {
  dwellTime: 0.5,
  jerkLevel: 'custom',
  efficiency: { spindle: 0.9, belt: 0.8 },
  friction: { spindle: 0.05, belt: 0.1 },
  externalForce: 0,
  externalForceDirection: 'opposing',
  externalForcePoint: { y: 0, z: 0 },
  guideResistance: 0,
  couplingInertia: 0,
  hoursPerDay: 24,
  supportSpan: 0,
  support: 'floor',
  defaultInertiaRatio: 10,
  families: ['ELGT'],
  drives: ['spindle'],
  makers: ['Festo'],
  supplies: ['ac400'],
  // EMMT-AS only
  excludedMotorFamilies: ['EMMT-ST', 'EMMT-EC', 'EMMB-AS', 'EMMB-ST', 'EMMH-AS'],
  requireBrake: false,
  useGearbox: false,
  kitType: 'all',
  cableLength: 5,
  additionalSlide: 'none',
  slidePitch: 0,
  slidePitchRight: 0,
  beltMaterial: { ELGD: 'PU2', EGC: null },
  axisMounting: null,
  egcMounting: 'MUE',
  lubricationAdapter: false,
  protectedSlide: false,
  motorSide: 'ML',
  encoder: 'none',
  encoderPosition: 'B',
  lubricationNipple: false,
  coating: false,
  saCoating: 'none',
  pcCover: false,
  shaftKey: false,
  extendedSlide: false,
  centralLubrication: 'none',
  noGrease: false,
  marking: 'none',
  clamping: 'none',
  standardStroke: false,
  spindleSupport: false,
  sensors: false,
  sensorMaker: 'Festo',
  sensorOutput: 'PNP',
  limitContact: 'NC',
  homeContact: 'NO',
}

/** Motor power supply: 3-phase 200–240 V AC ('ac230'), 1-phase 200–240 V AC, 380–480 V AC, 24 V DC, 48 V DC */
export type Supply = 'ac230' | 'ac230-1p' | 'ac400' | 'dc24' | 'dc48'

/** The 200–240 V AC supply is 1-phase only: the drives' 1-phase input, the motors' 1-phase torque curves */
export const singlePhase = (s: Pick<Settings, 'supplies'>) => s.supplies.includes('ac230-1p') && !s.supplies.includes('ac230')

export type Status = 'ok' | 'warn' | 'fail'

export interface Check {
  label: string
  value: number
  limit: number | null
  unit: string
  /** value / limit; null when there is no limit */
  ratio: number | null
  status: Status
  /** Korean source text; may contain `{name}` placeholders filled from `noteArgs` (translated in the UI) */
  note?: string
  noteArgs?: Record<string, string | number>
}

export function check(label: string, value: number, limit: number | null | undefined, unit: string, note?: string): Check {
  if (limit == null || !(limit > 0)) {
    return { label, value, limit: null, unit, ratio: null, status: 'ok', note: note ?? '데이터 없음 — 검토 생략' }
  }
  const ratio = Math.abs(value) / limit
  return { label, value, limit, unit, ratio, status: ratio <= 1 ? 'ok' : 'fail', note }
}

export function worstStatus(checks: Pick<Check, 'status'>[]): Status {
  if (checks.some((c) => c.status === 'fail')) return 'fail'
  if (checks.some((c) => c.status === 'warn')) return 'warn'
  return 'ok'
}
