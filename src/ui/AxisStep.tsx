import { Children, useState, type ReactNode } from 'react'
import { minSlidePitch, slideAxes, type AxisEvaluation } from '../calc/axisSelection'
import { axes } from '../data'
import type { AdditionalSlideSide, Settings } from '../calc/types'
import type { AxisSeries, AxisMounting, DriveKind, SensorContact, SensorMaker, SensorOutput } from '../data/types'
import { CheckTable, CollapseTitle, HelpTip, InfoTable, NumberField, RadioGroup, Ratio, SortTh, StatusBadge, ToggleButton } from './common'
import mountingImage from '../../images/help_axis_mounting.svg'
import raydentImage from '../../images/help_elgt_raydent.webp'
import pcCoverImage from '../../images/help_elgt_pc_cover.webp'
import shaftKeyImage from '../../images/help_elgt_shaft_key.webp'
import extendedSlideImage from '../../images/help_elgt_extended_slide.webp'
import lubricationImage from '../../images/help_elgt_lubrication.webp'
import greaseImage from '../../images/help_elgt_grease.webp'
import markingImage from '../../images/help_elgt_marking.webp'
import { statusRank, useSort } from './useSort'
import { useT } from '../i18n'
import { axisDetailChecks, axisDetailInfo, driveLabel, fmt, guideDetail } from './format'

interface Props {
  results: AxisEvaluation[]
  selectedId: string | null
  onSelect: (id: string) => void
  settings: Settings
  onSettings: (settings: Settings) => void
  /** an ESBF mounted horizontally may be listed without a guide: suggest adding one */
  suggestGuide?: boolean
}

const families: AxisSeries[] = ['ELGT', 'ELGD', 'EGC', 'EGC-HD', 'ESBF']
/** ESBF (electric cylinder) has no belt version */
const beltFamilies: AxisSeries[] = ['ELGT', 'ELGD', 'EGC', 'EGC-HD']
const drives: DriveKind[] = ['spindle', 'belt']

const ratioOf = (e: AxisEvaluation, label: string) => e.checks.find((c) => c.label === label)?.ratio ?? null
/** Feed force column: the tighter of Fx and, for electric cylinders, the buckling limit */
const forceRatio = (e: AxisEvaluation) => {
  const r = [ratioOf(e, '이송력 Fx'), ratioOf(e, '압축력 (좌굴)')].filter((x) => x != null)
  return r.length ? Math.max(...r) : null
}
/** Guide column: fv, or the piston rod lateral force for electric cylinders */
const guideRatio = (e: AxisEvaluation) => ratioOf(e, '가이드 하중 비교값 fv') ?? ratioOf(e, '로드 횡하중 Fq')

const slideLabel: Record<AdditionalSlideSide, string> = { none: '없음', left: '좌측', right: '우측', both: '양쪽' }
const markingLabel: Record<Settings['marking'], string> = { none: '없음', IBL: '청', IRD: '적', IYE: '황', IGR: '녹' }
/** Belt materials offered per family (`Axis.beltMaterials`; CR = EGC chloroprene rubber, no type code) */
const beltOptions = { ELGD: ['PU2', 'PU1'], EGC: ['CR', 'PU2'] } as const
/** EGC-HD shares the EGC family's belt choice */
const beltKey = (series: 'ELGD' | 'EGC' | 'EGC-HD') => (series === 'EGC-HD' ? 'EGC' : series)
const beltLabel: Record<string, string> = { PU2: 'PU2', PU1: 'PU1 FDA', CR: '클로로프렌' }
const mountingLabel: Record<'standard' | AxisMounting, string> = { standard: '표준', M: '직접 체결 M', M7: '전면 사용 M7' }

function LubricationHelp() {
  const t = useT()
  return (
    <HelpTip title={t('윤활 어댑터 C')}>
      <ul className="help-list">
        <li>{t('EGC 70–185, EGC-HD: 슬라이드 양 끝 윤활 어댑터, 집중 급유 연결')}</li>
        <li>{t('형번 -C, 모듈 번호로 주문 (EGC-50 제외)')}</li>
        <li>{t('축 치수는 같음, 추가 슬라이드는 어댑터만큼 길어져 작업 스트로크 감소')}</li>
        <li>{t('보호형 슬라이드 GP/GQ, 쇼크 업소버와 함께 사용 불가')}</li>
      </ul>
    </HelpTip>
  )
}

/** One option in a card: muted label above its control */
function Row({ label, children }: { label: ReactNode; children: ReactNode }) {
  return (
    <div className="opt-field">
      <span className="field-label">{label}</span>
      {children}
    </div>
  )
}

/** A card of related order options, left out when it holds none */
function Card({ title, children }: { title: string; children: ReactNode }) {
  const items = Children.toArray(children)
  if (items.length === 0) return null
  return (
    <div className="opt-card">
      <span className="opt-card-title">{title}</span>
      {items}
    </div>
  )
}

/**
 * Order options of the axes that offer them (additional slide: ELGT-BS, ELGD-TB ZL/ZR, EGC-TB-KF KL/KR; belt: ELGD-TB
 * PU1/PU2, EGC-TB-KF chloroprene/PU2; mounting type: ELGD; EGC GP / GQ, ML / MR, M1 / M2, clamping unit) and the position
 * sensing, as rows of the option sheet, shown while such axes are in the list.
 */
function AxisOptionFilters({ settings, onSettings, selected }: Pick<Props, 'settings' | 'onSettings'> & { selected: AxisEvaluation | null }) {
  const t = useT()
  // the spacing cannot go below the slides' own lengths: 0 (the default) shows the selected axis's minimum, a value
  // below it is marked (the calculation takes the minimum)
  const min = selected ? minSlidePitch(selected.axis, settings.lubricationAdapter) : null
  const hint = min != null ? t('최소 {min} mm (선택 축)', { min: fmt(min) }) : t('0 = 최소 간격')
  const display = (pitch: number) => (pitch === 0 && min != null ? min : pitch)
  const low = (pitch: number) => min != null && pitch > 0 && pitch < min
  const choices = slideAxes(axes, settings)
  const shown = settings.drives.includes('belt') ? (['ELGD', 'EGC', 'EGC-HD'] as const).filter((f) => settings.families.includes(f)) : []
  const elgd = settings.families.includes('ELGD')
  const hd = settings.families.includes('EGC-HD')
  const elgt = settings.families.includes('ELGT')
  // Festo Korea's -SA options: ELGT-BS (ball screw)
  const sa = elgt && settings.drives.includes('spindle')
  // ELGD M3, EGC / EGC-HD M1 / M2; a code carried over from the other series shows as the series' first
  const encoders = elgd ? (['none', 'M3'] as const) : (['none', 'M1', 'M2'] as const)
  const encoder = settings.encoder === 'none' ? 'none' : (encoders as readonly string[]).includes(settings.encoder) ? settings.encoder : encoders[1]
  // M7 exists on ball screw axes only
  const mountings: ('standard' | AxisMounting)[] = settings.drives.includes('spindle') ? ['standard', 'M', 'M7'] : ['standard', 'M']
  // position sensing (ELGD, ELGT-BS, EGC, EGC-HD, ESBF): on / off, then the switches' maker, output and contacts
  const sensorFamilies = (['ELGD', 'ELGT', 'EGC', 'EGC-HD', 'ESBF'] as const).some((f) => settings.families.includes(f))
  const lubeHelp = <LubricationHelp />
  const sensorMakers: SensorMaker[] = [
    'Festo',
    ...(elgd || settings.families.includes('ELGT') ? (['Omron'] as const) : []),
    ...(settings.families.includes('EGC-HD') || settings.families.includes('EGC') ? (['Festo M8'] as const) : []),
  ]
  // EGC (not EGC-HD): held by the profile mountings MUE or the central supports EAHF-L5
  const egc = settings.families.includes('EGC')
  const mounting = settings.axisMounting && mountings.includes(settings.axisMounting) ? settings.axisMounting : 'standard'
  const sides: AdditionalSlideSide[] = choices.some((a) => a.additionalSlide!.both) ? ['none', 'left', 'right', 'both'] : ['none', 'left', 'right']
  const slide = choices.length > 0 && sides.includes(settings.additionalSlide) ? settings.additionalSlide : 'none'
  return (
    <div className="opt-cards">
      <Card title={t('슬라이드')}>
        {choices.length > 0 && (
          <Row label={t('추가 슬라이드')}>
            <RadioGroup
              options={sides}
              value={slide}
              label={(v) => t(slideLabel[v])}
              onChange={(v) => onSettings({ ...settings, additionalSlide: v, ...(v !== 'none' ? { clamping: 'none' } : {}) })}
            />
            {slide !== 'none' && (
              <NumberField
                label={slide === 'both' ? t('슬라이드 중심 간격 ({code})', { code: 'KL' }) : t('슬라이드 중심 간격')}
                unit="mm"
                value={display(settings.slidePitch)}
                step={1}
                hint={hint}
                low={low(settings.slidePitch)}
                onChange={(slidePitch) => onSettings({ ...settings, slidePitch })}
              />
            )}
            {slide === 'both' && (
              <NumberField
                label={t('슬라이드 중심 간격 ({code})', { code: 'KR' })}
                unit="mm"
                value={display(settings.slidePitchRight)}
                step={1}
                low={low(settings.slidePitchRight)}
                onChange={(slidePitchRight) => onSettings({ ...settings, slidePitchRight })}
              />
            )}
          </Row>
        )}
        {(egc || hd) && (
          <div className="opt-pair">
            <Row
              label={
                <>
                  {t('슬라이드 보호')}
                  <HelpTip title={t('슬라이드 보호')}>
                    <ul className="help-list">
                      <li>{t('GP / GQ: 와이퍼 씰로 가이드 레일 청소 (EGC 70, 80, 120, EGC-HD 160, 220)')}</li>
                      <li>{t('윤활 어댑터 C와 함께 사용 불가')}</li>
                      <li>{t('하중 · 질량 데이터는 GK / GV와 같음')}</li>
                    </ul>
                  </HelpTip>
                </>
              }
            >
              <RadioGroup
                options={['standard', 'protected'] as const}
                value={settings.protectedSlide ? 'protected' : 'standard'}
                label={(v) => (v === 'standard' ? t('표준') : t('보호형'))}
                onChange={(v) => onSettings({ ...settings, protectedSlide: v === 'protected', ...(v === 'protected' ? { lubricationAdapter: false } : {}) })}
              />
            </Row>
            <Row
              label={
                <>
                  {t('윤활 어댑터')}
                  {lubeHelp}
                </>
              }
            >
              <RadioGroup
                options={['standard', 'C'] as const}
                value={settings.lubricationAdapter ? 'C' : 'standard'}
                label={(v) => (v === 'standard' ? t('미사용') : t('사용'))}
                onChange={(v) => onSettings({ ...settings, lubricationAdapter: v === 'C', ...(v === 'C' ? { protectedSlide: false } : {}) })}
              />
            </Row>
          </div>
        )}
        {egc && (
          <Row
            label={
              <>
                {t('클램핑 유닛')}
                <HelpTip title={t('클램핑 유닛')}>
                  <ul className="help-list">
                    <li>{t('공압 해제, 스프링 클램핑 (-PN, EGC 80, 120, 185)')}</li>
                    <li>{t('1HL / 1HR: 1채널 좌 / 우, 2H: 2채널')}</li>
                    <li>{t('작업 스트로크 감소: 1채널 87 / 124 / 131 mm, 2채널 174 / 248 / 262 mm')}</li>
                    <li>{t('GV / GQ, 추가 슬라이드와 함께 사용 불가')}</li>
                  </ul>
                </HelpTip>
              </>
            }
          >
            <RadioGroup
              options={['none', '1HL', '1HR', '2H'] as const}
              value={settings.clamping ?? 'none'}
              label={(v) => (v === 'none' ? t('없음') : v)}
              onChange={(clamping) => onSettings({ ...settings, clamping, ...(clamping !== 'none' ? { additionalSlide: 'none' } : {}) })}
            />
          </Row>
        )}
        {sa && (
          <Row
            label={
              <>
                {t('연장 슬라이드')}
                <HelpTip title={t('연장 슬라이드')}>
                  <img className="help-image" src={extendedSlideImage} alt="" />
                  <ul className="help-list">
                    <li>{t('L: 표준보다 긴 슬라이드 (형번 -L)')}</li>
                    <li>{t('질량 · 하중 · 스트로크 데이터 없음: 표준 슬라이드로 계산')}</li>
                  </ul>
                </HelpTip>
              </>
            }
          >
            <RadioGroup
              options={['off', 'on'] as const}
              value={settings.extendedSlide ? 'on' : 'off'}
              label={(v) => (v === 'off' ? t('표준') : t('연장 L'))}
              onChange={(v) => onSettings({ ...settings, extendedSlide: v === 'on' })}
            />
          </Row>
        )}
        {sa && (
          <Row
            label={
              <>
                {t('PC 커버')}
                <HelpTip title={t('PC 커버')}>
                  <img className="help-image" src={pcCoverImage} alt="" />
                  <ul className="help-list">
                    <li>{t('PC: 투명 PC 상부 커버 (형번 -PC)')}</li>
                    <li>{t('LM + BS 코팅과 함께만, 반사 방지 AR과 함께 사용 불가')}</li>
                  </ul>
                </HelpTip>
              </>
            }
          >
            <RadioGroup
              options={['off', 'on'] as const}
              value={settings.pcCover ? 'on' : 'off'}
              label={(v) => (v === 'off' ? t('미사용') : t('사용'))}
              disabled={(v) => (v === 'on' && (settings.saCoating !== 'CP2' || settings.coating) ? t('LM + BS 코팅, AR 없이만') : null)}
              onChange={(v) => onSettings({ ...settings, pcCover: v === 'on' })}
            />
          </Row>
        )}
      </Card>
      <Card title={t('구동 · 계측')}>
        {egc && settings.drives.includes('spindle') && (
          <Row label={t('모터 부착 위치')}>
            <RadioGroup
              options={['ML', 'MR'] as const}
              value={settings.motorSide ?? 'ML'}
              label={(v) => (v === 'ML' ? t('좌측') : t('우측'))}
              onChange={(motorSide) => onSettings({ ...settings, motorSide })}
            />
          </Row>
        )}
        {settings.drives.includes('spindle') && (elgd || egc || hd) && (
          <Row label={t('스핀들 서포트')}>
            <RadioGroup
              options={['off', 'on'] as const}
              value={settings.spindleSupport ? 'on' : 'off'}
              label={(v) => (v === 'off' ? t('미사용') : t('사용'))}
              onChange={(v) => onSettings({ ...settings, spindleSupport: v === 'on' })}
            />
          </Row>
        )}
        {(egc || hd || elgd) && (
          <Row
            label={
              <>
                {t('변위 엔코더')}
                <HelpTip title={t('변위 엔코더')}>
                  <ul className="help-list">
                    <li>{t('M1: 분해능 2.5 µm, M2: 10 µm (인크리멘탈, EGC 70–185, EGC-HD), 최대 속도 4 m/s')}</li>
                    <li>{t('M3: 분해능 2.5 µm (인크리멘탈, ELGD), 최대 속도 7 m/s')}</li>
                    <li>{t('EGC-HD, ELGD: 부착 위치 후방 B / 전방 F')}</li>
                  </ul>
                </HelpTip>
              </>
            }
          >
            <div className="opt-pair">
              <RadioGroup options={encoders} value={encoder} label={(v) => (v === 'none' ? t('없음') : v)} onChange={(v) => onSettings({ ...settings, encoder: v })} />
              {(hd || elgd) && encoder !== 'none' && (
                <RadioGroup
                  options={['B', 'F'] as const}
                  value={settings.encoderPosition ?? 'B'}
                  label={(v) => (v === 'B' ? t('후방') : t('전방'))}
                  onChange={(encoderPosition) => onSettings({ ...settings, encoderPosition })}
                />
              )}
            </div>
          </Row>
        )}
        {elgd && (
          <Row
            label={
              <>
                {t('윤활')}
                <HelpTip title={t('윤활')}>
                  <ul className="help-list">
                    <li>{t('GN: 슬라이드 윤활 니플 어댑터, 자동 급유 장치 연결 (니플은 별도)')}</li>
                    <li>{t('형번 -GN, 모듈 번호로 주문')}</li>
                  </ul>
                </HelpTip>
              </>
            }
          >
            <RadioGroup
              options={['standard', 'GN'] as const}
              value={settings.lubricationNipple ? 'GN' : 'standard'}
              label={(v) => (v === 'standard' ? t('표준') : t('니플'))}
              onChange={(v) => onSettings({ ...settings, lubricationNipple: v === 'GN' })}
            />
          </Row>
        )}
        {elgt && (
          <Row
            label={
              <>
                {t('집중 급유')}
                <HelpTip title={t('집중 급유')}>
                  <img className="help-image" src={lubricationImage} alt="" />
                  <ul className="help-list">
                    <li>{t('슬라이드 옆면 급유 블록 + 니플, 튜브로 슬라이드 양 끝 급유')}</li>
                    {sa ? (
                      <li>{t('ELGT-BS: 정면 (FESTO 표기 면) 한 방향, 형번 -LV')}</li>
                    ) : (
                      <li>{t('LV: 정면 (FESTO 표기 면), LH: 후면')}</li>
                    )}
                  </ul>
                </HelpTip>
              </>
            }
          >
            {sa ? (
              <RadioGroup
                options={['none', 'LV'] as const}
                value={settings.centralLubrication === 'none' ? 'none' : 'LV'}
                label={(v) => (v === 'none' ? t('미사용') : t('사용'))}
                onChange={(centralLubrication) => onSettings({ ...settings, centralLubrication })}
              />
            ) : (
              <RadioGroup
                options={['none', 'LV', 'LH'] as const}
                value={settings.centralLubrication ?? 'none'}
                label={(v) => (v === 'none' ? t('없음') : v === 'LV' ? t('정면 LV') : t('후면 LH'))}
                onChange={(centralLubrication) => onSettings({ ...settings, centralLubrication })}
              />
            )}
          </Row>
        )}
        {sa && (
          <Row
            label={
              <>
                {t('구동축')}
                <HelpTip title={t('구동축')}>
                  <img className="help-image" src={shaftKeyImage} alt="" />
                  <ul className="help-list">
                    <li>{t('표준: 조 커플링 허브, DK: 키 홈 축 (형번 -DK)')}</li>
                    <li>{t('LM + BS 코팅과 함께만')}</li>
                  </ul>
                </HelpTip>
              </>
            }
          >
            <RadioGroup
              options={['off', 'on'] as const}
              value={settings.shaftKey ? 'on' : 'off'}
              label={(v) => (v === 'off' ? t('평축') : t('키 축 DK'))}
              disabled={(v) => (v === 'on' && settings.saCoating !== 'CP2' ? t('LM + BS 코팅과 함께만') : null)}
              onChange={(v) => onSettings({ ...settings, shaftKey: v === 'on' })}
            />
          </Row>
        )}
      </Card>
      <Card title={t('설치')}>
        {elgt && (
          <Row
            label={
              <>
                {t('코팅')}
                <HelpTip title={t('코팅')}>
                  <ul className="help-list">
                    <li>{t('ELGT-BS: 반사 방지 코팅 AR (외부 표면)')}</li>
                    <li>{t('ELGT-TB: 부식 방지 코팅 CP1')}</li>
                    <li>{t('형번에 추가, 표준 품번 대신 주문 코드로 주문')}</li>
                  </ul>
                </HelpTip>
              </>
            }
          >
            <RadioGroup
              options={['standard', 'coated'] as const}
              value={settings.coating ? 'coated' : 'standard'}
              label={(v) => (v === 'standard' ? t('표준') : settings.drives.includes('belt') ? t('부식 방지') : t('반사 방지'))}
              disabled={(v) => (v === 'coated' && sa && settings.saCoating === 'CP1' ? t('LM 코팅과 함께 사용 불가') : null)}
              onChange={(v) => onSettings({ ...settings, coating: v === 'coated', ...(v === 'coated' ? { pcCover: false } : {}) })}
            />
          </Row>
        )}
        {sa && (
          <Row
            label={
              <>
                {t('Raydent 코팅')}
                <HelpTip title={t('Raydent 코팅')}>
                  <img className="help-image" src={raydentImage} alt="" />
                  <ul className="help-list">
                    <li>{t('LM: LM 레일 흑색 코팅 (형번 -CP1)')}</li>
                    <li>{t('LM + BS: LM 레일 + 볼스크류 (형번 -CP2)')}</li>
                    <li>{t('LM은 반사 방지 AR과 함께 사용 불가')}</li>
                    <li>{t('질량 · 계산 변화 없음')}</li>
                  </ul>
                </HelpTip>
              </>
            }
          >
            <RadioGroup
              options={['none', 'CP1', 'CP2'] as const}
              value={settings.saCoating ?? 'none'}
              label={(v) => (v === 'none' ? t('표준') : v === 'CP1' ? 'LM' : 'LM + BS')}
              disabled={(v) => (v === 'CP1' && settings.coating ? t('반사 방지 AR과 함께 사용 불가') : null)}
              onChange={(saCoating) => onSettings({ ...settings, saCoating, ...(saCoating !== 'CP2' ? { pcCover: false, shaftKey: false } : {}) })}
            />
          </Row>
        )}
        {sa && (
          <Row
            label={
              <>
                {t('그리스')}
                <HelpTip title={t('그리스')}>
                  <img className="help-image" src={greaseImage} alt="" />
                  <ul className="help-list">
                    <li>{t('표준: ELKALUB VP922 주입')}</li>
                    <li>{t('F0: 그리스 없이 출하, 지정 그리스 (클린룸 등) 직접 주입 (형번 -F0)')}</li>
                  </ul>
                </HelpTip>
              </>
            }
          >
            <RadioGroup
              options={['off', 'on'] as const}
              value={settings.noGrease ? 'on' : 'off'}
              label={(v) => (v === 'off' ? t('표준') : t('미주입 F0'))}
              onChange={(v) => onSettings({ ...settings, noGrease: v === 'on' })}
            />
          </Row>
        )}
        {sa && (
          <Row
            label={
              <>
                {t('아이마킹')}
                <HelpTip title={t('아이마킹')}>
                  <img className="help-image" src={markingImage} alt="" />
                  <ul className="help-list">
                    <li>{t('체결 확인용 나사 마킹 (페인트 마커)')}</li>
                    <li>{t('IBL 청, IRD 적, IYE 황, IGR 녹 (형번 -IBL 등)')}</li>
                  </ul>
                </HelpTip>
              </>
            }
          >
            <RadioGroup
              options={['none', 'IBL', 'IRD', 'IYE', 'IGR'] as const}
              value={settings.marking ?? 'none'}
              label={(v) => t(markingLabel[v])}
              onChange={(marking) => onSettings({ ...settings, marking })}
            />
          </Row>
        )}
        {shown.map((family) => (
          <Row key={family} label={t('{family} 벨트', { family })}>
            <RadioGroup
              options={beltOptions[beltKey(family)]}
              value={settings.beltMaterial[beltKey(family)] ?? 'CR'}
              label={(v) => t(beltLabel[v])}
              onChange={(v) => onSettings({ ...settings, beltMaterial: { ...settings.beltMaterial, [beltKey(family)]: v === 'CR' ? null : v } })}
            />
          </Row>
        ))}
        {elgd && (
          <Row
            label={
              <>
                {t('ELGD 취부')}
                <HelpTip title={t('ELGD 취부')}>
                  <img className="help-image" src={mountingImage} alt="" />
                  <ul className="help-list">
                    <li>{t('표준: 프로파일 슬롯 + 클램핑 조 (프로파일 마운팅 EAHF)')}</li>
                    <li>{t('M: 프로파일 아랫면 나사 · 센터링 구멍에 직접 체결, 최대 스트로크 1000–1400 mm')}</li>
                    <li>{t('M7: 모터 반대쪽 아랫면 + 앵글 키트 EAHM-E24-AK로 축 앞쪽에 부착 (ELGD-BS 60, 80, ELGD-BS-WD 100)')}</li>
                    <li>{t('ELGT: 취부 옵션 없음')}</li>
                    <li>{t('3D 도면: M은 M 사양 모델, M7은 표준 프로파일 모델')}</li>
                  </ul>
                </HelpTip>
              </>
            }
          >
            <RadioGroup
              options={mountings}
              value={mounting}
              label={(v) => t(mountingLabel[v])}
              onChange={(v) => onSettings({ ...settings, axisMounting: v === 'standard' ? null : v })}
            />
          </Row>
        )}
        {egc && (
          <Row
            label={
              <>
                {t('EGC 취부')}
                <HelpTip title={t('EGC 취부')}>
                  <ul className="help-list">
                    <li>{t('MUE: 프로파일 옆면을 클램프 (프로파일 마운팅)')}</li>
                    <li>{t('EAHF-L5: 프로파일 아랫면 슬롯에 고정 (센터 서포트, EGC 70, 80, 120)')}</li>
                    <li>{t('EGC 50, 185와 EGC-HD는 MUE')}</li>
                    <li>{t('수량: 상세 설정의 지지 방식에 따름')}</li>
                  </ul>
                </HelpTip>
              </>
            }
          >
            <RadioGroup
              options={['MUE', 'EAHF-L5'] as const}
              value={settings.egcMounting ?? 'MUE'}
              label={(v) => v}
              onChange={(v) => onSettings({ ...settings, egcMounting: v })}
            />
          </Row>
        )}
      </Card>
      {sensorFamilies && (
        <Card title={t('위치 센서')}>
          {/* Omron EE-SX674 on a Festo sensor bracket: ELGD and ELGT; Festo's round SIEN-M8B on HWS-EGC: EGC-HD and EGC 70 … 185 (EGC-50 falls back to Festo's) */}
          <Row label={t('센서')}>
            <RadioGroup
              options={['none', ...sensorMakers] as ('none' | SensorMaker)[]}
              value={settings.sensors ? (sensorMakers.includes(settings.sensorMaker) ? settings.sensorMaker : 'Festo') : 'none'}
              label={(v) => (v === 'none' ? t('미사용') : v === 'Festo M8' ? t('Festo 원형') : v)}
              onChange={(v) => onSettings(v === 'none' ? { ...settings, sensors: false } : { ...settings, sensors: true, sensorMaker: v })}
            />
          </Row>
          {settings.sensors && (
            <>
              <Row label={t('센서 출력')}>
                <RadioGroup
                  options={['PNP', 'NPN'] as SensorOutput[]}
                  value={settings.sensorOutput}
                  label={(v) => v}
                  onChange={(sensorOutput) => onSettings({ ...settings, sensorOutput })}
                />
              </Row>
              {/* Limit and Home side by side */}
              <div className="opt-pair">
                <Row label={t('Limit 센서')}>
                  <RadioGroup
                    options={['NO', 'NC'] as SensorContact[]}
                    value={settings.limitContact}
                    label={(v) => v}
                    onChange={(limitContact) => onSettings({ ...settings, limitContact })}
                  />
                </Row>
                <Row label={t('Home 센서')}>
                  <RadioGroup
                    options={['none', 'NO', 'NC'] as const}
                    value={settings.homeContact ?? 'none'}
                    label={(v) => (v === 'none' ? t('미사용') : v)}
                    onChange={(v) => onSettings({ ...settings, homeContact: v === 'none' ? null : v })}
                  />
                </Row>
              </div>
            </>
          )}
        </Card>
      )}
    </div>
  )
}

export function AxisStep({ results, selectedId, onSelect, settings, onSettings, suggestGuide }: Props) {
  const t = useT()
  const [showFailed, setShowFailed] = useState(false)
  const [detailOpen, setDetailOpen] = useState(true)
  const [guideOpen, setGuideOpen] = useState(true)
  const passing = results.filter((r) => r.status !== 'fail')
  const shownFamilies = settings.drives.includes('spindle') ? families : beltFamilies
  const {
    sorted: rows,
    sort,
    toggle,
  } = useSort(showFailed ? results : passing, {
    status: (e) => statusRank[e.status],
    model: (e) => e.order.model,
    drive: (e) => driveLabel[e.axis.drive],
    mass: (e) => e.axisMass,
    speed: (e) => ratioOf(e, '속도'),
    accel: (e) => ratioOf(e, '가속도'),
    force: forceRatio,
    torque: (e) => ratioOf(e, '구동 토크'),
    fv: guideRatio,
  }, { key: 'model', dir: 'asc' })
  const th = { sort, onSort: toggle }
  const selected = results.find((r) => r.axis.id === selectedId)
  const guide = selected ? guideDetail(selected) : null
  // the ball screw axes have no max. driving torque: the column only when a listed axis has the check
  const torqueColumn = rows.some((e) => e.checks.some((c) => c.label === '구동 토크'))

  return (
    <section className="panel step" id="step-axis">
      <header className="step-head">
        <h2>
          <span className="step-no">1</span> {t('직교 축 선정')}
        </h2>
        <span className="muted">
          {t('적합 {pass} / 검토 {total}', { pass: passing.length, total: results.length })}
        </span>
        <label className="toggle small">
          <input type="checkbox" checked={showFailed} onChange={(e) => setShowFailed(e.target.checked)} />
          <span>{t('부적합 포함')}</span>
        </label>
      </header>
      <div className="step-filters">
          <RadioGroup
            options={drives}
            value={settings.drives[0] ?? 'spindle'}
            label={(d) => t(driveLabel[d])}
            onChange={(v) =>
              onSettings({
                ...settings,
                drives: [v],
                // ESBF has no belt version: the first family that does comes on
                ...(v === 'belt' && settings.families.includes('ESBF') ? { families: [beltFamilies[0]] } : {}),
              })
            }
          />
          <RadioGroup
            options={shownFamilies}
            value={settings.families.find((f) => shownFamilies.includes(f)) ?? shownFamilies[0]}
            label={(f) => f}
            // both additional slides exist on EGC only
            onChange={(v) =>
              onSettings({
                ...settings,
                families: [v],
                ...(v !== 'EGC' && settings.additionalSlide === 'both' ? { additionalSlide: 'none' } : {}),
              })
            }
          />
          <ToggleButton
            label={t('표준 스트로크')}
            checked={settings.standardStroke}
            onChange={(v) => onSettings({ ...settings, standardStroke: v })}
          />
      </div>
      <AxisOptionFilters settings={settings} onSettings={onSettings} selected={selected ?? null} />
      {suggestGuide && settings.families.includes('ESBF') && settings.drives.includes('spindle') && (
        <p className="field-hint application-hint">{t('ESBF 수평 설치: 로드는 횡하중에 약하므로 가이드 축 추가를 권장합니다')}</p>
      )}

      {results.length === 0 && settings.standardStroke ? (
        <p className="empty">{t('입력한 스트로크에 맞는 표준 스트로크 제품이 없습니다. 표준 스트로크를 끄면 모듈러 제품을 볼 수 있습니다.')}</p>
      ) : rows.length === 0 ? (
        <p className="empty">{t('조건을 만족하는 축이 없습니다. 부적합 포함을 켜서 초과 항목을 확인하세요.')}</p>
      ) : (
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <SortTh id="status" {...th}>
                  {t('판정')}
                </SortTh>
                <SortTh id="model" {...th}>
                  {t('모델명')}
                </SortTh>
                <SortTh id="drive" {...th}>
                  {t('구동')}
                </SortTh>
                <SortTh id="mass" num {...th}>
                  {t('축 질량')}
                </SortTh>
                <SortTh id="speed" {...th}>
                  {t('속도')}
                </SortTh>
                <SortTh id="accel" {...th}>
                  {t('가속도')}
                </SortTh>
                <SortTh id="force" {...th}>
                  {t('이송력')}
                </SortTh>
                {torqueColumn && (
                  <SortTh id="torque" {...th}>
                    {t('구동 토크')}
                  </SortTh>
                )}
                <SortTh id="fv" {...th}>
                  {t('가이드 fv')}
                </SortTh>
              </tr>
            </thead>
            <tbody>
              {rows.map((e) => (
                <tr
                  key={e.axis.id}
                  className={e.axis.id === selectedId ? 'selected' : ''}
                  onClick={() => onSelect(e.axis.id)}
                  tabIndex={0}
                  onKeyDown={(k) => k.key === 'Enter' && onSelect(e.axis.id)}
                >
                  <td>
                    <StatusBadge status={e.status} />
                  </td>
                  <td className="model">{e.order.model}</td>
                  <td>{t(driveLabel[e.axis.drive])}</td>
                  <td className="num">{fmt(e.axisMass, 1)} kg</td>
                  <td>
                    <Ratio ratio={ratioOf(e, '속도')} warnAt={1} />
                  </td>
                  <td>
                    <Ratio ratio={ratioOf(e, '가속도')} warnAt={1} />
                  </td>
                  <td>
                    <Ratio ratio={forceRatio(e)} />
                  </td>
                  {torqueColumn && (
                    <td>
                      <Ratio ratio={ratioOf(e, '구동 토크')} />
                    </td>
                  )}
                  <td>
                    <Ratio ratio={guideRatio(e)} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {selected && (
        <div className="detail">
          <CollapseTitle open={detailOpen} onToggle={() => setDetailOpen(!detailOpen)}>
            {t('{model} 세부사항', { model: selected.order.model })}
          </CollapseTitle>
          {detailOpen && (
            <>
              <CheckTable checks={axisDetailChecks(selected)} />
              <InfoList items={axisDetailInfo(selected)} />
            </>
          )}
        </div>
      )}
      {guide && (
        <div className="detail">
          <CollapseTitle open={guideOpen} onToggle={() => setGuideOpen(!guideOpen)}>
            {t('{model} 세부사항', { model: guide.model })}
          </CollapseTitle>
          {guideOpen && (
            <>
              <CheckTable checks={guide.checks} />
              <InfoList items={guide.info} />
            </>
          )}
        </div>
      )}
    </section>
  )
}

function InfoList({ items }: { items: AxisEvaluation['info'] }) {
  const t = useT()
  if (items.length === 0) return null
  return (
    <InfoTable
      rows={items.map((i) => ({
        label: i.label,
        value: i.text ?? `${fmt(i.value, 3)} ${i.unit}`,
        note: i.note && t(i.note, i.noteArgs),
        alert: i.alert,
      }))}
    />
  )
}
