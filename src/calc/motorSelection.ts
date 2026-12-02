// Motor (+ optional gearbox) sizing against an evaluated axis.
import { controllers, gearboxesFor } from '../data'
import type { Controller, Gearbox, Motor } from '../data/types'
import { curveAt, type AxisEvaluation, type AxisSample } from './axisSelection'
import type { ControllerSelection } from './controllerSelection'
import type { KitEvaluation } from './kitSelection'
import { check, singlePhase, worstStatus, type Check, type Settings, type Status, type Supply } from './types'

export interface DriveEvaluation {
  motor: Motor
  gearbox: Gearbox | null
  status: Status
  checks: Check[]
  peakTorque: number
  rmsTorque: number
  /** rpm */
  maxMotorSpeed: number
  inertiaRatio: number
  /** W, averaged over the cycle */
  regenPower: number | null
  /** Set by `attachKit`: every matching kit, checked, and the recommended one (first that does not fail) */
  kits?: KitEvaluation[]
  kit?: KitEvaluation | null
  /** The drive's own verdict, before the kit is taken into account (`status` then includes the kit) */
  driveStatus?: Status
  /** Festo motors: drive (CMMT), cables and braking resistor, set by `attachController`; its verdict is in `status` */
  controller?: ControllerSelection | null
}

type ShaftState = Pick<AxisSample, 'omega' | 'alpha' | 'torque' | 'dir'>

/**
 * Regeneration over the cycle, the Excel's ηm·Em − Ec per braking: each stretch of negative shaft power, through the
 * motor's reverse efficiency (1 when unknown), less what the DC link capacitor takes. energy [J] summed, the largest
 * single braking [J], peak power [W]. The motor step and the drive package both use it, so they show the same power.
 */
export function regeneration(axisEval: AxisEvaluation, motorTorque: (s: AxisSample) => number, ratio: number, motor: Motor) {
  const reverse = motor.reverseEfficiency ?? 1
  const capacitor = motor.capacitorEnergy ?? 0
  const brakings: number[] = []
  let event = 0
  let peak = 0
  for (const s of axisEval.samples) {
    const power = motorTorque(s) * s.omega * ratio
    if (power < 0) {
      event -= power * s.dt
      peak = Math.max(peak, -power)
    } else if (s.dt > 0 && event > 0) {
      // zero-weight boundary points do not end a braking
      brakings.push(event)
      event = 0
    }
  }
  if (event > 0) brakings.push(event)
  const net = brakings.map((e) => Math.max(0, reverse * e - capacitor))
  return { energy: net.reduce((a, b) => a + b, 0), eventEnergy: Math.max(0, ...net), peak: peak * reverse }
}

/** Motor shaft torque [Nm] for a drive-shaft state: gearbox ratio, efficiency and motor-side inertia applied. */
export function motorTorqueFn(axisEval: AxisEvaluation, motor: Motor, gearbox: Gearbox | null, settings: Settings) {
  const ratio = gearbox?.ratio ?? 1
  const efficiency = axisEval.efficiency * (gearbox?.efficiency ? gearbox.efficiency / 100 : 1)
  // kg·m²: rotor (incl. brake) + gearbox input + coupling, all on the motor shaft
  const motorSideInertia = (motor.inertia + (gearbox?.inertia ?? 0) + settings.couplingInertia) * 1e-4
  // The motor's own friction at the cycle's top speed, against the motion while moving (as Festo's tool takes it):
  // rad/s at the drive shaft → rpm at the motor
  const topSpeed = Math.max(0, ...axisEval.samples.map((x) => Math.abs(x.omega)))
  const friction = (motor.frictionPerRpm ?? 0) * ratio * (60 / (2 * Math.PI)) * topSpeed
  return (s: ShaftState) => {
    const loadTorque = s.torque / ratio
    let motorLoadTorque = loadTorque
    if (s.dir !== 0)
      motorLoadTorque = (s.torque * s.omega >= 0 ? loadTorque / efficiency : loadTorque * efficiency) + friction * (Math.sign(s.omega) || s.dir)
    return motorLoadTorque + motorSideInertia * s.alpha * ratio
  }
}

/** The gearbox's own checks (max. output torque, max. input speed); empty without a gearbox. */
export function gearboxChecks(drive: DriveEvaluation): Check[] {
  return drive.gearbox ? drive.checks.filter((c) => c.label === '감속기 최대 토크' || c.label === '감속기 최대 입력 회전수') : []
}

/** Verdict of the gearbox itself; null without a gearbox. */
export function gearboxStatus(drive: DriveEvaluation): Status | null {
  return drive.gearbox ? worstStatus(gearboxChecks(drive)) : null
}

export function evaluateDrive(
  axisEval: AxisEvaluation,
  motor: Motor,
  gearbox: Gearbox | null,
  settings: Settings,
): DriveEvaluation {
  const ratio = gearbox?.ratio ?? 1
  const motorTorque = motorTorqueFn(axisEval, motor, gearbox, settings)

  let peak = 0
  let peakOutput = 0
  let sumSquares = 0
  // Constant-velocity travel (moving, a = 0, no press force): peak torque and time spent above the rated torque
  let constantPeak = 0
  let constantOverTime = 0
  // Pressing (press move at constant speed and hold, a = 0): peak torque and time above the rated torque
  let pressPeak = 0
  let pressOverTime = 0
  let pressing = false
  // The torque available falls with speed: the data sheet's max. torque curve (steppers at 48 V, servos at the lower supply)
  const curve = (singlePhase(settings) && motor.torqueCurve1P) || motor.torqueCurve
  let curveRatio = 0
  let curveAt_: [number, number, number] = [0, 0, 0] // torque, limit, rpm at the tightest sample
  for (const s of axisEval.samples) {
    const torque = motorTorque(s)
    peak = Math.max(peak, Math.abs(torque))
    if (curve) {
      const rpm = (Math.abs(s.omega) * ratio * 60) / (2 * Math.PI)
      const limit = curveAt(curve, rpm)
      const r = limit > 0 ? Math.abs(torque) / limit : Infinity
      if (r > curveRatio) {
        curveRatio = r
        curveAt_ = [Math.abs(torque), limit, rpm]
      }
    }
    if (s.dir !== 0 && Math.abs(s.a) < 1e-9 && s.load > 0) {
      pressing = true
      pressPeak = Math.max(pressPeak, Math.abs(torque))
      if (Math.abs(torque) > motor.ratedTorque) pressOverTime += s.dt
    } else if (s.dir !== 0 && Math.abs(s.a) < 1e-9 && Math.abs(s.v) > 1e-9) {
      constantPeak = Math.max(constantPeak, Math.abs(torque))
      if (Math.abs(torque) > motor.ratedTorque) constantOverTime += s.dt
    }
    peakOutput = Math.max(peakOutput, Math.abs(s.torque))
    sumSquares += torque * torque * s.dt
  }
  const rms = Math.sqrt(sumSquares / axisEval.cycleTime)
  const maxMotorSpeed = ((axisEval.peakVelocity * 60000) / axisEval.feed) * ratio
  const loadInertia = axisEval.inertia / ratio ** 2 + (gearbox?.inertia ?? 0) + settings.couplingInertia
  const inertiaRatio = loadInertia / motor.inertia

  const checks: Check[] = [
    check('최대 토크', peak, motor.peakTorque, 'Nm'),
    check('실효 토크', rms, motor.ratedTorque, 'Nm'),
    constantTorqueCheck('등속 구간 토크', constantPeak, constantOverTime, motor.ratedTorque),
    ...(pressing
      ? [constantTorqueCheck('가압 구간 토크', pressPeak, pressOverTime, motor.ratedTorque)]
      : []),
    // Exceeding the rated speed only warns (torque drops above it).
    maxMotorSpeed > motor.ratedSpeed
      ? {
          ...check('정격 회전수', maxMotorSpeed, motor.ratedSpeed, 'rpm'),
          status: 'warn',
          note: '정격 회전수 초과 구간에서는 토크가 감소합니다. 모터 토크-속도 선도를 확인하세요.',
        }
      : check('정격 회전수', maxMotorSpeed, motor.ratedSpeed, 'rpm'),
    check('최대 회전수', maxMotorSpeed, motor.maxSpeed ?? motor.ratedSpeed, 'rpm'),
  ]
  checks.push(check('관성비', inertiaRatio, motor.allowableInertiaRatio ?? settings.defaultInertiaRatio, '배'))
  if (curve) {
    checks.push({
      ...check('토크-회전수 선도', curveAt_[0], curveAt_[1], 'Nm'),
      note: '{rpm} rpm, 선도의 최대 토크',
      noteArgs: { rpm: Math.round(curveAt_[2]) },
    })
  }

  let regenPower: number | null = null
  if (motor.reverseEfficiency != null) {
    regenPower = regeneration(axisEval, motorTorque, ratio, motor).energy / axisEval.cycleTime
    if (regenPower > 0) {
      const allowed = motor.regenPower ?? 0
      checks.push({
        label: '회생 전력',
        value: regenPower,
        limit: allowed > 0 ? allowed : null,
        unit: 'W',
        ratio: allowed > 0 ? regenPower / allowed : null,
        status: regenPower > allowed ? 'warn' : 'ok',
        note: regenPower > allowed ? '외부 회생 저항 검토 필요' : undefined,
      })
    }
  }

  if (gearbox) {
    checks.push(check('감속기 최대 토크', peakOutput / axisEval.efficiency, gearbox.maxTorque, 'Nm'))
    // The gearbox input turns at motor speed.
    checks.push(check('감속기 최대 입력 회전수', maxMotorSpeed, gearbox.maxInputSpeed, 'rpm'))
  }

  return {
    motor,
    gearbox,
    status: worstStatus(checks),
    checks,
    peakTorque: peak,
    rmsTorque: rms,
    maxMotorSpeed,
    inertiaRatio,
    regenPower,
  }
}

/**
 * Constant-velocity travel (or pressing) torque vs the rated torque. A long dwell can hide a long, overloaded segment
 * in the RMS torque, so this warns whenever that segment exceeds the rated torque.
 */
function constantTorqueCheck(label: string, value: number, overTime: number, rated: number): Check {
  const c = check(label, value, rated, 'Nm')
  if (c.status !== 'fail') return c
  return {
    ...c,
    status: 'warn',
    note: '정격 토크 초과 {time} s / 사이클 — 열시정수 대비 길면 모터 과열 우려',
    noteArgs: { time: overTime.toFixed(2) },
  }
}

const statusOrder: Record<Status, number> = { ok: 0, warn: 1, fail: 2 }

/** Compatible gearboxes of a motor, lowest ratio first. */
export function gearboxOptionsFor(motor: Motor) {
  return gearboxesFor(motor).toSorted((a, b) => a.ratio - b.ratio)
}

/** Drive range a drive belongs to, as a motor's `controller` names it (CMMT-AS-3A, CMMT-ST, S210-1AC, V90-400V …) */
export const driveRange = (c: Controller) => (c.voltageClass === 'ST' ? c.family : `${c.family}-${c.voltageClass}`)

/** The drives a motor runs on: its drive range (`controller`), within the maker's combination table (`Controller.motors`) */
export const drivesOf = (m: Motor, all: Controller[] = controllers) =>
  all.filter((c) => driveRange(c) === m.controller && (!c.motors || new RegExp(c.motors).test(m.model)))

const suppliesCache = new WeakMap<Motor, Supply[]>()
/**
 * Power supplies a motor runs on: from `voltage`, else from its drive range (`controller`); empty when the data has
 * neither. 200–240 V AC: 1-phase and / or 3-phase as its drives take them (`Controller.supply`), both without drive data.
 */
export function motorSupplies(m: Motor): Supply[] {
  let s = suppliesCache.get(m)
  if (s) return s
  const v = m.voltage ?? (!m.controller ? null : m.controller.endsWith('ST') ? 48 : /-(3A|1AC|200V)$/.test(m.controller) ? 230 : 400)
  if (v == null) s = []
  else if (v <= 30) s = ['dc24']
  else if (v <= 60) s = ['dc48']
  else if (v >= 300) s = ['ac400']
  else {
    const drives = drivesOf(m)
    s = drives.length ? (['ac230', 'ac230-1p'] as const).filter((x) => drives.some((c) => c.supply.includes(x === 'ac230' ? '3~ 2' : '1~'))) : ['ac230', 'ac230-1p']
  }
  suppliesCache.set(m, s)
  return s
}

/**
 * One drive option per motor. Direct drive unless `settings.useGearbox`; then the gearbox with the best
 * verdict (kit included), lowest ratio among equals, and motors without a compatible gearbox drop out.
 * `attachKit` (kitSelection) adds the mounting kit and its verdict to each option before choosing and sorting.
 */
/** The motors the step's filters list (maker, supply, family, brake) */
export const motorListed = (m: Motor, settings: Settings) =>
  settings.makers.includes(m.maker) &&
  (motorSupplies(m).length === 0 || motorSupplies(m).some((s) => settings.supplies.includes(s))) &&
  !settings.excludedMotorFamilies.includes(m.family) &&
  (!settings.requireBrake || m.brake)

/** The best of a motor's drive options (ratio-sorted): the best verdict, the lowest ratio among equals */
export function bestOption(options: DriveEvaluation[]): DriveEvaluation | null {
  return options.reduce<DriveEvaluation | null>((b, e) => (!b || statusOrder[e.status] < statusOrder[b.status] ? e : b), null)
}

export function selectMotors(
  axisEval: AxisEvaluation,
  all: Motor[],
  settings: Settings,
  attachKit: (drive: DriveEvaluation) => DriveEvaluation = (d) => d,
): DriveEvaluation[] {
  return all
    .filter((m) => motorListed(m, settings))
    .flatMap((motor) => {
      if (!settings.useGearbox) return [attachKit(evaluateDrive(axisEval, motor, null, settings))]
      // Best verdict (kit included), lowest ratio among equals, in ratio order. `attachKit` only makes a verdict worse,
      // so an option whose own verdict cannot beat the best so far is not attached (the costly part), and an `ok` ends it
      let best: DriveEvaluation | undefined
      for (const g of gearboxOptionsFor(motor)) {
        const drive = evaluateDrive(axisEval, motor, g, settings)
        if (best && statusOrder[drive.status] >= statusOrder[best.status]) continue
        const option = attachKit(drive)
        if (!best || statusOrder[option.status] < statusOrder[best.status]) best = option
        if (best.status === 'ok') break
      }
      return best ? [best] : []
    })
    .sort(
      (a, b) =>
        statusOrder[a.status] - statusOrder[b.status] ||
        (a.motor.ratedPower ?? Infinity) - (b.motor.ratedPower ?? Infinity) ||
        a.peakTorque / a.motor.peakTorque - b.peakTorque / b.motor.peakTorque,
    )
}
