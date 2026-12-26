import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './ui/App';
import { DESIGNS_KEY, studio } from './ui/store';
import { ensureShaper } from './ui/runtime';
import { followHistory } from './ui/history';
import { FONT_FILES } from './text';
import './ui/styles.css';

/** @font-face rules with document-relative URLs, so the app also works from a sub-path. */
function declareFonts() {
  const fallback: Record<string, { label: string; file: string }> = {
    tiro: { label: 'Tiro Devanagari Sanskrit', file: 'fonts/TiroDevanagariSanskrit-Regular.ttf' },
    'noto-sans': { label: 'Noto Sans Devanagari', file: 'fonts/NotoSansDevanagari-Regular.ttf' },
    'noto-serif': { label: 'Noto Serif Devanagari', file: 'fonts/NotoSerifDevanagari-Regular.ttf' },
  };
  let files: Record<string, { label: string; file: string }> = fallback;
  try {
    if (FONT_FILES && Object.keys(FONT_FILES).length) files = FONT_FILES;
  } catch {
    /* use fallback */
  }
  const css = Object.values(files)
    .map(
      (f) =>
        `@font-face{font-family:'${f.label}';src:url('${new URL(f.file, document.baseURI).href}') format('truetype');font-display:swap;font-weight:400;font-style:normal;}`,
    )
    .join('\n');
  const style = document.createElement('style');
  style.setAttribute('data-fonts', '');
  style.textContent = css;
  document.head.appendChild(style);
}

declareFonts();
followHistory();

// start loading HarfBuzz + fonts right away; the canvas uses native text until it is ready
void ensureShaper();

// never lose work when the app is closed or sent to the background
const flush = () => studio.flush();
window.addEventListener('pagehide', flush);
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') flush();
  else studio.sync();
});
// the same app open in another tab: show what it saves, and never write over it
window.addEventListener('storage', (e) => {
  if (e.key === DESIGNS_KEY) studio.sync({ live: true });
});
window.addEventListener('pageshow', (e) => {
  if (e.persisted) studio.sync();
});
// work that could not be written to this device: ask before the page goes
window.addEventListener('beforeunload', (e) => {
  flush();
  if (studio.getState().saveFailed) {
    e.preventDefault();
    e.returnValue = '';
  }
});

if (import.meta.env.PROD) {
  import('virtual:pwa-register')
    // reload as soon as a new version is ready, so a deploy is never hidden behind a stale cache
    .then(({ registerSW }) => registerSW({ immediate: true, onNeedRefresh: () => window.location.reload() }))
    .catch((e) => console.warn('Service worker not registered', e));
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
