/**
 * Under the spacing of the inner outlines: how many are drawn and open at the printed size,
 * the spacings that keep every one open, and a spacing to try before keeping it.
 */
import { useEffect, useMemo } from 'react';
import type { Design, Scene } from '../../core/types';
import { updateDesign as update } from '../store';
import { setEditorUI, useEditorUI } from '../runtime';
import { useT } from '../i18n';
import { Icon } from '../components/Icon';
import { applyInsetTrial, checkInsets, insetStatus, openingText, withInsetTrial, type InsetTrial } from '../insetOps';

const mm = (v: number) => String(+v.toFixed(3));
/** a limit shown with three decimals, rounded towards the inside of the range */
const up = (v: number) => mm(Math.ceil(v * 1000 - 1e-6) / 1000);
const down = (v: number) => mm(Math.floor(v * 1000 + 1e-6) / 1000);

export function InsetCheck({ design, scene }: { design: Design; scene: Scene }) {
  const t = useT();
  const trial = useEditorUI((s) => s.insetTrial);
  const spot = useEditorUI((s) => s.insetSpot);
  const shown = useMemo(() => (trial ? withInsetTrial(design, trial) : design), [design, trial]);
  const check = useMemo(() => checkInsets(shown, scene), [shown, scene]);
  // nothing tried stays on the drawing once the control is gone
  useEffect(() => () => setEditorUI({ insetTrial: null, insetSpot: false }), []);
  // any edit (the slider, undo, another control) ends what was being tried, so that the drawing follows it
  useEffect(() => setEditorUI({ insetTrial: null }), [design]);
  if (!check) return null;
  const r = check.report;

  const { text: status, ok } = insetStatus(check, t);

  const drawn = r.every.filter((c) => c.drawn > 0);
  const smallest = drawn.length ? Math.min(...drawn.map((c) => c.openMm)) : null;
  const detail = check.doubled
    ? t('insets.doubled')
    : t('insets.detail', { strip: mm(r.stripMm), open: smallest !== null ? openingText(smallest) : '–', line: mm(r.lineMm), inset: mm(r.insetMm) });
  // the opening an offer would leave in the smallest cells
  const rMin = Math.min(...r.every.map((c) => c.rMm));
  const opening = (gapMm: number, insetMm = r.insetMm, grow = 1) => {
    return openingText(rMin * grow - r.count * gapMm - insetMm / 2);
  };

  const tryIt = (x: InsetTrial) => setEditorUI({ insetTrial: x, insetSpot: true });
  const keep = () => {
    if (!trial) return;
    update((d) => applyInsetTrial(d, trial));
    setEditorUI({ insetTrial: null });
  };
  const cancel = () => setEditorUI({ insetTrial: null });

  const fix = check.remedy;
  const grown = fix?.grow ? withInsetTrial(design, { centreMm: Math.round(check.centreMm * fix.grow.factor * 10) / 10, gapMm: fix.grow.gapMm }) : null;

  return (
    <div className="inset-check" aria-live="polite">
      <button
        type="button"
        className={`inset-status${ok ? ' is-ok' : ' is-warn'}${spot ? ' is-on' : ''}`}
        aria-pressed={spot}
        onClick={() => setEditorUI({ insetSpot: !spot })}
        title={t('insets.showCells')}
      >
        <Icon name={ok ? 'checkCircle' : 'warn'} size={18} />
        <span className="inset-status-text">
          <span className="inset-status-main">{status}</span>
          <span className="inset-status-sub">{detail}</span>
        </span>
        <Icon name="target" size={18} />
      </button>

      {check.restyled && !check.doubled && <p className="inset-held">{t('insets.restyled')}</p>}

      {!check.doubled && r.range && !trial && (
        <p className="inset-range">
          {t('insets.range', { lo: up(r.range.loMm), hi: down(r.range.hiMm) })}
          {check.tryGap !== null && (
            <button type="button" className="text-btn small" onClick={() => tryIt({ gapMm: check.tryGap! })}>
              {t('insets.try', { mm: mm(check.tryGap), open: opening(check.tryGap) })}
            </button>
          )}
        </p>
      )}

      {!check.doubled && !r.range && !trial && (
        <div className="inset-none">
          <p>{t('insets.none', { open: down(r.limits.hiMm), stroke: up(r.limits.loMm) })}</p>
          {fix?.line && (
            <button type="button" className="text-btn small" onClick={() => tryIt({ gapMm: fix.line!.gapMm, lineMm: fix.line!.lineMm })}>
              {t('insets.tryLine', { line: mm(fix.line.lineMm), gap: mm(fix.line.gapMm), open: opening(fix.line.gapMm, fix.line.insetMm) })}
            </button>
          )}
          {fix?.grow && grown &&
            (design.keepWidth ? (
              <p className="inset-held">{t('insets.growHeld', { centre: (Math.round(check.centreMm * fix.grow.factor * 10) / 10).toFixed(1), size: mm(design.sizeMm) })}</p>
            ) : (
              <button
                type="button"
                className="text-btn small"
                onClick={() => tryIt({ gapMm: fix.grow!.gapMm, centreMm: Math.round(check.centreMm * fix.grow!.factor * 10) / 10 })}
              >
                {t('insets.tryGrow', {
                  centre: mm(Math.round(check.centreMm * fix.grow.factor * 10) / 10),
                  gap: mm(fix.grow.gapMm),
                  size: grown.sizeMm.toFixed(1),
                  open: opening(fix.grow.gapMm, r.insetMm, fix.grow.factor),
                })}
              </button>
            ))}
        </div>
      )}

      {trial && (
        <div className="inset-trial" role="group" aria-label={t('insets.trying')}>
          <span className="inset-trial-text">
            {t('insets.trying')}: {[
              t('insets.trialGap', { mm: mm(trial.gapMm) }),
              trial.lineMm !== undefined ? t('insets.trialLine', { mm: mm(trial.lineMm) }) : null,
              trial.centreMm !== undefined ? t('insets.trialCentre', { mm: mm(trial.centreMm), size: shown.sizeMm.toFixed(1) }) : null,
            ].filter(Boolean).join(' · ')}
          </span>
          <span className="inset-trial-actions">
            <button type="button" className="btn btn--tinted" onClick={cancel}>
              {t('common.cancel')}
            </button>
            <button type="button" className="btn btn--filled" onClick={keep}>
              <Icon name="check" size={16} />
              {t('insets.keep')}
            </button>
          </span>
        </div>
      )}
    </div>
  );
}
