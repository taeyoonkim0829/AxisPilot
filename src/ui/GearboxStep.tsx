import { useState } from 'react'
import type { DriveEvaluation } from '../calc/motorSelection'
import gearboxImage from '../../images/help_combo_gearbox.webp'
import { HelpTip, Ratio, StatusBadge } from './common'
import { SpeedRatio } from './MotorStep'
import { useT } from '../i18n'

interface Props {
  /** Every compatible gearbox for the selected motor */
  options: DriveEvaluation[]
  selected: DriveEvaluation
  onSelect: (gearboxId: string) => void
}

/** 감속기 선정 inside the motor step, below the motor list (only with 감속기 사용). */
export function GearboxChoice({ options, selected, onSelect }: Props) {
  const t = useT()
  const selectedId = selected.gearbox?.id ?? null
  const [showFailed, setShowFailed] = useState(false)
  // the selected gearbox stays listed even when it fails
  const listed = showFailed ? options : options.filter((d) => d.status !== 'fail' || (d.gearbox?.id ?? null) === selectedId)
  return (
    <div className="detail" id="step-gearbox">
      <header className="step-head">
        <h2>
          <span className="step-no">3</span> {t('감속기 선정')}
          <HelpTip title={t('감속기 선정')}>
            <img className="help-image" src={gearboxImage} alt="" />
            <ul className="help-list">
              <li>{t('기본: 추천 감속기 (통과하는 가장 낮은 감속비)')}</li>
              <li>{t('다른 감속기 클릭: 변경')}</li>
            </ul>
          </HelpTip>
        </h2>
        <label className="toggle small">
          <input type="checkbox" checked={showFailed} onChange={(e) => setShowFailed(e.target.checked)} />
          <span>{t('부적합 포함')}</span>
        </label>
      </header>
      <div className="table-wrap">
        <table className="data-table">
          <thead>
            <tr>
              <th>{t('판정')}</th>
              <th>{t('메이커')}</th>
              <th>{t('모델명')}</th>
              <th className="num">{t('감속비')}</th>
              <th>{t('최대 토크')}</th>
              <th>{t('실효 토크')}</th>
              <th>{t('회전수')}</th>
              <th>{t('관성비')}</th>
            </tr>
          </thead>
          <tbody>
            {listed.map((d) => {
              const id = d.gearbox?.id ?? null
              const inertia = d.checks.find((c) => c.label === '관성비')
              return (
                <tr
                  key={id ?? 'direct'}
                  className={id === selectedId ? 'selected' : ''}
                  onClick={() => id && onSelect(id)}
                  tabIndex={0}
                  onKeyDown={(k) => k.key === 'Enter' && id && onSelect(id)}
                >
                  <td>
                    <StatusBadge status={d.status} />
                  </td>
                  <td>{d.gearbox?.maker ?? '—'}</td>
                  <td className="model">{d.gearbox?.model ?? '—'}</td>
                  <td className="num">{d.gearbox ? `${d.gearbox.ratio}:1` : '—'}</td>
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
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </div>
  )
}
