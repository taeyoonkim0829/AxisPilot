import { useEffect, useState, type ReactNode } from 'react'
import {
  accelerationForJerkTime,
  accelerationForTime,
  accelTimeFor,
  JERK_TIME,
  jerkOf,
  minAccelTime,
  sCurveShare,
  type JerkLevel,
} from '../calc/motionProfile'
import {
  MAX_GUIDES,
  guidePositions,
  defaultParallel,
  defaultPress,
  defaultSettings,
  type ExternalForceDirection,
  type Mounting,
  type ParallelConfig,
  type ParallelMode,
  type PressConditions,
  type Requirements,
  type Settings,
} from '../calc/types'
import { useT } from '../i18n'
import cogImage from '../../images/center_of_gravity.png'
import eagfImage from '../../images/help_guide_eagf.webp'
import lmImage from '../../images/help_guide_lm.svg'
import spanImage from '../../images/help_support_span.svg'
import cantileverImage from '../../images/help_cantilever.svg'
import dwellImage from '../../images/help_dwell.svg'
import forcePointImage from '../../images/help_force_point.svg'
import guidesImage from '../../images/parallel_guides.webp'
import singleImage from '../../images/parallel_single.webp'
import twinMotorImage from '../../images/parallel_twinMotor.webp'
import twinShaftImage from '../../images/parallel_twinShaft.webp'
import { useAdmin } from './admin'
import { ConfigCards, CountField, HelpTip, NumberField, RadioGroup } from './common'
import { externalForceDirectionLabel, fmt, jerkLevelLabel, kgf, mountingLabel, parallelModeLabel, pressDirectionLabel } from './format'

const parallelModeHint: Record<ParallelMode, string> = {
  single: '축 1개로 부하를 지지하고 구동',
  twinMotor: '평행한 축 2개를 모터 2개로 동기 제어',
  twinShaft: '평행한 축 2개를 모터 1개가 연결축으로 구동',
  guides: '축 1개가 구동하고 가이드가 부하를 함께 지지',
}
/** EGC-80 belt axes with a Festo motor, rendered in the step 5 3D view */
const parallelModeImage: Record<ParallelMode, string> = {
  single: singleImage,
  twinMotor: twinMotorImage,
  twinShaft: twinShaftImage,
  guides: guidesImage,
}

type Application = 'general' | 'press'
const applicationLabel: Record<Application, string> = { general: '일반', press: '프레싱' }
const applicationHint: Record<Application, string> = {
  general: '스트로크를 왕복 이송',
  press: '접근 후 압착 구간을 압착력으로 가압하고 유지한 뒤 복귀',
}
const festoApplications = 'https://www.festo.com/eac/ko_kr/ElectricMotionSizing/img/entrypages/systems/linear_drive_train/applications'
/** Festo's own clips, streamed from their site: festo.com refuses scripted downloads, so they are not bundled */
const applicationVideo: Record<Application, string> = {
  general: `${festoApplications}/user_specific_application.mp4`,
  press: `${festoApplications}/pressing_application.mp4`,
}

type AxisPlace = 'middle' | 'edge'
const axisPlaceLabel: Record<AxisPlace, string> = { middle: '가운데', edge: '가장자리' }

type AccelMode = 'acceleration' | 'time'
const accelModeLabel: Record<AccelMode, string> = { acceleration: '가속도', time: '가속 시간' }

interface Props {
  req: Requirements
  settings: Settings
  onReq: (req: Requirements) => void
  onSettings: (settings: Settings) => void
  /** family of the selected axis: an ELGT has no guide axis */
  axisFamily?: string
}

export function InputPanel({ req, settings, onReq, onSettings, axisFamily }: Props) {
  const t = useT()
  const set = <K extends keyof Requirements>(key: K, value: Requirements[K]) => onReq({ ...req, [key]: value })
  const setCog = (axis: 'x' | 'y' | 'z', value: number) => onReq({ ...req, cog: { ...req.cog, [axis]: value } })
  // in the panel and in its help, beside the picture of the directions
  const cogFields = (
    <div className="grid-3">
      <NumberField label="X" value={req.cog.x} min={-1e6} onChange={(v) => setCog('x', v)} />
      <NumberField label="Y" value={req.cog.y} min={-1e6} onChange={(v) => setCog('y', v)} />
      <NumberField label="Z" value={req.cog.z} min={-1e6} onChange={(v) => setCog('z', v)} />
    </div>
  )
  const setS = <K extends keyof Settings>(key: K, value: Settings[K]) => onSettings({ ...settings, [key]: value })
  const press = req.press ?? defaultPress
  const setPress = <K extends keyof PressConditions>(key: K, value: PressConditions[K]) =>
    onReq({ ...req, press: { ...press, [key]: value } })
  const application: Application = press.enabled ? 'press' : 'general'
  const parallel = req.parallel ?? defaultParallel

  // Acceleration can be entered directly or as the time to reach the velocity; the calculation always uses
  // req.acceleration, so in time mode it is re-derived whenever velocity, time or jerk changes.
  const [accelMode, setAccelMode] = useState<AccelMode>('acceleration')
  // the jerk of the motion: by its level (acceleration / ramp time) or the entered one
  const level = settings.jerkLevel
  const jerk = jerkOf(req.acceleration, req.jerk, level)
  const [accelTime, setAccelTime] = useState(() => round(accelTimeFor(req.velocity, req.acceleration, jerk)))
  const setMotion = (patch: Partial<Pick<Requirements, 'velocity' | 'jerk'>>, time = accelTime) => {
    const next = { ...req, ...patch }
    if (accelMode === 'time')
      next.acceleration =
        level === 'custom' ? accelerationForTime(next.velocity, time, next.jerk) : accelerationForJerkTime(next.velocity, time, JERK_TIME[level])
    onReq(next)
  }
  // a new jerk level changes the acceleration that reaches the entered time
  useEffect(() => {
    if (accelMode === 'time') setMotion({})
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [level])
  const changeAccelMode = (mode: AccelMode) => {
    if (mode === 'time') setAccelTime(round(accelTimeFor(req.velocity, req.acceleration, jerk)))
    else onReq({ ...req, acceleration: round(req.acceleration) })
    setAccelMode(mode)
  }
  const minTime = level === 'custom' ? minAccelTime(req.velocity, req.jerk) : 0

  // Pressing on the floor or a wall: the EAGF (축 구성 가이드 축, Festo) carries the payload by default; vertical: none.
  const pressGuide = (mounting: Mounting): ParallelConfig =>
    mounting === 'vertical' ? { ...parallel, mode: 'single' } : { ...parallel, mode: 'guides', guideAxis: true }

  const setMounting = (mounting: Mounting) => {
    onReq({ ...req, mounting, ...(press.enabled ? { parallel: pressGuide(mounting) } : {}) })
    // A vertical axis must not drop the load on power loss.
    onSettings({ ...settings, requireBrake: mounting === 'vertical' })
  }

  // Pressing defaults to ball screw axes and ESBF (with the EAGF unless vertical); 일반 restores every axis and
  // takes the EAGF off.
  const setApplication = (pressing: boolean) => {
    const eagf = parallel.mode === 'guides' && parallel.guideAxis
    onReq({
      ...req,
      press: { ...press, enabled: pressing },
      parallel: pressing ? pressGuide(req.mounting) : eagf ? { ...parallel, mode: 'single' } : parallel,
    })
    onSettings(
      pressing
        ? { ...settings, drives: ['spindle'], families: ['ESBF'] }
        : { ...settings, drives: defaultSettings.drives, families: defaultSettings.families },
    )
  }

  return (
    <aside className="inputs">
      <div className="panel inputs-main">
        <section>
          <h2>{t('사용 조건')}</h2>
          <div className="field">
            <span className="field-label">{t('축 설치 방향')}</span>
            <RadioGroup
              className=""
              options={Object.keys(mountingLabel) as Mounting[]}
              value={req.mounting}
              onChange={setMounting}
              label={(m) => t(mountingLabel[m])}
            />
          </div>
          <div className="grid-2">
            <NumberField label={t('스트로크')} unit="mm" value={req.stroke} min={1} onChange={(v) => set('stroke', v)} />
            <NumberField label={t('하중')} unit="kg" value={req.payload} onChange={(v) => set('payload', v)} />
          </div>
          <div className="field">
            <span className="field-label">{t('가속 입력')}</span>
            <RadioGroup
              className=""
              options={Object.keys(accelModeLabel) as AccelMode[]}
              value={accelMode}
              onChange={changeAccelMode}
              label={(m) => t(accelModeLabel[m])}
            />
          </div>
          <div className="grid-2">
            <NumberField
              label={t('속도')}
              unit="m/s"
              value={req.velocity}
              min={0.001}
              onChange={(v) => setMotion({ velocity: v })}
            />
            {accelMode === 'acceleration' ? (
              <NumberField
                label={t('가속도')}
                unit="m/s²"
                value={req.acceleration}
                min={0.001}
                onChange={(v) => set('acceleration', v)}
                hint={t('가속 시간 {time} s', { time: fmt(accelTimeFor(req.velocity, req.acceleration, jerk), 3) })}
              />
            ) : (
              <NumberField
                label={t('가속 시간')}
                unit="s"
                value={accelTime}
                min={0.001}
                onChange={(time) => {
                  setAccelTime(time)
                  setMotion({}, time)
                }}
                hint={
                  accelTime < minTime
                    ? t('저크 제한으로 최소 {time} s', { time: fmt(minTime, 3) })
                    : t('가속도 {accel} m/s²', { accel: fmt(req.acceleration, 2) })
                }
              />
            )}
            <NumberField
              label={t('휴지 시간')}
              unit="s"
              value={settings.dwellTime}
              onChange={(v) => setS('dwellTime', v)}
              help={
                <>
                  <img className="help-image" src={dwellImage} alt="" />
                  {t('전진 후 · 복귀 후 각각')}
                </>
              }
            />
          </div>
        </section>

        <section>
          {/* Three fields in a row are too narrow for a unit inside each: the unit sits in the heading */}
          <h2>
            {t('부하 무게 중심')} <span className="heading-unit">(mm)</span>
            <HelpTip title={t('무게 중심 입력 가이드')}>
              <img className="help-image" src={cogImage} alt={t('축 형태별 X, Y, Z 좌표 방향')} />
              {t('슬라이드 중심 기준 거리')}
              <br />
              {t('X = 이동 방향')}
              <br />
              {t('Y = 슬라이드 면의 측면 방향')}
              <br />
              {t('Z = 슬라이드 면에서 위쪽')}
              {parallel.mode !== 'single' && (
                <>
                  <br />
                  {t('Y: 축 구성 중심 기준, +Y = 두 번째 축/가이드 쪽')}
                </>
              )}
              {cogFields}
            </HelpTip>
          </h2>
          {cogFields}
        </section>
      </div>

      <section className="panel application">
        <h2>
          {t('어플리케이션 선택')}
          <HelpTip title={t('어플리케이션 선택')}>
            <ConfigCards
              title={t('어플리케이션 선택')}
              options={Object.keys(applicationLabel) as Application[]}
              value={application}
              onPick={(a) => setApplication(a === 'press')}
              label={(a) => t(applicationLabel[a])}
              hint={(a) => t(applicationHint[a])}
              media={(a) => (
                <video
                  src={applicationVideo[a]}
                  autoPlay={!window.matchMedia('(prefers-reduced-motion: reduce)').matches}
                  muted
                  loop
                  playsInline
                  // the card still reads without the clip
                  onError={(e) => (e.currentTarget.hidden = true)}
                />
              )}
            />
          </HelpTip>
        </h2>
        <RadioGroup
          className=""
          options={Object.keys(applicationLabel) as Application[]}
          value={application}
          onChange={(a) => setApplication(a === 'press')}
          label={(a) => t(applicationLabel[a])}
        />
        {press.enabled && req.mounting === 'vertical' && (
          <div className="field">
            <span className="field-label">{t('압착 방향')}</span>
            <RadioGroup
              options={['down', 'up'] as const}
              value={press.direction}
              onChange={(v) => setPress('direction', v)}
              label={(v) => t(pressDirectionLabel[v])}
            />
          </div>
        )}
        {press.enabled && (
          <div className="grid-2">
            <NumberField
              label={t('압착력')}
              unit="N"
              value={press.force}
              onChange={(v) => setPress('force', v)}
              hint={kgf(press.force)}
            />
            <NumberField
              label={t('압착 구간')}
              unit="mm"
              value={press.distance}
              min={0.001}
              onChange={(v) => setPress('distance', v)}
            />
            <NumberField
              label={t('압착 속도')}
              unit="m/s"
              value={press.speed}
              min={0.0001}
              onChange={(v) => setPress('speed', v)}
            />
            <NumberField label={t('가압 유지 시간')} unit="s" value={press.holdTime} onChange={(v) => setPress('holdTime', v)} />
          </div>
        )}
      </section>

      <ParallelSection
        parallel={parallel}
        onParallel={(p) => onReq({ ...req, parallel: p })}
        noGuideAxis={axisFamily === 'ELGT'}
        cylinder={axisFamily === 'ESBF'}
      />

      <DetailSettings
        settings={settings}
        onSettings={onSettings}
        jerkHint={t('S-커브 {pct}%', { pct: fmt(sCurveShare(req.velocity, req.acceleration, jerk) * 100, 0) })}
        customJerk={
          <NumberField
            label={t('저크')}
            unit="m/s³"
            value={req.jerk}
            onChange={(v) => setMotion({ jerk: v })}
            hint={t('S-커브 {pct}%', { pct: fmt(sCurveShare(req.velocity, req.acceleration, jerk) * 100, 0) })}
          />
        }
      />
    </aside>
  )
}

/** 축 구성: single axis, two axes or LM guides, with spacing and the mode's own inputs. */
export function ParallelSection({
  parallel,
  onParallel,
  title = '축 구성',
  spacingNote,
  noGuideAxis,
  cylinder,
  gantry,
}: {
  /** the gantry screen: both 2축 동기 arrangements listed without admin mode */
  gantry?: boolean
  parallel: ParallelConfig
  onParallel: (p: ParallelConfig) => void
  title?: string
  /** shown under the spacing (translated), e.g. the gantry's spacing adjusted to its kits */
  spacingNote?: string
  /** the selected axis has no Festo guide axis (ELGT) */
  noGuideAxis?: boolean
  /** the selected axis is an electric cylinder (ESBF): its Festo guide is one EAGF on the front flange, and between
   *  LM guides it only pushes */
  cylinder?: boolean
}) {
  const t = useT()
  const setParallel = <K extends keyof ParallelConfig>(key: K, value: ParallelConfig[K]) => onParallel({ ...parallel, [key]: value })
  const guides = parallel.mode === 'guides'
  // the EAGF: one unit on the cylinder, no count, spacing or mass to enter
  const eagf = guides && parallel.guideAxis && cylinder
  // 2축 동기 only in admin mode (a shared link with one keeps it listed); the gantry offers both to everyone
  const admin = useAdmin()
  const modes = (Object.keys(parallelModeLabel) as ParallelMode[]).filter(
    (m) => admin || gantry || m === 'single' || m === 'guides' || m === parallel.mode,
  )
  return (
    <section className="panel application">
      <h2>
        {t(title)}
        <HelpTip title={t(title)}>
          <ConfigCards
            title={t(title)}
            options={modes}
            value={parallel.mode}
            onPick={(m) => setParallel('mode', m)}
            label={(m) => t(parallelModeLabel[m])}
            hint={(m) => t(parallelModeHint[m])}
            media={(m) => <img src={parallelModeImage[m]} alt="" />}
          />
        </HelpTip>
      </h2>
      <RadioGroup
        className="segmented-grid"
        options={modes}
        value={parallel.mode}
        onChange={(m) => setParallel('mode', m)}
        label={(m) => t(parallelModeLabel[m])}
      />
      {guides && !eagf && (
        <CountField
          label={t('가이드 수')}
          value={guidePositions(parallel).guides}
          min={1}
          max={MAX_GUIDES}
          onChange={(n) => setParallel('guideCount', n)}
        />
      )}
      {parallel.mode === 'guides' && (
        <div className="field">
          <span className="field-label">
            {t('가이드 종류')}
            {cylinder && (
              <HelpTip title={t('가이드 종류')}>
                <ConfigCards
                  title={t('가이드 종류')}
                  options={['axis', 'lm'] as const}
                  value={parallel.guideAxis ? 'axis' : 'lm'}
                  onPick={(v) => setParallel('guideAxis', v === 'axis')}
                  label={(v) => (v === 'axis' ? 'Festo' : '3rd Party')}
                  hint={(v) => t(v === 'axis' ? 'ESBF: 앞 플랜지의 EAGF 1개가 부하를 받음' : 'ESBF: LM 가이드가 부하를 받고 ESBF는 이송력만 제공 (플로팅 조인트로 연결)')}
                  media={(v) => <img src={v === 'axis' ? eagfImage : lmImage} alt="" />}
                />
              </HelpTip>
            )}
          </span>
          <RadioGroup
            options={['axis', 'lm'] as const}
            value={parallel.guideAxis ? 'axis' : 'lm'}
            onChange={(v) => setParallel('guideAxis', v === 'axis')}
            label={(v) => (v === 'axis' ? 'Festo' : '3rd Party')}
          />
          {parallel.guideAxis && noGuideAxis && <p className="field-hint">{t('호환 가이드 축 없음')}</p>}
        </div>
      )}
      {guides && !eagf && guidePositions(parallel).guides >= 2 && (
        <div className="field">
          <span className="field-label">{t('축 위치')}</span>
          <RadioGroup
            options={['edge', 'middle'] as const}
            value={parallel.guideAxisEdge ? 'edge' : 'middle'}
            onChange={(v) => setParallel('guideAxisEdge', v === 'edge')}
            label={(v) => t(axisPlaceLabel[v])}
          />
        </div>
      )}
      {parallel.mode !== 'single' && !eagf && (
        <div className="grid-2">
          <NumberField
            label={t(parallel.mode === 'guides' ? '축–가이드 간격' : '축 간격')}
            unit="mm"
            value={parallel.spacing}
            min={1}
            onChange={(v) => setParallel('spacing', v)}
          />
          {parallel.mode === 'guides' && (
            <NumberField
              label={t(parallel.guideAxis ? '가이드 1개 추가 질량' : '가이드 1개 이동 질량')}
              unit="kg"
              value={parallel.guideMass}
              onChange={(v) => setParallel('guideMass', v)}
              help={
                <>
                  <img className="help-image" src={parallel.guideAxis ? guidesImage : lmImage} alt="" />
                  {t(parallel.guideAxis ? '브래킷 등, 가이드 축 슬라이드 질량은 자동 포함' : '블록 + 브래킷')}
                </>
              }
            />
          )}
          {parallel.mode === 'twinShaft' && (
            <NumberField
              label={t('연결축 관성')}
              unit="kg·cm²"
              value={parallel.shaftInertia}
              onChange={(v) => setParallel('shaftInertia', v)}
              help={
                <>
                  <img className="help-image" src={twinShaftImage} alt="" />
                  {t('KSK가 없는 축에만 사용 (KSK는 자동 계산)')}
                </>
              }
            />
          )}
        </div>
      )}
      {parallel.mode !== 'single' && spacingNote && <p className="field-hint application-hint">{spacingNote}</p>}
    </section>
  )
}

const supportModes = ['floor', 'ends', 'cantilever'] as const
const supportLabel: Record<Settings['support'], string> = { floor: '바닥 지지', ends: '양단 지지', cantilever: '외팔보' }

const externalForceDirections = ['opposing', 'forward', 'back'] as const satisfies ExternalForceDirection[]
const jerkLevels = ['soft', 'medium', 'hard', 'custom'] as const satisfies JerkLevel[]

/** The collapsible 상세 설정 box: jerk, operating hours, process force, support. */
export function DetailSettings({
  settings,
  onSettings,
  jerkHint,
  customJerk,
}: {
  settings: Settings
  onSettings: (settings: Settings) => void
  /** shown under the jerk levels (the single axis's S-curve share) */
  jerkHint?: string
  /** the jerk field(s), shown with 직접 입력 */
  customJerk: ReactNode
}) {
  const t = useT()
  const setS = <K extends keyof Settings>(key: K, value: Settings[K]) => onSettings({ ...settings, [key]: value })
  const level = settings.jerkLevel
  return (
    <details className="panel settings">
      <summary>{t('상세 설정')}</summary>
      <div className="field">
        <span className="field-label">
          {t('가속 동작 (저크)')}
          <HelpTip title={t('가속 동작 (저크)')}>
            <ul className="help-list">
              <li>{t('저크: 가속도 도달 시간 기준 (Festo Electric Motion Sizing과 동일)')}</li>
              <li>{t('소프트 100 ms · 중간 50 ms · 하드 10 ms')}</li>
              <li>{t('직접 입력 0: 사다리꼴 프로파일')}</li>
            </ul>
          </HelpTip>
        </span>
        <RadioGroup className="" options={jerkLevels} value={level} onChange={(v) => setS('jerkLevel', v)} label={(v) => t(jerkLevelLabel[v])} />
        {level !== 'custom' && jerkHint && <span className="field-hint">{jerkHint}</span>}
      </div>
      {level === 'custom' && <div className="grid-2">{customJerk}</div>}
      <div className="grid-2">
        <NumberField
          label={t('일 가동 시간')}
          unit="h"
          value={settings.hoursPerDay}
          min={0.1}
          onChange={(v) => setS('hoursPerDay', v)}
        />
        <NumberField
          label={t('외부 반력 Fc')}
          unit="N"
          value={settings.externalForce}
          onChange={(v) => setS('externalForce', v)}
        />
        {settings.externalForce > 0 &&
          (['y', 'z'] as const).map((k) => (
            <NumberField
              key={k}
              label={t('Fc 작용점 {axis}', { axis: k })}
              unit="mm"
              value={settings.externalForcePoint[k]}
              min={-1e6}
              onChange={(v) => setS('externalForcePoint', { ...settings.externalForcePoint, [k]: v })}
              help={
                <>
                  <img className="help-image" src={forcePointImage} alt="" />
                  <ul className="help-list">
                    <li>{t('외부 반력 작용점 (부하 무게 중심과 같은 슬라이드 기준 좌표)')}</li>
                    <li>{t('x: 모멘트 영향 없음 (이동 방향 힘)')}</li>
                    <li>{t('y → 가이드 모멘트 Mz, z → My')}</li>
                  </ul>
                </>
              }
            />
          ))}
      </div>
      {settings.externalForce > 0 && (
        <div className="field">
          <span className="field-label">
            {t('반력 방향')}
            <HelpTip title={t('반력 방향')}>
              <ul className="help-list">
                <li>{t('모두: 전진 · 후진 모두 (안전 측)')}</li>
                <li>{t('전진: 전진 이동 중에만')}</li>
                <li>{t('후진: 후진 이동 중에만')}</li>
                <li>{t('정지 중: 모터가 반력을 버팀 (모두: 무게와 같은 방향)')}</li>
              </ul>
            </HelpTip>
          </span>
          <RadioGroup
            className=""
            options={externalForceDirections}
            value={settings.externalForceDirection}
            onChange={(v) => setS('externalForceDirection', v)}
            label={(v) => t(externalForceDirectionLabel[v])}
          />
        </div>
      )}
      <div className="field">
        <span className="field-label">{t('지지 방식')}</span>
        <RadioGroup
          className=""
          options={supportModes}
          value={settings.support}
          onChange={(v) => setS('support', v)}
          label={(v) => t(supportLabel[v])}
        />
      </div>
      {settings.support !== 'floor' && (
        <div className="grid-2">
          {settings.support === 'cantilever' ? (
            <NumberField
              label={t('돌출 길이')}
              unit="mm"
              value={settings.supportSpan}
              onChange={(v) => setS('supportSpan', v)}
              help={
                <>
                  <img className="help-image" src={cantileverImage} alt="" />
                  <ul className="help-list">
                    <li>{t('한 점 지지: 지지점 ~ 자유단 길이')}</li>
                    <li>{t('처짐: 이동 질량이 자유단에 있을 때')}</li>
                    <li>{t('0 = 축 전체 길이')}</li>
                  </ul>
                </>
              }
            />
          ) : (
            <NumberField
              label={t('지지 간격')}
              unit="mm"
              value={settings.supportSpan}
              onChange={(v) => setS('supportSpan', v)}
              help={
                <>
                  <img className="help-image" src={spanImage} alt="" />
                  {t('0 = 양 끝만 지지')}
                </>
              }
            />
          )}
        </div>
      )}
    </details>
  )
}

/** Keeps converted values readable in the input (e.g. 0.1 instead of 0.09999999999999999). */
function round(n: number): number {
  return Number(n.toPrecision(6))
}
