import { gantryAxes, gantryBase, gantryChain, withLayout, type AxisMotion, type GantryAxis, type GantryConfig, type GantryInputs, type GantrySettings, type Vec, type ZMode } from '../calc/gantry'
import type { Settings } from '../calc/types'
import { useT } from '../i18n'
import cogImage from '../../images/help_gantry_cog.webp'
import cogXyFloorImage from '../../images/help_gantry_cog_xy_floor.webp'
import cogXyWallImage from '../../images/help_gantry_cog_xy_wall.webp'
import dwellImage from '../../images/help_dwell.svg'
import floorImage from '../../images/help_gantry_y_floor.webp'
import mountYImage from '../../images/help_mount_y.webp'
import mountZImage from '../../images/help_mount_z.webp'
import worstImage from '../../images/help_gantry_worst.webp'
import xyImage from '../../images/help_gantry_xy.webp'
import xyFloorImage from '../../images/help_gantry_xy_floor.webp'
import xyzImage from '../../images/help_gantry_xyz.webp'
import yzImage from '../../images/help_gantry_yz.webp'
import zProfileImage from '../../images/help_zmode_profile.webp'
import zSlideImage from '../../images/help_zmode_slide.webp'
import { ConfigCards, HelpTip, NumberField, RadioGroup } from './common'
import { fmt, mountingLabel } from './format'
import { DetailSettings, ParallelSection } from './InputPanel'
import { accelTimeFor, jerkOf, sCurveShare } from '../calc/motionProfile'

const configHint: Record<GantryConfig, string> = {
  xyz: 'X축(바닥) 위에 Y축, Y축 슬라이드에 수직 Z축',
  yz: 'Y축 슬라이드에 수직 Z축 (라인 겐트리)',
  xy: 'X축(바닥) 위에 Y축 (평면 겐트리), 부하는 Y축 슬라이드에. Y축은 벽면 또는 바닥에 설치',
}
const configImage: Record<GantryConfig, string> = { xyz: xyzImage, yz: yzImage, xy: xyImage }
const yMountingImage = { floor: floorImage, wall: xyzImage }
const xyMountingImage = { floor: xyFloorImage, wall: xyImage }
const xyMountingHint = {
  floor: '슬라이드 면 위쪽 · X 슬라이드 위에 눕혀 플레이트로 결합 · 무게 중심 Z 음수 (기본 −50)',
  wall: '슬라이드 면 X 방향 (측면 설치) · 앵글로 X 슬라이드에 세워 결합 · 무게 중심 Z 기본 50 (+ = 아래쪽)',
}
const yMountingHint = { floor: '슬라이드 면이 위쪽', wall: '슬라이드 면이 X 방향 (측면 설치)' }
const zModeImage: Record<ZMode, string> = { slide: zSlideImage, profile: zProfileImage }
const zModeLabel: Record<ZMode, string> = { slide: '슬라이드 이동', profile: '프로파일 이동' }
const zModeHint: Record<ZMode, string> = {
  slide: 'Z축 본체를 Y 슬라이드에 고정하고 Z 슬라이드가 움직임',
  profile: 'Z 슬라이드를 Y 슬라이드에 고정하고 축 본체·모터·키트가 함께 움직임',
}

/** Settings shared by every axis of the gantry (상세 설정 and the dwell); the step filters stay per axis. */
const sharedKeys = [
  'dwellTime',
  'jerkLevel',
  'efficiency',
  'friction',
  'externalForce',
  'externalForceDirection',
  'externalForcePoint',
  'guideResistance',
  'couplingInertia',
  'defaultInertiaRatio',
  'supportSpan',
  'support',
  'hoursPerDay',
] as const satisfies (keyof Settings)[]

interface Props {
  gantry: GantryInputs
  onGantry: (g: GantryInputs) => void
  settings: GantrySettings
  onSettings: (s: GantrySettings) => void
  /** two base axes: the spacing the calculation uses, set to fit the gantry kits */
  baseSpacing?: { entered: number; used: number }
}

export function GantryInputPanel({ gantry, onGantry, settings, onSettings, baseSpacing }: Props) {
  const t = useT()
  const chain = gantryChain(gantry.config)
  // the base axis can be a parallel arrangement (X, or Y in yz); the axis it carries
  const base = gantryBase(gantry.config)
  const parallel = gantry.parallel[base]
  const twinBase = parallel.mode !== 'single'
  // inputs in X, Y, Z order; the selection runs from the tool end (`chain`)
  const axes = gantryAxes(gantry.config)
  const set = <K extends keyof GantryInputs>(key: K, value: GantryInputs[K]) => onGantry({ ...gantry, [key]: value })
  const setMotion = (a: GantryAxis, key: keyof AxisMotion, value: number) =>
    set('motion', { ...gantry.motion, [a]: { ...gantry.motion[a], [key]: value } })
  const shared = settings[chain[0]]
  const setShared = (next: Settings) => {
    const patch = Object.fromEntries(sharedKeys.map((k) => [k, next[k]])) as Partial<Settings>
    onSettings({ x: { ...settings.x, ...patch }, y: { ...settings.y, ...patch }, z: { ...settings.z, ...patch } })
  }
  const toolRef =
    gantry.config === 'xy'
      ? t('Y축 슬라이드 중심 기준')
      : gantry.zMode === 'profile'
        ? t('Z축 프로파일 끝단 중심 기준')
        : t('Z축 슬라이드 중심 기준')

  return (
    <aside className="inputs">
      <div className="panel inputs-main">
        <section>
          <h2>
            {t('조합축 구성')}
            <HelpTip title={t('조합축 구성')}>
              <ConfigCards
                title={t('조합축 구성')}
                options={['xyz', 'yz', 'xy'] as const}
                value={gantry.config}
                onPick={(v) => onGantry(withLayout(gantry, { config: v }))}
                label={(v) => v.toUpperCase()}
                hint={(v) => t(configHint[v])}
                media={(v) => <img src={v === 'xy' ? xyMountingImage[gantry.yMounting] : configImage[v]} alt="" />}
              />
              {gantry.config === 'xy' && (
                <>
                  <h3 className="help-subhead">{t('Y축 설치 방향')}</h3>
                  <ConfigCards
                    title={t('Y축 설치 방향')}
                    options={['floor', 'wall'] as const}
                    value={gantry.yMounting}
                    onPick={(v) => onGantry(withLayout(gantry, { yMounting: v }))}
                    label={(v) => t(mountingLabel[v])}
                    hint={(v) => t(xyMountingHint[v])}
                    media={(v) => <img src={xyMountingImage[v]} alt="" />}
                  />
                </>
              )}
            </HelpTip>
          </h2>
          <RadioGroup options={['xyz', 'yz', 'xy'] as const} value={gantry.config} onChange={(v) => onGantry(withLayout(gantry, { config: v }))} label={(v) => v.toUpperCase()} />
        </section>

        <section>
          <h2>{t('부하')}</h2>
          <div className="grid-2">
            <NumberField label={t('하중')} unit="kg" value={gantry.payload} onChange={(v) => set('payload', v)} />
          </div>
          <h2 className="subhead">
            {t('부하 무게 중심')} <span className="heading-unit">(mm)</span>
            <HelpTip title={t('부하 무게 중심')}>
              <img className="help-image" src={gantry.config !== 'xy' ? cogImage : gantry.yMounting === 'floor' ? cogXyFloorImage : cogXyWallImage} alt="" />
              <ul className="help-list">
                <li>{t('{ref}, 장비 좌표 X / Y / Z (+Z = 아래쪽)', { ref: toolRef })}</li>
                {gantry.config === 'xy' && gantry.yMounting === 'floor' && <li>{t('슬라이드가 위를 향함: 슬라이드 위 부하는 Z 음수')}</li>}
              </ul>
              <VecFields value={gantry.cog} onChange={(v) => set('cog', v)} />
            </HelpTip>
          </h2>
          <VecFields value={gantry.cog} onChange={(v) => set('cog', v)} />
        </section>

        <section>
          <h2>{t('축별 운전 조건')}</h2>
          {axes.map((a) => {
            const m = gantry.motion[a]
            return (
              <div key={a} className="gantry-motion">
                <h3 aria-label={t('{axis}축', { axis: a.toUpperCase() })}>
                  <span className="step-no">{a.toUpperCase()}</span>
                </h3>
                <div className="grid-2">
                  <NumberField label={t('스트로크')} unit="mm" value={m.stroke} min={1} onChange={(v) => setMotion(a, 'stroke', v)} />
                  <NumberField label={t('속도')} unit="m/s" value={m.velocity} min={0.001} onChange={(v) => setMotion(a, 'velocity', v)} />
                  <NumberField
                    label={t('가속도')}
                    unit="m/s²"
                    value={m.acceleration}
                    min={0.001}
                    onChange={(v) => setMotion(a, 'acceleration', v)}
                    hint={t('가속 시간 {time} s', { time: fmt(accelTimeFor(m.velocity, m.acceleration, jerkOf(m.acceleration, m.jerk, shared.jerkLevel)), 3) })}
                  />
                </div>
              </div>
            )
          })}
          <div className="grid-2">
            <NumberField
              label={t('휴지 시간')}
              unit="s"
              value={shared.dwellTime}
              onChange={(v) => setShared({ ...shared, dwellTime: v })}
              help={
                <>
                  <img className="help-image" src={dwellImage} alt="" />
                  {t('전진 후 · 복귀 후 각각')}
                </>
              }
            />
          </div>
        </section>
      </div>

      <section className="panel application">
        <h2>{t('축 설치')}</h2>
        {chain.includes('x') && (
          <div className="field">
            <span className="field-label">{t('X축 설치 방향')}</span>
            <RadioGroup options={['floor', 'wall'] as const} value={gantry.xMounting} onChange={(v) => set('xMounting', v)} label={(v) => t(mountingLabel[v])} />
          </div>
        )}
        <div className="field">
          <span className="field-label">
            {t('Y축 설치 방향')}
            <HelpTip title={t('Y축 설치 방향')}>
              <ConfigCards
                title={t('Y축 설치 방향')}
                options={['floor', 'wall'] as const}
                value={gantry.yMounting}
                onPick={(v) => onGantry(withLayout(gantry, { yMounting: v }))}
                label={(v) => t(mountingLabel[v])}
                hint={(v) => t(gantry.config === 'xy' ? xyMountingHint[v] : yMountingHint[v])}
                media={(v) => <img src={gantry.config === 'xy' ? xyMountingImage[v] : yMountingImage[v]} alt="" />}
              />
            </HelpTip>
          </span>
          <RadioGroup options={['floor', 'wall'] as const} value={gantry.yMounting} onChange={(v) => onGantry(withLayout(gantry, { yMounting: v }))} label={(v) => t(mountingLabel[v])} />
        </div>
        {chain.includes('z') && (
          <div className="field">
            <span className="field-label">
              {t('Z축 이동 방식')}
              <HelpTip title={t('Z축 이동 방식')}>
                <ConfigCards
                  title={t('Z축 이동 방식')}
                  options={['slide', 'profile'] as const}
                  value={gantry.zMode}
                  onPick={(v) => set('zMode', v)}
                  label={(v) => t(zModeLabel[v])}
                  hint={(v) => t(zModeHint[v])}
                  media={(v) => <img src={zModeImage[v]} alt="" />}
                />
              </HelpTip>
            </span>
            <RadioGroup options={['slide', 'profile'] as const} value={gantry.zMode} onChange={(v) => set('zMode', v)} label={(v) => t(zModeLabel[v])} />
          </div>
        )}
      </section>

      <ParallelSection
        gantry
        parallel={parallel}
        onParallel={(p) => set('parallel', { ...gantry.parallel, [base]: p })}
        title={base === 'x' ? 'X축 구성' : 'Y축 구성'}
        spacingNote={
          baseSpacing
            ? t('조합 키트에 맞춰 {used} mm로 자동 조정해 계산합니다(키트끼리 간섭 없이 {axis}축이 두 키트에 맞는 간격, 입력 {entered} mm).', {
                used: fmt(baseSpacing.used, 1),
                entered: fmt(baseSpacing.entered, 1),
                axis: chain[chain.length - 2].toUpperCase(),
              })
            : undefined
        }
      />

      <details className="panel settings">
        <summary>
          {t('장착 위치')}
          <HelpTip title={t('장착 위치')}>
            <img className="help-image" src={worstImage} alt="" />
            <ul className="help-list">
              <li>{t('하위 축 이동부: 하중이 가장 불리한 끝 위치로 계산')}</li>
              <li>{t('Z: 하강 끝 · Y: 모터 쪽 끝')}</li>
            </ul>
          </HelpTip>
        </summary>
        {chain.includes('z') && (
          <>
            <h3 className="subhead">
              {t('Z축 장착 위치')} <span className="heading-unit">(mm)</span>
              <HelpTip title={t('Z축 장착 위치')}>
                <img className="help-image" src={mountZImage} alt="" />
                <ul className="help-list">
                  <li>
                    {t(
                      base === 'y' && twinBase
                        ? gantry.zMode === 'profile'
                          ? 'Y축 구성 중심에서 고정된 Z 슬라이드 중심까지'
                          : 'Y축 구성 중심에서 Z축 본체 중심까지'
                        : gantry.zMode === 'profile'
                          ? 'Y 슬라이드 중심에서 고정된 Z 슬라이드 중심까지'
                          : 'Y 슬라이드 중심에서 Z축 본체 중심까지',
                    )}
                  </li>
                  {gantry.zMode !== 'profile' && gantry.yMounting === 'wall' && (
                    <li>{t('어댑터 플레이트 (EHAM-MA): Z축 모터 쪽 끝을 핀 구멍에 고정, Z 값 미사용')}</li>
                  )}
                </ul>
              </HelpTip>
            </h3>
            <VecFields value={gantry.offsets.yz} onChange={(v) => set('offsets', { ...gantry.offsets, yz: v })} />
          </>
        )}
        {gantry.config === 'xyz' || gantry.config === 'xy' ? (
          <>
            <h3 className="subhead">
              {t('Y축 장착 위치')} <span className="heading-unit">(mm)</span>
              <HelpTip title={t('Y축 장착 위치')}>
                <img className="help-image" src={mountYImage} alt="" />
                <ul className="help-list">
                  <li>{t('X축 구성 중심에서 Y축 본체 중심까지')}</li>
                  {gantry.yMounting === 'wall' && gantry.xMounting === 'floor' && (
                    <li>
                      {t(
                        gantry.parallel.x.mode === 'twinMotor' || gantry.parallel.x.mode === 'twinShaft'
                          ? '앵글 키트 (EHAM-AK): 첫 번째 X축 키트가 잡는 위치 (조립 설명서), Y 값 미사용'
                          : '앵글 키트 (EHAM-AK): 키트가 잡는 위치 (조립 설명서), Y 값은 방향 (+/−)만 사용',
                      )}
                    </li>
                  )}
                </ul>
              </HelpTip>
            </h3>
            <VecFields value={gantry.offsets.xy} onChange={(v) => set('offsets', { ...gantry.offsets, xy: v })} />
          </>
        ) : null}
      </details>

      <DetailSettings
        settings={shared}
        onSettings={setShared}
        customJerk={axes.map((a) => {
          const m = gantry.motion[a]
          return (
            <NumberField
              key={a}
              label={t('{axis}축 저크', { axis: a.toUpperCase() })}
              unit="m/s³"
              value={m.jerk}
              onChange={(v) => setMotion(a, 'jerk', v)}
              hint={t('S-커브 {pct}%', { pct: fmt(sCurveShare(m.velocity, m.acceleration, m.jerk) * 100, 0) })}
            />
          )
        })}
      />
    </aside>
  )
}

function VecFields({ value, onChange }: { value: Vec; onChange: (v: Vec) => void }) {
  return (
    <div className="grid-3">
      <NumberField label="X" value={value.x} min={-1e6} onChange={(x) => onChange({ ...value, x })} />
      <NumberField label="Y" value={value.y} min={-1e6} onChange={(y) => onChange({ ...value, y })} />
      <NumberField label="Z" value={value.z} min={-1e6} onChange={(z) => onChange({ ...value, z })} />
    </div>
  )
}
