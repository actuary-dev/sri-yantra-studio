/** ACCURACY: what nearly-but-not-exactly meets, the symmetry of the figure, the directions of its lines, angle guides. */
import { useMemo } from 'react';
import { analyse } from '../../core';
import { ALL_TOL_MM, applyExact, exactJob, exactSummary, jobCount, tidyCounts } from '../exactOps';
import { setEditorUI, showToast } from '../runtime';
import { updateDesign as update } from '../store';
import { useT, type TKey } from '../i18n';
import type { PanelProps } from '../Editor';
import { Group, Row, Block, Chips, ButtonRow } from '../components/List';
import { Switch } from '../components/Switch';
import { Icon } from '../components/Icon';

const RADIAL = [0, 90, 60, 45, 36, 30, 22.5, 15];

const fmtMm = (mm: number) => (mm < 0.001 ? `${mm.toExponential(1)} mm` : `${mm.toFixed(mm < 0.1 ? 4 : 3)} mm`);
const fmtDeg = (d: number) => `${+d.toFixed(2)}°`;

export function CheckPanel({ design, scene }: PanelProps) {
  const t = useT();
  const r = useMemo(() => analyse(scene.lines, scene.rounds), [scene.lines, scene.rounds]);
  const misses = r.nearMisses;
  const ok = misses.length === 0;
  const sym = r.symmetry;
  const symParts = [sym.mirrorX ? t('check.mirrorX') : null, sym.mirrorY ? t('check.mirrorY') : null, sym.turns > 1 ? t('check.turns', { n: sym.turns }) : null].filter(Boolean);
  const shown = r.directions.slice(0, 16);
  const radial = design.guides.radialDeg ?? 0;

  return (
    <>
      <h3 className="group-title" style={{ marginTop: 18 }}>{t('check.title')}</h3>
      {r.lineCount === 0 ? (
        <p className="panel-intro">{t('check.none')}</p>
      ) : (
        <div className={`accuracy${ok ? ' is-ok' : ' is-bad'}`}>
          <div className="accuracy-head">
            <Icon name={ok ? 'checkCircle' : 'warn'} size={30} />
            <div>
              <div className="accuracy-title">{ok ? t('check.ok') : t('check.bad', { n: misses.length })}</div>
              <div className="accuracy-sub">
                {ok ? t('check.okSub', { n: r.lineCount }) : t('check.worst', { mm: fmtMm(misses[0].error * scene.unitMm) })}
                {r.complete ? '' : ` · ${t('check.tooMany')}`}
              </div>
            </div>
          </div>
          {!ok && (
            <dl className="accuracy-list">
              {misses.slice(0, 6).map((m, i) => (
                <div key={i}>
                  <dt>
                    {t(`check.${m.kind}` as TKey)} · {t('check.where', { x: (m.x * scene.unitMm).toFixed(1), y: (-m.y * scene.unitMm).toFixed(1) })}
                  </dt>
                  <dd>{fmtMm(m.error * scene.unitMm)}</dd>
                </div>
              ))}
            </dl>
          )}
          <dl className="accuracy-list">
            <div>
              <dt>{t('check.symmetry')}</dt>
              <dd>{symParts.length ? symParts.join(' · ') : t('check.noSym')}</dd>
            </div>
            {sym.mirrorXError !== null && (
              <div>
                <dt>{t('check.nearMirror')}</dt>
                <dd>{fmtMm(sym.mirrorXError * scene.unitMm)}</dd>
              </div>
            )}
            <div>
              <dt>{t('check.directions')}</dt>
              <dd>
                {shown.map(fmtDeg).join(', ')}
                {r.directions.length > shown.length ? ' …' : ''}
                {r.angleGrid ? ` · ${t('check.grid', { n: r.angleGrid })}` : ''}
              </dd>
            </div>
          </dl>
        </div>
      )}
      <TidyAll design={design} scene={scene} />
      <Group footer={t('check.hint')}>
        <Row label={t('check.mark')} icon={<span className="dot" style={{ background: '#e67e22' }} />}>
          <Switch label={t('check.mark')} checked={!!design.guides.checks} onChange={(v) => update((d) => { d.guides.checks = v; })} />
        </Row>
      </Group>
      <Group title={t('guides.radial')} footer={t('guides.radialHint')}>
        <Block>
          <Chips<number>
            label={t('guides.radial')}
            value={radial}
            onChange={(v) => update((d) => { d.guides.radialDeg = v; })}
            options={RADIAL.map((d) => ({ value: d, label: d === 0 ? t('guides.radialOff') : `${d}°` }))}
          />
        </Block>
      </Group>
    </>
  );
}

/**
 * Three separate actions (see core/exact.ts): make near misses exact; tidy slips of the finger, only
 * when asked; pick shapes drawn twice so the maker can decide. Nothing is ever deleted from here.
 */
function TidyAll({ design, scene }: PanelProps) {
  const t = useT();
  const jobs = useMemo(() => {
    try {
      return { fix: exactJob(design, scene, null, ALL_TOL_MM), tidy: exactJob(design, scene, null, ALL_TOL_MM, 'tidy') };
    } catch {
      return null;
    }
  }, [design, scene]);
  const n = jobCount(jobs?.fix ?? null);
  const nTidy = jobCount(jobs?.tidy ?? null);
  const twice = jobs?.tidy.twice ?? [];
  if (!n && !nTidy && !twice.length) return null;
  return (
    <Group footer={n ? t('exact.hint') : t('tidy.hint')}>
      {n > 0 && (
        <ButtonRow
          accent
          icon={<Icon name="sparkle" />}
          label={t('exact.allN', { n })}
          sub={t('exact.sub')}
          onClick={() => {
            const r = applyExact(exactJob(design, scene, null, ALL_TOL_MM));
            showToast(exactSummary(r, t), r.left.length ? 'info' : 'success', 4200);
          }}
        />
      )}
      {nTidy > 0 && (
        <ButtonRow
          icon={<Icon name="ruler" />}
          label={t('tidy.all', { n: nTidy })}
          sub={tidyCounts(jobs?.tidy ?? null, t)}
          onClick={() => {
            const r = applyExact(exactJob(design, scene, null, ALL_TOL_MM, 'tidy'));
            showToast(exactSummary(r, t), r.left.length ? 'info' : 'success', 4200);
          }}
        />
      )}
      {twice.length > 0 && (
        <ButtonRow
          icon={<Icon name="duplicate" />}
          label={t('tidy.twiceN', { n: twice.length })}
          onClick={() => {
            setEditorUI({ sel: twice });
            showToast(t('tidy.twiceHint'), 'info', 4200);
          }}
        />
      )}
    </Group>
  );
}
