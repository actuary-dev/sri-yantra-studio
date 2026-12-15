/**
 * "Fit exactly": say where the apex is, where the base is and how wide the triangle is — by a number
 * in millimetres or by tapping a line or crossing on the drawing — and, if wanted, a crossing that one
 * of its sides must pass through exactly. The triangle is worked out and shown before it is changed.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { drawnApexAngle, centreOf, distToSegment, fitTriangle, isTriangle, levelReader, type FitSpec, type Picked, type Pt } from '../core';
import type { Design, Scene, ShapeFigure } from '../core/types';
import { editorUI, setEditorUI, showToast, useEditorUI } from './runtime';
import { putShapes, shapesOf } from './shapeOps';
import { collectSnaps, nearestPoint } from './snap';
import { useT, type TKey } from './i18n';
import { Sheet } from './components/Sheet';
import { Segmented } from './components/Segmented';
import { NumberField } from './components/NumberField';
import { Group, Row, Block, ButtonRow } from './components/List';
import { Icon } from './components/Icon';

type ApexMode = 'keep' | 'at' | 'on';
type BaseMode = 'keep' | 'at' | 'height' | 'on';
type WidthMode = 'keep' | 'width' | 'angle';
type Change = 'width' | 'apex' | 'base';

/** What a tap picks while the fit sheet asks for a place: a crossing or corner if one is near, else a straight line. */
export function pickAt(design: Design, scene: Scene, x: number, y: number, s: number, pointsOnly: boolean): Picked | null {
  const sel = editorUI.getState().sel;
  const sriId = centreOf(design).find((f) => f.type === 'sri')?.id ?? null;
  const snaps = collectSnaps(scene, new Set(sel), sriId, 0.05);
  const p = { x, y };
  const pt = nearestPoint(p, snaps, 22 / s);
  if (pt) return { kind: 'point', p: pt.p };
  if (pointsOnly) return null;
  let best: { a: Pt; b: Pt; d: number } | null = null;
  for (const [a, b] of snaps.segs) {
    const d = distToSegment(p, a, b);
    if (d <= 16 / s && (!best || d < best.d)) best = { a, b, d };
  }
  return best ? { kind: 'line', a: best.a, b: best.b } : null;
}

export function FitSheet({ design, scene, bottomOffset, topReserve }: { design: Design; scene: Scene | null; bottomOffset: number; topReserve: number }) {
  const t = useT();
  const open = useEditorUI((s) => s.fitOpen);
  const picking = useEditorUI((s) => s.fitPick);
  const picked = useEditorUI((s) => s.fitPicked);
  const sel = useEditorUI((s) => s.sel);
  const shape = useMemo(() => {
    const s = shapesOf(design, sel);
    return s.length === 1 && isTriangle(s[0]) ? s[0] : null;
  }, [design, sel]);
  const u = scene?.unitMm ?? 1;

  const [apex, setApex] = useState<ApexMode>('keep');
  const [apexMm, setApexMm] = useState(0);
  const [apexPick, setApexPick] = useState<Picked | null>(null);
  const [base, setBase] = useState<BaseMode>('keep');
  const [baseMm, setBaseMm] = useState(0);
  const [heightMm, setHeightMm] = useState(0);
  const [basePick, setBasePick] = useState<Picked | null>(null);
  const [width, setWidth] = useState<WidthMode>('keep');
  const [widthMm, setWidthMm] = useState(0);
  const [angle, setAngle] = useState(60);
  const [through, setThrough] = useState<Pt | null>(null);
  const [change, setChange] = useState<Change>('width');
  // the shape as it was when the sheet opened: everything is worked out from it
  const [start, setStart] = useState<ShapeFigure | null>(null);

  useEffect(() => {
    if (!open || !shape) return;
    if (start && start.id === shape.id) return;
    const lv = levelReader(shape);
    setStart(shape);
    setApex('keep'); setBase('keep'); setWidth('keep');
    setApexPick(null); setBasePick(null); setThrough(null); setChange('width');
    setApexMm(+(lv.read(-shape.h / 2) * u).toFixed(3));
    setBaseMm(+(lv.read(shape.h / 2) * u).toFixed(3));
    setHeightMm(+(shape.h * u).toFixed(3));
    setWidthMm(+(shape.w * u).toFixed(3));
    setAngle(+drawnApexAngle(shape).toFixed(3));
  }, [open, shape, start, u]);
  useEffect(() => {
    if (!open) setStart(null);
  }, [open]);

  // a place picked on the drawing
  useEffect(() => {
    if (!picked) return;
    if (picked.target === 'apex') { setApexPick(picked.pick); setApex('on'); }
    else if (picked.target === 'base') { setBasePick(picked.pick); setBase('on'); }
    else if (picked.pick.kind === 'point') setThrough(picked.pick.p);
    setEditorUI({ fitPicked: null });
  }, [picked]);

  const spec: FitSpec | null = useMemo(() => {
    const apexRule: FitSpec['apex'] =
      through && change === 'apex' ? { kind: 'follow' }
        : apex === 'at' ? { kind: 'at', value: apexMm / u }
          : apex === 'on' && apexPick ? { kind: 'on', pick: apexPick } : { kind: 'keep' };
    const baseRule: FitSpec['base'] =
      through && change === 'base' ? { kind: 'follow' }
        : base === 'at' ? { kind: 'at', value: baseMm / u }
          : base === 'height' ? { kind: 'height', value: heightMm / u }
            : base === 'on' && basePick ? { kind: 'on', pick: basePick } : { kind: 'keep' };
    const widthRule: FitSpec['width'] =
      through && change === 'width' ? { kind: 'follow' }
        : width === 'width' ? { kind: 'width', value: widthMm / u }
          : width === 'angle' ? { kind: 'angle', deg: angle } : { kind: 'keep' };
    return { apex: apexRule, base: baseRule, width: widthRule, ...(through ? { through: { p: through, change } } : {}) };
  }, [apex, apexMm, apexPick, base, baseMm, heightMm, basePick, width, widthMm, angle, through, change, u]);

  const result = useMemo(() => (start && spec ? fitTriangle(start, spec) : null), [start, spec]);

  // show the answer before it is made
  useEffect(() => {
    if (!open || !result?.shape) {
      if (editorUI.getState().preview && open) setEditorUI({ preview: null });
      return;
    }
    setEditorUI({ preview: [result.shape] });
  }, [open, result]);

  const close = useCallback(() => setEditorUI({ fitOpen: false, fitPick: null, preview: null }), []);
  const apply = () => {
    if (!result?.shape || !start) return;
    putShapes([{ ...result.shape, id: start.id }]);
    close();
    showToast(t('fit.done'), 'success', 2000);
  };
  const pick = (target: 'apex' | 'base' | 'through') => setEditorUI({ fitPick: target });

  const lv = start ? levelReader(start) : null;
  const where = lv ? (lv.mode === 'up' ? t('fit.aboveCentre') : lv.mode === 'right' ? t('fit.rightOfCentre') : t('fit.alongAxis')) : '';
  const pickedText = (p: Picked | null) => (!p ? t('fit.tapDrawing') : p.kind === 'point' ? t('fit.pickedPoint') : t('fit.pickedLine'));
  const follows = (k: Change) => !!through && change === k;
  const err = result && !result.shape ? t(`fit.err.${result.error ?? 'noSolution'}` as TKey) : null;

  return (
    <Sheet
      open={open && !!shape && !picking}
      onClose={close}
      label={t('fit.title')}
      title={t('fit.title')}
      detents={[0.5, 0.9]}
      bottomOffset={bottomOffset}
      topReserve={topReserve}
      headerLeft={<button type="button" className="text-btn" onClick={close}>{t('common.cancel')}</button>}
      headerRight={<button type="button" className="text-btn is-strong" disabled={!result?.shape} onClick={apply}>{t('fit.apply')}</button>}
    >
      <div className="panel">
        <p className="panel-intro">{t('fit.intro')}</p>
        {err && (
          <div className="banner banner--warn fit-error" role="status">
            <Icon name="warn" size={20} />
            <span>{err}</span>
          </div>
        )}

        <Group title={t('fit.apex')} footer={follows('apex') ? t('fit.follows') : undefined}>
          {!follows('apex') && (
            <>
              <Block>
                <Segmented<ApexMode>
                  label={t('fit.apex')}
                  value={apex}
                  onChange={setApex}
                  options={[{ value: 'keep', label: t('fit.keep') }, { value: 'at', label: t('fit.set') }, { value: 'on', label: t('fit.pick') }]}
                />
              </Block>
              {apex === 'at' && (
                <Row label={where}>
                  <NumberField label={t('fit.apex')} value={apexMm} min={-5000} max={5000} digits={3} suffix="mm" onChange={setApexMm} />
                </Row>
              )}
              {apex === 'on' && <ButtonRow icon={<Icon name="target" />} label={pickedText(apexPick)} sub={t('fit.pickApexSub')} onClick={() => pick('apex')} />}
            </>
          )}
        </Group>

        <Group title={t('fit.base')} footer={follows('base') ? t('fit.follows') : undefined}>
          {!follows('base') && (
            <>
              <Block>
                <Segmented<BaseMode>
                  label={t('fit.base')}
                  value={base}
                  onChange={setBase}
                  options={[{ value: 'keep', label: t('fit.keep') }, { value: 'at', label: t('fit.set') }, { value: 'height', label: t('fit.height') }, { value: 'on', label: t('fit.pick') }]}
                />
              </Block>
              {base === 'at' && (
                <Row label={where}>
                  <NumberField label={t('fit.base')} value={baseMm} min={-5000} max={5000} digits={3} suffix="mm" onChange={setBaseMm} />
                </Row>
              )}
              {base === 'height' && (
                <Row label={t('fit.heightFromApex')}>
                  <NumberField label={t('fit.height')} value={heightMm} min={0.01} max={5000} digits={3} suffix="mm" onChange={setHeightMm} />
                </Row>
              )}
              {base === 'on' && <ButtonRow icon={<Icon name="target" />} label={pickedText(basePick)} sub={t('fit.pickBaseSub')} onClick={() => pick('base')} />}
            </>
          )}
        </Group>

        <Group title={t('fit.width')} footer={follows('width') ? t('fit.follows') : undefined}>
          {!follows('width') && (
            <>
              <Block>
                <Segmented<WidthMode>
                  label={t('fit.width')}
                  value={width}
                  onChange={setWidth}
                  options={[{ value: 'keep', label: t('fit.keep') }, { value: 'width', label: t('fit.set') }, { value: 'angle', label: t('fit.angle') }]}
                />
              </Block>
              {width === 'width' && (
                <Row label={t('fit.baseWidth')}>
                  <NumberField label={t('fit.baseWidth')} value={widthMm} min={0.01} max={5000} digits={3} suffix="mm" onChange={setWidthMm} />
                </Row>
              )}
              {width === 'angle' && (
                <Row label={t('fit.apexAngle')}>
                  <NumberField label={t('fit.apexAngle')} value={angle} min={1} max={178} digits={3} suffix="°" onChange={setAngle} />
                </Row>
              )}
            </>
          )}
        </Group>

        <Group title={t('fit.through')} footer={t('fit.throughHint')}>
          <ButtonRow
            icon={<Icon name="target" />}
            label={through ? t('fit.throughSet', { x: (through.x * u).toFixed(2), y: (-through.y * u).toFixed(2) }) : t('fit.throughPick')}
            onClick={() => pick('through')}
          />
          {through && (
            <>
              <Block>
                <div className="block-label">{t('fit.toReach')}</div>
                <Segmented<Change>
                  label={t('fit.toReach')}
                  value={change}
                  onChange={setChange}
                  options={[{ value: 'width', label: t('fit.changeWidth') }, { value: 'apex', label: t('fit.changeApex') }, { value: 'base', label: t('fit.changeBase') }]}
                />
              </Block>
              <ButtonRow icon={<Icon name="close" />} label={t('fit.throughClear')} onClick={() => setThrough(null)} />
            </>
          )}
        </Group>
      </div>
    </Sheet>
  );
}
