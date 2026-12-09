import { lazy, Suspense } from 'react'
import type { Combo } from '../cad/combo'
import { useT } from '../i18n'
import { useTheme } from './theme'
import { STALE_BUILD_NOTICE } from './staleBuild'
import type { useComboPreview } from './useComboPreview'
import { track } from '../analytics'

const ComboViewer = lazy(() => import('./ComboViewer'))

/** 3D 미리보기 / STEP / DXF / PDF buttons, progress and errors, and the viewer of a `useComboPreview` build. */
export function ComboPreviewPanel<C extends Combo>({
  state,
  ready,
  onStep,
  onDxf,
  onPdf,
}: {
  state: ReturnType<typeof useComboPreview<C>>
  ready: boolean
  onStep: () => void
  onDxf: () => void
  /** the same 2D drawing as a PDF */
  onPdf: () => void
}) {
  const t = useT()
  const [theme] = useTheme()
  const { preview, busy, error, shown, shownRoles, stale, showPreview } = state
  return (
    <div className="drawing-groups">
      <div className="drawing-group">
        <div className="drawing-actions">
          <span className="drawing-group-label">{t('3D 미리보기')}</span>
          <button type="button" className={`action-btn${stale ? ' stale' : ''}`} onClick={showPreview} disabled={!ready || busy != null}>
            {t(preview ? '미리보기 새로 고침' : '미리보기')}
          </button>
          {busy ? <span className="muted">{busy}</span> : stale && <span className="stale-note">{t('선택이 바뀌었습니다. 미리보기 새로 고침을 누르세요.')}</span>}
        </div>
        {error === STALE_BUILD_NOTICE ? (
          <p className="fail-text small-print">
            {t(STALE_BUILD_NOTICE)}{' '}
            <button type="button" className="action-btn" onClick={() => window.location.reload()}>
              {t('새로 고침')}
            </button>
          </p>
        ) : (
          error && <p className="fail-text small-print">{t('도면을 만들지 못했습니다: {error}', { error })}</p>
        )}
        {preview && shown && (
          <Suspense fallback={<p className="muted small-print">{t('3D 뷰어를 불러오는 중…')}</p>}>
            {/* key: the edge colour comes from the theme when the viewer is built */}
            <ComboViewer key={theme} meshes={shown.meshes} roles={shownRoles} cog={state.cog ? shown.combo.cog : null} />
          </Suspense>
        )}
      </div>
      <div className="drawing-group drawing-actions">
        <span className="drawing-group-label">{t('내보내기')}</span>
        <button type="button" className="action-btn" title={t('3D 모델 (STEP)')} onClick={() => { track('drawing_step_export'); onStep() }} disabled={!ready || busy != null}>
          STEP
        </button>
        <button type="button" className="action-btn" title={t('2D 도면 (DXF)')} onClick={() => { track('drawing_dxf_export'); onDxf() }} disabled={!ready || busy != null}>
          DXF
        </button>
        <button type="button" className="action-btn" title={t('2D 도면 (PDF)')} onClick={() => { track('drawing_pdf_export'); onPdf() }} disabled={!ready || busy != null}>
          PDF
        </button>
      </div>
    </div>
  )
}
