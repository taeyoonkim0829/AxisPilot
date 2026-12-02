// Drive package of a motor with drive data (Festo CMMT-AS / CMMT-ST, Siemens S210 / V90, Mitsubishi MR-J5 / MR-J4, LS L7NH):
// servo drive, cables and braking resistor.
import type { BrakingResistor, Cable, Controller, Motor } from '../data/types'
import type { AxisEvaluation } from './axisSelection'
import { drivesOf, motorTorqueFn, regeneration, type DriveEvaluation } from './motorSelection'
import { check, singlePhase, worstStatus, type Check, type Settings, type Status } from './types'

export interface CableChoice {
  role: Cable['role']
  /** type with the length filled in, or the configurable type */
  type: string
  partNumber: string | null
  /** m */
  length: number
  crossSection: number | null
  /** how the length is ordered: a standard length, a variable-length part number, the modular product system, or
   * rounded up to the next standard length */
  order: 'standard' | 'variable' | 'modular' | 'rounded'
  /** module name for `modular` (e.g. NEBM-LX/M17) */
  module?: string
  /** m, the longest length orderable for this role (the motor cable also within the drive's limit); null unknown */
  maxLength: number | null
}

export interface ResistorChoice {
  /** an external braking resistor is needed */
  required: boolean
  item: BrakingResistor | null
  /** W, average regenerative power over the cycle */
  averagePower: number
  /** W, peak regenerative power */
  peakPower: number
  /** Ws, largest energy of one braking event */
  eventEnergy: number
}

export interface ControllerSelection {
  controller: Controller | null
  /** the maker's preferred drive for the motor (Festo), when it differs from the selected one */
  preferred: Controller | null
  /** the maker's preferred drive for the motor (Festo), also when it is the selected one */
  recommended: Controller | null
  /** A, required at the motor */
  rmsCurrent: number
  peakCurrent: number
  cables: CableChoice[]
  /** m, the longest motor cable this drive and motor take: the orderable length, capped by the drive's limit without a mains filter */
  maxCableLength: number | null
  resistor: ResistorChoice
  checks: Check[]
  /** Korean source text with `{name}` placeholders */
  notes: { text: string; args?: Record<string, string | number> }[]
  status: Status
}

export interface DrivePackageData {
  controllers: Controller[]
  resistors: BrakingResistor[]
  cables: Cable[]
}

/** Drives without an integrated braking resistor (CMMT-ST): below this energy per braking event the supply takes it */
const ST_REGEN_LIMIT = 1

const lengthKey = (l: number) => String(Math.round(l * 10) / 10)

/**
 * Motor current (A) for a torque (Nm): torque / kt up to the rated torque, then the straight line to the data sheet's
 * peak point (peak torque at peak current), as the torque constant falls with saturation (Festo EMMT, Siemens 1FK2,
 * Mitsubishi HK: up to 1.5 × the linear current at peak torque); never below the linear current.
 */
export function motorCurrent(motor: Motor, kt: number, torque: number) {
  const linear = torque / kt
  const { ratedTorque: tr, peakTorque: tp, peakCurrent: ip } = motor
  if (torque <= tr || !ip || !(tp > tr)) return linear
  const ir = tr / kt
  return Math.max(linear, ir + ((torque - tr) * (ip - ir)) / (tp - tr))
}

/**
 * Drive, cables and braking resistor for a motor with a drive range (`Motor.controller`); null for the others. The
 * drive is the smallest of the range (and of the maker's combination table, `Controller.motors`) that covers the
 * motor current.
 */
export function selectController(
  axisEval: AxisEvaluation,
  drive: DriveEvaluation,
  settings: Settings,
  data: DrivePackageData,
): ControllerSelection | null {
  const { motor, gearbox } = drive
  if (!motor.controller) return null
  const onePhase = singlePhase(settings)
  const candidates = drivesOf(motor, data.controllers)
    .filter((c) => !onePhase || c.supply.includes('1~'))
    .toSorted((a, b) => a.nominalCurrent - b.nominalCurrent)
  const family = candidates[0]?.family ?? motor.controller

  // Motor current from the torque
  const kt = motor.torqueConstant ?? (motor.nominalCurrent ? motor.ratedTorque / motor.nominalCurrent : null)
  const motorTorque = motorTorqueFn(axisEval, motor, gearbox, settings)
  const ratio = gearbox?.ratio ?? 1
  const currents = axisEval.samples.map((s) => (kt ? motorCurrent(motor, kt, Math.abs(motorTorque(s))) : 0))
  const rmsCurrent = kt ? drive.rmsTorque / kt : 0
  const peakCurrent = Math.max(0, ...currents)
  // Longest stretch above the drive's nominal current (peak current is allowed for peakDuration). The cycle repeats,
  // so a stretch at its end runs on into the next cycle's start: two cycles are scanned.
  const overTime = (c: Controller) => {
    const cycle = axisEval.samples.reduce((t, s) => t + s.dt, 0)
    let longest = 0
    let run = 0
    for (const pass of [0, 1])
      axisEval.samples.forEach((s, i) => {
        run = currents[i] > c.nominalCurrent ? run + s.dt : 0
        if (pass === 1 || run > 0) longest = Math.max(longest, Math.min(run, cycle))
      })
    return longest
  }
  const fits = (c: Controller) =>
    c.nominalCurrent >= rmsCurrent &&
    (c.peakCurrent == null || c.peakCurrent >= peakCurrent) &&
    (c.peakDuration == null || overTime(c) <= c.peakDuration)
  const controller = candidates.find(fits) ?? candidates.at(-1) ?? null
  const preferredItem = data.controllers.find((c) => c.model === motor.preferredController) ?? null
  const preferred = preferredItem && preferredItem.id !== controller?.id ? preferredItem : null

  const checks: Check[] = []
  const notes: ControllerSelection['notes'] = []
  if (controller) {
    checks.push(
      check('드라이브 정격 전류', rmsCurrent, controller.nominalCurrent, 'A'),
      check('드라이브 최대 전류', peakCurrent, controller.peakCurrent, 'A'),
      check('최대 전류 지속 시간', overTime(controller), controller.peakDuration, 's'),
    )
    // 1-phase input: some drives allow only part of the rated load (Mitsubishi -100A / -200A: 75 %)
    if (onePhase && controller.singlePhaseLoad && (motor.ratedPower ?? Infinity) > (controller.singlePhaseLoadAbove ?? 0))
      checks.push({
        ...check('단상 입력 실효 토크', drive.rmsTorque, controller.singlePhaseLoad * motor.ratedTorque, 'Nm', '단상 입력: 실효 부하율 {load}% 이하'),
        noteArgs: { load: Math.round(controller.singlePhaseLoad * 100) },
      })
    if (!kt) notes.push({ text: '모터 토크 상수가 없어 전류를 계산하지 못했습니다' })
  } else {
    notes.push({ text: '이 모터에 맞는 드라이브 데이터가 없습니다' })
  }

  // Cables for the set length
  const length = settings.cableLength
  const cableChoices: CableChoice[] = []
  const pick = (role: Cable['role']) =>
    data.cables.find(
      (c) =>
        c.role === role &&
        c.controller === family &&
        new RegExp(c.motors).test(motor.model) &&
        (!c.brakeOnly || motor.brake) &&
        length > c.range[0] &&
        length <= c.range[1],
    )
  // m, the longest orderable length of a role's cables for this motor and drive
  const longestOf = (role: Cable['role']) => {
    const lengths = data.cables
      .filter((c) => c.role === role && c.controller === family && new RegExp(c.motors).test(motor.model) && (!c.brakeOnly || motor.brake))
      .map((c) => c.fixedLength ?? Math.min(c.range[1], Math.max(c.configurable?.max ?? 0, ...Object.keys(c.partNumbers).map(Number))))
    return lengths.length ? Math.max(...lengths) : null
  }
  const longest = longestOf('motor')
  const maxCableLength =
    controller?.maxCableLength != null && longest != null ? Math.min(longest, controller.maxCableLength) : (controller?.maxCableLength ?? longest)
  const roles: Cable['role'][] = ['motor', 'encoder', 'adapter', 'brake']
  for (const role of roles) {
    const cable = pick(role)
    if (!cable) continue
    const l = cable.fixedLength ?? length
    const base = { role, crossSection: cable.crossSection, maxLength: role === 'motor' ? maxCableLength : longestOf(role) }
    const standard = cable.partNumbers[lengthKey(l)]
    const conf = cable.configurable
    if (standard) {
      cableChoices.push({ ...base, type: cable.type.replace('{L}', lengthKey(l)), partNumber: standard, length: l, order: 'standard' })
    } else if (conf && l <= conf.max) {
      // the length goes into the type, rounded up to the configurable increment
      const ordered = Math.max(conf.min, Math.ceil(l / conf.step - 1e-9) * conf.step)
      cableChoices.push({
        ...base,
        type: conf.type.replace('{L}', lengthKey(ordered)),
        partNumber: conf.partNumber,
        length: ordered,
        order: conf.kind,
        module: conf.module,
      })
    } else {
      // standard lengths only: the next longer one
      const next = Object.keys(cable.partNumbers)
        .map(Number)
        .sort((a, b) => a - b)
        .find((s) => s >= l)
      if (next == null) {
        notes.push({ text: '{type}: 주문할 수 있는 길이를 넘습니다', args: { type: cable.type.replace('-{L}', '') } })
        continue
      }
      cableChoices.push({
        ...base,
        type: cable.type.replace('{L}', lengthKey(next)),
        partNumber: cable.partNumbers[lengthKey(next)],
        length: next,
        order: 'rounded',
      })
    }
  }
  const hasMotorCable = cableChoices.some((c) => c.role === 'motor')
  if (!hasMotorCable) {
    checks.push({
      ...check('모터 케이블 길이', length, null, 'm'),
      status: 'warn',
      note: '케이블 선정표 범위를 넘습니다 — 사전 기술 검토 필요',
    })
  } else if (controller?.maxCableLength != null && length > controller.maxCableLength) {
    checks.push({
      ...check('모터 케이블 길이', length, controller.maxCableLength, 'm'),
      status: 'warn',
      note: '외부 메인 필터 없이 허용되는 길이를 넘습니다',
    })
  } else if (length > 25) {
    notes.push({ text: '케이블 길이 25 m 초과는 사전 기술 검토를 권장합니다' })
  }
  if (cableChoices.some((c) => c.order === 'modular')) {
    notes.push({ text: '모듈러 케이블은 모듈 번호와 형식(길이 포함)으로 주문합니다' })
  }
  if (cableChoices.some((c) => c.order === 'rounded')) notes.push({ text: '표준 길이만 있는 케이블은 다음 표준 길이로 올렸습니다' })
  if (motor.brake) notes.push({ text: '브레이크 모터는 24 V DC 이상의 로직 전원이 필요합니다' })

  // Regeneration: the motor step's (reverse efficiency and DC link capacitor applied)
  const { energy, eventEnergy, peak: peakRegen } = regeneration(axisEval, motorTorque, ratio, motor)
  const averagePower = energy / axisEval.cycleTime
  const resistor: ResistorChoice = { required: false, item: null, averagePower, peakPower: peakRegen, eventEnergy }
  if (controller) {
    const internal = controller.internalResistor
    const needed = internal
      ? averagePower > (internal.nominalPower ?? 0) ||
        (internal.pulseEnergy != null && eventEnergy > internal.pulseEnergy) ||
        (internal.pulsePower != null && peakRegen > internal.pulsePower)
      : eventEnergy > ST_REGEN_LIMIT
    // the internal resistor is checked only while it does the braking: an external one takes over when it is exceeded
    // (pulse values are not documented for every drive, Mitsubishi: continuous regenerative power only)
    if (internal && !needed)
      checks.push(
        check('내장 제동저항 정격 전력', averagePower, internal.nominalPower, 'W'),
        ...(internal.pulseEnergy != null ? [check('내장 제동저항 펄스 에너지', eventEnergy, internal.pulseEnergy, 'Ws')] : []),
      )
    if (needed) {
      // listed by id; a resistor rated for one supply (Siemens S210 3AC: 240 V / 400 V) only for motors on it
      const options = controller.brakingResistors
        .map((id) => data.resistors.find((r) => r.id === id))
        .filter((r): r is BrakingResistor => !!r && (r.voltage == null || r.voltage === motor.voltage))
      // CACR: ratings at the DC link level; others rated per drive (`ratedPower`, Koch also peak power and energy;
      // Mitsubishi permissible regenerative power only, higher with cooling fans)
      const rating = (r: BrakingResistor, fan = false) =>
        controller.resistorVoltage == null
          ? { power: fan ? (r.fanPower ?? r.ratedPower) : r.ratedPower, energy: r.pulseEnergy ?? null, peak: r.peakPower ?? null }
          : controller.resistorVoltage >= 700
            ? { power: r.nominalPower780, energy: r.pulseEnergy780 ?? 0, peak: null }
            : { power: r.nominalPower380, energy: r.pulseEnergy380 ?? 0, peak: null }
      // the drive's own limits for an external resistor apply as well
      const limits = (r: BrakingResistor | null, fan = false) => {
        const own = r ? rating(r, fan) : { power: null, energy: null, peak: null }
        const min = (a: number | null, b: number | null | undefined) => (a == null ? (b ?? null) : b == null ? a : Math.min(a, b))
        return {
          power: min(own.power, controller.externalMaxPower),
          energy: min(own.energy, controller.externalMaxEnergy),
          peak: min(own.peak, controller.externalPeakPower),
        }
      }
      const fits = (r: BrakingResistor, fan = false) => {
        const l = limits(r, fan)
        return (l.power ?? 0) >= averagePower && (l.energy == null || l.energy >= eventEnergy) && (l.peak == null || l.peak >= peakRegen)
      }
      // a resistor without fans first, else one whose fan rating covers it
      const item = options.find((r) => fits(r)) ?? options.find((r) => fits(r, true)) ?? options.at(-1) ?? null
      const fanned = item?.fanPower != null && averagePower > (item.ratedPower ?? 0)
      resistor.required = true
      resistor.item = item
      const l = limits(item, fanned)
      if (item || l.power != null) {
        checks.push(
          check('외부 제동저항 정격 전력', averagePower, l.power, 'W'),
          ...(l.peak != null ? [check('외부 제동저항 피크 전력', peakRegen, l.peak, 'W')] : []),
          ...(l.energy != null ? [check('외부 제동저항 펄스 에너지', eventEnergy, l.energy, 'Ws')] : []),
        )
      } else {
        checks.push({ ...check('외부 제동저항', averagePower, null, 'W'), status: 'warn', note: '맞는 제동저항 데이터가 없습니다' })
      }
      if (item) {
        if (item.coolingFan === 'required')
          notes.push({ text: '{model}은 냉각팬(92 mm, 1 m³/min 이상)으로 강제 냉각해야 합니다', args: { model: item.model } })
        if (fanned)
          notes.push({
            text: '{model}은 냉각팬 2개(92 mm, 1 m³/min 이상)를 달고 [Pr. PA02]를 바꾸면 {power} W까지 쓸 수 있습니다',
            args: { model: item.model, power: item.fanPower! },
          })
        if (item.coolingFan === 'environment')
          notes.push({ text: '{model}은 사용 환경에 따라 냉각팬(92 mm, 1 m³/min 이상) 강제 냉각이 필요할 수 있습니다', args: { model: item.model } })
        if (item.ulPower != null && averagePower > item.ulPower)
          notes.push({ text: '{model}의 UL 기준 연속 전력은 {power} W입니다 (위 값은 CE 기준)', args: { model: item.model, power: item.ulPower } })
        if (item.directOnly)
          notes.push({ text: '{model}은 {maker}에서 직접 구매합니다 (Siemens 품번 없음)', args: { model: item.model, maker: item.maker } })
      } else if (l.power != null) {
        // no product in the data (V90): the drive's limits name what to choose
        notes.push({
          text: '저항 {min} Ω 이상인 외부 제동저항을 고르세요 (드라이브 한계: 연속 {power} W)',
          args: { min: controller.externalResistance[0], power: l.power },
        })
      }
      if (!internal)
        notes.push(
          family === 'CMMT-ST'
            ? { text: 'CMMT-ST는 내장 제동저항이 없습니다. 회생 에너지가 있어 외부 제동저항을 권장합니다' }
            : { text: '{model}은 내장 제동저항이 없습니다. 회생 에너지가 있어 외부 제동저항을 권장합니다', args: { model: controller.model } },
        )
    }
  }

  return {
    controller,
    preferred,
    recommended: preferredItem,
    rmsCurrent,
    peakCurrent,
    cables: cableChoices,
    maxCableLength,
    resistor,
    checks,
    notes,
    status: worstStatus(checks),
  }
}

/** Folds the drive package verdict into the drive option (used as a selectMotors hook, after attachKit). */
export function attachController(
  axisEval: AxisEvaluation,
  drive: DriveEvaluation,
  settings: Settings,
  data: DrivePackageData,
): DriveEvaluation {
  const selection = selectController(axisEval, drive, settings, data)
  if (!selection) return drive
  return { ...drive, controller: selection, status: worstStatus([{ status: drive.status }, { status: selection.status }]) }
}

