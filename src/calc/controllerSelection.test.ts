import { describe, expect, it } from 'vitest'
import { axes, brakingResistors, cables, controllers, motors } from '../data'
import { evaluateAxis } from './axisSelection'
import { attachController, motorCurrent, selectController } from './controllerSelection'
import { evaluateDrive, motorSupplies } from './motorSelection'
import { defaultSettings, type Requirements } from './types'

const data = { controllers, resistors: brakingResistors, cables }
const req: Requirements = { stroke: 500, velocity: 0.5, acceleration: 5, jerk: 0, payload: 10, cog: { x: 0, y: 0, z: 0 }, mounting: 'floor' }
const run = (axisId: string, motorId: string, r: Partial<Requirements> = {}, s: Partial<typeof defaultSettings> = {}) => {
  const settings = { ...defaultSettings, ...s }
  const ev = evaluateAxis(axes.find((a) => a.id === axisId)!, { ...req, ...r }, settings)!
  const drive = evaluateDrive(ev, motors.find((m) => m.id === motorId)!, null, settings)
  return { ev, drive, settings, selection: selectController(ev, drive, settings, data)! }
}

describe('selectController', () => {
  it('picks the smallest drive of the motor voltage class that carries the required current', () => {
    const { selection } = run('ELGD-BS-KF-60-…10P', 'EMMT-AS-60-M-HS')
    expect(selection.controller!.model).toBe('CMMT-AS-C2-11A-P3-MP-S1')
    // Festo's preferred combination is shown when it differs
    expect(selection.preferred!.model).toBe('CMMT-AS-C3-11A-P3-MP-S1')
    expect(selection.status).toBe('ok')
    // LS winding: 230 V single-phase drives
    expect(run('ELGD-BS-KF-60-…10P', 'EMMT-AS-60-S-LS').selection.controller!.voltageClass).toBe('3A')
    expect(run('ELGD-BS-KF-60-…10P', 'EMMT-ST-57-M', { velocity: 0.2 }).selection.controller!.family).toBe('CMMT-ST')
  })

  it('selects the motor cable by length and cross-section', () => {
    const at = (motor: string, cableLength: number) => run('ELGD-BS-KF-60-…10P', motor, {}, { cableLength }).selection.cables
    expect(at('EMMT-AS-60-M-HS', 5)[0]).toMatchObject({ type: 'NEBM-M23G15-EH-5-Q7N-R3LEG14', partNumber: '5251375', order: 'standard' })
    // EMMT-ST-57: 0.5 mm² up to 5 m, 0.75 mm² up to 10 m
    expect(at('EMMT-ST-57-M', 5)[0].type).toBe('NEBM-M17G12-EH-5-Q6N-LE12')
    expect(at('EMMT-ST-57-M', 7.5)[0].type).toBe('NEBM-M17G12-EH-7.5-Q7N-LE12')
    // EMMB-AS: motor, encoder, encoder adapter and, with brake, the brake cable
    expect(at('EMMB-AS-60-04-B', 5).map((c) => c.role)).toEqual(['motor', 'encoder', 'adapter', 'brake'])
    expect(at('EMMB-AS-60-04', 5).map((c) => c.role)).toEqual(['motor', 'encoder', 'adapter'])
  })

  it('completes type and part number for lengths without a standard cable (NEBM documentation)', () => {
    const motorCable = (motor: string, cableLength: number) =>
      run('ELGD-BS-KF-60-…10P', motor, {}, { cableLength }).selection.cables.find((c) => c.role === 'motor')!
    // M23: a variable-length part number per cross-section
    expect(motorCable('EMMT-AS-60-M-HS', 6)).toMatchObject({ type: 'NEBM-M23G15-EH-6-Q7N-R3LEG14', partNumber: '5251373', order: 'variable' })
    expect(motorCable('EMMT-AS-60-L-HS', 12.34)).toMatchObject({ type: 'NEBM-M23G15-EH-12.4-Q9N-R3LEG14', partNumber: '5251380', length: 12.4 })
    // M17 / L10: modular product system NEBM-LX/M17, 0.5 m increments
    expect(motorCable('EMMT-ST-57-M', 6)).toMatchObject({ type: 'NEBM-M17G12-EH-6-Q7N-LE12', partNumber: '8181663', order: 'modular', module: 'NEBM-LX/M17' })
    expect(motorCable('EMMT-ST-57-M', 6.2).type).toBe('NEBM-M17G12-EH-6.5-Q7N-LE12')
    expect(motorCable('EMMB-ST-57-M', 12).type).toBe('NEBM-L10G14-EH-12-Q9N-LE12')
    // EMMB-AS cables come in standard lengths only: the next longer one
    const emmb = run('ELGD-BS-KF-60-…10P', 'EMMB-AS-60-04', {}, { cableLength: 6 }).selection.cables
    expect(emmb.find((c) => c.role === 'motor')).toMatchObject({ type: 'NEBM-H6G4-E-7.5-Q13N-LE4', partNumber: '5219199', order: 'rounded' })
    expect(emmb.find((c) => c.role === 'adapter')!.type).toBe('NEFM-REG6-K-0.5-R3G8')
  })

  it('pairs LS motors with the L7NH drive of the catalog table and its APCS cables', () => {
    const fe = run('ELGD-BS-KF-60-…10P', 'APM-FE09A', {}, { cableLength: 5 }).selection
    expect(fe.controller!.model).toBe('L7NHA010U')
    expect(fe.cables.map((c) => c.partNumber)).toEqual(['APCS-PF05HS1', 'APCS-EF05DS'])
    // brake motor: the power + brake cable
    expect(run('ELGD-BS-KF-60-…10P', 'APM-FE09A brake').selection.cables[0].partNumber).toMatch(/^APCS-PF\d\dNB1$/)
    // 400 V motor: L7NHB
    expect(run('ELGD-BS-KF-60-…10P', 'APM-FEP09A').selection.controller!.model).toBe('L7NHB010U')
    // FCL: separate brake cable
    expect(run('ELGD-BS-KF-60-…10P', 'APMC-FCL06A brake').selection.cables.map((c) => c.role)).toEqual(['motor', 'encoder', 'brake'])
  })

  it('warns beyond the cable selection table', () => {
    const { selection } = run('ELGD-BS-KF-60-…10P', 'EMMT-AS-60-M-HS', {}, { cableLength: 40 })
    expect(selection.cables.some((c) => c.role === 'motor')).toBe(false)
    expect(selection.checks.find((c) => c.label === '모터 케이블 길이')!.status).toBe('warn')
    // the limit shown under the length input: at most the drive's, within the orderable cable length
    expect(selection.maxCableLength).toBeGreaterThan(0)
    expect(selection.maxCableLength).toBeLessThan(40)
    expect(selection.maxCableLength).toBeLessThanOrEqual(selection.controller!.maxCableLength!)
  })

  it('adds an external braking resistor when the integrated one is too small', () => {
    const { selection } = run('EGC-185-...-BS-40P-KF-GK', 'EMMT-AS-190-M-HS', { payload: 200, velocity: 1, acceleration: 5, mounting: 'vertical' })
    expect(selection.resistor.averagePower).toBeGreaterThan(selection.controller!.internalResistor!.nominalPower!)
    expect(selection.resistor.required).toBe(true)
    expect(selection.controller!.brakingResistors).toContain(selection.resistor.item!.model)
    // a small horizontal move regenerates nothing: no-load torque and friction take the braking
    expect(run('ELGD-BS-KF-60-…10P', 'EMMT-AS-60-M-HS').selection.resistor.required).toBe(false)
  })

  it('shows the motor step regeneration in the drive package (ESBF-BS-100 + HG-JR903B, 260 kg vertical)', () => {
    const motor = motors.find((m) => /^HG-JR903B/.test(m.model))!
    const { drive, selection } = run('ESBF-BS-100-…-40P', motor.id, { stroke: 250, velocity: 0.8, acceleration: 4, payload: 260, mounting: 'vertical', cog: { x: 0, y: 0, z: 100 } }, { dwellTime: 0 })
    expect(drive.regenPower).toBeGreaterThan(0)
    expect(selection.resistor.averagePower).toBeCloseTo(drive.regenPower!, 6)
  })

  it('folds the drive package verdict into the motor and skips other makers', () => {
    const { ev, drive, settings } = run('ELGD-BS-KF-60-…10P', 'EMMT-AS-60-M-HS')
    expect(attachController(ev, drive, settings, data).controller!.controller).not.toBeNull()
    const other = evaluateDrive(ev, { ...motors.find((m) => m.maker === 'Mitsubishi')!, controller: null }, null, settings)
    expect(selectController(ev, other, settings, data)).toBeNull()
  })

  it('takes the drive from the maker combination table (Controller.motors) of the motor drive range', () => {
    const { ev, settings } = run('ELGD-BS-KF-60-…10P', 'EMMT-AS-60-M-HS')
    const base = controllers.find((c) => c.family === 'CMMT-AS')!
    const drive = (model: string, motors: string, nominalCurrent: number) => ({
      ...base, id: model, model, partNumber: model, family: 'S210', voltageClass: '3AC', motors, nominalCurrent,
      peakCurrent: 3 * nominalCurrent, internalResistor: null, brakingResistors: [],
    })
    const siemens = [drive('S210-A', '^1FK2X', 1), drive('S210-B', '^1FK2Y', 1), drive('S210-C', '^1FK2Y', 50)]
    const cable = { ...cables[0], id: 'S1', maker: 'Siemens', controller: 'S210', motors: '^1FK2Y', configurable: null,
      range: [0, 50] as [number, number], type: 'MC-{L}', partNumbers: { '5': 'MC-5' } }
    const motor = { ...motors.find((m) => m.id === 'EMMT-AS-60-M-HS')!, maker: 'Siemens' as const, model: '1FK2Y', controller: 'S210-3AC' }
    const sel = selectController(ev, evaluateDrive(ev, motor, null, settings), settings, {
      ...data, controllers: [...controllers, ...siemens], cables: [...cables, cable],
    })!
    // only the drives paired with 1FK2Y, the smaller one if it carries the current
    expect(['S210-B', 'S210-C']).toContain(sel.controller!.model)
    expect(sel.cables).toEqual([expect.objectContaining({ role: 'motor', partNumber: 'MC-5' })])
  })
})

describe('Siemens drive packages (data)', () => {
  it('pairs 1FK2 with S210 by supply and 1FL6 with V90, with cables', () => {
    const at = (motor: string) => run('ELGD-BS-KF-60-…10P', motor, { velocity: 0.2, acceleration: 2, payload: 2 }).selection
    const k400 = at('1FK2104-4AF0')
    expect(k400.controller).toMatchObject({ family: 'S210', voltageClass: '3AC' })
    expect(k400.cables.some((c) => c.role === 'motor' && c.partNumber)).toBe(true)
    expect(at('1FK2104-4AF0 (230V)').controller).toMatchObject({ family: 'S210', voltageClass: '1AC' })
    const fl6 = at('1FL6024-2AF21-1LG1')
    expect(fl6.controller).toMatchObject({ family: 'V90', voltageClass: '200V' })
    expect(fl6.cables.map((c) => c.role)).toContain('encoder')
    // no motor cable limit in the V90 manual: no cable length check
    expect(fl6.checks.find((c) => c.label === '모터 케이블 길이')).toBeUndefined()
  })

  it('adds the Koch resistor listed for the S210 converter and supply, else checks the V90 limits', () => {
    const heavy = { payload: 200, velocity: 1, acceleration: 5, mounting: 'vertical' as const }
    const at = (motor: string) => run('EGC-185-...-BS-40P-KF-GK', motor, heavy, { dwellTime: 0 }).selection
    for (const [motor, voltage] of [['1FK2208-4AC1', 400], ['1FK2208-4AC1 (230V)', 230]] as const) {
      const s = at(motor)
      expect(s.resistor.required).toBe(true)
      expect(s.resistor.item!.maker).toBe('Michael Koch')
      expect(s.resistor.item!.voltage).toBe(voltage)
      expect(s.controller!.brakingResistors).toContain(s.resistor.item!.id)
      expect(s.checks.map((c) => c.label)).toEqual(expect.arrayContaining(['외부 제동저항 피크 전력', '외부 제동저항 펄스 에너지']))
    }
    const v90 = at('1FL6090-1AC61-2LH1')
    expect(v90.resistor.required).toBe(true)
    expect(v90.resistor.item).toBeNull()
    expect(v90.checks.find((c) => c.label === '외부 제동저항 정격 전력')!.limit).toBe(v90.controller!.externalMaxPower)
    expect(v90.notes.some((n) => n.text.startsWith('저항 {min} Ω'))).toBe(true)
  })
})

describe('Mitsubishi drive packages (data)', () => {
  it('pairs HK with MR-J5 and HG with MR-J4 from the combination tables, with cables', () => {
    const at = (motor: string, cableLength = 5) =>
      run('ELGD-BS-KF-60-…10P', motor, { velocity: 0.2, acceleration: 2, payload: 2 }, { cableLength }).selection
    const hk = at('HK-KT43W (200V)')
    expect(hk.controller).toMatchObject({ model: 'MR-J5-40A', family: 'MR-J5', voltageClass: '200V' })
    // dual cable (power + encoder) up to 10 m; beyond it the junction cable and a user-made extension
    expect(hk.cables).toEqual([expect.objectContaining({ role: 'motor', partNumber: 'MR-AEP2CBL5M-A1-H' })])
    const hkLong = at('HK-KT43WB (200V)', 15).cables
    expect(hkLong.find((c) => c.role === 'motor')).toMatchObject({ partNumber: 'MR-AEPB2J20CBL03M-A1-L', order: 'variable' })
    expect(hkLong.find((c) => c.role === 'encoder')).toMatchObject({ partNumber: 'MR-AENSCBL20M-H', order: 'rounded' })
    expect(at('HK-KT13W (400V)').controller).toMatchObject({ model: 'MR-J5-60A4', voltageClass: '400V' })
    const hg = at('HG-KR43B')
    expect(hg.controller).toMatchObject({ model: 'MR-J4-40A', family: 'MR-J4' })
    expect(hg.cables.map((c) => c.role)).toEqual(['motor', 'encoder', 'brake'])
    // HG-SR: power by connector set and user-made cable
    expect(at('HG-SR52').cables.find((c) => c.role === 'motor')).toMatchObject({ partNumber: 'MR-PWCNS4', type: 'MR-PWCNS4 + power cable 5 m (user-made)' })
    // no peak current or pulse rating in the Mitsubishi manuals: not checked
    expect(hg.checks.find((c) => c.label === '드라이브 최대 전류')!.limit).toBeNull()
    expect(hg.checks.find((c) => c.label === '내장 제동저항 펄스 에너지')).toBeUndefined()
  })

  it('adds an MR-RB regenerative option rated by permissible power only', () => {
    const { selection } = run('EGC-185-...-BS-40P-KF-GK', 'HK-ST502W (200V)', { payload: 200, velocity: 1, acceleration: 5, mounting: 'vertical' })
    expect(selection.resistor.required).toBe(true)
    expect(selection.resistor.item!.family).toBe('MR-RB')
    expect(selection.controller!.brakingResistors).toContain(selection.resistor.item!.model)
    expect(selection.checks.find((c) => c.label === '외부 제동저항 정격 전력')!.limit).toBe(selection.resistor.item!.ratedPower)
    expect(selection.checks.find((c) => c.label === '외부 제동저항 펄스 에너지')).toBeUndefined()
    // the external resistor takes over: the internal one is not checked
    expect(selection.checks.find((c) => c.label === '내장 제동저항 정격 전력')).toBeUndefined()
  })

  it('takes the cooling-fan rating (MR-RB5R, 5K-4) when the plain one is too small', () => {
    const { ev, drive, settings, selection } = run('EGC-185-...-BS-40P-KF-GK', 'HK-ST502W (200V)', { payload: 200, velocity: 1, acceleration: 5, mounting: 'vertical' })
    const p = selection.resistor.averagePower
    const fan = { ...brakingResistors.find((r) => r.model === 'MR-RB5R')!, id: 'FAN', model: 'FAN', ratedPower: 0.8 * p, fanPower: 1.2 * p }
    const amp = { ...selection.controller!, brakingResistors: ['FAN'], externalMaxPower: 2 * p }
    const sel = selectController(ev, drive, settings, { ...data, controllers: [amp], resistors: [fan] })!
    expect(sel.resistor.item!.model).toBe('FAN')
    expect(sel.checks.find((c) => c.label === '외부 제동저항 정격 전력')).toMatchObject({ limit: 1.2 * p, status: 'ok' })
    expect(sel.notes.some((n) => n.text.includes('[Pr. PA02]'))).toBe(true)
  })
})

describe('motorSupplies', () => {
  const m = motors[0]
  const of = (id: string) => motorSupplies(motors.find((x) => x.id === id)!)
  it('reads the voltage, else the drive range', () => {
    expect(motorSupplies({ ...m, voltage: 400, controller: null })).toEqual(['ac400'])
    expect(motorSupplies({ ...m, voltage: 48, controller: null })).toEqual(['dc48'])
    expect(motorSupplies({ ...m, voltage: 24, controller: null })).toEqual(['dc24'])
    expect(motorSupplies({ ...m, voltage: null, controller: 'CMMT-AS-11A' })).toEqual(['ac400'])
    expect(motorSupplies({ ...m, voltage: null, controller: 'CMMT-ST' })).toEqual(['dc48'])
    expect(motorSupplies({ ...m, voltage: null, controller: null })).toEqual([])
    // 200–240 V without drive data: either phase
    expect(motorSupplies({ ...m, voltage: 200, controller: null })).toEqual(['ac230', 'ac230-1p'])
  })
  it('takes 1- or 3-phase 200–240 V from the drives the motor runs on', () => {
    expect(of('EMMT-AS-60-S-LS')).toEqual(['ac230-1p']) // CMMT-AS-3A: 1~ 230 V
    expect(of('APMC-FALR5A')).toEqual(['ac230']) // L7NHA: 3~ only
    expect(of('1FL6022-2AF21-1LG1')).toEqual(['ac230', 'ac230-1p']) // V90 FSA
    expect(of('1FL6052-2AF21-2LG1')).toEqual(['ac230']) // V90 FSD: 3~ only
    expect(of('HK-KT13W (200V)')).toEqual(['ac230', 'ac230-1p']) // MR-J5-10A
    expect(of('HK-ST352W (200V)')).toEqual(['ac230']) // MR-J5-350A
  })
})

describe('1-phase supply', () => {
  const onePhase = { supplies: ['ac230-1p' as const] }
  it('checks the 1-phase torque curve where the chart has one', () => {
    const m = motors.find((x) => x.id === 'HK-KT103W (200V)')!
    expect(m.torqueCurve1P!.at(-1)![1]).toBeLessThan(m.torqueCurve!.at(-1)![1])
    const limit = (s: Partial<typeof defaultSettings>) =>
      run('ELGD-BS-KF-60-…10P', m.id, { velocity: 0.8 }, s).drive.checks.find((c) => c.label === '토크-회전수 선도')!.limit!
    expect(limit(onePhase)).toBeLessThan(limit({ supplies: ['ac230'] }))
  })
  it('picks a drive with 1-phase input and limits MR-J5-100A / -200A to 75 % load above 750 W', () => {
    const { selection } = run('ELGD-BS-KF-60-…10P', 'HK-KT103W (200V)', {}, onePhase)
    expect(selection.controller!.supply).toContain('1~')
    const c = selection.checks.find((x) => x.label === '단상 입력 실효 토크')
    expect(c?.limit).toBeCloseTo(0.75 * motors.find((x) => x.id === 'HK-KT103W (200V)')!.ratedTorque)
    expect(run('ELGD-BS-KF-60-…10P', 'HK-KT103W (200V)').selection.checks.some((x) => x.label === '단상 입력 실효 토크')).toBe(false)
  })
})

describe('stepper torque-speed curve', () => {
  it('fails when the required torque exceeds the 48 V curve at speed', () => {
    const curve = (velocity: number) =>
      run('ELGD-BS-KF-60-…10P', 'EMMT-ST-57-M', { velocity }).drive.checks.find((c) => c.label === '토크-회전수 선도')!
    expect(curve(0.2).status).toBe('ok')
    expect(curve(0.5).status).toBe('fail')
  })
})

describe('motorCurrent', () => {
  it('is linear up to the rated torque, then reaches the data sheet peak current at the peak torque', () => {
    const m = { ...motors[0], ratedTorque: 1, peakTorque: 3, peakCurrent: 6 }
    expect(motorCurrent(m, 1, 0.5)).toBeCloseTo(0.5)
    expect(motorCurrent(m, 1, 1)).toBeCloseTo(1)
    expect(motorCurrent(m, 1, 2)).toBeCloseTo(3.5)
    expect(motorCurrent(m, 1, 3)).toBeCloseTo(6)
    // never below linear, and linear without a peak current
    expect(motorCurrent({ ...m, peakCurrent: 2 }, 1, 3)).toBeCloseTo(3)
    expect(motorCurrent({ ...m, peakCurrent: null }, 1, 3)).toBeCloseTo(3)
  })
})
