import { useMemo, useState } from 'react'
import { evaluateAxis } from '../calc/axisSelection'
import { findKits, orderKits } from '../calc/kitSelection'
import { evaluateDrive, gearboxOptionsFor } from '../calc/motorSelection'
import { defaultPress, defaultSettings, type Mounting, type Requirements, type Settings } from '../calc/types'
import { defaultComboOptions, type ComboOptions } from '../cad/combo'
import { axes, guides, kits, motorFamilies, motors, sensors, shafts } from '../data'
import { axisSeries, type Axis, type Gearbox, type Motor } from '../data/types'
import { useT } from '../i18n'
import { AxisOptionFilters } from './AxisStep'
import { NumberField, RadioGroup } from './common'
import { Select } from './CompareWorkspace'
import { DrawingStep } from './DrawingStep'
import { Footer } from './Footer'
import { mountingLabel } from './format'

const unique = <T,>(list: T[]) => [...new Set(list)]
const byName = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true })
const MOUNTINGS: Mounting[] = ['floor', 'wall', 'vertical']
/** '' = direct drive */
const DIRECT = ''

/** Kits joining the axis to the motor, or to the gearbox output (standard kits first, then SA) */
function kitsFor(axis: Axis, motor: Motor, gearbox: Gearbox | null) {
  const m = findKits(axis, motor, gearbox, kits)
  return [...orderKits(m.kits), ...m.special]
}

/** The motor-side codes the axis's kits take */
const kitCodesFor = (axis: Axis) => new Set(axis.interfaceCode ? kits.filter((k) => k.axisCode === axis.interfaceCode).map((k) => k.motorCode) : [])

/** The drive trains a motor offers on the axis (its kits' motor-side codes): direct, and each gearbox a kit joins */
function trainsFor(codes: Set<string>, motor: Motor): string[] {
  return [
    ...(motor.interfaceCode && codes.has(motor.interfaceCode) ? [DIRECT] : []),
    ...gearboxOptionsFor(motor)
      .filter((g) => g.interfaceCode && codes.has(g.interfaceCode))
      .map((g) => g.id),
  ]
}

/** The first of the list when the value is not in it */
const keep = <T,>(value: T, list: T[]): T => (list.includes(value) ? value : list[0])

/**
 * 퀵 드로잉: the combination drawing from picked products alone, no conditions: 1 axis (series, model, stroke,
 * mounting), 2 motor and gearbox, 3 kit, then step 5's drawing (3D, STEP, DXF, PDF). Only motors and gearboxes a
 * kit joins to the axis are offered. The calc runs on a token motion (payload 0) only to give the drawing its inputs.
 */
export function QuickDrawingWorkspace() {
  const t = useT()
  const [series, setSeries] = useState<string>('ELGT')
  const [axisId, setAxisId] = useState('')
  const [stroke, setStroke] = useState(500)
  const [mounting, setMounting] = useState<Mounting>('floor')
  const [maker, setMaker] = useState('')
  const [family, setFamily] = useState('')
  const [motorId, setMotorId] = useState('')
  const [train, setTrain] = useState(DIRECT)
  const [kitId, setKitId] = useState('')
  const [sides, setSides] = useState<ComboOptions>(defaultComboOptions)
  const [options, setOptions] = useState<Settings>(defaultSettings)

  const seriesList = useMemo(() => unique(axes.map((a) => axisSeries(a) as string)).sort(byName), [])
  const axisList = axes.filter((a) => axisSeries(a) === series).toSorted((a, b) => byName(a.model, b.model))
  const axis = axisList.find((a) => a.id === axisId) ?? axisList[0] ?? null

  // React Compiler memoizes these by their inputs
  // motors with at least one kit to this axis, directly or through a gearbox
  const codes = axis ? kitCodesFor(axis) : new Set<string>()
  const fitting = motors.filter((m) => trainsFor(codes, m).length)
  const makers = unique(fitting.map((m) => m.maker as string))
  const makerNow = keep(maker, makers)
  // the motor step's series order (Festo: EMMT-AS first, so it is the default)
  const fittingFamilies = new Set(fitting.filter((m) => m.maker === makerNow).map((m) => m.family))
  const families = (motorFamilies[makerNow as Motor['maker']] ?? []).filter((f) => fittingFamilies.has(f))
  const familyNow = keep(family, families)
  const motorList = fitting.filter((m) => m.maker === makerNow && m.family === familyNow).toSorted((a, b) => byName(a.model, b.model))
  const motor = motorList.find((m) => m.id === motorId) ?? motorList[0] ?? null

  const trains = motor ? trainsFor(codes, motor) : []
  const trainNow = keep(train, trains)
  const gearbox = (motor && trainNow ? gearboxOptionsFor(motor).find((g) => g.id === trainNow) : null) ?? null
  const kitList = axis && motor ? kitsFor(axis, motor, gearbox) : []
  const kit = kitList.find((k) => k.id === kitId) ?? kitList[0] ?? null

  const req: Requirements = { stroke, velocity: 0.1, acceleration: 1, jerk: 0, payload: 0, cog: { x: 0, y: 0, z: 0 }, mounting, press: defaultPress }
  // the axis step's order options (additional slide, central lubrication, lubrication, mounting, sensors), shown for the picked axis's series and drive
  const settings: Settings = axis ? { ...options, families: [axisSeries(axis)], drives: [axis.drive] } : options
  const axisEval = axis && stroke > 0 ? evaluateAxis(axis, req, settings, shafts, guides, sensors) : null
  const drive = axisEval && motor ? evaluateDrive(axisEval, motor, gearbox, settings) : null

  return (
    <div className="app quick">
      <main className="layout">
        <aside className="inputs">
          <div className="panel inputs-main">
            <section>
              <h2 className="quick-step"><span className="step-no">1</span> {t('직교축')}</h2>
              <Select label={t('시리즈')} value={series} options={seriesList} onChange={setSeries} />
              <Select label={t('모델')} value={axis?.id ?? ''} options={axisList.map((a) => a.id)} text={(id) => axisList.find((a) => a.id === id)?.model ?? id} onChange={setAxisId} />
              <NumberField label={t('스트로크')} unit="mm" value={stroke} min={1} step={1} onChange={setStroke} hint={axisEval ? axisEval.order.model : undefined} />
              <RadioGroup options={MOUNTINGS} value={mounting} onChange={setMounting} label={(v) => t(mountingLabel[v])} ariaLabel={t('설치 방향')} />
            </section>
            <section>
              <h2 className="quick-step"><span className="step-no">2</span> {t('모터 / 감속기')}</h2>
              {motor ? (
                <>
                  <Select label={t('제조사')} value={makerNow} options={makers} onChange={setMaker} />
                  <Select label={t('시리즈')} value={familyNow} options={families} onChange={setFamily} />
                  <Select label={t('모델')} value={motor.id} options={motorList.map((m) => m.id)} text={(id) => motorList.find((m) => m.id === id)?.model ?? id} onChange={setMotorId} />
                  <Select
                    label={t('감속기')}
                    value={trainNow}
                    options={trains}
                    text={(id) => (id === DIRECT ? t('미사용 (직결)') : (gearboxOptionsFor(motor).find((g) => g.id === id)?.model ?? id))}
                    onChange={setTrain}
                  />
                </>
              ) : (
                <p className="muted">{t('이 축에 연결키트로 맞는 모터가 없습니다')}</p>
              )}
            </section>
            <section>
              <h2 className="quick-step"><span className="step-no">3</span> {t('연결키트')}</h2>
              {kit ? (
                <Select
                  label={t('연결키트')}
                  value={kit.id}
                  options={kitList.map((k) => k.id)}
                  text={(id) => {
                    const k = kitList.find((x) => x.id === id)!
                    return `${k.product} · ${t(k.type === 'axial' ? '직렬' : '병렬')}${k.window ? ` · ${t('견시창')}` : ''}${k.special ? ' · SA' : ''}`
                  }}
                  onChange={setKitId}
                />
              ) : (
                <p className="muted">{t('맞는 연결키트가 없습니다')}</p>
              )}
            </section>
          </div>
        </aside>
        <div className="results">
          {axis && (
            <section className="panel step" id="step-axis-options">
              <header className="step-head">
                <h2>{t('축 옵션')}</h2>
              </header>
              <AxisOptionFilters settings={settings} onSettings={setOptions} selected={axisEval} quick />
            </section>
          )}
          <DrawingStep no={4} axis={axisEval} drive={drive} kit={kit} req={req} sides={sides} onSides={setSides} cog={false} support="floor" />
          <Footer />
        </div>
      </main>
    </div>
  )
}
