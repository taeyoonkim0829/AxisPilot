import { useDeferredValue, useEffect, useMemo, useState } from 'react'
import { defaultComboOptions, type ComboOptions } from './cad/combo'
import { defaultGantry, initialGantrySettings, type GantryInputs, type GantrySettings } from './calc/gantry'
import { defaultPress, defaultSettings, type Requirements, type Settings } from './calc/types'
import { LangProvider, storedLang, storeLang, useT, type Lang } from './i18n'
import { computeSelection, noPicks, type Picks } from './selection'
import { AxisSteps } from './ui/AxisSteps'
import { ErrorBoundary } from './ui/ErrorBoundary'
import { GantryInputPanel } from './ui/GantryInputPanel'
import { Footer } from './ui/Footer'
import { GantryWorkspace, type GantryState } from './ui/GantryWorkspace'
import { InputPanel } from './ui/InputPanel'
import type { ProfileView } from './ui/ProfileChart'
import { Report } from './ui/Report'
import { modeHash, type AppMode } from './ui/ModeSwitch'
import { AppHeader } from './ui/AppHeader'
import { CompareWorkspace } from './ui/CompareWorkspace'
import { QuickDrawingWorkspace } from './ui/QuickDrawingWorkspace'
import { RouteRail } from './ui/RouteRail'
import { useReportExport } from './ui/useReportExport'
import type { Shared, SingleShare } from './share'
import { isStaleBuild, STALE_BUILD_NOTICE } from './ui/staleBuild'
import { track } from './analytics'

const initialRequirements: Requirements = {
  stroke: 500,
  velocity: 0.5,
  acceleration: 2,
  jerk: 50,
  payload: 10,
  cog: { x: 0, y: 0, z: 50 },
  mounting: 'floor',
  press: defaultPress,
}

interface Inputs {
  req: Requirements
  settings: Settings
  setReq: (req: Requirements) => void
  setSettings: (settings: Settings) => void
  lang: Lang
}

/** The screen from the address (`modeHash`: #gantry, #compare-axis, #compare-motor, #quick-drawing), else the single axis. */
const modeFromHash = (): AppMode =>
  (Object.keys(modeHash) as AppMode[]).find((m) => modeHash[m] && `#${modeHash[m]}` === window.location.hash) ?? 'single'

function useMode(initial?: AppMode): [AppMode, (mode: AppMode) => void] {
  const [mode, setModeState] = useState<AppMode>(initial ?? modeFromHash)
  useEffect(() => {
    const onHash = () => setModeState(modeFromHash())
    window.addEventListener('hashchange', onHash)
    return () => window.removeEventListener('hashchange', onHash)
  }, [])
  const setMode = (next: AppMode) => {
    window.location.hash = modeHash[next]
    track('screen_switch', { screen: next })
    setModeState(next)
    window.scrollTo(0, 0)
  }
  return [mode, setMode]
}

/** `shared`: the calculation a shared link opened (`share.ts`), its screen shown with its inputs and choices */
export default function App({ shared = null }: { shared?: Shared | null }) {
  const [lang, setLang] = useState<Lang>(storedLang)
  useEffect(() => storeLang(lang), [lang])
  const single = shared?.mode === 'single' ? shared : null
  const gantryShared = shared?.mode === 'gantry' ? shared : null
  const [req, setReq] = useState(single?.req ?? initialRequirements)
  const [settings, setSettings] = useState<Settings>(single?.settings ?? { ...defaultSettings, jerkLevel: 'medium' })
  const [mode, setMode] = useMode(shared?.mode)
  // Both screens keep their inputs while the other one is shown.
  const [gantry, setGantry] = useState<GantryInputs>(gantryShared?.gantry ?? defaultGantry)
  const [gantrySettings, setGantrySettings] = useState<GantrySettings>(
    () =>
      gantryShared?.gantrySettings ?? {
        x: { ...initialGantrySettings.x, jerkLevel: 'medium' },
        y: { ...initialGantrySettings.y, jerkLevel: 'medium' },
        z: { ...initialGantrySettings.z, jerkLevel: 'medium' },
      },
  )
  const inputs: Inputs = { req, settings, setReq, setSettings, lang }
  const gantryState: GantryState = { gantry, setGantry, gantrySettings, setGantrySettings, lang }

  // A failing calculation or chart must not blank the page: the inputs stay, and editing one retries.
  return (
    <LangProvider value={lang}>
      <AppHeader mode={mode} onMode={setMode} lang={lang} onLang={setLang} />
      {mode === 'compareAxis' || mode === 'compareMotor' ? (
        <ErrorBoundary key={mode} resetKeys={[lang]} fallback={(error, retry) => <ErrorPanel error={error} retry={retry} />}>
          <CompareWorkspace kind={mode === 'compareAxis' ? 'axis' : 'motor'} />
        </ErrorBoundary>
      ) : mode === 'quickDrawing' ? (
        <ErrorBoundary key={mode} resetKeys={[lang]} fallback={(error, retry) => <ErrorPanel error={error} retry={retry} />}>
          <QuickDrawingWorkspace />
        </ErrorBoundary>
      ) : mode === 'single' ? (
        <ErrorBoundary key="single" resetKeys={[req, settings, lang]} fallback={(error, retry) => <Fallback {...inputs} error={error} retry={retry} />}>
          <Workspace {...inputs} shared={single} />
        </ErrorBoundary>
      ) : (
        <ErrorBoundary
          key="gantry"
          resetKeys={[gantry, gantrySettings, lang]}
          fallback={(error, retry) => <GantryFallback {...gantryState} error={error} retry={retry} />}
        >
          <GantryWorkspace {...gantryState} shared={gantryShared} />
        </ErrorBoundary>
      )}
    </LangProvider>
  )
}

/** The page after an error: the inputs and an error notice in place of the results. */
function Fallback({ req, settings, setReq, setSettings, lang, error, retry }: Inputs & { error: Error; retry: () => void }) {
  return (
    <div className="app">
      <main className="layout">
        <InputPanel req={req} settings={settings} onReq={setReq} onSettings={setSettings} />
        <div className="results">
          <RouteRail axis={null} drive={null} kit={null} onExport={() => {}} exporting={false} lang={lang} />
          <ErrorPanel error={error} retry={retry} />
          <Footer />
        </div>
      </main>
    </div>
  )
}

function GantryFallback({ gantry, setGantry, gantrySettings, setGantrySettings, lang, error, retry }: GantryState & { error: Error; retry: () => void }) {
  return (
    <div className="app">
      <main className="layout">
        <GantryInputPanel gantry={gantry} onGantry={setGantry} settings={gantrySettings} onSettings={setGantrySettings} />
        <div className="results">
          <RouteRail axis={null} drive={null} kit={null} onExport={() => {}} exporting={false} lang={lang} />
          <ErrorPanel error={error} retry={retry} />
          <Footer />
        </div>
      </main>
    </div>
  )
}

/** An error notice in place of the results. */
function ErrorPanel({ error, retry }: { error: Error; retry: () => void }) {
  const t = useT()
  if (isStaleBuild(error))
    return (
      <section className="panel error-panel" role="alert">
        <h2>{t(STALE_BUILD_NOTICE)}</h2>
        <button type="button" className="error-retry" onClick={() => window.location.reload()}>
          {t('새로 고침')}
        </button>
      </section>
    )
  return (
    <section className="panel error-panel" role="alert">
      <h2>{t('계산 중 오류가 발생했습니다')}</h2>
      <p>{t('입력값을 바꾸면 다시 계산합니다. 같은 오류가 계속되면 페이지를 새로고침하세요.')}</p>
      <pre className="error-message">{error.message}</pre>
      <button type="button" className="error-retry" onClick={retry}>
        {t('다시 시도')}
      </button>
    </section>
  )
}

function Workspace({ req, settings, setReq, setSettings, lang, shared }: Inputs & { shared: SingleShare | null }) {
  const [picks, setPicks] = useState<Picks>(shared?.picks ?? noPicks)
  // Motion profile view (왕복 / 전진 / 복귀); the PDF prints the same view
  const [profileView, setProfileView] = useState<ProfileView>(shared?.profileView ?? 'cycle')
  // step 5 assembly orientation (parallel kit side, motor connector), printed in the report
  const [assembly, setAssembly] = useState<ComboOptions>(shared?.assembly ?? defaultComboOptions)

  const deferredReq = useDeferredValue(req)
  const deferredSettings = useDeferredValue(settings)
  const sel = useMemo(() => computeSelection(deferredReq, deferredSettings, picks), [deferredReq, deferredSettings, picks])
  const { selectedAxis, selectedDrive, selectedKitEval } = sel

  // PDF export: the report is mounted off screen only while the PDF is being made.
  const { exporting, start: startExport, reportRef } = useReportExport(lang, selectedAxis?.order.model ?? null, () => ({
    mode: 'single',
    req,
    settings,
    picks,
    profileView,
    assembly,
  }))

  return (
    <>
      <div className="app">
        <main className="layout">
          <InputPanel req={req} settings={settings} onReq={setReq} onSettings={setSettings} axisFamily={selectedAxis?.axis.family} />
          <div className="results">
            <RouteRail
              axis={selectedAxis}
              drive={selectedDrive}
              kit={selectedKitEval}
              gearbox={settings.useGearbox}
              onExport={startExport}
              exporting={exporting}
              lang={lang}
            />
            <AxisSteps
              sel={sel}
              req={deferredReq}
              calcSettings={deferredSettings}
              settings={settings}
              onSettings={setSettings}
              picks={picks}
              onPicks={setPicks}
              profileView={profileView}
              onProfileView={setProfileView}
              assembly={assembly}
              onAssembly={setAssembly}
            />
            <Footer />
          </div>
        </main>
      </div>
      {exporting && selectedAxis && (
        <div className="report-stage" ref={reportRef} aria-hidden="true">
          <Report
            req={deferredReq}
            settings={deferredSettings}
            axis={selectedAxis}
            drive={selectedDrive}
            kitMatch={sel.kitMatch}
            kit={selectedKitEval}
            profileView={profileView}
            assembly={assembly}
          />
        </div>
      )}
    </>
  )
}
