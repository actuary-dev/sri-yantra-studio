/**
 * Sri Yantra Studio — shared contracts.
 *
 * COORDINATES (read this first)
 *  - "Scene units": the circle that circumscribes the nine triangles has radius 1,
 *    centred on the origin. x grows to the RIGHT, y grows DOWN (SVG convention).
 *  - Angles in the Scene are in degrees, 0 = +x (right), growing CLOCKWISE on
 *    screen (because y is down). "Up" on screen is -90.
 *  - Physical size: `scene.unitMm` millimetres per scene unit. Stroke widths are
 *    always stored in millimetres (`strokeMm`); divide by `unitMm` to get units.
 */

/* ------------------------------------------------------------------ paths */

export type PathCmd =
  | ['M', number, number]
  | ['L', number, number]
  | ['Q', number, number, number, number]
  | ['C', number, number, number, number, number, number]
  | ['Z'];

export interface Paint {
  /** CSS colour or null for no stroke */
  stroke: string | null;
  /** stroke width in millimetres on the finished piece */
  strokeMm: number;
  /** CSS colour or null for no fill */
  fill: string | null;
}

/** A two-colour blend across a filled area, in scene units. `fill` still holds a plain colour for renderers without blends. */
export type Gradient =
  | { type: 'linear'; x1: number; y1: number; x2: number; y2: number; from: string; to: string }
  | { type: 'radial'; cx: number; cy: number; r: number; from: string; to: string };

interface PrimBase {
  /** layer id: 'cells' | 'triangles' | 'bindu' | 'guides' | 'text' | 'paint' | `band:<bandId>` | `fig:<figureId>` | `line:<lineId>` */
  layer: string;
  /** free-form tag for debugging/selecting, e.g. 'triangle:3', 'cell:1:7', 'petal:4' */
  role?: string;
}

export interface PathPrim extends PrimBase {
  kind: 'path';
  d: PathCmd[];
  paint: Paint;
  gradient?: Gradient;
  /** how line ends look; default depends on the layer */
  cap?: 'round' | 'butt';
  /** a coloured area: grown by a hair so that two touching areas show no gap between them */
  seal?: boolean;
}

export interface CirclePrim extends PrimBase {
  kind: 'circle';
  cx: number;
  cy: number;
  r: number;
  paint: Paint;
}

export type FontId = 'tiro' | 'noto-sans' | 'noto-serif';

export interface TextPrim extends PrimBase {
  kind: 'text';
  /** stable id, e.g. 'set:<setId>:<index>' or 'custom:<id>' or 'ring:<bandId>' */
  id: string;
  text: string;
  /** centre of the text block (straight text). Ignored when `arc` is set. */
  x: number;
  y: number;
  /** em size in scene units */
  size: number;
  /** rotation in degrees, clockwise on screen, about (x, y) */
  angle: number;
  font: FontId;
  fill: string;
  /** draw only the outline of the letters, this thick (mm) */
  outlineMm?: number;
  /**
   * Text set along a circle centred on the origin. Glyphs sit with their
   * baseline on radius `r`; the string is centred on `centerDeg`.
   * `inward: false` = tops of letters point away from the centre (read
   * clockwise along the top); `inward: true` = tops point to the centre.
   * `repeat: true` repeats the string (plus `separator`) to fill 360°.
   */
  arc?: { r: number; centerDeg: number; inward: boolean; repeat: boolean; separator: string };
  /**
   * Filled glyph outlines in scene units, final position (already rotated and
   * translated). Produced by the text module (`resolveText`). When absent the
   * renderer may fall back to a native <text> element on screen.
   */
  outline?: PathCmd[];
}

export type Prim = PathPrim | CirclePrim | TextPrim;

/* ---------------------------------------------------------------- anchors */

/**
 * A place where a label can be attached.
 * Groups:
 *  'bindu' (1) · 'ring1' (14 outer cells) · 'ring2' (10) · 'ring3' (10) ·
 *  'ring4' (8) · 'ring5' (1 central triangle) · 'marma' (18 three-line points) ·
 *  'sandhi' (two-line points) · `band:<id>` (petals / beads of that band) ·
 *  'gates' (4) · 'corners' (4)
 * The groups 'bindu', 'ring1'…'ring5', 'cells', 'marma', 'sandhi' exist only when the
 * design has a Sri Yantra figure. Two groups exist for EVERY design, whatever figures it has:
 *  'points'  — every corner and every crossing of the straight lines at the centre
 *  'regions' — every enclosed area those lines form
 * both ordered top-to-bottom, left-to-right.
 * Within a group, anchors are ordered starting at the bottom of the screen and
 * proceeding anticlockwise as seen on screen (bottom → right → top → left),
 * except 'marma' and 'sandhi' which run top-to-bottom, left-to-right.
 */
export interface Anchor {
  id: string; // `${group}:${index}`
  group: string;
  index: number;
  x: number;
  y: number;
  /** radius of the largest circle centred here that stays inside its cell/petal (free space hint, scene units) */
  r: number;
  /** direction pointing away from the yantra centre (or the direction a cell points), degrees clockwise from +x */
  outDeg: number;
}

/* ----------------------------------------------------------------- design */

export type Goal = 'free' | 'centered' | 'equilateral' | 'optimal';

/**
 * The nine-triangle figure has exactly four degrees of freedom (Huet 2002).
 * We expose them as the heights of four base lines, given as a fraction of the
 * circle's diameter measured from the BOTTOM (0) to the TOP (1), for the
 * standard orientation (central triangle pointing down).
 *   ravi  — base of the topmost downward triangle      (~0.887)
 *   kuja  — base of the great downward triangle        (~0.668)
 *   shani — base of the great upward triangle          (~0.398)
 *   ketu  — base of the lowest upward triangle         (~0.165)
 * `goal` adds optional perfection criteria; the solver then determines some of
 * the four values itself:
 *   'free'        — all four used as given
 *   'centered'    — bindu at the exact centre of the circle (shani is solved)
 *   'equilateral' — central triangle equilateral (kuja is solved)
 *   'optimal'     — both (kuja and shani are solved)
 */
export interface GeometrySpec {
  ravi: number;
  kuja: number;
  shani: number;
  ketu: number;
  goal: Goal;
  /** true = mirrored vertically: central triangle points UP */
  flip: boolean;
}

interface BandBase {
  id: string;
  visible: boolean;
  /** empty space between the previous band's outer radius and this band, scene units */
  gap: number;
  /** line weight in mm */
  lineMm: number;
}

export interface CircleBand extends BandBase {
  type: 'circle';
  /** number of concentric circles (1–100) */
  count: number;
  /** spacing between them, scene units */
  spacing: number;
}

export type PetalShape = 'classic' | 'pointed' | 'round' | 'flame' | 'lotus';

export interface LotusBand extends BandBase {
  type: 'lotus';
  petals: number; // 2–1000
  /** radial height of the petals, scene units */
  height: number;
  shape: PetalShape;
  /** 0..1 how wide/plump each petal is */
  fullness: number;
  /** 0..1 how sharp the tip is */
  tip: number;
  /** true = a petal tip points straight up; false = a gap between petals is at the top */
  tipAtTop: boolean;
  /** 1 = single row; 2 = a second row of petal tips peeking out between the first */
  rows: 1 | 2;
  /** extra inset outlines inside each petal (0–3) */
  insets: number;
  /** draw a centre vein line in each petal */
  vein: boolean;
  /** fill colour used when fills are on, or null */
  fill: string | null;
}

export type BeadShape = 'circle' | 'diamond' | 'dot' | 'triangle';

export interface BeadBand extends BandBase {
  type: 'beads';
  count: number;
  /** bead radius, scene units (band height = 2 × size) */
  size: number;
  shape: BeadShape;
  fill: string | null;
}

export interface TextRingBand extends BandBase {
  type: 'textRing';
  text: string;
  /** letter height (em), scene units; band height ≈ 1.5 × size */
  size: number;
  font: FontId;
  repeat: boolean;
  separator: string;
  /** tops of letters toward the centre */
  inward: boolean;
  /** own colour; null or absent = the line colour */
  color?: string | null;
}

export type GateStyle = 'classic' | 'plain' | 'stepped';

export interface BhupuraBand extends BandBase {
  type: 'bhupura';
  /** number of parallel lines (1–15); tradition uses 3 */
  lines: number;
  /** spacing between the lines, scene units */
  spacing: number;
  /** width of the gate opening as a fraction of the square's side (0.1–0.6) */
  gateWidth: number;
  /** how far the gate projects outward, scene units */
  gateDepth: number;
  /** width of the gate's outer "T" bar relative to the opening (1–2.2) */
  gateFlare: number;
  style: GateStyle;
  fill: string | null;
}

/** Weapons and marks set around a ring: the eight vajras, tridents, spear heads. */
/** cup = the vajra of the Sri Yantra's bhupura (an upturned lotus petal) · trishulHead = U trident · vajra = double vajra (thunderbolt) · infinity = the infinity sign */
export type OrnamentShape = 'cup' | 'trishulHead' | 'trishul' | 'spear' | 'vajra' | 'infinity';

export interface OrnamentBand extends BandBase {
  type: 'ornament';
  shape: OrnamentShape;
  /** how many, evenly round the ring (1–64); eight is traditional */
  count: number;
  /** length of each one, from the ring outward, scene units (the infinity sign: along its long side, however it is turned) */
  size: number;
  /** width as a fraction of the length (0.2–1.5) */
  width: number;
  /** vajra (cup) only: width across its open base, scene units; absent = set by `width` */
  base?: number;
  /** infinity only: stand the sign along the ring's radius (upright at the top) instead of across it */
  vertical?: boolean;
  /** where the first one stands: 0 = straight up, degrees clockwise */
  offsetDeg: number;
  /** point towards the centre instead of away from it */
  inward: boolean;
  /** takes no room: the rings after it are placed as if it were not there (so it can sit in the corners of the bhupura) */
  float: boolean;
}

export type Band = CircleBand | LotusBand | BeadBand | TextRingBand | BhupuraBand | OrnamentBand;

/* --------------------------------------------------------- centre figures */

interface FigureBase {
  id: string;
  visible: boolean;
}

/** The nine interlocking triangles. Shape comes from `design.geometry`, line style from `design.triangles`/`design.cells`. */
export interface SriFigure extends FigureBase {
  type: 'sri';
  /** radius of its circumscribing circle, scene units (1 = fills the first circle) */
  radius: number;
}

/**
 * A regular polygon or star, centred on the yantra.
 *  sides 3, step 1 = triangle · sides 6, step 2 = hexagram (two triangles) ·
 *  sides 5, step 2 = pentagram · sides 8, step 2 = two squares · sides 8, step 3 = eight-pointed star.
 */
export interface PolygonFigure extends FigureBase {
  type: 'polygon';
  /** number of corners, 3–36 */
  sides: number;
  /** 1 = plain polygon; k = each corner is joined to the k-th next one */
  step: number;
  /** distance from the centre to the corners, scene units */
  radius: number;
  /** 0 = a corner points straight up; degrees clockwise */
  rotationDeg: number;
  /** number of concentric copies (1 = just one) */
  nest: number;
  /** each further copy is this fraction of the previous one's size (0.3–0.97) */
  nestRatio: number;
  lineMm: number;
  /** parallel inner outlines, 1–3 */
  lines: number;
  lineGapMm: number;
  fill: string | null;
  orbit?: Orbit;
}

/**
 * Repeats a figure around the centre: `count` copies on a circle of radius `radius`,
 * the first one at `phaseDeg` (0 = straight up, clockwise). Each copy is turned to face outward.
 * count 1 simply moves the figure off-centre.
 */
export interface Orbit {
  count: number;
  radius: number;
  phaseDeg: number;
}

export interface CircleFigure extends FigureBase {
  type: 'circle';
  radius: number;
  count: number;
  spacing: number;
  lineMm: number;
  orbit?: Orbit;
}

/** A ring of lotus petals at any radius (inside or outside other figures). */
export interface LotusFigure extends FigureBase {
  type: 'lotus';
  /** radius of the circle the petals grow from */
  radius: number;
  petals: number;
  height: number;
  shape: PetalShape;
  fullness: number;
  tip: number;
  tipAtTop: boolean;
  lineMm: number;
  fill: string | null;
}

/** Spokes: straight lines radiating from the centre, dividing the space into equal sectors. */
export interface RaysFigure extends FigureBase {
  type: 'rays';
  count: number;
  /** where each spoke starts and ends, scene units from the centre */
  inner: number;
  outer: number;
  rotationDeg: number;
  lineMm: number;
}

/**
 * A triangle divided into rows of small triangles (rows 5 → 25 small triangles).
 * `hollow` leaves an undivided triangle of that many rows at the centre:
 * rows 5, hollow 2 gives 21 small triangles around a central one.
 */
export interface LatticeFigure extends FigureBase {
  type: 'lattice';
  rows: number;
  hollow: number;
  radius: number;
  rotationDeg: number;
  lineMm: number;
}

/** A number square (magic square) or letter table. */
export interface GridFigure extends FigureBase {
  type: 'grid';
  rows: number;
  cols: number;
  /** total width, scene units; cells are square */
  size: number;
  /** row by row, left to right */
  texts: string[];
  textSizeMm: number;
  lineMm: number;
  /** draw a heavier line every this many cells (0 = none), e.g. 3 for nine 3×3 blocks */
  blocks?: number;
  /** blocks of cells joined into one; the block shows the text of its top-left cell */
  merges?: GridMerge[];
  /** look of single cells, by cell number (row × cols + col) */
  cellStyles?: Record<number, TextLook>;
}

/** How one piece of lettering differs from the rest of the design. */
export interface TextLook {
  color?: string;
  font?: FontId;
  sizeMm?: number;
  /** outline only, this thick (mm) */
  outlineMm?: number;
}

export interface GridMerge {
  /** top-left cell, counted from 0 */
  row: number;
  col: number;
  rows: number;
  cols: number;
}

/** Part of a circle. */
export interface ArcFigure extends FigureBase {
  type: 'arc';
  radius: number;
  /** where the arc begins: 0 = straight up, clockwise */
  startDeg: number;
  /** how far round it goes, degrees (negative = anticlockwise) */
  sweepDeg: number;
  lineMm: number;
  orbit?: Orbit;
}

/** A true crescent moon. */
export interface CrescentFigure extends FigureBase {
  type: 'crescent';
  radius: number;
  /** width at the middle as a fraction of the radius */
  thickness: number;
  /** radius of the inner curve as a fraction of the outer (1 = classic) */
  inner: number;
  /** 0 = horns pointing up */
  rotationDeg: number;
  lineMm: number;
  fill: string | null;
  orbit?: Orbit;
}

export type SymbolName = 'swastika' | 'trident' | 'tmark';

export interface SymbolFigure extends FigureBase {
  type: 'symbol';
  symbol: SymbolName;
  /** half the symbol's height, scene units */
  size: number;
  rotationDeg: number;
  lineMm: number;
  orbit?: Orbit;
}

/** Lines drawn by hand from point to point: any irregular shape. */
export interface FreeFigure extends FigureBase {
  type: 'free';
  /** scene units; the yantra's centre is (0, 0) */
  points: { x: number; y: number }[];
  /** join the last point back to the first */
  closed: boolean;
  /** draw the shape this many times, turned evenly about the centre (1 = once) */
  repeat: number;
  lineMm: number;
  fill: string | null;
}

/** Which point of a triangle is pinned to its (x, y) position. */
export type TrianglePivot = 'centroid' | 'incentre' | 'circumcentre' | 'base' | 'apex';

/**
 * A triangle of any shape, anywhere: equilateral, isosceles, right-angled or scalene.
 * Described the way a draughtsman lays it out: a base, a height, and how far the apex
 * stands off the middle of the base.
 */
export interface TriangleFigure extends FigureBase {
  type: 'triangle';
  /** shown in the list instead of the generic name (e.g. the nine triangles of a separated Sri Yantra) */
  label?: string;
  /** length of the base, scene units */
  base: number;
  /** distance from the base to the apex, scene units */
  height: number;
  /**
   * where the apex stands along the base, in half-bases from the middle:
   * 0 = over the middle (isosceles) · ±1 = over a base corner (right-angled) · beyond ±1 = obtuse
   */
  skew: number;
  /** which point of the triangle sits at (x, y) */
  pivot: TrianglePivot;
  /** scene units; the yantra's centre is (0, 0), y grows downward */
  x: number;
  y: number;
  /** 0 = apex straight up; degrees clockwise (180 = apex down) */
  rotationDeg: number;
  lineMm: number;
  /** parallel inner outlines, 1–3 */
  lines: number;
  lineGapMm: number;
  fill: string | null;
  orbit?: Orbit;
}

/**
 * What stays true while a shape is dragged or typed into:
 *  'equilateral' — all sides equal · 'isosceles' — two equal sides, apex over the base's middle ·
 *  'right' — right angle under the apex · 'free' — any triangle · 'square' · 'rect' — rectangle.
 */
export type ShapeLock = 'equilateral' | 'isosceles' | 'right' | 'free' | 'square' | 'rect';

/**
 * A triangle or four-sided shape that can sit anywhere, at any angle.
 * In its own frame (rotation 0) a triangle has its apex up and its base horizontal:
 *   apex (skew·w, −h/2), base corners (−w/2, h/2) and (w/2, h/2).
 * A square/rectangle has corners (±w/2, ±h/2). (x, y) is the middle of that box.
 */
export interface ShapeFigure extends FigureBase {
  type: 'shape';
  /** shown in the list instead of the generic name */
  label?: string;
  lock: ShapeLock;
  x: number;
  y: number;
  /** base width, scene units */
  w: number;
  /** height (apex to base), scene units */
  h: number;
  /** triangles: where the apex sits over the base, −0.5 = over the left corner, 0 = middle, 0.5 = over the right corner */
  skew: number;
  /** 0 = apex straight up; degrees clockwise */
  rotationDeg: number;
  lineMm: number;
  /** parallel inner outlines, 1–3 */
  lines: number;
  lineGapMm: number;
  /** triangles: divide into rows of small triangles (1 = whole) */
  rows: number;
  fill: string | null;
}

export type CentreFigure =
  | SriFigure | PolygonFigure | CircleFigure | GridFigure | LotusFigure | RaysFigure | LatticeFigure
  | ArcFigure | CrescentFigure | SymbolFigure | FreeFigure | TriangleFigure | ShapeFigure;

export type Orient = 'upright' | 'radial' | 'tangent' | 'fixed';

export interface LabelOverride {
  text?: string;
  sizeMm?: number;
  /** added to the computed angle */
  angleDeg?: number;
  /** nudge in scene units */
  dx?: number;
  dy?: number;
  hidden?: boolean;
  color?: string;
  font?: FontId;
  outlineMm?: number;
}

export interface LabelSet {
  id: string;
  name: string;
  visible: boolean;
  /** anchor group this set attaches to */
  group: string;
  /** texts[i] goes to the i-th anchor after applying `start` and `clockwise` */
  texts: string[];
  /** letter size in mm on the finished piece */
  sizeMm: number;
  /** shrink any label that would not fit inside its cell */
  fit: boolean;
  orient: Orient;
  /** extra rotation (for 'fixed' this is the whole angle), degrees clockwise */
  angleDeg: number;
  /** shift along the outward direction, scene units (+ = away from centre) */
  offset: number;
  /** rotate the starting anchor */
  start: number;
  /** traverse anchors clockwise instead of the default anticlockwise */
  clockwise: boolean;
  overrides: Record<number, LabelOverride>;
  /** colour of the whole set; absent = the colour of all text */
  color?: string;
}

export interface CustomLabel {
  id: string;
  text: string;
  /** scene units */
  x: number;
  y: number;
  sizeMm: number;
  angleDeg: number;
  /** when set, the label stays on this place (anchor id) even when the figure under it changes */
  anchor?: string;
  color?: string;
  font?: FontId;
  outlineMm?: number;
}

/* ------------------------------------------------- colouring single parts */

export type AreaKind = 'solid' | 'fade' | 'glow' | 'lines' | 'mesh' | 'dots';

/** How one enclosed area is filled. */
export interface AreaStyle {
  color: string;
  /** default 'solid' · 'fade' straight blend · 'glow' blend from the middle · 'lines' / 'mesh' / 'dots' engraver's patterns */
  kind?: AreaKind;
  /** second colour of a blend, or the ground behind a pattern (null = none) */
  color2?: string | null;
  /** direction of the blend or of the pattern lines, degrees */
  angleDeg?: number;
  /** distance between pattern lines or dots, mm */
  gapMm?: number;
  /** thickness of pattern lines / dot diameter, mm */
  lineMm?: number;
  /** strength of the colour, 0–1 (mixed with the paper) */
  tint?: number;
  /** a second outline just inside the area */
  rim?: { color: string; mm: number; gapMm: number };
}

export interface AreaPaint {
  /** name of the area: the lines around it, in order (see parts.ts) */
  key: string;
  /** a point inside, used when the lines around it have changed */
  x: number;
  y: number;
  style: AreaStyle;
}

export type Dash = 'solid' | 'dash' | 'dot' | 'dashdot' | 'none';

export interface LineStyle {
  /** null or absent = as drawn */
  color?: string | null;
  /** absent = as drawn */
  mm?: number;
  /** 'none' hides it */
  dash?: Dash;
}

export interface LinePaint {
  /** 'shape' = every line of one figure or ring · 'line' = one whole side · 'piece' = between two crossings */
  scope: 'shape' | 'line' | 'piece';
  /** layer (scope 'shape') or line id */
  id: string;
  /** pieces: what it runs between, and where along the line its middle is (0–1) */
  key?: string;
  t?: number;
  style: LineStyle;
}

export interface PaintSpec {
  areas: AreaPaint[];
  lines: LinePaint[];
}

/** A single straight line drawn with the line tool. */
export interface DrawnLine {
  id: string;
  ax: number;
  ay: number;
  bx: number;
  by: number;
  /** repeated this many times, turned evenly about the centre (1 = once) */
  repeat: number;
  /** also drawn mirrored left to right */
  mirror?: boolean;
  lineMm: number;
  color?: string | null;
  dash?: Dash;
  /** a guide (construction line): shown faintly while designing, things snap to it, never printed or exported, divides nothing */
  guide?: boolean;
}

export interface TextSpec {
  /** master switch — false hides every label, mantra ring text is governed by its band */
  visible: boolean;
  font: FontId;
  /** null = use the ink colour */
  color: string | null;
  sets: LabelSet[];
  custom: CustomLabel[];
}

export interface Design {
  schema: 1;
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
  /** finished overall width (outermost edge to outermost edge), millimetres */
  sizeMm: number;
  /**
   * true = the overall width stays as it is when rings change, and the centre shrinks or
   * grows to make room. Absent or false = the centre keeps its size in millimetres and the
   * overall width follows the rings.
   */
  keepWidth?: boolean;
  /** shape of the Sri Yantra figure (used only when `centre` contains one) */
  geometry: GeometrySpec;
  /** the figures at the heart of the yantra, drawn in order (first = underneath) */
  centre: CentreFigure[];
  triangles: {
    visible: boolean;
    lineMm: number;
    /** 1 = single line; 2–3 draws inset parallel outlines inside each of the nine triangles */
    lines: number;
    /** gap between those parallel outlines, mm */
    lineGapMm: number;
  };
  cells: {
    /** colour the 43 triangles ring by ring */
    filled: boolean;
    /** [ring1 (outer 14), ring2, ring3, ring4, ring5 (centre)] */
    palette: [string, string, string, string, string];
    /** ornamental nested outlines inside each of the 43 cells (0–3) */
    insets: number;
    insetGapMm: number;
  };
  bindu: {
    visible: boolean;
    /** scene units */
    radius: number;
    style: 'dot' | 'ring' | 'ringdot';
    /** fixed place of the bindu, scene units; when absent it sits at the heart of the Sri Yantra, or at the centre */
    x?: number;
    y?: number;
  };
  /** ordered from the triangle circle outwards */
  bands: Band[];
  text: TextSpec;
  /** colours and styles of single areas and line pieces */
  paint?: PaintSpec;
  /** single lines drawn by hand */
  lines?: DrawnLine[];
  style: { ink: string; paper: string };
  guides: {
    marma: boolean;
    sandhi: boolean;
    axes: boolean;
    /** guide lines from the centre every this many degrees (0 or absent = none) */
    radialDeg?: number;
    /** ring every place where lines or corners nearly, but not exactly, meet */
    checks?: boolean;
    /** guide lines every this many millimetres from the centre (0 or absent = none) */
    gridMm?: number;
    /** which guide lines: across (horizontal), up and down (vertical), or both */
    gridDir?: 'both' | 'h' | 'v';
    /** guide circles every this many millimetres from the centre (0 or absent = none) */
    ringMm?: number;
  };
}

/* ------------------------------------------------------------------ scene */

export interface TriangleInfo {
  name: string;
  sanskrit: string;
  up: boolean;
  /** base height as fraction of diameter from bottom (standard orientation) */
  height: number;
  /** half width of the base, scene units */
  halfWidth: number;
  apexAngleDeg: number;
  baseAngleDeg: number;
}

export interface GeometryReport {
  /** true when the design contains a visible Sri Yantra figure; the fields below describe it */
  hasSri: boolean;
  /** false only when a Sri Yantra figure is present and its geometry has no valid solution */
  ok: boolean;
  /** largest distance (scene units) by which any of the 18 triple intersections fails to close */
  concurrencyError: number;
  /** number of cells per ring; a true Sri Yantra gives [14, 10, 10, 8, 1] */
  ringCounts: number[];
  marmaCount: number;
  sandhiCount: number;
  /** bindu height above the circle centre as a fraction of the radius (standard orientation; + = above) */
  binduOffset: number;
  /** apex angle of the central triangle in degrees (60 = equilateral) */
  centralAngleDeg: number;
  /** the four parameters actually used after applying `goal` */
  resolved: { ravi: number; kuja: number; shani: number; ketu: number };
  triangles: TriangleInfo[];
}

export interface SceneLine {
  a: { x: number; y: number };
  b: { x: number; y: number };
  /** id of the figure the line belongs to */
  owner: string;
}

export interface Scene {
  /** drawing order: first = bottom */
  prims: Prim[];
  /** the drawing fits in the square [-extent, extent]² */
  extent: number;
  /** millimetres per scene unit */
  unitMm: number;
  anchors: Anchor[];
  report: GeometryReport;
  /** every straight line of the centre figures, for measuring and checking (scene units) */
  lines: SceneLine[];
  /** every circle of the centre figures and plain circle bands */
  rounds: { x: number; y: number; r: number }[];
  /** the drawing before single areas and lines were coloured (what parts.ts takes apart) */
  linework: Prim[];
  /** guide lines and circles (never printed): things snap to them and to where they cross the drawing */
  construction?: { segs: SceneLine[]; circles: { x: number; y: number; r: number }[] };
  /** the 43 cells of the Sri Yantra as placed (scene units), when one is drawn */
  cells?: { ring: number; index: number; pts: { x: number; y: number }[]; incenter: { x: number; y: number }; inradius: number }[];
  ink: string;
  paper: string;
}
