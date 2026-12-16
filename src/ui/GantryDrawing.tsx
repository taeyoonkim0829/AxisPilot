import { useEffect, useState, type ReactNode } from 'react'
import { gantryAxes, gantryBase, gantryChain, type GantryInputs } from '../calc/gantry'
import type { Settings } from '../calc/types'
import type { AxisAdapter } from '../data/types'
import type { GantryAxis } from '../calc/gantry'
import type { ComboOptions } from '../cad/combo'
import { driveClashes, yEndClashes, type EndClash } from '../cad/clearance'
import { adapterDrawingFor, bracketDrawingUrl, mountingDrawingFor, type BeamMeta, type Drawing } from '../cad/drawings'
import { beamTooShort, buildGantry, type GantryAxisDrawing, type GantryJointDrawing } from '../cad/gantry'
import { useT } from '../i18n'
import type { NoteTranslator } from './useComboPreview'
import type { GantryAxisResult } from '../selection'
import { jointAccessories, type GantryJoint } from '../calc/gantryKits'
import { adapters } from '../data'
import { comboInputs, comboKey, shaftTooShort } from './comboInputs'
import { ComboPreviewPanel } from './ComboPreviewPanel'
import { StatusBadge } from './common'
import { fmt } from './format'
import { loadText, useComboPreview } from './useComboPreview'

const roleWords: Record<string, string> = { axis: '축', kit: '연결키트', gearbox: '감속기', motor: '모터', shaft: '연결축' }

/**
 * The whole gantry assembled: every axis's combination (its step 5) and the gantry kits joining them (data/adapters,
 * from the axis data sheets' combination tables), 3D preview, STEP and DXF.
 */
export function GantryDrawing({
  no,
  gantry,
  results,
  assemblies,
  support,
  tabs,
}: {
  /** step number (5 after a gearbox step, else 4) */
  no: number
  gantry: GantryInputs
  results: GantryAxisResult[]
  assemblies: Record<GantryAxis, ComboOptions>
  /** the base axis's support (상세 설정 지지 방식): its profile mountings, an ELGD on its standard mounting */
  support: Settings['support']
  /** step 5's tabs (each axis's drawing, the whole gantry's) */
  tabs?: ReactNode
}) {
  const t = useT()
  const order = gantryAxes(gantry.config)
  const inputs = order.map((a) => {
    const r = results.find((x) => x.axis === a)
    const s = r?.sel
    return { a, r, ...(r?.req && s ? comboInputs(s.selectedAxis, s.selectedDrive, s.selectedKitEval?.kit ?? null, r.req, a === gantryBase(gantry.config) ? support : null) : null) }
  })
  const joints = results.flatMap((r) => (r.joint ? [r.joint] : []))
  const jointDrawings: GantryJointDrawing[] = joints.map((j) => ({
    base: j.base,
    carried: j.carried,
    kits: j.kits.map((kit) => ({ kit, drawing: adapterDrawingFor(kit), mountings: mountingDrawingFor(kit) })),
    offset: j.offset,
    flange: j.flange,
    driveSign: j.driveSign,
    secondKit: j.bolted ? 'bolted' : j.mountings ? 'clamped' : undefined,
    beam: j.beam && {
      bracket: j.beam.bracket,
      drawing: adapterDrawingFor(j.beam.bracket) as Drawing<BeamMeta> | null,
      length: j.beam.length,
      at: j.beam.at,
      plate: j.beam.plate && { kit: j.beam.plate, drawing: adapterDrawingFor(j.beam.plate) },
    },
  }))
  const complete = inputs.every((i) => i.selection && i.found)
  // every carrier joins the axis it carries with a gantry kit that has a drawing; without one there is no way to mount
  // the axis as drawn, so no gantry drawing is made (the joint row says why)
  const kitless = gantryChain(gantry.config)
    .slice(1)
    .flatMap((base) => {
      const j = results.find((r) => r.axis === base)?.joint
      const carried = gantryChain(gantry.config)[gantryChain(gantry.config).indexOf(base) - 1]
      const pair = `${base.toUpperCase()}–${carried.toUpperCase()}`
      if (!j?.kit) return [{ pair, drawing: false }]
      return j.kits.every((k) => adapterDrawingFor(k)) && (!j.beam || adapterDrawingFor(j.beam.bracket)) ? [] : [{ pair, drawing: true }]
    })
  const ready = complete && inputs.every((i) => i.found!.missing.length === 0) && kitless.length === 0
  const key = complete
    ? [
        ...inputs.map((i) => {
          const o = assemblies[i.a]
          return `${i.a}:${comboKey(i.selection!, i.req!, i.twin)}|${o.kitSide}|${o.motorConnector}|${o.drive.otherEnd}${o.drive.otherSide}|${JSON.stringify([o.twinDrive, o.twinKitSide, o.twinMotorConnector, o.sensorSide])}`
        }),
        ...jointDrawings.map(
          (j) =>
            `${j.base}${j.carried}:${j.kits.map((k) => k.kit.id).join('+')}@${JSON.stringify(j.offset)}${j.flange ?? ''}${j.driveSign ?? ''}${j.beam ? `|${j.beam.bracket.id}:${j.beam.length}:${j.beam.at}:${j.beam.plate?.kit.id ?? ''}` : ''}`,
        ),
        JSON.stringify(gantry.offsets),
        gantry.zMode,
        gantry.xMounting,
        gantry.yMounting,
      ].join('#')
    : ''
  const state = useComboPreview(key, ready, () =>
    buildGantry(
      gantry,
      inputs.map((i): GantryAxisDrawing => ({ axis: i.a, sel: i.selection!, found: i.found!, req: i.req!, options: assemblies[i.a], twin: i.twin })),
      jointDrawings,
      loadText,
    ),
  )
  const [clearance, setClearance] = useState<{ key: string; clashes: EndClash[] | null; drives?: { drive: string; axis: string }[] } | null>(null)
  useEffect(() => {
    if (!ready || !key) return
    let cancelled = false
    state
      .meshes()
      .then(({ combo, meshes }) => {
        if (!cancelled) setClearance({ key, clashes: combo.y ? yEndClashes(combo.parts, meshes, combo.y) : [], drives: driveClashes(combo.parts, meshes) })
      })
      .catch(() => {
        if (!cancelled) setClearance({ key, clashes: null })
      })
    return () => {
      cancelled = true
    }
  }, [key, ready]) // eslint-disable-line react-hooks/exhaustive-deps -- once per combination
  const current = clearance?.key === key ? clearance.clashes : undefined
  const drives = clearance?.key === key ? (clearance.drives ?? []) : []
  const yStroke = inputs.find((i) => i.a === 'y')?.selection?.stroke
  const name = () => `Gantry_${gantry.config.toUpperCase()}_${inputs.map((i) => i.selection!.axisModel).join('_')}`
  const title = (c: { name: string }, tr: NoteTranslator) => [
    c.name,
    tr('{config} 조합축: 각 축은 시작 위치, Y 슬라이드는 행정 가운데. 조합 키트는 축 데이터시트의 조합표 기준.', { config: gantry.config.toUpperCase() }),
    tr('3D 모델: 제조사 CAD 데이터 (라이선스는 STEP 파일 헤더 참조).'),
  ]
  const missing = inputs.flatMap((i) => (i.found?.missing.length ? [`${i.a.toUpperCase()}: ${i.found.missing.map((m) => t(roleWords[m] ?? m)).join(', ')}`] : []))
  const unkitted = state.shown?.combo.unkitted ?? []
  // parts the drawing leaves out because a spacing is too short (the checks above fail or warn for the same reason)
  const shortened = [
    ...joints.flatMap((j) =>
      j.beam && beamTooShort(j.beam)
        ? [t('{pair}: {base}축 간격이 짧아 빔(L {length} mm, 최소 {min} mm)을 도면에서 뺐습니다. {base}축 간격을 늘리세요.', {
            pair: `${j.base.toUpperCase()}–${j.carried.toUpperCase()}`,
            base: j.base.toUpperCase(),
            length: Math.round(j.beam.length),
            min: j.beam.bracket.beam!.length[0],
          })]
        : [],
    ),
    ...results.flatMap((r) => {
      const axis = r.sel?.selectedAxis
      return axis?.shaft && axis.layout.mode === 'twinShaft' && shaftTooShort(axis)
        ? [t('{axis}축: 축 간격이 짧아 연결축 공칭 길이 LN {length} mm가 최소 {min} mm보다 짧습니다. 도면에서 연결축을 뺐습니다. 축 간격을 {need} mm 이상으로 늘리세요.', {
            axis: r.axis.toUpperCase(),
            length: axis.shaft.length,
            min: axis.shaft.shaft.lengthRange[0],
            need: axis.shaft.shaft.lengthRange[0] + axis.shaft.driveWidth,
          })]
        : []
    }),
  ]

  return (
    <section className="panel step" id="step-drawing">
      <header className="step-head">
        <h2>
          <span className="step-no">{no}</span> {t('도면')}
        </h2>
        {tabs}
        <span className="muted">{t('{config} 조합 · 각 축의 도면과 조합 키트로 조립합니다.', { config: gantry.config.toUpperCase() })}</span>
      </header>
      {!complete ? (
        <p className="empty">{t('모든 축의 축, 모터, 연결키트를 선택하면 조합축 도면을 만듭니다.')}</p>
      ) : (
        <>
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>{t('결합')}</th>
                  <th>{t('판정')}</th>
                  <th>{t('조합 키트')}</th>
                  <th>{t('품번')}</th>
                  <th>{t('수량')}</th>
                  <th>{t('비고')}</th>
                </tr>
              </thead>
              <tbody>
                {joints.map((j) => (
                  <tr key={`${j.base}${j.carried}`}>
                    <td>{t('{carried}축 → {base}축 슬라이드', { carried: j.carried.toUpperCase(), base: j.base.toUpperCase() })}</td>
                    <td>
                      <StatusBadge status={j.status} />
                    </td>
                    <td className="model">{j.kit ? jointModels(j).map((k) => <div key={k.model}>{k.model}</div>) : '—'}</td>
                    <td className="num">{j.kit ? jointModels(j).map((k) => <div key={k.model}>{k.partNumber ?? t('주문 제작')}</div>) : '—'}</td>
                    <td className="num">{j.kit ? jointModels(j).map((k) => <div key={k.model}>{k.n}</div>) : '—'}</td>
                    <td className="muted">
                      {j.status !== 'ok' ? t(j.note, j.noteArgs) : ''}
                      {j.kit?.hand && ' '}
                      {j.kit?.hand && t('브래킷 벽은 {axis}축이 놓인 쪽으로 뻗습니다(ML/MR, 조립 설명서).', { axis: j.carried.toUpperCase() })}
                      {placementNotes(j).map((n) => (
                        <span key={n.text}>
                          {' '}
                          {t(n.text, n.args)}
                        </span>
                      ))}
                      {j.beam && (
                        <span>
                          {' '}
                          {t('{beam}: 주문 제작 크로스 빔, 길이 L {length} mm ({base}축 간격 {spacing} mm − 2 × {end} mm), {kits} 사이에 볼트 고정.', {
                            beam: j.beam.bracket.model,
                            length: fmt(j.beam.length, 1),
                            base: j.base.toUpperCase(),
                            spacing: fmt(j.beam.length + 2 * j.beam.bracket.beam!.end, 1),
                            end: fmt(j.beam.bracket.beam!.end, 1),
                            kits: j.kits.map((k) => k.model).join(' / '),
                          })}
                          {bracketDrawingUrl(j.beam.bracket.drawing) && (
                            <>
                              {' '}
                              <a href={bracketDrawingUrl(j.beam.bracket.drawing)!} target="_blank" rel="noreferrer">
                                {t('제작 도면 (PDF)')}
                              </a>
                            </>
                          )}
                        </span>
                      )}
                      {[...new Set(j.kits.filter((k) => k.custom && !j.beam).map((k) => k.drawing))].map(
                        (d) =>
                          bracketDrawingUrl(d) && (
                            <span key={d}>
                              {' '}
                              {t(j.kit?.joint === 'plate' ? '주문 제작 어댑터 플레이트입니다.' : '주문 제작 앵글 브래킷입니다(MR은 ML의 대칭).')}{' '}
                              <a href={bracketDrawingUrl(d)!} target="_blank" rel="noreferrer">
                                {t('제작 도면 (PDF)')}
                              </a>
                            </span>
                          ),
                      )}
                      {jointAccessories(j, adapters).map((x) => (
                        <span key={x.partNumber}>
                          {' '}
                          {x.n
                            ? t('함께 주문: {model} ({partNumber}) × {n}', { model: x.model, partNumber: x.partNumber, n: x.n })
                            : t('함께 주문: {model} ({partNumber})', { model: x.model, partNumber: x.partNumber })}
                        </span>
                      ))}
                      {j.kits.some((k) => !adapterDrawingFor(k)) ? ` ${t('도면 없음')}` : ''}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {unkitted.length > 0 && (
            <p className="muted small-print">
              <span className="warn-text">{t('키트 없이 배치한 결합: {pairs}', { pairs: unkitted.join(', ') })}</span>
            </p>
          )}
          {shortened.map((w) => (
            <p key={w} className="warn-text small-print">
              {w}
            </p>
          ))}
          {kitless.length > 0 && (
            <p className="warn-text">
              {t('조합 키트가 없는 결합이 있어 조합축 도면을 만들지 않습니다: {pairs}. 축 크기나 계열을 바꿔 키트가 있는 조합을 고르거나 브래킷을 따로 설계하세요.', {
                pairs: kitless.map((k) => (k.drawing ? `${k.pair} (${t('키트 도면 없음')})` : k.pair)).join(', '),
              })}
            </p>
          )}
          {ready && drives.length > 0 && (
            <p className="warn-text">
              {t('도면 위치에서 구동부가 다른 축과 간섭합니다: {pairs}. 모터 위치나 조립 방향을 바꾸세요.', { pairs: drives.map((c) => `${c.drive} ↔ ${c.axis}`).join(', ') })}
            </p>
          )}
          {ready && current === undefined && <p className="muted small-print">{t('Y축 행정 끝 위치의 간섭을 검사하는 중…')}</p>}
          {ready && current === null && <p className="muted small-print">{t('Y축 행정 끝 위치의 간섭을 검사하지 못했습니다.')}</p>}
          {ready && current && current.length === 0 && yStroke != null && (
            <p className="muted small-print">{t('Y축이 행정 양 끝(가운데 ±{half} mm)에 가도 X축 · Y 구동부와 간섭하지 않습니다.', { half: fmt(yStroke / 2, 0) })}</p>
          )}
          {ready &&
            current &&
            current.length > 0 &&
            [-1, 1].map((end) => {
              const at = current.filter((c) => c.end === end)
              return (
                at.length > 0 && (
                  <p key={end} className="warn-text">
                    {t('Y축 슬라이드가 행정 {end} 끝(가운데에서 {dir}{half} mm)에 가면 간섭합니다: {pairs}. X축 간격, Y 스트로크, 장착 위치나 Z 스트로크를 조정하세요.', {
                      end: end < 0 ? t('시작') : t('반대'),
                      dir: end < 0 ? '−' : '+',
                      half: fmt((yStroke ?? 0) / 2, 0),
                      pairs: at.map((c) => `${c.moving} ↔ ${c.fixed}`).join(', '),
                    })}
                  </p>
                )
              )
            })}
          {missing.length > 0 && (
            <p className="muted small-print">{t('도면이 없는 부품이 있어 조합할 수 없습니다: {parts}. 관리자에게 문의하세요.',{ parts: missing.join(' · ') })}</p>
          )}
          {kitless.length === 0 && <ComboPreviewPanel state={state} ready={ready} onStep={() => state.exportStep(name)} onDxf={() => state.exportDxf(name, title)} onPdf={() => state.exportPdf(name, title)} />}
        </>
      )}
    </section>
  )
}

/** The joint's parts by model: the kits (a mirrored pair under two X axes is two rows), a beam and its plate */
function jointModels(j: GantryJoint) {
  return [
    ...kitModels(j.kits),
    ...(j.beam ? [{ model: `${j.beam.bracket.model} (L ${fmt(j.beam.length, 0)} mm)`, partNumber: null, n: 1 }] : []),
    ...(j.beam?.plate ? kitModels([j.beam.plate]) : []),
  ]
}

/** The joint's kits by model (a mirrored pair under two X axes is two rows) */
function kitModels(kits: AxisAdapter[]) {
  // custom brackets (made to order) have no part number
  const out: { model: string; partNumber: string | null; n: number }[] = []
  for (const k of kits) {
    const row = out.find((r) => r.model === k.model)
    if (row) row.n++
    else out.push({ model: k.model, partNumber: k.partNumber, n: 1 })
  }
  return out
}

/** Where the kit holds the carried axis (Korean source text with arguments) */
function placementNotes(j: GantryJoint): { text: string; args: Record<string, string> }[] {
  if (!j.aligned) return []
  const args: Record<string, string> = { axis: j.carried.toUpperCase(), base: j.base.toUpperCase() }
  if (j.beam)
    return [
      j.beam.plate
        ? { text: '{axis}축은 빔 앞면 패드의 {plate}에 구동부를 위로 매답니다(패드 중심: 빔 가운데에서 {at} mm, 장착 위치).', args: { ...args, plate: j.beam.plate.model, at: fmt(j.beam.at, 1) } }
        : {
            text: '{axis}축은 키트처럼 핀과 볼트로 빔 앞면에 고정합니다(프로파일 아랫면의 핀 구멍과 나사 구멍, 볼트 머리는 빔 안쪽). {axis}축 중심: 빔 가운데에서 {at} mm(장착 위치).',
            args: { ...args, at: fmt(j.beam.at, 1) },
          },
      { text: '{base}축 간격은 입력값 그대로 씁니다(빔 길이로 맞춤).', args },
    ]
  const custom = j.kit?.custom
  const nut = j.kit?.accessories.find((x) => /^(NST|ABAN)/.test(x.model))?.model ?? ''
  const out = [
    custom
      ? j.kit!.joint === 'plate'
        ? { text: '{axis}축은 플레이트 앞면에 프로파일 아랫면 홈의 슬롯 너트({nut})로 클램프하고(받침턱으로 직각 맞춤), 위쪽 끝 헤드를 플레이트 위에 둡니다.', args: { ...args, nut } }
        : { text: '{axis}축은 옆면을 브래킷 받침턱에 얹고 프로파일 아랫면 홈의 슬롯 너트({nut})로 브래킷 벽에 클램프합니다. 가까운 끝 헤드는 벽 뒤에 둡니다.', args: { ...args, nut } }
      : j.pinned
        ? { text: '{axis}축은 키트의 핀과 볼트가 프로파일 아랫면의 핀 구멍과 나사 구멍에 들어가도록 모터 쪽 끝을 키트에 고정합니다(조립 설명서).', args }
        : { text: '{axis}축은 키트의 원통 핀 위에 얹고 끝을 콘솔 끝에서 77.5 mm(간격 A)에 맞춥니다(조립 설명서).', args },
    j.span || j.kit?.joint === 'plate'
      ? { text: '장착 위치의 {axis} 이동 방향 값은 쓰지 않습니다.', args }
      : { text: '장착 위치의 {axis} 이동 방향 값은 놓이는 쪽(+/−)만 정합니다.', args },
  ]
  if (j.mountings)
    out.push({
      text: '두 번째 {base}축 키트에서는 {axis}축 프로파일을 {model} {n}개(고정대 2개들이, 고정대 {jaws}개)로 클램프합니다(키트 벽의 M5 구멍, 프로파일 홈 어디서나). {base}축 간격을 나사 구멍 간격(100 mm)에 맞출 필요가 없어, 키트 벽의 볼트 구멍과 프로파일의 나사 구멍은 맞지 않습니다. 이 키트의 프로파일 쪽 볼트와 핀은 쓰지 않습니다.',
      args: { ...args, model: j.mountings.model, n: String(j.mountings.quantity), jaws: String(j.mountings.quantity * 2) },
    })
  else if (j.bolted)
    out.push({
      text: '두 번째 {base}축 키트도 볼트를 {axis}축 프로파일 아랫면의 나사 구멍에 체결합니다({base}축 간격이 나사 구멍 위치에 맞음). 프로파일 마운팅(EAHF)은 필요 없고, 이 키트의 프로파일 쪽 핀은 핀 구멍이 없어 쓰지 않습니다(도면에서도 뺌).',
      args,
    })
  else if (j.span && custom)
    out.push({
      text: '두 번째 {base}축 브래킷에서도 같은 슬롯 너트로 {axis}축 프로파일을 어디서나 클램프합니다. {base}축 간격은 {axis}축 끝 헤드가 두 번째 브래킷 벽 뒤로 나가는 범위에서 자유롭게 정할 수 있습니다.',
      args,
    })
  else if (j.span && !j.pinned)
    out.push({
      text: '두 번째 {base}축 키트에서도 {axis}축 프로파일을 프로파일 마운팅(EAHF)으로 클램프하므로, {base}축 간격은 {axis}축이 그 마운팅을 모두 덮는 범위에서 자유롭게 정할 수 있습니다.',
      args,
    })
  return out
}
