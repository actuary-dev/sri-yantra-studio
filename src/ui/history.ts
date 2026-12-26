/**
 * The browser's (or phone's) Back button: an open design is one step in the history, so
 * Back closes what is open over the drawing, then the design, and only then leaves the app.
 */
import { studio } from './store';
import { editorUI, setEditorUI } from './runtime';

/** id of the design the current history step stands for (null = the gallery) */
const stepOf = (state: unknown): string | null => {
  const id = state && typeof state === 'object' ? (state as { yantra?: unknown }).yantra : null;
  return typeof id === 'string' ? id : null;
};

/** Close the topmost thing that covers the drawing; false when there is none. */
function closeOverlay(): boolean {
  const ui = editorUI.getState();
  if (ui.exportOpen || ui.helpOpen) setEditorUI({ exportOpen: false, helpOpen: false });
  else if (ui.fitOpen) setEditorUI({ fitOpen: false, fitPick: null, preview: null });
  else if (ui.arrangeOpen) setEditorUI({ arrangeOpen: false, preview: null });
  // on a wide screen the panel stands beside the drawing and is always there
  else if (ui.panel && !window.matchMedia('(min-width: 900px)').matches) setEditorUI({ panel: null });
  else return false;
  return true;
}

export function followHistory(): void {
  /** a step back asked for here has not happened yet */
  let leaving = false;
  const goBack = () => {
    leaving = true;
    history.back();
  };

  // reloaded while a design was open: the app starts in the gallery, so drop that step
  if (stepOf(history.state)) goBack();

  studio.subscribe((s, prev) => {
    if (s.screen === prev.screen) return;
    const here = stepOf(history.state);
    if (s.screen === 'editor' && s.design) {
      const step = { yantra: s.design.id };
      if (here && !leaving) history.replaceState(step, '');
      else if (!here) history.pushState(step, '');
    } else if (here && !leaving) goBack();
  });

  window.addEventListener('popstate', (e) => {
    const wasLeaving = leaving;
    leaving = false;
    const id = stepOf(e.state);
    const { screen, design, library, open, close } = studio.getState();
    if (!id && screen === 'editor' && design) {
      // a design opened before our own step back arrived, or something over the drawing was closed: still open
      if (wasLeaving || closeOverlay()) history.pushState({ yantra: design.id }, '');
      else close();
    } else if (id && screen === 'gallery') {
      // Forward: open the design again if it was saved
      const saved = library.find((d) => d.id === id);
      if (saved) open(saved);
      else goBack();
    }
  });
}
