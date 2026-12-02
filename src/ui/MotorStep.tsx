import { useState } from 'react'
import type { ParallelLayout } from '../calc/axisSelection'
import { motorSupplies, type DriveEvaluation } from '../calc/motorSelection'
import type { Settings, Supply } from '../calc/types'
import { motorFamilies, motors } from '../data'
import type { MotorMaker } from '../data/types'
import { CheckTable, CollapseTitle, InfoTable, RadioGroup, Ratio, SortTh, StatusBadge, ToggleButton } from './common'
import { statusRank, useSort } from './useSort'
import { translateData, useLang, useT } from '../i18n'
import { DrivePackage } from './DrivePackage'
import { GearboxChoice } from './GearboxStep'
import { fmt, supplyLabel } from './format'

interface Props {
  /** One row per motor: direct drive, or with its recommended gearbox when settings.useGearbox */
  results: DriveEvaluation[]
  /** a newer list is being built (the rows shown are the last one) */
  pending?: boolean
  /** The selected motor with the gearbox actually used (the recommendation unless changed below the list) */
  selected: DriveEvaluation | null
  onSelect: (id: string) => void
  settings: Settings
  onSettings: (settings: Settings) => void
  /** Axis arrangement of the selected axis (motor count) */
  layout?: ParallelLayout
  /** every compatible gearbox for the selected motor (감속기 사용) */
  gearboxOptions: DriveEvaluation[]
  onSelectGearbox: (gearboxId: string) => void
}

const makers: MotorMaker[] = ['Festo', 'Siemens', 'Mitsubishi', 'LS']

const supplies: Supply[] = ['ac400', 'ac230', 'ac230-1p', 'dc48', 'dc24']
/** Power supply a maker starts on: the 400 V class for Festo and Siemens, 3-phase 200 V for Mitsubishi and LS */
const makerSupply: Record<MotorMaker, Supply> = { Festo: 'ac400', Siemens: 'ac400', Mitsubishi: 'ac230', LS: 'ac230' }

/** Power supplies each motor family runs on (`motorSupplies`), in the order of the supply buttons */
const familySupplies = new Map(
  Object.values(motorFamilies)
    .flat()
    .map((f) => [f, supplies.filter((s) => motors.some((m) => m.family === f && motorSupplies(m).includes(s)))]),
)
/** The supply to switch to for a family: the current one if it runs on it, else its first */
const supplyFor = (family: string, current: Supply) => {
  const offered = familySupplies.get(family) ?? []
  return offered.includes(current) || !offered.length ? current : offered[0]
}

/** Festo motor names with their length code as its rank, so each size sorts S, M, L, H (EMMT-AS-60-S before -M) */
const lengthOrdered = (model: string) => model.replace(/^(EM[A-Z]+-[A-Z]+-\d+-)([SMLH])(?=-|$)/, (_, head: string, l: string) => head + 'SMLH'.indexOf(l))

const ROW_LIMIT = 60

export function MotorStep({ results, pending = false, selected, onSelect, settings, onSettings, layout, gearboxOptions, onSelectGearbox }: Props) {
  const t = useT()
  const lang = useLang()
  const selectedId = selected?.motor.id ?? null
  const [showFailed, setShowFailed] = useState(false)
  const [detailOpen, setDetailOpen] = useState(true)
  const passing = results.filter((r) => r.status !== 'fail')
  const listed = showFailed ? results : passing
  // the limit keeps the best ranked motors (the recommended one among them); the column sort orders those
  const {
    sorted: rows,
    sort,
    toggle,
  } = useSort(listed.slice(0, ROW_LIMIT), {
    status: (d) => statusRank[d.status],
    model: (d) => lengthOrdered(d.motor.model),
    power: (d) => d.motor.ratedPower,
    gearbox: (d) => d.gearbox?.ratio ?? 1,
    peak: (d) => d.peakTorque / d.motor.peakTorque,
    rms: (d) => d.rmsTorque / d.motor.ratedTorque,
    speed: (d) => d.maxMotorSpeed / d.motor.ratedSpeed,
    inertia: (d) => d.checks.find((c) => c.label === '관성비')?.ratio ?? null,
    kit: (d) => (d.kit ? statusRank[d.kit.status] : 3),
    controller: (d) => d.controller?.controller?.nominalCurrent ?? null,
  }, { key: 'model', dir: 'asc' })
  const th = { sort, onSort: toggle }
  const familyOptions = settings.makers.flatMap((m) => motorFamilies[m])
  const excluded = settings.excludedMotorFamilies
  const family = familyOptions.find((f) => !excluded.includes(f)) ?? familyOptions[0]
  /** one series of the listed ones: the others switched off, the supply following it */
  const onlyFamily = (options: string[], f: string, supply: Supply) => ({
    excludedMotorFamilies: [...excluded.filter((x) => !options.includes(x)), ...options.filter((x) => x !== f)],
    supplies: [supplyFor(f, supply)],
  })
  const onMaker = (maker: MotorMaker) => {
    const v = [maker]
    const options = v.flatMap((m) => motorFamilies[m])
    const f = options.find((x) => !excluded.includes(x)) ?? options[0]
    onSettings({ ...settings, makers: v, ...onlyFamily(options, f, makerSupply[maker]) })
  }

  return (
    <section className="panel step" id="step-motor">
      <header className="step-head">
        <h2>
          <span className="step-no">2</span> {t('모터 선정')}
        </h2>
        <span className="muted">{t('적합 {pass}', { pass: passing.length })}</span>
        {layout?.mode === 'twinMotor' && <span className="muted">{t('모터 2개 (축마다 1개), 부하가 큰 축 기준')}</span>}
        {layout?.mode === 'twinShaft' && <span className="muted">{t('모터 1개가 연결축으로 축 2개 구동')}</span>}
        <label className="toggle small">
          <input type="checkbox" checked={showFailed} onChange={(e) => setShowFailed(e.target.checked)} />
          <span>{t('부적합 포함')}</span>
        </label>
      </header>
      <div className="step-filters">
        <RadioGroup options={makers} value={settings.makers[0] ?? 'Festo'} onChange={onMaker} />
        <RadioGroup
          options={supplies}
          value={settings.supplies[0] ?? 'ac400'}
          onChange={(v) => onSettings({ ...settings, supplies: [v] })}
          label={(v) => supplyLabel[v]}
          disabled={(v) => ((familySupplies.get(family) ?? []).includes(v) ? null : t('이 모터 시리즈에는 이 전원이 없습니다'))}
        />
        <RadioGroup
          options={['direct', 'gearbox'] as const}
          value={settings.useGearbox ? 'gearbox' : 'direct'}
          onChange={(v) => onSettings({ ...settings, useGearbox: v === 'gearbox' })}
          label={(v) => t(v === 'gearbox' ? '감속기 사용' : '감속기 미사용')}
        />
        <ToggleButton
          label={t('브레이크 모터만')}
          checked={settings.requireBrake}
          onChange={(v) => onSettings({ ...settings, requireBrake: v })}
        />
      </div>
      <div className="step-filters">
        <RadioGroup
          options={familyOptions}
          value={family}
          onChange={(f) => onSettings({ ...settings, ...onlyFamily(familyOptions, f, settings.supplies[0] ?? 'ac400') })}
        />
      </div>

      {rows.length === 0 && pending ? (
        <p className="empty" aria-busy="true">
          {t('모터 검토 중…')}
        </p>
      ) : rows.length === 0 ? (
        <p className="empty">
          {settings.useGearbox
            ? t('조건을 만족하는 모터가 없습니다. 감속기 데이터가 있는 모터만 검토합니다. 다른 축이나 감속기 미사용을 선택해 보세요.')
            : t('조건을 만족하는 모터가 없습니다. 감속기 사용을 선택하거나 다른 축을 선택해 보세요.')}
        </p>
      ) : (
        <div className={`table-wrap${pending ? ' pending' : ''}`} aria-busy={pending}>
          <table className="data-table">
            <thead>
              <tr>
                <SortTh id="status" {...th}>
                  {t('판정')}
                </SortTh>
                <SortTh id="model" {...th}>
                  {t('모델명')}
                </SortTh>
                <SortTh id="power" num {...th}>
                  {t('정격 출력')}
                </SortTh>
                {settings.useGearbox && (
                  <SortTh id="gearbox" {...th}>
                    {t('추천 감속기')}
                  </SortTh>
                )}
                <SortTh id="peak" {...th}>
                  {t('최대 토크')}
                </SortTh>
                <SortTh id="rms" {...th}>
                  {t('실효 토크')}
                </SortTh>
                <SortTh id="speed" {...th}>
                  {t('회전수')}
                </SortTh>
                <SortTh id="inertia" {...th}>
                  {t('관성비')}
                </SortTh>
                <SortTh id="kit" {...th}>
                  {t('연결키트')}
                </SortTh>
                <SortTh id="controller" {...th}>
                  {t('드라이브')}
                </SortTh>
              </tr>
            </thead>
            <tbody>
              {rows.map((d) => {
                const inertia = d.checks.find((c) => c.label === '관성비')
                return (
                  <tr
                    key={d.motor.id}
                    className={d.motor.id === selectedId ? 'selected' : ''}
                    onClick={() => onSelect(d.motor.id)}
                    tabIndex={0}
                    onKeyDown={(k) => k.key === 'Enter' && onSelect(d.motor.id)}
                  >
                    <td>
                      <StatusBadge status={d.status} />
                    </td>
                    <td className="model">
                      {d.motor.model}
                      {d.motor.brake && <span className="tag">{t('브레이크')}</span>}
                    </td>
                    <td className="num">{d.motor.ratedPower ? `${fmt(d.motor.ratedPower, 0)} W` : '—'}</td>
                    {settings.useGearbox && (
                      <td className="model">{d.gearbox ? `${d.gearbox.model} (${d.gearbox.ratio}:1)` : '—'}</td>
                    )}
                    <td>
                      <Ratio ratio={d.peakTorque / d.motor.peakTorque} />
                    </td>
                    <td>
                      <Ratio ratio={d.rmsTorque / d.motor.ratedTorque} />
                    </td>
                    <td>
                      <SpeedRatio drive={d} />
                    </td>
                    <td>
                      <Ratio ratio={inertia?.ratio ?? null} />
                    </td>
                    <td>
                      <KitCell drive={d} />
                    </td>
                    <td className="model muted">{d.controller?.controller?.model.replace(/-MP-S\d$/, '') ?? '—'}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
          {listed.length > ROW_LIMIT && <p className="muted small-print">{t('상위 {n}개만 표시합니다.', { n: ROW_LIMIT })}</p>}
        </div>
      )}

      {selected && settings.useGearbox && <GearboxChoice options={gearboxOptions} selected={selected} onSelect={onSelectGearbox} />}

      {selected && (
        <div className="detail">
          <CollapseTitle open={detailOpen} onToggle={() => setDetailOpen(!detailOpen)}>
            {t('{model} 세부사항', {
              model: selected.motor.model + (selected.gearbox ? ` + ${selected.gearbox.model}` : ''),
            })}
          </CollapseTitle>
          {detailOpen && (
            <>
              <CheckTable checks={selected.checks} />
              {selected.controller && (
                <DrivePackage
                  selection={selected.controller}
                  cableLength={settings.cableLength}
                  onCableLength={(cableLength) => onSettings({ ...settings, cableLength })}
                />
              )}
              <InfoTable
                rows={[
                  ...(selected.motor.orderCode
                    ? [{ label: '주문 형식 / 주문번호', value: `${selected.motor.orderCode} / ${selected.motor.partNumber ?? '—'}` }]
                    : []),
                  { label: '시리즈', value: translateData(lang, [selected.motor.series, selected.motor.description].filter(Boolean).join(' · ')) || '—' },
                  { label: '정격 / 최대 토크', value: `${fmt(selected.motor.ratedTorque, 3)} / ${fmt(selected.motor.peakTorque, 3)} Nm` },
                  { label: '로터 관성', value: `${fmt(selected.motor.inertia, 4)} kg·cm²` },
                  ...(selected.motor.amplifier ? [{ label: '드라이브', value: selected.motor.amplifier }] : []),
                ]}
              />
            </>
          )}
        </div>
      )}
    </section>
  )
}

/** The recommended kit's verdict and name, or that no kit fits */
function KitCell({ drive }: { drive: DriveEvaluation }) {
  const t = useT()
  if (!drive.kit) {
    return (
      <span className="kit-cell">
        <StatusBadge status="warn" dot />
        <span className="muted">{t('해당 키트 없음')}</span>
      </span>
    )
  }
  return (
    <span className="kit-cell" title={drive.kit.kit.product}>
      <StatusBadge status={drive.kit.status} dot />
      <span className="muted">{drive.kit.kit.product}</span>
    </span>
  )
}

/**
 * Motor speed as a share of the rated speed. Above rated speed is only a warning
 * (torque drops); above the maximum speed fails.
 */
export function SpeedRatio({ drive }: { drive: DriveEvaluation }) {
  const ratio = drive.maxMotorSpeed / drive.motor.ratedSpeed
  const overMax = drive.checks.some(
    (c) => (c.label === '최대 회전수' || c.label === '감속기 최대 입력 회전수') && c.status === 'fail',
  )
  return <Ratio ratio={ratio} status={overMax ? 'fail' : ratio > 1 ? 'warn' : undefined} warnAt={1} />
}
