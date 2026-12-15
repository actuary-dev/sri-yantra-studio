/** Root component: screen routing (just state), error boundary, toasts. */
import { useEffect } from 'react';
import { studio, useStudio } from './store';
import { saveBackupFile } from './files';
import { showToast } from './runtime';
import { useLang, useT } from './i18n';
import { Gallery } from './Gallery';
import { Editor } from './Editor';
import { ErrorBoundary } from './components/ErrorBoundary';
import { ToastHost } from './components/Toast';

function Crash({ error, reset }: { error: Error; reset(): void }) {
  const t = useT();
  return (
    <div className="crash" role="alert">
      <h1>{t('error.title')}</h1>
      <p>{t(studio.getState().saveFailed ? 'error.bodyUnsaved' : 'error.body')}</p>
      <p className="muted small">{error.message}</p>
      <div className="crash-actions">
        <button type="button" className="btn btn--filled" onClick={reset}>
          {t('common.retry')}
        </button>
        <button type="button" className="btn btn--tinted" onClick={() => location.reload()}>
          {t('error.reload')}
        </button>
      </div>
    </div>
  );
}

/** Everything in memory that a failed save may not have written: the open design first, then the list. */
function unsavedCopy() {
  const { design, library } = studio.getState();
  return design ? [design, ...library.filter((d) => d.id !== design.id)] : library;
}

/** Stays up while this device's storage refuses to save, so work is never thought safe when it is not. */
function SaveFailedBar() {
  const t = useT();
  const failed = useStudio((s) => s.saveFailed);
  if (!failed) return null;
  return (
    <div className="save-bar" role="alert">
      <span className="save-bar-text">{t('save.failed')}</span>
      <span className="save-bar-actions">
        <button
          type="button"
          className="btn btn--tinted"
          onClick={() => {
            studio.getState().retrySave();
            const ok = !studio.getState().saveFailed;
            showToast(t(ok ? 'save.ok' : 'save.stillFailed'), ok ? 'success' : 'error', 4200);
          }}
        >
          {t('save.retry')}
        </button>
        <button
          type="button"
          className="btn btn--filled"
          onClick={() => {
            saveBackupFile(unsavedCopy()).catch((e: unknown) => showToast(String(e), 'error'));
          }}
        >
          {t('save.download')}
        </button>
      </span>
    </div>
  );
}

export function App() {
  const screen = useStudio((s) => s.screen);
  const hasDesign = useStudio((s) => s.design !== null);
  const lang = useLang();
  useEffect(() => {
    document.documentElement.lang = lang;
  }, [lang]);
  return (
    <>
      <ErrorBoundary resetKey={screen} fallback={(e, reset) => <Crash error={e} reset={reset} />}>
        {screen === 'editor' && hasDesign ? <Editor /> : <Gallery />}
      </ErrorBoundary>
      <SaveFailedBar />
      <ToastHost />
    </>
  );
}
