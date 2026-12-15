import { describe, expect, it } from 'vitest'
import { axes, brakingResistors, cables, controllers, gearboxes, guides, kits, motors, shafts } from '../data'
import type { Axis, AxisFamily, DriveKind, Gearbox, Motor } from '../data/types'
import { withSaChoice, profileMountingCount, axisOptions, axisOrder, curveAt, evaluateAxis, guideLoads, memberLoads, minSlidePitch, optionDrawingCodes, parallelLayout, selectAxes, G, type AxisEvaluation } from './axisSelection'
import { attachController } from './controllerSelection'
import { attachKit, findKits, kitAxisCode } from './kitSelection'
import { evaluateDrive, gearboxOptionsFor, gearboxStatus, selectMotors, type DriveEvaluation } from './motorSelection'
import { moveProfile } from './motionProfile'
import { comboInputs, shaftTooShort } from '../ui/comboInputs'
import { partRows } from '../ui/reportRows'
import { computeSelection, motorList, noPicks, recommendedAxis } from '../selection'
import { defaultParallel, defaultPress, defaultSettings as appDefaults, verticalForward, worstStatus, type Requirements, type Settings } from './types'

// every axis and motor filter on (the app's defaults narrow the lists)
const defaultSettings = { ...appDefaults, families: ['ELGT', 'ELGD', 'EGC', 'EGC-HD', 'ESBF'], drives: ['spindle', 'belt'], supplies: ['ac230', 'ac230-1p', 'ac400', 'dc48'], excludedMotorFamilies: [] } satisfies typeof appDefaults

const baseReq: Requirements = {
  stroke: 500,
  velocity: 0.5,
  acceleration: 5,
  jerk: 0,
  payload: 10,
  cog: { x: 0, y: 0, z: 0 },
  mounting: 'floor',
}

const spindle = { ...axes.find((a) => a.id === 'ELGT-BS-120-…10P')! }

describe('guideLoads', () => {
  it('floor mounting follows the Excel load case', () => {
    const l = guideLoads({ ...baseReq, cog: { x: 100, y: 50, z: 200 } }, 10, 5)
    expect(l.Fz).toBeCloseTo(10 * G)
    expect(l.Mx).toBeCloseTo(0.05 * 10 * G)
    expect(l.My).toBeCloseTo(0.1 * 10 * G + 0.2 * 50)
    expect(l.Mz).toBeCloseTo(0.05 * 50)
  })

  it('adds the process force Fc at its point to the pitch and yaw moments', () => {
    const req = { ...baseReq, cog: { x: 100, y: 50, z: 200 } }
    const bare = guideLoads(req, 10, 5, 20)
    const l = guideLoads(req, 10, 5, 20, { force: 300, y: -40, z: 60 })
    expect(l.My - bare.My).toBeCloseTo(0.08 * 300)
    expect(l.Mz - bare.Mz).toBeCloseTo(0.04 * 300)
    expect([l.Fy, l.Fz, l.Mx]).toEqual([bare.Fy, bare.Fz, bare.Mx])
  })

  it('vertical mounting puts weight + inertia on the moments', () => {
    const l = guideLoads({ ...baseReq, mounting: 'vertical', cog: { x: 0, y: 100, z: 50 } }, 10, 5)
    expect(l.My).toBeCloseTo(0.05 * 10 * (G + 5))
    expect(l.Mz).toBeCloseTo(0.1 * 10 * (G + 5))
    expect(l.Fz).toBe(0)
  })
})

describe('parallel arrangement', () => {
  const twin = (mode: 'twinMotor' | 'twinShaft', y = 0): Requirements => ({
    ...baseReq,
    cog: { x: 0, y, z: 0 },
    parallel: { mode, spacing: 400, guideCount: 1, guideMass: 0, shaftInertia: 2 },
  })

  it('splits the payload between two axes by the lever rule', () => {
    expect(parallelLayout(twin('twinMotor', 0)).share).toBeCloseTo(0.5)
    expect(parallelLayout(twin('twinMotor', -100)).share).toBeCloseTo(0.75)
    const single = evaluateAxis(spindle, baseReq, defaultSettings)!
    const ev = evaluateAxis(spindle, twin('twinMotor', 0), defaultSettings)!
    expect(ev.movingMass).toBeCloseTo(single.movingMass - 5)
    expect(ev.layout.motors).toBe(2)
  })

  it('a connecting shaft puts both axes on one motor', () => {
    const ev = evaluateAxis(spindle, twin('twinShaft', 0), defaultSettings)!
    const axisInertia = spindle.inertiaJ0 + (spindle.inertiaJHPerMeter * (ev.order.stroke ?? 500)) / 1000
    expect(ev.inertia).toBeCloseTo(2 * axisInertia + spindle.inertiaJLPerKg * 10 + 2)
    expect(ev.checks.some((c) => c.label === '구동 토크 (연결축 포함)')).toBe(true)
  })

  it('fits a KSK connecting shaft between two belt axes', () => {
    const belt = axes.find((a) => a.id === 'EGC-80-...-TB-KF-GK')!
    const req = { ...twin('twinShaft', 0), velocity: 1 }
    const ev = evaluateAxis(belt, req, defaultSettings, shafts)!
    // LN = spacing 400 − drive width 82
    expect(ev.shaft?.model).toBe('KSK-80-318')
    expect(ev.shaft?.inertia).toBeCloseTo(1.59 + 0.8 * 0.318)
    const axisInertia = belt.inertiaJ0 + (belt.inertiaJHPerMeter * (ev.order.stroke ?? 500)) / 1000
    expect(ev.inertia).toBeCloseTo(2 * axisInertia + belt.inertiaJLPerKg * 10 + ev.shaft!.inertia)
    const rpm = ev.checks.find((c) => c.label === '연결축 최대 회전수')!
    expect(rpm.value).toBeCloseTo((1000 / belt.feedConstant!) * 60)
    expect(rpm.limit).toBeCloseTo(3333)
    expect(ev.checks.find((c) => c.label === '연결축 전달 토크')!.limit).toBe(8)
    // too close: below the 200 mm minimum length
    const close = evaluateAxis(belt, { ...req, parallel: { ...req.parallel!, spacing: 250 } }, defaultSettings, shafts)!
    expect(close.checks.find((c) => c.label === '연결축 공칭 길이 LN')!.status).toBe('fail')
    // and the drawing leaves the shaft out (its model, at the shortest length, cannot be shortened further)
    expect(shaftTooShort(ev)).toBe(false)
    expect(comboInputs(ev, null, null, req).twin?.shaft?.model).toBe('KSK-80-318')
    expect(shaftTooShort(close)).toBe(true)
    expect(comboInputs(close, null, null, { ...req, parallel: { ...req.parallel!, spacing: 250 } }).twin?.shaft).toBeUndefined()
    // ELGT-TB takes the KSK of the ELGD with its interface code: LN = 400 − 132 (TB-120), 400 − 172 (TB-160)
    const tb = (id: string) => evaluateAxis(axes.find((a) => a.id === id)!, req, defaultSettings, shafts)!.shaft?.model
    expect(tb('ELGT-TB-120')).toBe('KSK-80-268')
    expect(tb('ELGT-TB-160')).toBe('KSK-120-228')
    // no KSK for a spindle axis: the entered inertia, with a warning
    const other = evaluateAxis(spindle, req, defaultSettings, shafts)!
    expect(other.shaft).toBeNull()
    expect(other.checks.find((c) => c.label === '연결축 (KSK)')!.status).toBe('warn')
  })

  it('puts the axis in the middle or at the edge of two LM guides', () => {
    const guides = (guideAxisEdge: boolean) =>
      parallelLayout({ ...baseReq, parallel: { ...defaultParallel, mode: 'guides', spacing: 200, guideCount: 2, guideAxisEdge } })
    expect(guides(false).isAxis).toEqual([false, true, false])
    const edge = guides(true)
    expect(edge.positions).toEqual([-0.2, 0, 0.2])
    expect(edge.isAxis).toEqual([true, false, false])
    expect(edge.guides).toBe(2)
    // three guides: four members 200 mm apart, the axis left of centre or at the edge
    const three = (guideAxisEdge: boolean) =>
      parallelLayout({ ...baseReq, parallel: { ...defaultParallel, mode: 'guides', spacing: 200, guideCount: 3, guideAxisEdge } })
    expect(three(false).positions.map((p) => +p.toFixed(3))).toEqual([-0.3, -0.1, 0.1, 0.3])
    expect(three(false).isAxis).toEqual([false, true, false, false])
    expect(three(true).isAxis).toEqual([true, false, false, false])
    expect(three(true).guides).toBe(3)
  })

  it('turns the rolling moment into normal forces across the members', () => {
    const layout = parallelLayout({ ...baseReq, parallel: { ...defaultParallel, mode: 'guides', spacing: 200 } })
    // Payload over the guide (y = +100, the guide side): the guide takes the whole weight, the axis nothing
    const loads = memberLoads({ ...baseReq, cog: { x: 0, y: 100, z: 0 } }, 10, 5, layout)
    expect(loads[0].Fz).toBeCloseTo(0)
    expect(loads[1].Fz).toBeCloseTo(10 * G)
    expect(loads[0].Mx).toBe(0)
    // Centred between them: half each; the inertial yaw about the axis is shared
    const centred = memberLoads({ ...baseReq, cog: { x: 0, y: 0, z: 0 } }, 10, 5, layout)
    expect(centred[0].Fz).toBeCloseTo(5 * G)
    expect(centred[0].Mz).toBeCloseTo((0.1 * 50) / 2)
  })

  it('LM guides lower the axis guide load', () => {
    const req = { ...baseReq, cog: { x: 0, y: 100, z: 0 } }
    const single = evaluateAxis(spindle, req, defaultSettings)!
    // Same payload position: 100 mm from the axis, centred between axis and guide (y = 0)
    const guided = evaluateAxis(spindle, { ...req, cog: { x: 0, y: 0, z: 0 }, parallel: { ...defaultParallel, mode: 'guides', spacing: 200 } }, defaultSettings)!
    expect(guided.guideFv).toBeLessThan(single.guideFv)
    expect(guided.info.some((i) => i.label === 'LM 가이드 하중 Fz')).toBe(true)
  })
})

describe('axis order options', () => {
  const elgd = axes.find((a) => a.id === 'ELGD-TB-KF-80')!
  const egc = axes.find((a) => a.id === 'EGC-80-...-TB-KF-GK')!
  const req = { ...baseReq, stroke: 1000, cog: { x: 150, y: 0, z: 50 } }

  it('keeps the standard product without options', () => {
    const e = evaluateAxis(elgd, req, defaultSettings)!
    expect(e.order.model).toBe('ELGD-TB-KF-80-1000-0H-PU2')
    expect(e.order.modular).toBe(false)
    expect(e.noLoadTorque).toBe(1.2)
  })

  it('orders the profile mountings EAHF-E24-60-P of the standard mounting by the support', () => {
    // 바닥 지지: a pair at each end up to 500 mm, one more per further 500 mm started
    expect([500, 501, 1000, 1001, 1500, 1501].map((s) => profileMountingCount('floor', s))).toEqual([2, 3, 3, 4, 4, 5])
    expect(profileMountingCount('ends', 2000)).toBe(2)
    expect(profileMountingCount('cantilever', 2000)).toBe(1)
    const e = evaluateAxis(elgd, req, defaultSettings)!
    const row = (ev: AxisEvaluation, support: Settings['support'] | null) => partRows(ev, null, null, (x) => x, support).find((r) => r[0] === '프로파일 마운팅' || r[0] === '센터 서포트')
    expect(row(e, 'floor')).toEqual(['프로파일 마운팅', 'Festo', 'EAHF-E24-60-P', '8197132', 3, null])
    // none on a gantry kit, nor with direct mounting
    expect(row(e, null)).toBeUndefined()
    expect(row(evaluateAxis(elgd, req, { ...defaultSettings, axisMounting: 'M' })!, 'floor')).toBeUndefined()
    // EGC: MUE, or the central support EAHF-L5 where one fits the size (EGC-50 keeps MUE); EGC-HD: MUE
    const egc = (id: string, egcMounting: Settings['egcMounting']) => evaluateAxis(axes.find((a) => a.id === id)!, { ...req, stroke: 500 }, { ...defaultSettings, egcMounting })!
    expect(row(egc('EGC-80-...-TB-KF-GK', 'MUE'), 'ends')).toEqual(['프로파일 마운팅', 'Festo', 'MUE-70/80', '558043', 2, null])
    expect(row(egc('EGC-80-...-TB-KF-GK', 'EAHF-L5'), 'floor')).toEqual(['센터 서포트', 'Festo', 'EAHF-L5-80-P', '3535188', 2, null])
    expect(egc('EGC-50-...-TB-KF-GK', 'EAHF-L5').profileMounting?.model).toBe('MUE-50')
    expect(egc('EGC-HD-220-…-TB-GK', 'EAHF-L5').profileMounting).toMatchObject({ model: 'MUE-120/185', spacing: 239 })
  })

  it('adds the profile mountings to the axis mass, not to the moving mass; none on a gantry kit', () => {
    const egc80 = axes.find((a) => a.id === 'EGC-80-...-TB-KF-GK')!
    const at = (support: Settings['support'], onKit = false) =>
      evaluateAxis(egc80, { ...req, stroke: 1200, onKit }, { ...defaultSettings, support, egcMounting: 'EAHF-L5' })!
    const kit = at('floor', true)
    expect(kit.profileMounting).toBeNull()
    // 1200 mm on the floor: 4 × EAHF-L5-80-P, 0.123 kg each
    expect(at('floor').axisMass - kit.axisMass).toBeCloseTo(4 * 0.123, 6)
    expect(at('ends').axisMass - kit.axisMass).toBeCloseTo(2 * 0.123, 6)
    expect(at('floor').movingMass).toBe(kit.movingMass)
  })

  it('adds the mounting type to the type code, orders by module number and takes its stroke limit', () => {
    const settings = { ...defaultSettings, axisMounting: 'M' as const }
    const e = evaluateAxis(elgd, req, settings)!
    expect(e.order).toEqual({ model: 'ELGD-TB-KF-80-1000-0H-M-PU2', partNumber: elgd.moduleNumber, stroke: 1000, modular: true })
    const strokeCheck = (stroke: number, s: typeof defaultSettings = settings) => evaluateAxis(elgd, { ...req, stroke }, s)!.checks.find((c) => c.label === '스트로크')!
    expect(strokeCheck(1500).status).toBe('fail')
    expect(strokeCheck(1500, defaultSettings).status).toBe('ok')
    // the data sheets' working stroke for -M / -L-M: 1400 (ELGD-TB-120-L 1370)
    const tb120L = axes.find((a) => a.id === 'ELGD-TB-KF-120-…-L')!
    const tbCheck = (stroke: number) => evaluateAxis(tb120L, { ...req, stroke }, settings)!.checks.find((c) => c.label === '스트로크')!
    expect(tbCheck(1370).status).not.toBe('fail')
    expect(tbCheck(1371).status).toBe('fail')
    const screw = axes.find((a) => a.id === 'ELGD-BS-KF-80-…5P')!
    expect(evaluateAxis(screw, { ...req, velocity: 0.2 }, { ...defaultSettings, axisMounting: 'M7' })!.order!.model).toBe('ELGD-BS-KF-80-1000-0H-5P-M7')
  })

  it('takes ELGD axes without the chosen mounting type off the list, keeping other families', () => {
    const open = { ...defaultSettings, families: ['ELGD', 'EGC'] as AxisFamily[], drives: ['spindle'] as DriveKind[], axisMounting: 'M7' as const }
    const listed = selectAxes(axes, { ...req, velocity: 0.2 }, open).map((e) => e.axis)
    expect(listed.some((a) => a.family === 'EGC')).toBe(true)
    expect(listed.filter((a) => a.family === 'ELGD').length).toBeGreaterThan(0)
    expect(listed.filter((a) => a.family === 'ELGD').every((a) => a.mountings?.M7)).toBe(true)
    // no belt axis offers M7: the choice is off, every belt axis stays
    const belt = selectAxes(axes, req, { ...open, drives: ['belt'] }).map((e) => e.axis)
    expect(belt.some((a) => a.family === 'ELGD')).toBe(true)
  })

  it('adds the lubrication adapter C to EGC, with the longer slides of the data sheet', () => {
    const settings = { ...defaultSettings, lubricationAdapter: true }
    expect(evaluateAxis(egc, req, settings)!.order).toEqual({ model: 'EGC-80-1000-TB-KF-0H-GK-C', partNumber: egc.moduleNumber, stroke: 1000, modular: true })
    // KL with C: slide 146 (GK-C) + additional slide 146 (L17), no gap: 1000 + 146
    const kl = evaluateAxis(egc, req, { ...settings, additionalSlide: 'left' })!
    expect(kl.order.model).toBe('EGC-80-1146-TB-KF-0H-GK-KL-C')
    expect(minSlidePitch(egc, true)).toBe(146)
    expect(minSlidePitch(egc)).toBe(120)
    // ELGD has no such option, EGC-50 leaves the list
    expect(evaluateAxis(elgd, req, settings)!.order.model).toBe('ELGD-TB-KF-80-1000-0H-PU2')
    const open = { ...settings, families: ['EGC'] as AxisFamily[], drives: ['belt'] as DriveKind[] }
    const ids = selectAxes(axes, req, open).map((e) => e.axis.id)
    expect(ids).toContain(egc.id)
    expect(ids.some((id) => id.startsWith('EGC-50'))).toBe(false)
  })

  it('orders the EGC options GP / GQ, MR, M1 / M2 and the clamping unit in the data sheet code order', () => {
    const base = evaluateAxis(egc, req, defaultSettings)!
    // protected slide, encoder, 2-channel clamping: stroke + 174 mm, the unit's mass moving with the slide
    const all = evaluateAxis(egc, req, { ...defaultSettings, protectedSlide: true, encoder: 'M1', clamping: '2H' })!
    expect(all.order.model).toBe('EGC-80-1174-TB-KF-0H-GP-M1-2H-PN')
    expect(all.order.partNumber).toBe(egc.moduleNumber)
    // (and over 1000 mm one more profile mounting MUE-70/80, 0.08 kg)
    expect(all.axisMass - base.axisMass).toBeCloseTo(1.3 + (174 * egc.massPer10mm) / 10 + 0.08, 6)
    expect(all.checks.find((c) => c.label === '엔코더 최대 속도')?.limit).toBe(4)
    // GP not with C (C wins), the clamping unit not with an additional slide
    expect(evaluateAxis(egc, req, { ...defaultSettings, protectedSlide: true, lubricationAdapter: true })!.order.model).toBe('EGC-80-1000-TB-KF-0H-GK-C')
    expect(evaluateAxis(egc, req, { ...defaultSettings, clamping: '1HL', additionalSlide: 'left' })!.order.model).toBe('EGC-80-1087-TB-KF-0H-GK-1HL-PN')
    // EGC-BS: motor on the right; vertical: the holding force against the weight
    const bs = axes.find((a) => a.id === 'EGC-80-...-BS-10P-KF-GK')!
    const right = evaluateAxis(bs, { ...req, stroke: 500, velocity: 0.3, mounting: 'vertical' }, { ...defaultSettings, motorSide: 'MR', clamping: '1HR' })!
    expect(right.order.model).toBe('EGC-80-587-BS-10P-KF-0H-MR-GK-1HR-PN')
    expect(right.checks.find((c) => c.label === '클램핑 유지력')?.limit).toBe(320)
    // GV (no clamping unit) and EGC-185 (no GP) leave the list
    const open = { ...defaultSettings, families: ['EGC'] as AxisFamily[], drives: ['belt'] as DriveKind[] }
    expect(selectAxes(axes, req, { ...open, clamping: '2H' }).some((e) => e.axis.slide === 'GV')).toBe(false)
    expect(selectAxes(axes, req, { ...open, protectedSlide: true }).some((e) => e.axis.size === 185)).toBe(false)
  })

  it('orders the ELGD, EGC-HD and ELGT options (GN, M3 + position, KL / KR, belt, GP, coating) in the data sheet order', () => {
    const order = (id: string, s: Partial<typeof defaultSettings>) => evaluateAxis(axes.find((a) => a.id === id)!, req, { ...defaultSettings, ...s })!
    // ELGD: …-ZR-GN-M-M3-F-PU2, the encoder up to 7 m/s; an EGC code carried over takes M3
    const elgdAll = order(elgd.id, { additionalSlide: 'right', lubricationNipple: true, axisMounting: 'M', encoder: 'M1', encoderPosition: 'F' })
    expect(elgdAll.order.model).toBe('ELGD-TB-KF-80-1192-0H-ZR-GN-M-M3-F-PU2')
    expect(elgdAll.checks.find((c) => c.label === '엔코더 최대 속도')?.limit).toBe(7)
    // drawn from each option's file alone at stroke 500 (the mounting type and the slide are the file's own)
    expect(optionDrawingCodes(elgdAll.axis, elgdAll.options)).toEqual(['ELGD-TB-KF-80-500-0H-GN-PU2', 'ELGD-TB-KF-80-500-0H-M3-F-PU2'])
    const egc = order('EGC-80-...-BS-10P-KF-GK', { protectedSlide: true, motorSide: 'MR', encoder: 'M2', clamping: '2H' })
    expect(optionDrawingCodes(egc.axis, egc.options)).toEqual([
      'EGC-80-500-BS-10P-KF-0H-ML-GP',
      'EGC-80-500-BS-10P-KF-0H-MR-GK',
      'EGC-80-500-BS-10P-KF-0H-ML-GK-M1',
      'EGC-80-500-BS-10P-KF-0H-ML-GK-2H-PN',
    ])
    // EGC-HD-TB: KL (L17 with C 220 mm), the belt before C, encoder and position
    const hd = order('EGC-HD-125-…-TB-GK', { additionalSlide: 'left', lubricationAdapter: true, beltMaterial: { ELGD: null, EGC: 'PU2' }, encoder: 'M2' })
    expect(hd.order.model).toBe('EGC-HD-125-1220-TB-0H-GK-KL-PU2-C-M2-B')
    expect(order('EGC-HD-160-…-TB-GK', { protectedSlide: true }).order.model).toBe('EGC-HD-160-1000-TB-0H-GP')
    // EGC-HD-125 has no GP
    const open = { ...defaultSettings, families: ['EGC-HD'] as typeof defaultSettings.families, drives: ['belt'] as DriveKind[], protectedSlide: true }
    expect(selectAxes(axes, req, open).some((e) => e.axis.size === 125)).toBe(false)
    // ELGT: AR on ELGT-BS the data sheet option; on ELGT-TB a special type (new SA, no number yet)
    expect(order('ELGT-BS-90-…10P', { coating: true }).order.model).toBe('ELGT-BS-90-1000-10P-AR')
    const tb = order('ELGT-TB-120', { coating: true }).order
    expect(tb.model).toBe('ELGT-TB-120-1000-AR')
    expect(tb.partNumber).toBeNull()
  })

  it('takes ELGD axes off the list whose mounting type does not reach the stroke', () => {
    const open = { ...defaultSettings, families: ['ELGD'] as AxisFamily[], drives: ['belt'] as DriveKind[] }
    const ids = (stroke: number, s = open) => selectAxes(axes, { ...req, stroke }, s).map((e) => e.axis.id)
    // M: 1400, the -120-L sizes 1370
    expect(ids(1380, { ...open, axisMounting: 'M' })).not.toContain('ELGD-TB-KF-120-…-L')
    expect(ids(1380, { ...open, axisMounting: 'M' })).toContain('ELGD-TB-KF-120')
    expect(ids(1500, { ...open, axisMounting: 'M' })).toEqual([])
    expect(ids(1500)).toContain('ELGD-TB-KF-120')
  })

  it('adds an additional slide and the belt to the type code, lengthening the ordered stroke', () => {
    const plain = evaluateAxis(elgd, req, defaultSettings)!
    const e = evaluateAxis(elgd, req, { ...defaultSettings, additionalSlide: 'right', beltMaterial: { ELGD: 'PU1', EGC: null } })!
    // 142 mm slide + 50 mm gap
    expect(e.order).toEqual({ model: 'ELGD-TB-KF-80-1192-0H-ZR-PU1', partNumber: elgd.moduleNumber, stroke: 1192, modular: true })
    expect(e.noLoadTorque).toBe(1)
    expect(e.movingMass - plain.movingMass).toBeCloseTo(1.11)
    expect(e.checks.find((c) => c.label === '스트로크')!.value).toBe(1192)
    // the payload plate on two slides 192 mm apart takes the pitch moment as a force couple
    expect(e.guideFv).toBeLessThan(plain.guideFv)
  })

  it('rounds the stroke lengthened by an additional slide up to a standard stroke with 표준 스트로크', () => {
    const e = evaluateAxis(elgd, req, { ...defaultSettings, additionalSlide: 'right', standardStroke: true })!
    const lengths = Object.keys(elgd.strokePartNumbers!).map(Number)
    const next = Math.min(...lengths.filter((s) => s >= 1192))
    expect(e.order).toEqual({ model: `ELGD-TB-KF-80-${next}-0H-ZR-PU2`, partNumber: elgd.moduleNumber, stroke: next, modular: false })
    expect(e.checks.find((c) => c.label === '표준 스트로크')).toBeUndefined()
    // EGC-80 GK with KL + KR: 500 mm lengthened by both slides goes up to 800, a standard stroke
    const both = axisOrder(egc, 500, axisOptions(egc, { ...defaultSettings, additionalSlide: 'both' }), true)
    expect(both).toEqual({ model: 'EGC-80-800-TB-KF-0H-GK-KL-KR', partNumber: egc.moduleNumber, stroke: 800, modular: false })
  })

  it('takes the entered centre spacing of the slides, at least the minimum', () => {
    const at = (slidePitch: number) => evaluateAxis(elgd, req, { ...defaultSettings, additionalSlide: 'left', slidePitch })!
    // 262 mm centre to centre = half of both slide lengths (142) + 120 mm between them
    expect(at(262).order.model).toBe('ELGD-TB-KF-80-1262-0H-ZL-PU2')
    expect(at(262).options!.gaps).toEqual([120])
    expect(at(262).guideFv).toBeLessThan(at(0).guideFv)
    // below the ELGD minimum (50 mm between the slides) the minimum applies
    expect(at(150).order.stroke).toBe(1192)
    expect(at(150).options!.gaps).toEqual([50])
    expect(at(150).options!.pitches).toEqual([expect.closeTo(0.192)])
  })

  it('takes a distance for each of both EGC slides', () => {
    // 120 mm slides, EGC has no minimum distance: KL 120 (0 between), KR 180 centre to centre (60 between): 1000 + 120 + (120 + 60)
    const e = evaluateAxis(egc, req, { ...defaultSettings, additionalSlide: 'both', slidePitch: 120, slidePitchRight: 180 })!
    expect(e.order.stroke).toBe(1300)
    expect(e.options!.gaps).toEqual([0, 60])
    const even = evaluateAxis(egc, req, { ...defaultSettings, additionalSlide: 'both', slidePitch: 180, slidePitchRight: 180 })!
    expect(even.order.stroke).toBe(1360)
    expect(e.options!.pitches[1] - e.options!.pitches[0]).toBeCloseTo(0.06)
  })

  it('orders both EGC slides; the chloroprene belt has no code, PU2 has no torque data', () => {
    const settings = { ...defaultSettings, additionalSlide: 'both' as const, beltMaterial: { ELGD: 'PU2', EGC: 'PU2' } }
    const e = evaluateAxis(egc, req, settings)!
    // 2 × 120 mm slide (no distance entered; EGC has no minimum)
    expect(e.order.model).toBe('EGC-80-1240-TB-KF-0H-GK-KL-KR-PU2')
    expect(e.inertia - evaluateAxis(egc, req, defaultSettings)!.inertia).toBeCloseTo(2 * 1.2673 + egc.inertiaJHPerMeter * 0.24)
    expect(e.checks.find((c) => c.label === '구동 토크')!.noteArgs).toEqual({ belt: 'PU2' })
    expect(evaluateAxis(egc, req, defaultSettings)!.order.model).toBe('EGC-80-1000-TB-KF-0H-GK')
    // both slides exist on EGC and EGC-HD only: ELGD-TB and ELGT-BS leave the list
    const listed = selectAxes(axes, req, settings).map((x) => x.axis.id)
    expect(listed).toContain(egc.id)
    expect(listed).not.toContain(elgd.id)
    expect(listed).toContain('EGC-HD-125-…-TB-GK')
    expect(listed).not.toContain('ELGT-BS-120-…10P')
    const left = selectAxes(axes, req, { ...settings, additionalSlide: 'left' }).map((x) => x.axis.id)
    expect(left).toEqual(expect.arrayContaining([elgd.id, 'ELGT-BS-120-…10P']))
    expect(left).not.toContain('ELGT-TB-120')
    // both, with no axis offering it listed (ELGT only): shown as 없음, nothing leaves
    const elgtOnly = { ...settings, families: ['ELGT' as const] }
    expect(selectAxes(axes, req, elgtOnly).length).toBe(selectAxes(axes, req, { ...elgtOnly, additionalSlide: 'none' }).length)
  })

  it('orders ELGD-BS with an additional slide (data sheet example ELGD-BS-KF-60-500-…-ZR)', () => {
    const bs = axes.find((a) => a.id === 'ELGD-BS-KF-60-…10P')!
    // working stroke 332 + 118 mm slide + 50 mm between: 500; no additional slide with the ball screw support SU
    const e = evaluateAxis(bs, { ...req, stroke: 332 }, { ...defaultSettings, additionalSlide: 'right' })!
    expect(e.order).toMatchObject({ model: 'ELGD-BS-KF-60-500-0H-10P-ZR', stroke: 500 })
    const su = evaluateAxis(bs, { ...req, stroke: 332 }, { ...defaultSettings, additionalSlide: 'left', spindleSupport: true })!
    expect(su.order.model).toBe('ELGD-BS-KF-60-332-0H-10P-SU')
  })

  it("orders Festo Korea's ELGT -SA options only as its RFQ table combines them, with its SA numbers", () => {
    const bs = axes.find((a) => a.id === 'ELGT-BS-90-…10P')!
    const order = (s: Partial<typeof defaultSettings>, axis = bs, stroke = 500) =>
      evaluateAxis(axis, { ...req, stroke }, { ...defaultSettings, families: ['ELGT'], ...s })!.order
    const model = (s: Partial<typeof defaultSettings>) => order(s).model
    // the RFQ table's configured type, its SA number apart (no -SA suffix)
    expect(model({ saCoating: 'CP2', pcCover: true, shaftKey: true })).toBe('ELGT-BS-90-500-10P-CP2-PC-DK')
    expect(model({ saCoating: 'CP2', shaftKey: true, coating: true })).toBe('ELGT-BS-90-500-10P-CP2-DK-AR')
    // PC not with AR, PC / DK with CP2 only, CP1 not with AR (AR alone: the data sheet option)
    expect(model({ saCoating: 'CP2', pcCover: true, coating: true })).toBe('ELGT-BS-90-500-10P-CP2-AR')
    expect(model({ saCoating: 'CP1', pcCover: true, shaftKey: true })).toBe('ELGT-BS-90-500-10P-CP1')
    expect(model({ saCoating: 'CP1', coating: true })).toBe('ELGT-BS-90-500-10P-AR')
    // CP1 alone has its SA number (every stroke and pitch of the size the table lists), the rest a new SA
    expect(order({ saCoating: 'CP1' }, bs, 330)).toMatchObject({ model: 'ELGT-BS-90-350-10P-CP1', partNumber: 'SA3169451KR', stroke: 350 })
    expect(order({ saCoating: 'CP2' }).partNumber).toBeNull()
    // no -SA option with an additional slide (none in the table): the slide's standard order
    expect(model({ additionalSlide: 'right', saCoating: 'CP2', pcCover: true })).toMatch(/^ELGT-BS-90-\d+-10P-ZR$/)
    // a choice moves the others to the nearest combination of the table
    const pick = (from: Partial<typeof defaultSettings>, change: Parameters<typeof withSaChoice>[2]) => {
      const n = withSaChoice(bs.saOptions, { ...defaultSettings, ...from }, change)
      return { saCoating: n.saCoating, pcCover: n.pcCover, shaftKey: n.shaftKey, coating: n.coating, additionalSlide: n.additionalSlide }
    }
    expect(pick({}, { pcCover: true })).toEqual({ saCoating: 'CP2', pcCover: true, shaftKey: false, coating: false, additionalSlide: 'none' })
    expect(pick({ coating: true }, { pcCover: true })).toMatchObject({ saCoating: 'CP2', pcCover: true, coating: false })
    expect(pick({ saCoating: 'CP2', pcCover: true, shaftKey: true }, { saCoating: 'none' })).toMatchObject({ pcCover: false, shaftKey: false })
    expect(pick({ saCoating: 'CP1' }, { coating: true })).toMatchObject({ saCoating: 'none', coating: true })
    expect(pick({ saCoating: 'CP2', pcCover: true }, { coating: true })).toMatchObject({ saCoating: 'CP2', pcCover: false, coating: true })
    expect(pick({ additionalSlide: 'right' }, { shaftKey: true })).toMatchObject({ saCoating: 'CP2', shaftKey: true, additionalSlide: 'none' })
    expect(pick({ additionalSlide: 'right' }, { coating: true }).additionalSlide).toBe('right')
    // the shaft + key takes Festo Korea's disk coupling kits (T46-S), never the jaw coupling kits of the standard shaft
    const keyed = evaluateAxis(bs, { ...req, stroke: 500 }, { ...defaultSettings, families: ['ELGT'], saCoating: 'CP2', shaftKey: true })!
    expect(kitAxisCode(bs, keyed.options)).toBe('T46-S')
    expect(kitAxisCode(bs, evaluateAxis(bs, { ...req, stroke: 500 }, { ...defaultSettings, families: ['ELGT'] })!.options)).toBe('T46-90')
    const emmt = motors.find((m) => m.interfaceCode === '60PA')!
    const found = findKits(bs, emmt, null, kits, 'all', keyed.options).kits
    expect(found.map((k) => k.product)).toEqual(['GT120A060M1B-1000'])
    expect(found.every((k) => k.coupling === 'Disk')).toBe(true)
    // central lubrication: a kit of its own, the axis stays the standard product
    const lv = evaluateAxis(bs, { ...req, stroke: 500 }, { ...defaultSettings, centralLubrication: true })!
    expect(lv.order).toMatchObject({ model: 'ELGT-BS-90-500-10P', partNumber: '8124409' })
    expect(optionDrawingCodes(bs, lv.options)).toEqual(['ELGT-BS-90-LV'])
    // ELGT-TB: CP1, PC and AR, PC not with AR, without -CS
    const tb = axes.find((a) => a.model === 'ELGT-TB-120')!
    const belt = { drives: ['belt' as const] }
    expect(order({ ...belt, saCoating: 'CP1' }, tb)).toMatchObject({ model: 'ELGT-TB-120-500-CP1', partNumber: 'SA3219710KR' })
    expect(order({ ...belt, saCoating: 'CP1', pcCover: true, coating: true }, tb).model).toBe('ELGT-TB-120-500-CP1-AR')
    expect(order({ ...belt, pcCover: true }, tb, 480)).toMatchObject({ model: 'ELGT-TB-120-500-PC', partNumber: null, stroke: 500 })
    expect(order({ ...belt, coating: true }, tb).model).toBe('ELGT-TB-120-500-AR')
    expect(order({ ...belt, saCoating: 'CP2', centralLubrication: true }, tb)).toMatchObject({ model: 'ELGT-TB-120-500-CS', partNumber: '8208963' })
  })

  it('orders ELGT-BS with an additional slide (data sheet example ELGT-BS-120-600-10P-ZR)', () => {
    const elgt = axes.find((a) => a.id === 'ELGT-BS-120-…10P')!
    const at = (stroke: number, slidePitch = 0) =>
      evaluateAxis(elgt, { ...req, stroke }, { ...defaultSettings, additionalSlide: 'right', slidePitch })!
    // working stroke 460 + 135 mm slide + 5 mm between: 600, by module number
    expect(at(460).order).toMatchObject({ model: 'ELGT-BS-120-600-10P-ZR', partNumber: elgt.moduleNumber, stroke: 600 })
    expect(at(460).options!.pitches).toEqual([expect.closeTo(0.14)])
    // a longer spacing: the next stroke of the 50 mm list
    expect(at(460, 200).order.stroke).toBe(700)
    // additional slides only above 200 mm stroke
    expect(at(20).order.stroke).toBe(250)

    // under a gantry kit (main slide only) the additional slide shares none of the load
    const settings = { ...defaultSettings, additionalSlide: 'right' as const }
    const plate = evaluateAxis(elgt, req, settings)!
    const kit = evaluateAxis(elgt, { ...req, mainSlide: true }, settings)!
    expect(kit.guideFv).toBeGreaterThan(plate.guideFv)
    expect(kit.order.model).toBe(plate.order.model)
  })
})

describe('torque calculation', () => {
  it('matches the closed-form trapezoid result for a horizontal spindle', () => {
    const settings = { ...defaultSettings, friction: { spindle: 0, belt: 0 } }
    const axis: Axis = { ...spindle, noLoadTorque: 0 }
    const ev = evaluateAxis(axis, baseReq, settings)!
    const motor = { ...motors[0], inertia: 1, peakTorque: 100, ratedTorque: 100, frictionPerRpm: undefined } as Motor
    const drive = evaluateDrive(ev, motor, null, settings)

    const alpha = 5 * ((2 * Math.PI) / (axis.spindlePitch! / 1000))
    const jl = ev.inertia * 1e-4
    const expected = (jl / 0.9 + 1e-4) * alpha // Excel TMa with TL = 0
    expect(drive.peakTorque).toBeCloseTo(expected, 4)
    expect(drive.inertiaRatio).toBeCloseTo(ev.inertia / 1)
    expect(drive.maxMotorSpeed).toBeCloseTo((0.5 * 60000) / axis.spindlePitch!)
  })

  it('warns on constant-velocity torque above rated', () => {
    // Friction of 300 N keeps the constant segment loaded but not the dwell, so a long dwell keeps the RMS torque low
    // (Fc would be held at standstill too).
    const mass = evaluateAxis(spindle, baseReq, defaultSettings)!.movingMass
    const settings = { ...defaultSettings, friction: { spindle: 300 / (mass * G), belt: 0.1 }, dwellTime: 30 }
    const ev = evaluateAxis(spindle, baseReq, settings)!
    const constantTorque = (300 * spindle.spindlePitch!) / 1000 / (2 * Math.PI) / 0.9
    const motor = { ...motors[0], ratedTorque: constantTorque * 0.8, peakTorque: 100 } as Motor
    const constantCheck = evaluateDrive(ev, motor, null, settings).checks.find((c) => c.label === '등속 구간 토크')!

    expect(constantCheck.status).toBe('warn')
    expect(constantCheck.value).toBeGreaterThan(constantTorque)
    expect(evaluateDrive(ev, motor, null, settings).checks.find((c) => c.label === '실효 토크')!.status).toBe('ok')

    const strong = { ...motor, ratedTorque: constantTorque * 2 } as Motor
    expect(evaluateDrive(ev, strong, null, settings).checks.find((c) => c.label === '등속 구간 토크')!.status).toBe('ok')
  })

  it('fails when the motor speed exceeds the gearbox max input speed', () => {
    const ev = evaluateAxis(spindle, baseReq, defaultSettings)!
    const motor = { ...motors[0], maxSpeed: 1e5, ratedSpeed: 1e5 } as Motor
    const base = gearboxes.find((g) => g.family === 'EMGA')!
    const speedCheck = (maxInputSpeed: number) => {
      const gearbox: Gearbox = { ...base, maxInputSpeed }
      const drive = evaluateDrive(ev, motor, gearbox, defaultSettings)
      return drive.checks.find((c) => c.label === '감속기 최대 입력 회전수')!
    }
    const speed = evaluateDrive(ev, motor, base, defaultSettings).maxMotorSpeed
    expect(speedCheck(speed * 1.1).status).toBe('ok')
    expect(speedCheck(speed * 0.9).status).toBe('fail')
    // the gearbox's own verdict (report): only its checks count; none without a gearbox
    expect(gearboxStatus(evaluateDrive(ev, motor, { ...base, maxInputSpeed: speed * 0.9 }, defaultSettings))).toBe('fail')
    expect(gearboxStatus(evaluateDrive(ev, motor, { ...base, maxInputSpeed: speed * 1.1, maxTorque: 1e6 }, defaultSettings))).toBe('ok')
    expect(gearboxStatus(evaluateDrive(ev, motor, null, defaultSettings))).toBeNull()
  })

  it('vertical axis needs holding torque during dwell', () => {
    const settings = { ...defaultSettings, dwellTime: 0.5 }
    const ev = evaluateAxis(spindle, { ...baseReq, mounting: 'vertical' }, settings)!
    const dwell = ev.samples.filter((s) => s.dir === 0)
    // the weight, plus the no-load torque Festo's tool keeps at standstill
    const holding = (ev.movingMass * G * ev.feed) / (2000 * Math.PI) + ev.noLoadTorque
    expect(dwell[0].torque).toBeCloseTo(holding)
  })

  it('floor axis keeps the no-load torque during dwell', () => {
    const ev = evaluateAxis(spindle, baseReq, { ...defaultSettings, dwellTime: 0.5 })!
    expect(ev.samples.find((s) => s.dir === 0)!.torque).toBeCloseTo(ev.noLoadTorque)
  })
})

describe('selection on real data', () => {
  it('finds passing axes and motors for a typical horizontal case', () => {
    const results = selectAxes(axes, baseReq, defaultSettings)
    const ok = results.filter((r) => r.status !== 'fail')
    expect(ok.length).toBeGreaterThan(0)
    expect(results.findIndex((r) => r.status === 'fail')).toBeGreaterThanOrEqual(ok.length)

    const drives = selectMotors(ok[0], motors, { ...defaultSettings, makers: ['Festo', 'Siemens', 'Mitsubishi'] })
    expect(drives[0].status).not.toBe('fail')
    expect(new Set(drives.filter((d) => d.status !== 'fail').map((d) => d.motor.maker)).size).toBe(3)
  })

  it('rejects axes when the stroke is too long', () => {
    const results = selectAxes(axes, { ...baseReq, stroke: 20000 }, defaultSettings)
    expect(results.every((r) => r.status === 'fail')).toBe(true)
  })

  it('brake filter keeps only brake motors', () => {
    const [first] = selectAxes(axes, { ...baseReq, mounting: 'vertical' }, defaultSettings)
    const drives = selectMotors(first, motors, { ...defaultSettings, requireBrake: true })
    expect(drives.every((d) => d.motor.brake)).toBe(true)
  })

  it('leaves out discontinued Mitsubishi HF motors and Apex PA gearboxes', () => {
    expect(motors.some((m) => m.family.startsWith('HF-'))).toBe(false)
    expect(gearboxes.some((g) => g.family === 'PA')).toBe(false)
    expect(gearboxes.some((g) => g.family === 'AE')).toBe(true)
  })

  it('loads ESBF ball screw axes with kits for their interface codes', () => {
    const esbf = axes.filter((a) => a.family === 'ESBF')
    expect(esbf.length).toBe(17)
    expect(new Set(esbf.map((a) => a.interfaceCode))).toEqual(new Set(['D32', 'D40', 'D50', 'D60', 'D80', 'D100']))
    for (const a of esbf) expect(kits.some((k) => k.axisCode === a.interfaceCode), a.id).toBe(true)
    expect(esbf.every((a) => a.baseMass < 20)).toBe(true)
    expect(esbf.every((a) => (a.screwDynamicLoadRating ?? 0) > 0)).toBe(true)
    expect(selectAxes(esbf, { ...baseReq, parallel: { ...defaultParallel, mode: 'guides' as const, guideAxis: true } }, defaultSettings, [], guides).some((r) => r.status !== 'fail')).toBe(true)
    // The piston rod grows with the stroke: moving mass mb = mb0 + mb10 · stroke / 10.
    const esbf63 = esbf.find((a) => a.id === 'ESBF-BS-63-…-10P')!
    expect(evaluateAxis(esbf63, baseReq, defaultSettings)!.movingMass).toBeCloseTo(10 + 1.831 + 0.052 * 50)
  })

  it('limits ESBF by rod buckling and rod lateral force from the data sheet curves', () => {
    const esbf63 = axes.find((a) => a.id === 'ESBF-BS-63-…-10P')!
    const checkOf = (stroke: number, mounting: Requirements['mounting'] = 'floor') =>
      evaluateAxis(esbf63, { ...baseReq, stroke, mounting }, defaultSettings)!.checks
    const buckling = (stroke: number) => checkOf(stroke).find((c) => c.label === '압축력 (좌굴)')!
    expect(buckling(500).limit).toBe(7000)
    expect(buckling(1200).limit).toBeGreaterThan(1500)
    expect(buckling(1200).limit).toBeLessThan(1800)

    // 10 kg on the rod is far beyond the lateral force at 500 mm; an external guide takes it over.
    const lateral = checkOf(500).find((c) => c.label === '로드 횡하중 Fq')!
    expect(lateral.value).toBeCloseTo((10 + 1.831 + 0.052 * 50) * G)
    expect(lateral.status).toBe('fail')
    const guided = evaluateAxis(esbf63, { ...baseReq, parallel: { ...defaultParallel, mode: 'guides' as const, guideAxis: true } }, defaultSettings, [], guides)!
    expect(guided.checks.find((c) => c.label === '로드 횡하중 Fq')!.status).toBe('ok')
    expect(guided.status).not.toBe('fail')
    expect(checkOf(500).some((c) => c.label === '가이드 하중 비교값 fv')).toBe(false)
    expect(checkOf(500, 'vertical').find((c) => c.label === '로드 횡하중 Fq')!.status).toBe('ok')
  })

  it('external force: resisting both moves, the forward or the return move only, held at standstill', () => {
    const axis: Axis = { ...spindle, noLoadTorque: 0 }
    const base = { ...defaultSettings, friction: { spindle: 0, belt: 0 }, externalForce: 300 }
    // force on the drive while cruising forward / back and while dwelling (sign: + pushes forward)
    const forces = (externalForceDirection: Settings['externalForceDirection']) => {
      const ev = evaluateAxis(axis, baseReq, { ...base, externalForceDirection })!
      const cruise = (dir: 1 | -1) => ev.samples.find((s) => s.dir === dir && s.a === 0 && s.v !== 0)!.force
      return { fwd: cruise(1), back: cruise(-1), dwell: ev.samples.find((s) => s.dir === 0 && s.dt > 0)!.force }
    }
    expect(forces('opposing')).toMatchObject({ fwd: expect.closeTo(300), back: expect.closeTo(-300), dwell: expect.closeTo(300) })
    expect(forces('forward')).toMatchObject({ fwd: expect.closeTo(300), back: expect.closeTo(0), dwell: expect.closeTo(300) })
    expect(forces('back')).toMatchObject({ fwd: expect.closeTo(0), back: expect.closeTo(-300), dwell: expect.closeTo(-300) })
  })

  it('press mode: approach, press move and hold carry the press force, the return does not', () => {
    const settings = { ...defaultSettings, friction: { spindle: 0, belt: 0 }, dwellTime: 0.2 }
    const axis: Axis = { ...spindle, noLoadTorque: 0 }
    const press = { ...defaultPress, enabled: true, force: 800, distance: 20, speed: 0.02, holdTime: 2 }
    const ev = evaluateAxis(axis, { ...baseReq, press }, settings)!

    expect(ev.press!.profile.moveTime).toBeGreaterThan(20 / 1000 / 0.02)
    const approach = moveProfile(0.48, 0.5, 5, 0, 1).moveTime
    const back = moveProfile(0.5, 0.5, 5, 0, -1).moveTime
    expect(ev.cycleTime).toBeCloseTo(approach + ev.press!.profile.moveTime + 2 + 0.2 + back + 0.2)

    const hold = ev.samples.filter((s) => s.v === 0 && s.a === 0 && s.load > 0)
    expect(hold.reduce((t, s) => t + s.dt, 0)).toBeCloseTo(2)
    expect(hold[0].force).toBeCloseTo(800)
    expect(Math.max(...ev.samples.filter((s) => s.move === 1).map((s) => Math.abs(s.force)))).toBeLessThan(800)

    const motor = { ...motors[0], ratedTorque: 0.5, peakTorque: 100, frictionPerRpm: undefined } as Motor
    const checks = evaluateDrive(ev, motor, null, settings).checks
    const pressTorque = (800 * axis.spindlePitch!) / 1000 / (2 * Math.PI) / 0.9
    expect(checks.find((c) => c.label === '가압 구간 토크')!.value).toBeCloseTo(pressTorque)
    // Travel moves only: the press force stays out of the constant-velocity torque
    expect(checks.find((c) => c.label === '등속 구간 토크')!.value).toBeLessThan(pressTorque / 2)
    expect(evaluateDrive(evaluateAxis(axis, baseReq, settings)!, motor, null, settings).checks.some((c) => c.label === '가압 구간 토크')).toBe(false)
    // Without a hold the press move alone is checked
    const noHold = evaluateAxis(axis, { ...baseReq, press: { ...press, holdTime: 0 } }, settings)!
    expect(evaluateDrive(noHold, motor, null, settings).checks.find((c) => c.label === '가압 구간 토크')!.value).toBeCloseTo(pressTorque)
  })

  it('vertical pressing: the weight adds to the press force bottom-up and helps top-down', () => {
    const settings = { ...defaultSettings, friction: { spindle: 0, belt: 0 } }
    const axis: Axis = { ...spindle, noLoadTorque: 0 }
    const run = (direction: 'up' | 'down') => {
      const req: Requirements = { ...baseReq, mounting: 'vertical', press: { ...defaultPress, enabled: true, force: 1000, direction } }
      const ev = evaluateAxis(axis, req, settings)!
      return { ev, hold: ev.samples.find((s) => s.v === 0 && s.a === 0 && s.load > 0)!.force, forward: verticalForward(req) }
    }
    const up = run('up')
    const down = run('down')
    expect([up.forward, down.forward]).toEqual(['up', 'down'])
    expect(up.hold).toBeCloseTo(1000 + up.ev.movingMass * G)
    expect(down.hold).toBeCloseTo(1000 - down.ev.movingMass * G)
    // Top-down, the return lifts the load: the return constant segment pushes the weight up (force + = forward = down).
    const returnConstant = down.ev.samples.find((s) => s.move === 1 && s.a === 0 && s.v !== 0)!
    expect(returnConstant.force).toBeCloseTo(-down.ev.movingMass * G)
    expect(verticalForward({ ...baseReq, mounting: 'vertical' })).toBe('up')
    expect(verticalForward({ ...baseReq, press: { ...defaultPress, enabled: true } })).toBe(null)
  })

  it('press force counts against ESBF buckling', () => {
    const esbf63 = axes.find((a) => a.id === 'ESBF-BS-63-…-10P')!
    const press = { ...defaultPress, enabled: true, force: 5000, distance: 10, speed: 0.01, holdTime: 1 }
    const buckling = (stroke: number) =>
      evaluateAxis(esbf63, { ...baseReq, stroke, press }, defaultSettings)!.checks.find((c) => c.label === '압축력 (좌굴)')!
    expect(buckling(400).status).toBe('ok')
    expect(buckling(1000).status).toBe('fail')
    expect(esbf63.screwDynamicLoadRating).toBeGreaterThan(0)
  })

  it('ESBF screw life ends after 10 million round trips and is flagged under 5000 km', () => {
    const esbf32 = axes.find((a) => a.id === 'ESBF-BS-32-…-5P')!
    const life = (stroke: number, payload: number) =>
      evaluateAxis(esbf32, { ...baseReq, stroke, payload, mounting: 'vertical' }, defaultSettings)!.info.find(
        (i) => i.label === '볼스크류 예상 수명',
      )!
    // 50 mm stroke, light load: 10 million round trips = 1000 km, well below the load-based life.
    const short = life(50, 0.1)
    expect(short.value).toBeCloseTo(1000)
    expect(short.note).toBe('약 {years}년 · 왕복 {cycles}회 한계')
    expect(short.alert).toBe(true)
    const long = life(800, 0.1)
    expect(long.value).toBeGreaterThan(5000)
    expect(long.alert).toBe(false)
  })

  it('orders ESBF at the entered stroke: standard part number when it is a standard stroke, else modular', () => {
    const esbf63 = axes.find((a) => a.id === 'ESBF-BS-63-…-10P')!
    expect(axisOrder(esbf63, 250)).toEqual({ model: 'ESBF-BS-63-250-10P', partNumber: '574090', stroke: 250, modular: true })
    expect(axisOrder(esbf63, 300)).toEqual({ model: 'ESBF-BS-63-300-10P', partNumber: '574098', stroke: 300, modular: false })
    expect(axisOrder(esbf63, 100).partNumber).toBe('574096')
    expect(axisOrder(esbf63, 512.3)).toEqual({ model: 'ESBF-BS-63-513-10P', partNumber: '574090', stroke: 513, modular: true })
    // Without order data the axis keeps its data model name
    const bare: Axis = { ...axes.find((a) => a.id === 'ELGT-TB-120')!, typeCode: null, strokePartNumbers: null, moduleNumber: null }
    expect(axisOrder(bare, 250)).toEqual({ model: bare.model, partNumber: null, stroke: null, modular: false })
    // Mass follows the ordered stroke: 250.4 mm is built as 251 mm.
    const ev = evaluateAxis(esbf63, { ...baseReq, stroke: 250.4 }, defaultSettings)!
    expect(ev.axisMass).toBeCloseTo(3.165 + 0.087 * 25.1)
  })

  it('orders ELGT, ELGD and EGC at the stroke the modular product system takes: standard part number when it is a standard stroke', () => {
    const order = (id: string, stroke: number) => axisOrder(axes.find((a) => a.id === id)!, stroke)
    expect(order('ELGT-BS-120-…10P', 280)).toEqual({ model: 'ELGT-BS-120-300-10P', partNumber: '8124451', stroke: 300, modular: false })
    // standard strokes start at 300, the modular system's fixed ones at 100
    expect(order('ELGT-BS-120-…10P', 100)).toEqual({ model: 'ELGT-BS-120-100-10P', partNumber: '8121225', stroke: 100, modular: true })
    expect(order('ELGT-BS-160-…20P', 230).model).toBe('ELGT-BS-160-250-20P')
    // ELGT modular strokes come in fixed steps
    expect(order('ELGT-BS-120-…10P', 1050)).toEqual({ model: 'ELGT-BS-120-1100-10P', partNumber: '8121225', stroke: 1100, modular: true })
    // ELGD and EGC take any whole mm in their variable range
    expect(order('ELGD-BS-KF-60-…10P', 120)).toEqual({ model: 'ELGD-BS-KF-60-120-0H-10P', partNumber: '8176874', stroke: 120, modular: true })
    expect(order('ELGD-BS-KF-60-…10P', 200).partNumber).toBe('8192261')
    // Long slide: no standard strokes, any whole mm
    expect(order('ELGD-BS-KF-80-…10P-L', 512.3)).toEqual({ model: 'ELGD-BS-KF-80-513-0H-10P-L', partNumber: '8176875', stroke: 513, modular: true })
    expect(order('ELGD-TB-KF-WD-100-…-L', 2100).model).toBe('ELGD-TB-KF-WD-100-2100-0H-L-PU2')
    expect(order('EGC-80-...-TB-KF-GK', 300).model).toBe('EGC-80-300-TB-KF-0H-GK')
    expect(order('ELGD-TB-KF-WD-100-…-L', 450).model).toBe('ELGD-TB-KF-WD-100-450-0H-L-PU2')
    // Standard stroke only: the next standard stroke above, modular when none is long enough
    const std = (id: string, stroke: number) => axisOrder(axes.find((a) => a.id === id)!, stroke, null, true)
    expect(std('ELGD-BS-KF-60-…10P', 120)).toMatchObject({ partNumber: '8192261', stroke: 200, modular: false })
    expect(std('ELGD-BS-KF-80-…10P-L', 512.3).modular).toBe(true)
    // and selectAxes then lists only the axes with a standard stroke long enough
    const listed = selectAxes(axes, { ...baseReq, stroke: 512.3 }, { ...defaultSettings, standardStroke: true })
    expect(listed.length).toBeGreaterThan(0)
    expect(listed.some((e) => e.axis.id === 'ELGD-BS-KF-80-…10P-L')).toBe(false)
    expect(listed.every((e) => !e.order.modular)).toBe(true)
    // Above the variable range only the fixed strokes are left: EGC-70-BS takes 50…980 or 1000
    expect(order('EGC-70-...-BS-10P-KF-GK', 990)).toEqual({ model: 'EGC-70-1000-BS-10P-KF-0H-ML-GK', partNumber: '556807', stroke: 1000, modular: true })
    expect(order('EGC-HD-160-…-BS-20P-GK', 30).model).toBe('EGC-HD-160-50-BS-20P-0H-GK')
    // ELGT-TB (customer solution): a part number per stroke, 50 mm steps up to 1000, then 100 mm
    expect(order('ELGT-TB-160', 1020)).toEqual({ model: 'ELGT-TB-160-1100-CS', partNumber: '8194369', stroke: 1100, modular: false })
  })

  it('reads the ball screw max speed from the speed-stroke curve at the built stroke', () => {
    const speed = (id: string, stroke: number) =>
      evaluateAxis(axes.find((a) => a.id === id)!, { ...baseReq, stroke, velocity: 0.3 }, defaultSettings)!.checks.find((c) => c.label === '속도')!
    expect(speed('ELGT-BS-90-…10P', 500).limit).toBe(0.5)
    expect(speed('ELGT-BS-90-…10P', 500).note).toBeUndefined()
    // ELGT-BS-90-10P: about 0.27 m/s at 1000 mm (data sheet curve)
    const long = speed('ELGT-BS-90-…10P', 1000)
    expect(long.limit).toBeCloseTo(0.267, 2)
    expect(long.status).toBe('fail')
    expect(long.noteArgs).toEqual({ stroke: 1000, max: 0.5 })
    // A long slide shortens the working stroke the curve allows: ELGD-60 by 42 mm
    const std = speed('ELGD-BS-KF-60-…5P', 600).limit!
    expect(speed('ELGD-BS-KF-60-…5P-L', 600).limit).toBeLessThan(std)
    expect(speed('ELGD-BS-KF-60-…5P-L', 558).limit).toBeCloseTo(std, 3)
    // ESBF orders 250 mm as 250 mm: the curve is read there
    expect(speed('ESBF-BS-32-…-5P', 250).limit).toBe(0.55)
  })

  it('limits the ELGD-BS feed force by screw buckling above a stroke', () => {
    const fx = (id: string, stroke: number) =>
      evaluateAxis(axes.find((a) => a.id === id)!, { ...baseReq, stroke, velocity: 0.1 }, defaultSettings)!.checks.find((c) => c.label === '이송력 Fx')!
    expect(fx('ELGD-BS-KF-60-…5P', 400).limit).toBe(1550)
    expect(fx('ELGD-BS-KF-60-…5P', 400).note).toBeUndefined()
    // ELGD-60: about 340 N left at 1000 mm (data sheet p.16)
    expect(fx('ELGD-BS-KF-60-…5P', 1000).limit).toBeCloseTo(338, -1)
    expect(fx('ELGD-BS-KF-60-…5P', 1000).noteArgs).toEqual({ stroke: 1000, max: 1550 })
    // The long slide buckles earlier
    expect(fx('ELGD-BS-KF-60-…5P-L', 600).limit!).toBeLessThan(fx('ELGD-BS-KF-60-…5P', 600).limit!)
  })

  it('releases ELGT-TB for horizontal mounting only', () => {
    const mount = (mounting: Requirements['mounting']) =>
      evaluateAxis(axes.find((a) => a.id === 'ELGT-TB-120')!, { ...baseReq, mounting }, defaultSettings)!.checks.find((c) => c.label === '설치 방향')
    expect(mount('floor')).toBeUndefined()
    expect(mount('wall')?.status).toBe('warn')
    expect(mount('vertical')?.status).toBe('fail')
  })

  it('curveAt interpolates and clamps', () => {
    const curve: [number, number][] = [[0, 10], [100, 10], [200, 4]]
    expect(curveAt(curve, 50)).toBe(10)
    expect(curveAt(curve, 150)).toBe(7)
    expect(curveAt(curve, 500)).toBe(4)
  })

  it('offers Apex gearboxes to HG-KR/HG-SR (same interface as HF-KP/HF-SP)', () => {
    const fits = (model: string) => gearboxOptionsFor(motors.find((m) => m.model === model)!).map((g) => g.id)
    expect(fits('HG-KR13')).toContain('AB042-3')
    expect(fits('HG-SR102').length).toBeGreaterThan(0)
    expect(fits('HG-SR102B')).toEqual(fits('HG-SR102'))
    // "SR102" does not name the 400 V HG-SR1024
    expect(fits('HG-SR1024')).toEqual([])
    // The gearbox input side must take the motor's mounting interface.
    for (const m of motors.filter((x) => x.maker === 'Mitsubishi'))
      for (const g of gearboxOptionsFor(m)) if (g.driveCode) expect(g.driveCode, `${m.model} ${g.id}`).toBe(m.interfaceCode)
  })

  it('checks direct drive only, or each motor with its best gearbox, lowest ratio among equals', () => {
    const [first] = selectAxes(axes, baseReq, defaultSettings)
    const direct = selectMotors(first, motors, defaultSettings)
    expect(direct.every((d) => d.gearbox === null)).toBe(true)

    const rank = { ok: 0, warn: 1, fail: 2 }
    const geared = selectMotors(first, motors, { ...defaultSettings, useGearbox: true })
    expect(geared.length).toBeGreaterThan(0)
    expect(geared.every((d) => d.gearbox !== null)).toBe(true)
    for (const d of geared) {
      for (const g of gearboxOptionsFor(d.motor)) {
        const s = rank[evaluateDrive(first, d.motor, g, defaultSettings).status]
        if (g.ratio < d.gearbox!.ratio) expect(s).toBeGreaterThan(rank[d.status])
        else expect(s).toBeGreaterThanOrEqual(rank[d.status])
      }
    }
  })

  it('prefers a higher ratio that fits over a lower one that only warns (e.g. no kit)', () => {
    // a light load, so that some motor fits on more than one ratio
    const [first] = selectAxes(axes, { ...baseReq, payload: 2, acceleration: 1, velocity: 0.2 }, defaultSettings)
    const settings = { ...defaultSettings, useGearbox: true }
    // a motor that fits on the lowest ratio and on a higher one
    const fits = (m: Motor, g: Gearbox) => evaluateDrive(first, m, g, settings).status === 'ok'
    const motor = motors.find((m) => {
      const [low, ...higher] = gearboxOptionsFor(m)
      return low && fits(m, low) && higher.some((g) => fits(m, g))
    })!
    const lowest = gearboxOptionsFor(motor)[0]
    // The lowest ratio has no kit (warn), every other ratio's kit fits; like attachKit, the hook only adds a verdict
    const [picked] = selectMotors(first, [motor], { ...settings, makers: [motor.maker], requireBrake: false }, (d) =>
      ({ ...d, status: d.gearbox?.id === lowest.id ? worstStatus([d, { status: 'warn' }]) : d.status }),
    )
    expect(picked.status).toBe('ok')
    expect(picked.gearbox!.id).not.toBe(lowest.id)
  })
})

describe('gearbox choice', () => {
  // the motor step's choice (lazy: options that cannot win are not attached) against every option attached
  it('picks the same gearbox and verdict per motor as attaching every option', () => {
    const settings = { ...defaultSettings, useGearbox: true }
    const attach = (ax: AxisEvaluation) => (d: DriveEvaluation) => attachController(ax, attachKit(ax, d, kits, settings), settings, { controllers, resistors: brakingResistors, cables })
    const order = { ok: 0, warn: 1, fail: 2 }
    for (const maker of ['Festo', 'Siemens', 'Mitsubishi', 'LS'] as const)
      for (const req of [baseReq, { ...baseReq, payload: 40, velocity: 1 }, { ...baseReq, mounting: 'vertical' as const, payload: 5 }]) {
        const s = { ...settings, makers: [maker] }
        const ax = selectAxes(axes, req, s, shafts, guides).find((r) => r.status !== 'fail')!
        const lazy = new Map(selectMotors(ax, motors, s, attach(ax)).map((d) => [d.motor.id, `${d.gearbox?.id} ${d.status}`]))
        const eager = new Map<string, string>()
        for (const m of motors.filter((m) => lazy.has(m.id) || m.maker === maker)) {
          const all = gearboxOptionsFor(m).map((g) => attach(ax)(evaluateDrive(ax, m, g, s)))
          const best = all.reduce<DriveEvaluation | undefined>((b, e) => (!b || order[e.status] < order[b.status] ? e : b), undefined)
          if (best && lazy.has(m.id)) eager.set(m.id, `${best.gearbox?.id} ${best.status}`)
        }
        expect(lazy.size, `${maker} ${req.mounting}`).toBeGreaterThan(0)
        expect([...lazy], `${maker} ${req.mounting}`).toEqual([...lazy.keys()].map((id) => [id, eager.get(id)]))
      }
  }, 120000)
})

describe('recommended axis', () => {
  it('opens on the top row of the axis table: the best verdict, then the first by model name (ELGT-BS-90-…-10P, not the lighter -20P)', () => {
    const req: Requirements = { ...baseReq, acceleration: 2, cog: { x: 0, y: 0, z: 50 } }
    const results = selectAxes(axes, req, { ...appDefaults }, shafts, guides)
    expect(results[0].order.model).toBe('ELGT-BS-90-500-20P')
    expect(recommendedAxis(results)?.order.model).toBe('ELGT-BS-90-500-10P')
    // a passing axis before a warning one, whatever their names
    const warned = results.map((r) => (r.order.model === 'ELGT-BS-90-500-10P' ? { ...r, status: 'warn' as const } : r))
    expect(recommendedAxis(warned)?.order.model).toBe('ELGT-BS-90-500-20P')
    expect(recommendedAxis(results.map((r) => ({ ...r, status: 'fail' as const })))).toBeNull()
  })
})

describe('motor list', () => {
  it('crosses to the page from its worker (structured clone) and agrees with the picked motor\'s drive', () => {
    for (const settings of [appDefaults, { ...appDefaults, useGearbox: true, makers: ['Siemens' as const] }]) {
      const req: Requirements = { ...baseReq, acceleration: 2, cog: { x: 0, y: 0, z: 50 } }
      const axisId = computeSelection(req, settings, noPicks).selectedAxis!.axis.id
      const rows = motorList(req, settings, axisId)
      expect(rows.length).toBeGreaterThan(0)
      expect(structuredClone(rows)).toEqual(rows)
      // picking a row's motor: the selection's drive is that row's (same gearbox, same verdict)
      for (const row of rows.slice(0, 8)) {
        const drive = computeSelection(req, settings, { ...noPicks, axisId, motorId: row.motor.id }).selectedDrive!
        expect([drive.gearbox?.id, drive.status]).toEqual([row.gearbox?.id, row.status])
      }
    }
  })
})
