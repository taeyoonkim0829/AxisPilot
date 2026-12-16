// Calculation audit (no test: run on demand, writes tmp/audit/calc.json):
//   AXISPILOT_AUDIT=tmp/audit npx vitest run scripts/audit/calc.test.ts
// 1. Every axis type, floor and vertical, against the retired E-Drive Excel's formulas (CLAUDE.md "Calculation
//    reference"), re-implemented here with the app's load inertia (the documented deviation): Excel TMa / TMd / TL,
//    RMS over the same cycle, required force. The app's motor torques should exceed the Excel's by about the axis
//    no-load torque / η (the other documented deviation); `rest` is what is left after that.
// 2. Festo's Electric Motion Sizing cases (src/calc/festo/sweep.json): app / Festo per quantity.
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, it } from 'vitest'
import { axes, kits, motors } from '../../src/data'
import { evaluateAxis } from '../../src/calc/axisSelection'
import { evaluateKit } from '../../src/calc/kitSelection'
import { evaluateDrive } from '../../src/calc/motorSelection'
import sweep from '../../src/calc/festo/sweep.json'
import { defaultSettings, type Mounting, type Requirements, type Settings } from '../../src/calc/types'
import { motorList } from '../../src/selection'

const out = process.env.AXISPILOT_AUDIT
const G = 9.81

const settings: Settings = {
  ...defaultSettings,
  families: ['ELGT', 'ELGD', 'EGC', 'EGC-HD', 'ESBF'],
  drives: ['spindle', 'belt'],
  makers: ['Festo'],
  supplies: ['ac400'],
}

/** the Excel's motor torques for one axis + motor, trapezoidal move, the app's cycle (forward, dwell, back, dwell) */
function excel(req: Requirements, mounting: Mounting, ev: NonNullable<ReturnType<typeof evaluateAxis>>, jm: number) {
  const eta = ev.efficiency
  const mu = settings.friction[ev.axis.drive === 'belt' ? 'belt' : 'spindle']
  const ds = ev.feed // mm/rev
  const wl = ev.movingMass
  const jl = ev.inertia // kg·cm², the app's (Festo catalogue) value
  const tsa = req.velocity / req.acceleration
  const n0 = (req.velocity * 1000 * 60) / ds // rpm
  const alpha = n0 / (9.55e4 * tsa)
  const k = ds / (2000 * Math.PI * eta)
  const vertical = mounting === 'vertical'
  // TL per direction: horizontal friction; vertical up = weight + friction, down = −weight + friction
  const friction = mu * wl * G * k
  const tlUp = vertical ? wl * G * k + friction : friction
  const tlDown = vertical ? -wl * G * k + friction : friction
  const ta = tsa
  const tc = (req.stroke / 1000 - req.velocity * tsa) / req.velocity
  const move = (tl: number) => {
    const tma = (jl / eta + jm) * alpha + tl
    const tmd = -(jl * eta + jm) * alpha + tl
    return { tma, tmd, tl, sq: tma * tma * ta + tl * tl * tc + tmd * tmd * ta }
  }
  const up = move(tlUp)
  const down = move(tlDown)
  const dwell = settings.dwellTime
  // a vertical axis holds the weight at standstill
  const hold = vertical ? wl * G * k : 0
  const tf = 2 * (2 * ta + tc + dwell)
  const rms = Math.sqrt((up.sq + down.sq + 2 * hold * hold * dwell) / tf)
  const peak = Math.max(...[up.tma, up.tmd, down.tma, down.tmd].map(Math.abs))
  const force = wl * req.acceleration + mu * wl * G + (vertical ? wl * G : 0)
  return { peak, rms, force, rpm: n0, cycle: tf }
}

describe.skipIf(!out)('calculation audit', () => {
  it('every axis against the Excel formulas', () => {
    const rows = []
    for (const axis of axes) {
      for (const mounting of ['floor', 'vertical'] as Mounting[]) {
        const req: Requirements = { stroke: Math.min(500, axis.maxStroke ?? 500), velocity: 0.5, acceleration: 2, jerk: 0, payload: 5, cog: { x: 0, y: 0, z: 50 }, mounting }
        const ev = evaluateAxis(axis, req, settings)
        if (!ev) continue
        const list = motorList(req, settings, axis.id)
        const pick = list.find((d) => d.status !== 'fail') ?? list[0]
        if (!pick) {
          rows.push({ axis: ev.order.model, mounting, note: 'no motor' })
          continue
        }
        const drive = evaluateDrive(ev, pick.motor, null, settings)
        const x = excel(req, mounting, ev, pick.motor.inertia)
        const fx = ev.checks.find((c) => c.label === '이송력 Fx')?.value ?? null
        const noLoad = ev.noLoadTorque / ev.efficiency
        rows.push({
          axis: ev.order.model,
          mounting,
          axisStatus: ev.status,
          motor: pick.motor.model,
          rpmApp: drive.maxMotorSpeed,
          rpmExcel: x.rpm,
          cycleApp: ev.cycleTime,
          cycleExcel: x.cycle,
          peakApp: drive.peakTorque,
          peakExcel: x.peak,
          noLoad,
          rest: drive.peakTorque - x.peak - noLoad,
          rmsApp: drive.rmsTorque,
          rmsExcel: x.rms,
          fxApp: fx,
          fxExcel: x.force,
          guideFv: ev.guideFv,
        })
      }
    }
    mkdirSync(out!, { recursive: true })
    writeFileSync(join(out!, 'excel.json'), JSON.stringify(rows, null, 1))
  }, 600000)

  it('Festo Electric Motion Sizing cases', () => {
    const norm = (s: string) => s.replace(/[^A-Z0-9]/gi, '').toUpperCase()
    const rows = sweep.cases.map((c) => {
      const s: Settings = { ...settings, dwellTime: 0.2, spindleSupport: /-SU-/.test(c.axis) }
      const req: Requirements = { stroke: 500, velocity: 0.5, acceleration: 2, jerk: c.jerk, payload: 10, cog: { x: 0, y: 0, z: c.cogZ }, mounting: c.mounting as Mounting }
      const family = c.axis.split('-')[0]
      const ev = axes.filter((a) => a.family === family).map((a) => evaluateAxis(a, req, s)).find((e) => e && norm(e.order.model) === norm(c.axis))
      const motorId = c.motor.replace(/-(S30|R2?)MB?$/, '') + (/MB$/.test(c.motor) ? '-B' : '')
      const motor = motors.find((m) => m.id === motorId)
      const kit = ev && motor ? kits.find((k) => [c.kit, c.kit.replace(/-G\d$/, '')].some((n) => k.id.startsWith(n + '|')) && k.axisCode === ev.axis.interfaceCode && k.motorCode === motor.interfaceCode) : undefined
      if (!ev || !motor || !kit) return { axis: c.axis, mounting: c.mounting, note: 'not found' }
      const drive = evaluateDrive(ev, motor, null, s)
      const k = evaluateKit(ev, drive, kit, s)
      const v = (label: string) => k.checks.find((x) => x.label === label)?.value ?? NaN
      return {
        axis: c.axis,
        mounting: c.mounting,
        motor: c.motor,
        kit: c.kit,
        cycle: ev.cycleTime / c.cycle,
        rpm: drive.maxMotorSpeed / c.rpm,
        inertia: (k.inertiaRatio! + 1) / c.inertiaRatio,
        peak: v('최대 토크 (키트 포함)') / c.peak,
        rms: v('실효 토크 (키트 포함)') / c.rms,
        guide: c.guideMax ? ev.guideFv / c.guideMax : null,
        family: ev.axis.family,
      }
    })
    mkdirSync(out!, { recursive: true })
    writeFileSync(join(out!, 'ems.json'), JSON.stringify(rows, null, 1))
  }, 600000)
})
