import type { JerkLevel } from '../calc/motionProfile'
import type { Side } from '../cad/combo'
import type { AxisEvaluation } from '../calc/axisSelection'
import type { CableChoice } from '../calc/controllerSelection'
import type { ExternalForceDirection, Status, Supply, VerticalDirection } from '../calc/types'

/** Checks and info items of the guide without drive (guide axes, EAGF), shown in their own detail table. */
const isGuideItem = (axis: AxisEvaluation, label: string) =>
  axis.guide != null && (label.startsWith('가이드 축') || label.startsWith('가이드 유닛') || label === '가이드 예상 수명 (가이드 축 · 유닛)')

/** Axis checks for the detail tables: the stroke is the user's own input, shown only when it exceeds the axis. */
export const axisDetailChecks = (axis: AxisEvaluation) =>
  axis.checks.filter((c) => (c.label !== '스트로크' || c.status !== 'ok') && !isGuideItem(axis, c.label))

export const axisDetailInfo = (axis: AxisEvaluation) => axis.info.filter((i) => !isGuideItem(axis, i.label))

/** The guide's own checks and info items, null without a guide */
export const guideDetail = (axis: AxisEvaluation) =>
  axis.guide
    ? { model: axis.guide.model, checks: axis.checks.filter((c) => isGuideItem(axis, c.label)), info: axis.info.filter((i) => isGuideItem(axis, i.label)) }
    : null

export function fmt(value: number | null | undefined, digits = 2): string {
  if (value == null || !Number.isFinite(value)) return '—'
  const abs = Math.abs(value)
  const d = abs >= 1000 ? 0 : abs >= 100 ? Math.min(digits, 1) : digits
  return value.toLocaleString('ko-KR', { maximumFractionDigits: d })
}

/** Force in kgf (standard gravity 9.80665 N/kgf), e.g. "≈ 102 kgf". */
export function kgf(newton: number): string {
  return `≈ ${fmt(newton / 9.80665, 1)} kgf`
}

export function pct(ratio: number | null | undefined): string {
  if (ratio == null || !Number.isFinite(ratio)) return '—'
  return `${Math.round(ratio * 100)}%`
}

export const externalForceDirectionLabel: Record<ExternalForceDirection, string> = { opposing: '모두', forward: '전진', back: '후진' }
/** Festo EMS's jerk levels (소프트 / 미디엄 / 하드) */
export const jerkLevelLabel: Record<JerkLevel, string> = { soft: '소프트', medium: '중간', hard: '하드', custom: '직접 입력' }
export const statusLabel: Record<Status, string> = { ok: '적합', warn: '주의', fail: '부적합' }

/** Assembly side seen from the motor end of the axis (step 5, report) */
export const sideLabel: Record<Side, string> = { up: '상', down: '하', left: '좌', right: '우' }

export const mountingLabel = { floor: '바닥', wall: '벽면', vertical: '수직' } as const

export const parallelModeLabel = {
  single: '단일 축',
  twinMotor: '2축 · 모터 동기',
  twinShaft: '2축 · 기구 동기',
  guides: '가이드 축',
} as const

export const driveLabel ={ belt: '벨트', spindle: '볼스크류' } as const

export const pressDirectionLabel = { down: '위→아래', up: '아래→위' } as const

/** Name of one move: forward/return, or up/down on a vertical axis (`verticalForward`: direction of the forward move). */
export const moveLabel = (back: boolean, vertical: VerticalDirection | null) => {
  if (!vertical) return back ? '복귀' : '전진'
  return (vertical === 'up') !== back ? '상승' : '하강'
}

/** Motor power supply (`Settings.supplies`, `motorSupplies`) */
export const supplyLabel: Record<Supply, string> = { ac230: '200-240VAC 3P', 'ac230-1p': '200-240VAC 1P', ac400: '380-480VAC', dc24: '24VDC', dc48: '48VDC' }

export const cableRoleLabel: Record<CableChoice['role'], string> = {
  motor: '모터 케이블',
  encoder: '엔코더 케이블',
  adapter: '엔코더 어댑터',
  brake: '브레이크 케이블',
}

/** Speed and acceleration checks (속도, 가속도, 회전수) stay green up to 100% in the load bars. */
export const isSpeedLabel = (label: string) => label.endsWith('회전수') || label.endsWith('속도')
