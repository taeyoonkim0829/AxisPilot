import { MOTOR_MAX_LABEL, type KitEvaluation, type KitMatch, type KitNote, type KitType } from '../calc/kitSelection'
import type { Kit } from '../data/types'
import { useT } from '../i18n'
import type { Settings } from '../calc/types'
import { CheckTable, InfoTable, RadioGroup, Ratio, StatusBadge } from './common'

interface Props {
  /** null until a motor is selected */
  match: KitMatch | null
  /** Standard kits of the match, ordered by `orderKits`, with their checks */
  rows: KitEvaluation[]
  /** SA kits, checked where they carry a standard kit's data */
  special: KitEvaluation[]
  selectedId: string | null
  onSelect: (id: string) => void
  /** step number: 4 after the gearbox, else 3 */
  no: number
  settings: Settings
  onSettings: (settings: Settings) => void
}

const kitTypes = ['all', 'axial', 'parallel'] as const

const typeLabel: Record<KitType, string> = { axial: '직렬', parallel: '병렬' }

export function KitStep({ match, rows, special, selectedId, onSelect, no, settings, onSettings }: Props) {
  const t = useT()
  const selectedEval = rows.find((e) => e.kit.id === selectedId)

  return (
    <section className="panel step" id="step-kit">
      <header className="step-head">
        <h2>
          <span className="step-no">{no}</span> {t('모터-축 연결키트')}
        </h2>
        {match && (
          <span className="muted">
            {t('축 {axis} · {side} {motor}', {
              axis: match.axisCode ?? '—',
              side: t(match.motorSide === 'gearbox' ? '감속기' : '모터'),
              motor: match.motorCode ?? '—',
            })}
          </span>
        )}
      </header>
      <div className="step-filters">
        <RadioGroup
          options={kitTypes}
          value={settings.kitType}
          onChange={(v) => onSettings({ ...settings, kitType: v })}
          label={(v) => t(v === 'all' ? '전체' : typeLabel[v])}
        />
      </div>

      {!match ? (
        <p className="empty">{t('모터를 선택하면 축과 모터(감속기)의 인터페이스 코드에 맞는 키트를 찾습니다.')}</p>
      ) : (
        <>
          <KitTable match={match} rows={rows} selectedId={selectedId} onSelect={onSelect} kitType={settings.kitType} />
          {selectedEval && <KitDetail evaluation={selectedEval} />}
          {special.length > 0 && <SpecialKits rows={special} />}
        </>
      )}
    </section>
  )
}

function KitTable({
  match,
  rows,
  selectedId,
  onSelect,
  kitType,
}: {
  match: KitMatch
  rows: KitEvaluation[]
  selectedId: string | null
  onSelect: (id: string) => void
  kitType: Settings['kitType']
}) {
  const t = useT()
  if (!match.axisCode)
    return <p className="empty">{t('이 축의 인터페이스 코드가 없어 연결키트를 찾을 수 없습니다. 관리자에게 문의하세요.')}</p>
  if (!match.motorCode) {
    return (
      <p className="empty">
        {match.motorSide === 'gearbox'
          ? t('이 감속기의 인터페이스 코드가 없어 연결키트를 찾을 수 없습니다. 관리자에게 문의하세요.')
          : t('이 모터의 인터페이스 코드가 없어 연결키트를 찾을 수 없습니다. 관리자에게 문의하세요.')}
      </p>
    )
  }
  if (rows.length === 0) {
    return (
      <p className="empty">
        {kitType === 'all'
          ? t('축 {axis} · {motor} 조합의 연결키트가 없습니다.', { axis: match.axisCode, motor: match.motorCode })
          : t('축 {axis} · {motor} 조합의 {type} 연결키트가 없습니다. 전체를 선택하면 다른 연결 방식의 키트도 봅니다.', {
              axis: match.axisCode,
              motor: match.motorCode,
              type: t(typeLabel[kitType]),
            })}
      </p>
    )
  }
  return (
    <div className="table-wrap">
      <table className="data-table">
        <thead>
          <tr>
            <th>{t('판정')}</th>
            <th>{t('연결 방식')}</th>
            <th>{t('견시창')}</th>
            <th>{t('모델명')}</th>
            <th>{t('커플링 / 풀리 품번')}</th>
            <th>{t('전달 토크')}</th>
            <th>{t('회전수')}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(({ kit: k, status, checks }) => (
            <tr
              key={k.id}
              className={k.id === selectedId ? 'selected' : ''}
              onClick={() => onSelect(k.id)}
              tabIndex={0}
              onKeyDown={(e) => e.key === 'Enter' && onSelect(k.id)}
            >
              <td>
                <StatusBadge status={status} />
              </td>
              <td>{t(typeLabel[k.type])}</td>
              <td>{k.window ? 'O' : 'X'}</td>
              <td className="model">{k.product}</td>
              <td>{(k.type === 'axial' ? k.coupling : k.pulley) ?? '—'}</td>
              <td>
                <Ratio ratio={checks.find((c) => c.label === '키트 전달 토크')?.ratio ?? null} />
              </td>
              <td>
                <Ratio ratio={checks.find((c) => c.label === '키트 최대 회전수')?.ratio ?? null} warnAt={1} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

/** Kit checks and the points to look at beyond them */
function KitDetail({ evaluation }: { evaluation: KitEvaluation }) {
  const t = useT()
  const { kit, checks, notes } = evaluation
  return (
    <div className="detail">
      <h4>{t('{model} 세부사항', { model: kit.product })}</h4>
      <CheckTable checks={checks} bare advice={MOTOR_MAX_LABEL} />
      <KitSpecs kit={kit} />
      {notes.length > 0 && <KitNotes notes={notes} />}
    </div>
  )
}

export function KitSpecs({ kit }: { kit: Kit }) {
  const fmtOr = (v: number | null | undefined, unit: string) => (v == null ? '—' : `${v} ${unit}`)
  return (
    <InfoTable
      rows={[
        { label: '전달 토크', value: fmtOr(kit.transmissibleTorque, 'Nm') },
        { label: '관성', value: fmtOr(kit.inertia, 'kg·cm²') },
        { label: '최대 회전수', value: fmtOr(kit.maxSpeed, 'rpm') },
        ...(kit.noLoadTorque != null ? [{ label: '무부하 토크', value: `${kit.noLoadTorque} Nm` }] : []),
      ]}
    />
  )
}

export function KitNotes({ notes }: { notes: KitNote[] }) {
  const t = useT()
  return (
    <div className="kit-notes">
      <h4>{t('추가 검토사항')}</h4>
      <ul>
        {notes.map((n) => (
          <li key={n.text}>{t(n.text, n.args)}</li>
        ))}
      </ul>
    </div>
  )
}

/** SA kits: reference only (made to order), checked with the data of the standard kit of the same name or interface
 *  codes where there is one */
function SpecialKits({ rows }: { rows: KitEvaluation[] }) {
  const t = useT()
  return (
    <div className="gearbox-pick">
      <h4>{t('SA 특수품 (참고용 · TEC 문의 필요)')}</h4>
      <div className="table-wrap">
        <table className="data-table">
          <thead>
            <tr>
              <th>{t('판정')}</th>
              <th>{t('모델명')}</th>
              <th>{t('프로젝트')}</th>
              <th>{t('제작 대상 모터')}</th>
              <th>{t('데이터 기준')}</th>
              <th>{t('전달 토크')}</th>
              <th>{t('회전수')}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(({ kit: k, status, checks }) => (
              <tr key={k.id}>
                <td>{k.dataSource ? <StatusBadge status={status} /> : '—'}</td>
                <td className="model">{k.product}</td>
                <td>{k.sa?.projectNo ?? '—'}</td>
                <td>{[k.sa?.motorMaker, k.sa?.motorModel].filter(Boolean).join(' ') || '—'}</td>
                <td className="model">{k.dataSource ?? t('데이터 없음')}</td>
                <td>
                  <Ratio ratio={checks.find((c) => c.label === '키트 전달 토크')?.ratio ?? null} />
                </td>
                <td>
                  <Ratio ratio={checks.find((c) => c.label === '키트 최대 회전수')?.ratio ?? null} warnAt={1} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}
