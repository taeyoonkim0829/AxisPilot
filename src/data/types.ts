// Shapes of the JSON files in data/. Field units are listed in data/README.md
// (mm, kg, N, Nm, kg·cm², m/s, m/s², rpm).

export type AxisFamily = 'ELGT' | 'ELGD' | 'EGC' | 'ESBF'
/** The series offered as one choice: the families, with EGC-HD (`variant` HD of EGC) on its own */
export type AxisSeries = AxisFamily | 'EGC-HD'
/** the series an axis is listed under */
export const axisSeries = (a: { family: AxisFamily; variant?: string | null }): AxisSeries => (a.family === 'EGC' && a.variant === 'HD' ? 'EGC-HD' : a.family)
export type DriveKind = 'belt' | 'spindle'

export interface Axis {
  id: string
  family: AxisFamily
  variant: '' | 'HD' | 'WD'
  size: number | null
  drive: DriveKind
  slide: 'GK' | 'GV'
  longSlide: boolean
  model: string
  category: string | null
  guideType: string | null
  strokeRangeText: string | null
  speedLimitStroke: number | null
  maxStroke: number
  maxFeedForce: number
  /** N, ELGD-BS: max. feed force with a parallel kit (data sheet p.6), when lower than with an axial kit */
  maxFeedForceParallel?: number | null
  noLoadTorque: number
  /** Nm over the feed speed [m/s], on top of the no-load torque while moving: ESBF's Mv, raised where Festo's sizing
   *  tool takes more (ELGT-BS, ELGD-BS, ESBF at high speed, `data/README.md`) */
  frictionCurve?: [number, number][]
  maxDrivingTorque: number | null
  maxSpeed: number
  maxAcceleration: number
  repeatability: number | null
  baseMass: number
  massPer10mm: number
  slideMass: number
  /** kg per 10 mm stroke added to the moving mass (ESBF piston rod); absent for slide axes */
  slideMassPer10mm?: number | null
  /** ball screw axes: [working stroke mm, max. speed m/s], read from the data sheet speed-stroke curve */
  speedCurve?: [number, number][] | null
  /** ball screw support (ELGD-BS -SU, EGC-BS -S): order type, the stroke it is offered above, its no-load torque
   *  (where the data sheet gives one) and the speed-stroke curve with it */
  /** belt axes: the drive shaft adapter EAMB for interfaces other than the EAMM kits (a development kit) [kg] */
  driveShaftAdapter?: { type: string; partNumber: string; mass: number } | null
  spindleSupport?: { typeCode: string; minStroke?: number; noLoadTorque?: number; frictionCurve?: [number, number][]; speedCurve: [number, number][] } | null
  /** ELGD-BS: [working stroke mm, max. feed force N] towards the motor (screw buckling), read from the data sheet curve */
  feedForceCurve?: [number, number][] | null
  /** ESBF: [rod length mm, max. pressure force N] — buckling limit, read from the data sheet curve */
  pressureForceCurve?: [number, number][] | null
  /** ESBF: [stroke mm, max. lateral force on the piston rod N], read from the data sheet curve; replaces the guide check */
  rodLateralForceCurve?: [number, number][] | null
  /** ESBF: mm [L1 from the body's front face, L2 from its drive end] bounding the area where sensor mountings may sit
   *  (the piston magnet is asymmetric, data sheet "Sensor mounting") */
  sensorArea?: [number, number]
  /** ESBF: mm, the cylinder body's length (front face to drive end) at stroke 0, data sheet L2 (+ stroke) */
  bodyLength?: number
  pulleyDiameter: number | null
  feedConstant: number | null
  spindleDiameter: number | null
  spindlePitch: number | null
  inertiaJ0: number
  inertiaJHPerMeter: number
  inertiaJLPerKg: number
  FxMax: number | null
  FyMax: number | null
  FzMax: number | null
  MxMax: number | null
  MyMax: number | null
  MzMax: number | null
  /** mm, distance from the slide surface to the centre of the guide, which the forces and torques refer to (data
   *  sheet dimension x: ELGT, ELGD); absent = they refer to the slide surface (EGC) */
  guideCentre?: number
  Iy: number | null
  Iz: number | null
  baseLength: number | null
  slideLength: number | null
  screwDynamicLoadRating: number | null
  /** ESBF-BS: the screw life also ends after this many switching cycles (round trips) */
  maxSwitchingCycles?: number | null
  allowableDeflection: number | null
  standardStrokes: number[] | string[] | null
  /** Released mounting positions: 'horizontal' only for ELGT-TB (data sheet); absent = any */
  mountingPosition?: 'any' | 'horizontal' | null
  /** Order type code with … where the stroke goes (ELGT-BS, ELGD, EGC); `model` when missing (ESBF) */
  typeCode?: string | null
  /** order number per standard stroke (mm as key) */
  strokePartNumbers?: Record<string, string> | null
  /** module number for other strokes (modular product system) */
  moduleNumber?: string | null
  /** mm, strokes the modular product system takes: any whole mm in `variable` [min, max], plus the `fixed` ones */
  moduleStrokes?: { variable: [number, number] | null; fixed: number[] } | null
  /** mechanical interface code for mounting kits; null when unknown */
  interfaceCode: string | null
  /** mm, belt axes: distance between the drive cover faces at both shaft ends (from the CAD model); a connecting shaft spans the axis spacing minus this */
  driveWidth?: number | null
  /** Additional (passive, standard) slide on the same guide, ordered in the modular product system */
  additionalSlide?: AdditionalSlide | null
  /** Toothed belt materials to choose from, the one in `typeCode` first */
  beltMaterials?: BeltMaterial[] | null
  /** ELGD: mounting types beyond the standard profile slots with clamping jaws, each with its mm max. working stroke */
  mountings?: Partial<Record<AxisMounting, number>> | null
  /** EGC 70 … 185, EGC-HD: the lubrication adapter C can be ordered (central lubrication); mm, slide lengths with it
   *  (data sheet GK-C / GV-C: main slide L9/L10, additional slide L17), where an additional slide is offered */
  lubricationAdapter?: { slideLength?: number; additionalSlideLength?: number } | null
  /** EGC 70 … 120, EGC-HD 160 / 220: the protected slide GP / GQ (wiper seals) can be ordered in place of GK / GV, not with C */
  protectedSlide?: boolean
  /** An incremental displacement encoder can be ordered: its codes (EGC 70 … 185, EGC-HD M1 / M2; ELGD M3), m/s max.
   *  travel speed with it, and whether its attachment position B (rear) / F (front) goes into the type code (EGC-HD, ELGD) */
  encoder?: { codes: EncoderCode[]; maxSpeed: number; position: boolean } | null
  /** ELGD: the lubrication nipple adapters GN can be ordered */
  lubricationNipple?: boolean
  /** The surface coating that can be ordered: AR (anti-reflection, black, outer surfaces; ELGT-BS from the data sheet,
   *  ELGT-TB as a Festo Korea special option, `saOptions.ar`) */
  coating?: string | null
  /** ELGT: Festo Korea's special options (type code …-SA; Festo Korea's ELGT SA RFQ template, its KMAT variants deck):
   *  Raydent coating CP1 (LM guide) / CP2 (LM guide and ball screw, ELGT-BS), PC cover, shaft + key DK (ELGT-BS),
   *  `ar`: AR is a special option here too (ELGT-TB), `combinations` = the coating / PC / DK / AR combinations its table
   *  offers (e.g. CP2-PC-DK), `numbers` = the SA numbers of the combinations that have one (CP1: one per size, every
   *  pitch and stroke); central lubrication LV / LH (lubrication block on the slide's front (the labelled side) / rear),
   *  a separate item of the system order, `lubricationPart` its material number; AFF grease and i-marking IBL / IRD /
   *  IYE / IGR (screws marked blue, red, yellow, green) */
  saOptions?: {
    coatings?: ('CP1' | 'CP2')[]
    cover?: boolean
    key?: boolean
    ar?: boolean
    combinations?: string[]
    numbers?: Record<string, string>
    lubrication?: ('LV' | 'LH')[]
    lubricationPart?: string
    affGrease?: boolean
    marking?: boolean
  } | null
  /** EGC 80 … 185 with GK: the pneumatic clamping unit, 1-channel (1HL / 1HR) or 2-channel (2H), -PN: kg, kg·cm² (J_F),
   *  mm of working stroke it takes, N static holding force */
  clamping?: Record<'1H' | '2H', { mass: number; inertia: number; length: number; holdingForce: number }> | null
}

/** Displacement encoder type codes: EGC / EGC-HD M1 (2.5 µm), M2 (10 µm); ELGD M3 (2.5 µm) */
export type EncoderCode = 'M1' | 'M2' | 'M3'

/** ELGD type code: M = direct mounting (threads in the profile's underside), M7 = for front end use */
export type AxisMounting = 'M' | 'M7'

export interface AdditionalSlide {
  /** type code of a slide on the left / right (ELGT-BS, ELGD ZL/ZR, EGC KL/KR) */
  left: string
  right: string
  /** both sides at once (EGC KL + KR) */
  both: boolean
  /** mm, length of the additional slide and the minimum gap to the main slide (0 = none given); the working stroke
   *  loses length and gap per slide */
  length: number
  gap: number
  /** kg */
  mass: number
  /** kg·cm² at the drive shaft per additional slide (EGC JW); null = JL × mass */
  inertia: number | null
  /** mm, smallest ordered stroke with an additional slide (ELGT-BS: > 200 mm, so 250) */
  minStroke?: number
}

export interface BeltMaterial {
  /** type code (PU1, PU2); null for a material without one (EGC chloroprene rubber) */
  code: string | null
  /** Nm, max. no-load torque with this belt; null = not in the data sheet (the axis value is used) */
  noLoadTorque: number | null
}

export type MotorMaker = 'Festo' | 'Siemens' | 'Mitsubishi' | 'LS'

export interface Motor {
  id: string
  maker: MotorMaker
  /** product family from the model name: Festo EMMT, Siemens 1FK2, Mitsubishi HK-KT */
  family: string
  brake: boolean
  model: string
  description: string | null
  series: string | null
  ratedPower: number | null
  ratedTorque: number
  peakTorque: number
  ratedSpeed: number
  maxSpeed: number | null
  /** kg·cm², including the brake on brake models */
  inertia: number
  /** Nm per rpm: the motor's own friction, proportional to its speed, against the motion (EMMB-AS, from Festo's sizing tool) */
  frictionPerRpm?: number
  allowableInertiaRatio: number | null
  reverseEfficiency: number | null
  capacitorEnergy: number | null
  regenPower: number | null
  amplifier: string | null
  /** mechanical interface code for mounting kits; brake and non-brake models share it; null when unknown */
  interfaceCode: string | null
  /** model whose drawing applies: same outline dimensions per the maker's catalog (Mitsubishi HK), for motors without a file */
  sameOutline?: string | null
  /** A */
  nominalCurrent?: number | null
  peakCurrent?: number | null
  /** Nm/A */
  torqueConstant?: number | null
  /** V, supply class the item is rated for: 200/230 (200–240 V AC), 400 (380–480 V AC) or 48 (DC) */
  voltage?: number | null
  // Motors with a drive package in the data (see data/README.md)
  /**
   * drive range the motor runs on (`Controller` family + voltage class): Festo CMMT-AS-3A (230 V), CMMT-AS-11A
   * (400 V) or CMMT-ST (48 V DC); Siemens S210-1AC / S210-3AC (1FK2), V90-200V / V90-400V (1FL6)
   */
  controller?: string | null
  /** Festo's preferred drive for the motor (EMMT-AS combination table) */
  preferredController?: string | null
  /** stepper motor: torque limited by `torqueCurve` */
  stepper?: boolean
  /** [rpm, Nm] max. torque by speed, from the data sheet curve (steppers at 48 V DC, servos at the lower supply) */
  torqueCurve?: [number, number][] | null
  /** [rpm, Nm] the same on 1-phase 200–240 V AC where the chart draws it (Mitsubishi); else `torqueCurve` stands */
  torqueCurve1P?: [number, number][] | null
  /** Festo: order type of the base configuration (smooth shaft, single-turn encoder …) and its part number */
  orderCode?: string | null
  partNumber?: string | null
  /** Festo: the order options of this motor (same brake), from the data sheets' ordering data; EMMT-AS/-EC
   *  featherkey / shaft seal combinations the tables leave out have no part number (ordered by type code) */
  variants?: MotorVariant[]
  /** kg; so far only Mitsubishi HK-* */
  mass?: number | null
}

/** Motor order options compared in 제품 비교 */
export interface MotorOptions {
  shaft: 'plain' | 'key'
  /** radial shaft seal (Siemens IP65, Festo R / A) */
  seal: boolean
  encoder: 'single' | 'multi' | 'none'
}

export interface MotorVariant extends MotorOptions {
  orderCode: string
  partNumber: string | null
}

/** Servo drive: Festo CMMT-AS / CMMT-ST, Siemens S210 / V90 */
export interface Controller {
  id: string
  model: string
  family: string
  maker: string
  partNumber: string
  motorType: 'AS' | 'ST' | null
  /** mains input as the manual gives it; `1~` = takes 1-phase, `3~ 2…` = takes 3-phase 200–240 V (`motorSupplies`) */
  supply: string
  /** on 1-phase input: the highest effective load ratio (RMS / rated motor torque) allowed (MR-J5 / MR-J4 -100A, -200A: 0.75) */
  singlePhaseLoad?: number | null
  /** W, `singlePhaseLoad` applies only to motors rated above this (MR-J5: 750) */
  singlePhaseLoadAbove?: number | null
  /**
   * Festo '3A' (1-phase 230 V), '11A' (3-phase 400 V), 'ST' (24/48 V DC); Siemens S210 '1AC' / '3AC', V90 '200V' /
   * '400V'. With the family it names the drive range a motor's `controller` points to (`driveRange`).
   */
  voltageClass: string
  /** regular expression on the motor model: the motors the maker's combination table pairs with this drive */
  motors?: string
  /** A rms per phase */
  nominalCurrent: number
  /** A; null = not documented (Mitsubishi: the combination table guarantees the motor's max. current) */
  peakCurrent: number | null
  /** s, max. time at peak current; null = not documented (not checked) */
  peakDuration: number | null
  /** W */
  nominalPower: number
  peakPower: number | null
  /** m, without external mains filter; null = not documented */
  maxCableLength: number | null
  /** integrated braking resistor: Ω, W (pulse), Ws, W (nominal); null = none. Pulse values null = not documented
   *  (Mitsubishi); `nominalPower` null = built in but not rated in the documentation (LS L7NHA050/075): any
   *  regeneration then takes an external resistor */
  internalResistor: { resistance: number | null; pulsePower: number | null; pulseEnergy: number | null; nominalPower: number | null } | null
  /** Ω [min, max] for an external braking resistor (Siemens: minimum only) */
  externalResistance: [number, number | null]
  /** W, max. continuous power of an external braking resistor */
  externalMaxPower: number | null
  /** W / Ws, max. peak power and braking energy of an external braking resistor (Siemens); absent = not documented */
  externalPeakPower?: number | null
  externalMaxEnergy?: number | null
  /** V, intermediate circuit level the resistor ratings are given for (380 or 780); null: the resistors' `ratedPower` (Mitsubishi) */
  resistorVoltage: number | null
  /** matching braking resistors (`BrakingResistor.id`: CACR, Mitsubishi MR-RB, Koch for S210), smallest first */
  brakingResistors: string[]
}

export interface BrakingResistor {
  id: string
  model: string
  family: string
  maker: string
  partNumber: string
  /** Ω; null where the maker's table does not give it (Koch) */
  resistance: number | null
  /** W at 35% duty cycle */
  power35: number | null
  ratedPower: number | null
  /** Ws / W at 380 V and 780 V intermediate circuit */
  pulseEnergy380: number | null
  nominalPower380: number | null
  pulseEnergy780: number | null
  nominalPower780: number | null
  /** cooling fan (Mitsubishi MR-RB): always needed, or depending on the environment */
  coolingFan?: 'required' | 'environment' | null
  /** W, permissible regenerative power with two cooling fans and [Pr. PA02] changed (Mitsubishi MR-RB5R, 5K-4) */
  fanPower?: number | null
  // Ratings per drive (Koch resistors for Siemens S210: one item per converter and supply)
  /** V, supply class of the motors it is listed for (230 / 400); null = any */
  voltage?: number | null
  /** W, continuous power under UL where lower than `ratedPower` (CE) */
  ulPower?: number | null
  /** W, max. peak power */
  peakPower?: number | null
  /** Ws, max. braking energy */
  pulseEnergy?: number | null
  /** sold by its maker only, no part number of the drive maker */
  directOnly?: boolean
}

/** One cable option: a role for a group of motors on a drive range, for a span of cable lengths */
export interface Cable {
  id: string
  maker: string
  family: string
  role: 'motor' | 'encoder' | 'adapter' | 'brake'
  /** drive family: CMMT-AS, CMMT-ST, S210, V90 */
  controller: string
  /** regular expression on the motor model */
  motors: string
  /** only for motors with brake */
  brakeOnly: boolean
  /** m, (min, max] cable lengths this option covers */
  range: [number, number]
  /** cross-section code (Q7 …) and mm² */
  code: string | null
  crossSection: number | null
  /** type with {L} for the length in m */
  type: string
  /** part number per standard length (m as key) */
  partNumbers: Record<string, string>
  /**
   * other lengths: `variable` = a part number of its own for any length (M23/M40, Sub-D), `modular` = configured in
   * the modular product system and ordered by its module number (`module`, e.g. NEBM-LX/M17); the type gets the length.
   * null = standard lengths only (the next longer one is ordered).
   */
  configurable: {
    kind: 'variable' | 'modular'
    type: string
    partNumber: string
    module?: string
    /** m: length increment and range */
    step: number
    min: number
    max: number
  } | null
  /** m, fixed length part (adapters) */
  fixedLength?: number
}

export interface Gearbox {
  id: string
  /** i, e.g. 5 for 5:1 */
  ratio: number
  model: string
  /** model prefix: Apex AB/PA/AE…, Festo EMGA */
  family: string
  maker: string
  flangeSize: number | null
  compatibleMotors: string[] | null
  continuousTorque: number | null
  maxTorque: number | null
  /** kg·cm², at the input (motor) side */
  inertia: number
  /** % */
  efficiency: number | null
  /** mechanical interface code for mounting kits, at the output (axis) side; null when unknown */
  interfaceCode: string | null
  /** interface code at the drive (motor) side; equals the motor's interfaceCode. null when unknown (all Apex for now) */
  driveCode?: string | null
  /** rpm (Festo EMGA, Apex AB/ABR) */
  maxInputSpeed?: number
  /** kg (Festo EMGA, Apex AB/ABR) */
  mass?: number | null
  // Festo EMGA only (from the Festo documentation)
  /** order number */
  partNumber?: string
  // Apex AB/ABR only (from the Apex catalog)
  /** 1 or 2 */
  stage?: number
  /** rpm */
  nominalInputSpeed?: number
  /** Nm, T2NOT = 3 × continuousTorque */
  emergencyStopTorque?: number
  /** arcmin per backlash class: P0 micro, P1 reduced, P2 standard; null = not made */
  backlashArcmin?: { P0: number | null; P1: number | null; P2: number | null }
}

/**
 * One Festo motor mounting kit for one axis/motor interface code pair (a kit listed for several codes
 * appears once per pair). It fits when `axisCode` equals the axis's `interfaceCode` and `motorCode` equals
 * the motor's, or the gearbox's when a gearbox sits in between.
 */
export interface Kit {
  /** product|axisCode|motorCode */
  id: string
  family: 'axial' | 'parallel'
  /** axial (EAMM-A, coupling) or parallel (EAMM-U, belt) */
  type: 'axial' | 'parallel'
  /** null for SA kits */
  partNumber: string | null
  product: string
  axisCode: string
  motorCode: string
  /** inspection window */
  window: boolean
  /** axial kits: coupling type (Jaw, Disk) */
  coupling?: string | null
  /** parallel kits: pulley part number, when ordered separately */
  pulley?: string | null
  /** SA = custom-made in Korea; codes come from the kit name, ask TEC before using */
  special: boolean
  sa?: { projectNo: string | null; motorMaker: string | null; motorModel: string | null } | null
  // From the EAMM-A / EAMM-U data sheets; null for kits not in them (e.g. the BF…/EB… kits, older K… kits)
  /** kg·cm² */
  inertia: number | null
  /** Nm, max. permissible transferable torque */
  transmissibleTorque: number | null
  /** i (1 for every EAMM-U) */
  ratio: number | null
  efficiency: number | null
  /** rpm */
  maxSpeed: number | null
  /** Nm, parallel kits: no-load driving torque */
  noLoadTorque?: number | null
  /** kg */
  mass: number | null
  /** mm */
  length: number | null
  /** data sheet row the values come from when it is the kit's current generation (…-G2) */
  dataSource?: string | null
}

/**
 * Connecting shaft (Festo KSK): drive shafts, couplings and a tube joining the drive shafts of two parallel toothed
 * belt axes, ordered by nominal length LN (the gap between the drive covers). From the KSK operating instructions
 * (8239742, 2025-12) and data sheets.
 */
export interface ConnectingShaft {
  id: string
  maker: 'Festo'
  family: 'KSK'
  model: string
  /** order type code with … where the nominal length goes */
  typeCode: string
  partNumber: string
  size: string
  /** mm, coupling bore */
  bore: number
  /** mm, nominal length LN [min, max] */
  lengthRange: [number, number]
  /** Nm */
  ratedTorque: number
  /** mm, ± */
  maxAxialOffset: number
  /** kg·cm² at LN = 0 / per m of LN */
  inertiaJ0: number
  inertiaJLPerMeter: number
  /** kg at LN = 0 / per m of LN */
  baseMass: number
  massPerMeter: number
  /** axes it fits (belt drive), each with its max. speed curve [LN mm, rpm] */
  axes: { family: AxisFamily; variant: Axis['variant']; size: number; speedCurve: [number, number][] }[]
}

/** An axis of a gantry kit fit: family, variant and size, and the drive when the kit is for one only */
export interface AdapterAxis {
  family: AxisFamily
  variant: Axis['variant']
  size: number
  drive: Axis['drive']
  /** the axis needs the long slide (ELGD …-L) */
  longSlide?: boolean
  /** carried axes: where the kit holds it (assembly instructions, measured on the STEP models). `end`: mm from the
   *  base slide centre along the carried axis's body (angle kits: the wall's reach) to its near end. `pinned`: the
   *  kit's pins and screws go into the profile's pin bores and threaded bores at the drive end (ELGT), so the near
   *  end is the drive flange (`baseLength` is measured from it) and the axis cannot move along the kit; otherwise
   *  the profile is clamped (ELGD on EHAM-AK-E24: its end at clearance A 77.5 mm from the console end) */
  end?: number
  pinned?: boolean
  /** pinned: the profile's threaded bores, the first row's distance from the drive flange and their pitch (mm) */
  threads?: { first: number; pitch: number }
  /** pinned: the kit's screws into the profile, nearest and farthest from the base slide centre along the body (mm) */
  screws?: [number, number]
  /** angle kits: the profile mountings clamping the carried profile in its slot on the second kit under two base
   *  axes, so the axis can sit anywhere along them. `span` mm from the base slide centre along the body: the
   *  mountings' nearest and farthest ends; `endCap` mm: the carried axis's longer end head, where the profile slot
   *  ends. `mountings`: parts ordered for the second kit on top of the kit (EHAM-AK-L9: EAHF-L2-45-P in the wall's
   *  M5 holes, two rows at the EAHF hole spacing B3, three pairs at L9 = 40 mm 90 mm apart; `quantity` per kit,
   *  `mass` kg each); EHAM-AK-E24 clamps with the EAHF-E24-60-P-B4 in its `accessories` */
  clamp?: {
    span: [number, number]
    endCap: number
    mountings?: { model: string; partNumber: string; quantity: number; mass: number }
  }
}

/**
 * Festo kit joining two axes of a gantry (EHAM angle and adapter kits, EAHF profile mountings): the carried axis's
 * profile on the base axis's slide. `angle`: the carried slide faces across the base slide's normal (X floor, Y on
 * the wall side); `plate`: both slides face the same way (crossed axes, Z on a wall-mounted Y).
 * Custom brackets (data/adapters/Custom, `custom: true`, made to order) have no part number; `beam`: a cross beam
 * bolted between the walls of two Festo angle kits on the twin base axes (in place of the carried ELGT profile),
 * carrying a Z axis on a Festo EHAM-MA plate on its pad (`beam.carries` z) or the Y axis pinned on its front face
 * (y); `gantryJoint` takes one where no Festo kit spans the twin base axes. Custom `angle` / `plate` brackets (EGC, which
 * has no Festo kits) clamp the carried profile with slot nuts and are taken only where no Festo kit fits.
 */
export interface AxisAdapter {
  id: string
  maker: 'Festo' | 'Custom'
  family: 'EHAM-AK' | 'EHAM-MA' | 'EAHF' | 'Custom'
  model: string
  /** null for custom brackets */
  partNumber: string | null
  joint: 'angle' | 'plate' | 'beam'
  base: AdapterAxis[]
  carried: AdapterAxis[]
  /** angle kits come in two mirror-image versions (…-ML / …-MR) */
  hand: 'left' | 'right' | null
  /** ELGD angle kits: …-L for a cantilever, …-S for a three-dimensional gantry */
  layout: 'cantilever' | 'gantry' | null
  /** mm, working stroke range of the carried axis the kit is for */
  carriedStroke: [number, number] | null
  /** angle kits: mm the wall spans along its reach from the base slide centre, [behind, ahead] (STEP models); two
   *  mirrored kits reaching towards each other collide unless the base spacing is at least twice the ahead value */
  wall?: [number, number] | null
  /** kg */
  mass: number
  /** further parts to order with it (`quantity` per kit, when known) */
  accessories: { model: string; partNumber: string; quantity?: number; note?: string }[]
  dataSource: string
  /** custom bracket (made to order): never preferred over a Festo kit */
  custom?: boolean
  /** custom bracket: its dimensioned drawing (PDF, data/… path) */
  drawing?: string
  /** `beam` brackets: the Festo angle kit pair it is bolted between (-ML, -MR; each base slide takes the hand reaching
   *  inwards), `end` (mm, the kits' carried end: beam end from the base slide centre, so the base spacing
   *  D = L + 2 · end), length range and reference length (mm), mass per metre (kg/m; `mass` is at the reference
   *  length), what it carries (`z`: a Z axis on the EHAM-MA plate in `accessories` on its pad, `pad` the pad's
   *  hole pattern and `padHeight` (mm) its centre above the base slide surface; `y`: the Y axis pinned on its front face, `pattern` the profile pattern it reproduces) */
  beam?: {
    kits: [string, string]
    end: number
    length: [number, number]
    referenceLength: number
    massPerMeter: number
    carries: 'y' | 'z'
    pad?: string
    padHeight?: number
    pattern?: string
  }
}

/**
 * Position sensing (data/sensors): the switch lug screwed to the slide's side and the proximity switch in the
 * profile's sensor slot that senses it, for the axes listed (one lug, a switch at each end position); `bracket` = a
 * mounting kit holding one switch on a profile without a sensor slot (ESBF: SMB-8-FENG)
 */
export interface SensorPart {
  id: string
  maker: SensorMaker
  role: 'lug' | 'sensor' | 'bracket'
  /** the sensing systems (`Settings.sensorMaker`) it belongs to; default: a switch its maker, a lug / bracket Festo */
  systems?: SensorMaker[]
  /** bracket: one per axis end, holding the switches there (HWS-EGC), instead of one per switch */
  perEnd?: boolean
  model: string
  partNumber: string
  /** proximity switch: switching output and contact (N/O, N/C); no contact = either by wiring (Omron light-ON /
   *  dark-ON) */
  output?: SensorOutput
  contact?: SensorContact
  /** bracket: mm along the travel */
  length?: number
  /** kg; null where the data sheet gives none */
  mass: number | null
  axes: { family: AxisFamily; variant: Axis['variant']; size: number; drive: Axis['drive'] }[]
  /** a model with the same outline whose drawing this one takes (the other switching variants of a switch) */
  sameOutline?: string
  dataSource: string
}
export type SensorOutput = 'PNP' | 'NPN'
/** Festo's own switches, Omron EE-SX674 photomicrosensors on a Festo sensor bracket (ELGD, ELGT), or Festo's round
 *  M8 switches SIEN-M8B on the sensor bracket HWS-EGC (EGC-HD, lug SF-EGC-HD-2) */
export type SensorMaker = 'Festo' | 'Omron' | 'Festo M8'
export type SensorContact = 'NO' | 'NC'

/**
 * A guide without drive (data/guides): `cylinder` = guide unit on an electric cylinder (EAGF on ESBF, the yoke
 * plate on the piston rod, used with the Festo guide (축 구성 가이드 축)); `axis` = guide axis beside a drive axis of the same profile
 * (EGC-FA beside EGC, ELFD beside ELGD), in place of an LM guide of a parallel arrangement.
 */
export interface GuideUnit {
  id: string
  maker: 'Festo'
  family: 'EAGF' | 'EGC-FA' | 'ELFD'
  kind: 'cylinder' | 'axis'
  model: string
  /** order type code, … = stroke */
  typeCode: string
  /** modular product system, ordered with any stroke in `strokeRange` */
  moduleNumber: string
  /** standard strokes with a part number of their own (mm → part number) */
  strokePartNumbers?: Record<string, string>
  size: number
  /** axes it fits */
  axes: { family: AxisFamily; variant: Axis['variant']; size: number }[]
  /** long / extended slide (ELFD …-L), for an axis with the long slide */
  longSlide: boolean
  /** mm, [min, max] stroke */
  strokeRange: [number, number]
  /** kg at 0 mm stroke (slide included) / per 10 mm stroke */
  baseMass: number
  massPer10mm: number
  /** kg, moving mass (slide; EAGF: yoke plate and guide rods at 0 mm stroke) */
  movingMass: number
  /** kg per 10 mm stroke added to the moving mass (EAGF guide rods) */
  movingMassPer10mm?: number
  /** EAGF: mm, centre of gravity of the moving mass from the yoke plate towards the guide side, at 0 mm stroke / per 10 mm stroke */
  cogMoving?: [number, number]
  /** N, displacement force / no-load resistance to shifting */
  displacementForce: number | null
  maxSpeed: number | null
  maxAcceleration: number | null
  /** N, Nm: values of the load comparison factor fv (5000 km); EAGF: dynamic values at the guide centre */
  FyMax: number
  FzMax: number
  MxMax: number
  MyMax: number
  MzMax: number
  /** EAGF: static max. forces and torques, never to be exceeded */
  staticMax?: { Fy: number; Fz: number; Mx: number; My: number; Mz: number }
  /** EAGF: mm, distance X from the yoke plate's front face to the guide centre at 0 stroke */
  distanceX?: number
  /** mm⁴, second moment of area of the profile (guide axes) */
  Iy: number | null
  Iz: number | null
  dataSource: string
}

/**
 * Another maker's linear axis (data/thirdPartyAxes), compared with Festo's on 제품 비교 > 직교 축: catalog
 * specifications only, no calculation. Ball screw axes carry `payload` (kg at 0.3 G / 0.5 G, the catalog's rating
 * for the axis use `axisUse`: X base, Y carried, Z vertical), belt axes `maxPayload`. The motor is part of the axis.
 */
export interface ThirdPartyAxis {
  id: string
  maker: 'Robostar'
  /** RS, RC, RJ, RK */
  series: string
  /** model base (series + width), e.g. RS-120 */
  base: string
  model: string
  drive: 'spindle' | 'belt'
  /** catalog axis use the payload rating is for; null for belt axes */
  axisUse: 'X' | 'Y' | 'Z' | null
  /** motor arrangement: SS straight, PR (L) parallel right / left, PB parallel bottom; null for belt axes */
  layout: 'SS' | 'PR' | 'PB' | 'PL' | null
  /** the long stroke version (larger screw, lower speed) */
  long: boolean
  /** mm */
  strokeMin: number
  strokeMax: number
  /** m/s */
  maxSpeed: number
  /** kg at 0.3 G and 0.5 G acceleration (ball screw) */
  payload: [number, number] | null
  /** kg (belt) */
  maxPayload: number | null
  /** W, the AC servo motor built in */
  motorPower: number
  brake: boolean
  /** mm */
  screwDiameter: number | null
  screwLead: number | null
  /** ball screw accuracy class, e.g. C7S */
  screwClass: string | null
  belt: string | null
  /** catalog "Allowable Overhang Distance": how far from the slide the payload's COG may sit, mm, per mounting and
   *  payload; 0° = across the travel in the slide plane, 90° = along the slide normal (read from the catalog's figures) */
  overhang?: { mounting: 'floor' | 'wall' | 'vertical'; payload: number; lateral: number; normal: number }[]
  /** catalog "LM Guide": guide size (NO15 …), number of rails and of blocks on them */
  lmGuide: { size: string; rails: number; blocks: number }
  dataSource: string
}
