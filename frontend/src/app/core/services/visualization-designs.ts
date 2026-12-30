import { TrackRoleColors } from '../constants/tracking-data.constants';
import { colorToCss } from '../components/controls/edit-event';
import { VideoComponentType as T } from '../models/rendering/video-component-type.model';
import { TobbyYellow as Yellow } from './rendering/element-settings/team-color';
import { Transitions } from './rendering/element-settings/transition-catalog';
import type { CatalogTransition } from './rendering/element-settings/element-settings.model';
import type { BuiltinPresetData, BuiltinPresetItemData } from './visualization-catalog';
import { VisualizationGroupType as G } from '../../features/visualizations/models/visualization-group.model';

// Las visualizaciones que vienen con Tobby. Cada una es un árbol de piezas y dice solo lo que cambia de los
// valores de fábrica. Lo que marca a un jugador sale en el amarillo de Tobby y toma el color de su equipo al
// elegirlo (`team`). El `id` y el camino de cada pieza están en los proyectos y en los favoritos: no se cambian.

type Options = Record<string, any>;

// -- Estilo --------------------------------------------------------------------------------------------

const White = '#ffffff';
const Ink = '#0f1218';
const Clear = 'rgba(255, 255, 255, 0)';
const { team0: Home, team1: Away } = TrackRoleColors;

const soft = (color: string, opacity: number) => colorToCss({ color, opacity });
const Panel = soft(Ink, 86);

/** Radio de una marca a los pies de un jugador: algo más de un metro. */
const Feet = 0.0467;
/** Una marca del suelo vista desde la grada, cuando la cancha no está calibrada. */
const OnGrass = { x: 1.3, y: 0, z: 0 };

// -- Opciones ------------------------------------------------------------------------------------------

const num = (value: number) => ({ value });
const col = (color: string) => ({ color });
const yes = { checked: true };
const no = { checked: false };
const xy = (x: number, y: number) => ({ x: num(x), y: num(y) });
const xyz = (x = 0, y = 0, z = 0) => ({ x: num(x), y: num(y), z: num(z) });
const nums = (values: Record<string, number>) => Object.fromEntries(Object.entries(values).map(([key, value]) => [key, num(value)]));

/** Sigue a un jugador pegado al césped, por detrás de él. */
const ground: Options = { is3d: yes, isTracking: yes, isChromaKey: yes, rotation2d: xyz(OnGrass.x) };
/** Sigue a un jugador de pie, encima de su cabeza. */
const overhead: Options = { is3d: yes, isTracking: yes, rotation3d: xyz(-Math.PI / 2), anchorPointVisualization: xyz(0, -0.5), anchorPointTracking: xyz(0, -1.1) };
/** Fijo en la cancha: no sigue a nadie y no existe sin calibración. */
const fixed: Options = { is3d: yes, is3dLocked: yes, isTracking: no, isTrackingLocked: yes, isChromaKey: yes };
/** De banda a banda. */
const across: Options = { points: [{ x: num(0), y: num(0) }, { x: num(0), y: num(1) }] };
/** Pegado al césped donde se dibuje. */
const drawn: Options = { is3d: yes, isChromaKey: yes };
/** En la pantalla, en su sitio, aunque haya cancha. */
const onScreen: Options = { is3d: no, detachTrackPosition: yes };

// -- Animaciones ---------------------------------------------------------------------------------------

type Moves = Readonly<Record<string, number | { ms: number; data: Options }>>;

function moves(kind: 'In' | 'Out' | 'Loop', wanted: Moves): CatalogTransition[] {
  const known = Object.values(Transitions[kind]).flat();
  return Object.entries(wanted).map(([id, how]) => {
    const transition = structuredClone(known.find((item) => item.id === id)!);
    const { ms, data } = typeof how === 'number' ? { ms: how, data: null } : how;
    transition.duration = ms;
    if (data) transition.targetParams[0].data = data;
    return transition;
  });
}

const enter = (wanted: Moves): Options => ({ hasTransitionIn: yes, transitionsIn: { values: moves('In', wanted) } });
const leave = (wanted: Moves): Options => ({ hasTransitionOut: yes, transitionsOut: { values: moves('Out', wanted) } });
const both = (wanted: Moves): Options => ({ ...enter(wanted), ...leave(wanted) });

/** Crece desde el suelo, sin pasar por tamaño cero. */
const Tiny = { all: num(0.01), ...xyz(0.01, 0.01, 1) };
const grow = (ms = 350) => ({ scale: { ms, data: Tiny } });
const appear = both({ fade: 300 });
const pop = both(grow());
/** Vuelta completa en ese tiempo. Al revés, si se pide. */
function spin(seconds: number, backwards = false): Options {
  const [turn] = moves('Loop', { 'rotation-z': seconds * 1000 });
  return { hasTransitionLoop: yes, transitionsLoop: { values: [backwards ? { ...turn, direction: 'reverse' } : turn] } };
}

// -- Piezas --------------------------------------------------------------------------------------------

interface Piece {
  key: string;
  name: string;
  type: T;
  options: Options;
  favorites: string[];
  children: Piece[];
  /** Agrupación simple: no mueve a sus piezas. */
  loose?: boolean;
}

/** Opciones que toman el color del equipo del jugador elegido. */
const team = (...fields: string[]): Options => ({ teamColor: { fields } });

const piece = (key: string, name: string, type: T, options: Options, favorites: string[] = [], children: Piece[] = []): Piece => ({ key, name, type, options, favorites, children });
const loose = (name: string, options: Options, children: Piece[]): Piece => ({ ...piece('group', name, T.Group, options, ['trackIds'], children), loose: true });
/** Varias piezas a los pies de un jugador que se mueven y crecen como una. */
const feet = (name: string, children: Piece[], key = 'group'): Piece => piece(key, name, T.Group, { ...ground, ...pop }, ['scaleAll', ...(key === 'group' ? ['trackIds'] : [])], children);

/** Las piezas de un grupo del suelo ya están acostadas: solo lo siguen. */
const flat: Options = { is3d: yes, isTracking: yes, isChromaKey: yes };

interface RingLook { radius?: number; width?: number; height?: number; parts?: number; gap?: number; color?: string; own?: boolean }
/** Anillo. `parts` lo corta en trozos separados por `gap`; `own`: conserva su color aunque el jugador tenga equipo. */
function ring(key: string, name: string, { radius = Feet, width = 1.2, height = 0, parts = 0, gap = 0, color = soft(Yellow, 95), own = false }: RingLook, extra: Options = flat): Piece {
  return piece(key, name, T.Ring, { ...extra, ...nums({ radius, width, height, segments: parts, gap }), color: col(color), ...(own ? {} : team('color')) }, ['color', 'segments', 'gap']);
}

interface GlowLook { radius?: number; height?: number; strength?: number; fade?: number; light?: string; edge?: string }
/** Luz que sale del suelo: baja es un resplandor, alta es un foco. */
function glow(key: string, name: string, { radius = Feet, height = 0.05, strength = 0.12, fade = 1, light = soft(Yellow, 70), edge = Clear }: GlowLook, extra: Options = flat): Piece {
  return piece(key, name, T.Halo, { ...extra, ...nums({ radius, height, heightOpacity: strength, fade }), haloColor: col(light), ringColor: col(edge), ...team('haloColor', 'ringColor') }, ['haloColor', 'ringColor', 'height', 'heightOpacity', 'fade']);
}

const sweep = (key: string, name: string, radius: number, extra: Options = { ...flat, ...spin(4) }): Piece =>
  piece(key, name, T.Radar, { ...extra, radius: num(radius), color: col(soft(Yellow, 90)), ...team('color') }, ['color', 'radius']);

interface BoxLook { color?: string; border?: string; borderWidth?: number; corner?: number; figure?: string; image?: string }
function box(key: string, name: string, width: number, height: number, { color = Panel, border = Clear, borderWidth = 0, corner = 0.2, figure = 'rectangle', image }: BoxLook, extra: Options, favorites: string[] = [], children: Piece[] = []): Piece {
  return piece(key, name, T.ShapePlanar, {
    size: xy(width, height), color: col(color), strokeColor: col(border), strokeWidth: num(borderWidth), shapeType: { selected: figure },
    // `corner`: parte del lado corto. Tobby guarda la raíz del radio.
    borderRadius: num(Math.sqrt(corner * Math.min(width, height))), centeredShape: yes,
    ...(image && { image: { path: image, filterType: 'image' } }),
    ...extra,
  }, ['color', 'strokeColor', 'strokeWidth', ...favorites], children);
}
const picture = (file: string) => `app:visualizations/${file}.svg`;

interface TextLook { size?: number; color?: string; align?: string; spacing?: number; outline?: string; blur?: number; edge?: number; fit?: boolean }
function text(key: string, name: string, content: string, { size = 0.15, color = White, align = 'center', spacing = 0.02, outline = Clear, blur = 0, edge = 0.0015, fit = false }: TextLook = {}, extra: Options = {}): Piece {
  return piece(key, name, T.Text, {
    text: { text: content }, fontSize: num(size), color: col(color), fontFamily: { selected: 'default' }, textAlign: { selected: align }, letterSpacing: num(spacing),
    outlineColor: col(outline), outlineBlur: num(blur), outlineWidth: num(outline === Clear ? 0 : edge), fitParentBounds: { checked: fit },
    ...extra,
  }, ['text', 'color', 'fontSize']);
}
/** Letra suelta sobre el video: con sombra, para leerse sobre césped o grada. */
const shaded: TextLook = { outline: soft(Ink, 85), blur: 0.004 };

interface StrokeLook { color?: string; width?: number; thickness?: number; tip?: number; dash?: number; kind?: string; arc?: number; curve?: number; ends?: number }
function stroke({ color = soft(Yellow, 95), width = 0.6, thickness = 0, tip = 0, dash = 1.5, kind = 'static', arc = 0, curve = 0, ends = 0 }: StrokeLook): Options {
  return {
    color: col(color), arrowType: { selected: kind }, dashSize: num(kind === 'static' ? 0 : dash), points: [xy(0, 0), xy(0, 0)], startPoint: xy(0, 0), endPoint: xy(0, 0),
    ...nums({ widthMultiplier: width, thicknessMultiplier: thickness, arrowMultiplier: tip, height: arc, heightCenter: 0, curvature: curve, edgeOpacity: ends }),
  };
}
const trace = both({ fade: 250, 'line-curve': 350 });
const line = (key: string, name: string, look: StrokeLook, extra: Options, children: Piece[] = []): Piece =>
  piece(key, name, T.Line, { ...stroke(look), ...extra }, ['color', 'arrowType', 'widthMultiplier', 'arrowMultiplier', 'height', 'curvature'], children);

// -- Marcas de jugador ----------------------------------------------------------------------------------

/** Etiqueta sobre la cabeza con el nombre del jugador. */
const label = (key: string, width: number, height: number, look: BoxLook, words: Piece, extra: Options = {}) =>
  box(key, 'ID', width, height, look, { ...overhead, ...pop, ...extra }, ['scaleAll'], [words]);
const playerName = (look: TextLook = {}) => text('text', 'Nombre', '%name%', { size: 0.09, fit: true, ...look }, { is3d: yes, isTracking: yes });
/** Sin cartel: un filo oscuro basta para leerlo. */
const Lit: TextLook = { outline: soft(Ink, 90), blur: 0.0004, edge: 0.0003 };
const pill = (key: string, scale = 1) => label(key, 0.082 * scale, 0.021 * scale, { color: Panel, border: soft(Yellow, 95), borderWidth: 0.18, corner: 0.5 }, playerName(), team('strokeColor'));
const badge = (key: string, scale = 1) => label(key, 0.078 * scale, 0.021 * scale, { color: soft(Yellow, 92), corner: 0.18 }, playerName({ color: Ink }), team('color'));

const link = (look: StrokeLook = {}) => line('line', 'Enlace', { width: 0.35, ends: 0.04, ...look }, { ...flat, ...trace, ...team('color') });

const Drag = { fade: 200, 'dragger-move': 500 };

// Las de trazo fino de la barra flotante.
const Thin: RingLook = { width: 0.9 };
const Dashed: RingLook = { width: 1.1, parts: 14, gap: 0.6 };
const ThinLink: StrokeLook = { width: 0.2, curve: 0.01 };
const alone = (name: string, look: RingLook): Piece => {
  const own = ring('ring', name, look, { ...ground, ...pop });
  return { ...own, favorites: [...own.favorites, 'trackIds'] };
};
const thinLink = (name: string, look: RingLook, linkLook: StrokeLook) => loose(name, { isTracking: yes }, [
  feet('Anillo', [ring('ring', 'Anillo', look)], 'ring-group'),
  line('line', 'Enlace', linkLook, { ...flat, ...trace, ...team('color') }),
]);

// -- Cancha y equipos ------------------------------------------------------------------------------------

/** Zona fija: su sitio exacto lo pone visualization-field-zones.ts con las medidas de la cancha. */
const zone = (key: string, name: string, x: number, y: number, width: number, height: number, color = Ink) =>
  box(key, name, width, height, { color: soft(color, color === Ink ? 26 : 22), border: soft(White, 60), borderWidth: 0.2, corner: 0 }, { ...fixed, detachTrackPosition: yes, position: xyz(x, y), ...appear });

type Side = 'home' | 'away';
const sides = [['home', 'Local', Home, 1], ['away', 'Visitante', Away, -1]] as const;
/** Lo que lee el dibujo de tamaño de equipo para saber qué es cada pieza. */
const about = (side: Side, extra: Options = {}): Options => ({ metadata: { type: 'team-size', teamType: side, ...extra } });
const measure = (side: Side, way: 'length' | 'width', at: Options, kind: string, size: number, upright: boolean) => text(`text-${way}`, way === 'length' ? 'Largo' : 'Ancho', `%dimension.m.${way}.${side}.0%`,
  { size, ...shaded }, { ...fixed, anchorPointVisualization: at, ...(upright && { rotation3d: xyz(-Math.PI / 2) }), ...about(side, { subType: way, teamSizeType: kind }) });

function teamSize(kind: 'line' | 'area', fontSize: number, upright: boolean): Piece[] {
  return sides.map(([side, name, color, sign]) => {
    const words = [measure(side, 'length', xyz(0, 1.5 * sign), kind, fontSize, upright), measure(side, 'width', xyz(0.6 * sign), kind, fontSize, upright)];
    const edge = (way: 'length' | 'width') => line(`line-${way}`, way === 'length' ? 'Línea del largo' : 'Línea del ancho', { color: soft(color, 95), width: 0.4 }, { ...fixed, ...about(side, { subType: way }) });
    const area = box('shape-planar', 'Área', 1, 1, { color: soft(color, 30), border: soft(color, 95), borderWidth: 0.35, corner: 0.06 }, { ...fixed, detachTrackPosition: yes });
    const children = kind === 'line' ? [edge('length'), words[0], edge('width'), words[1]] : [area, ...words];
    return piece(side, name, T.Group, { ...fixed, detachTrackPosition: yes, rotation2d: xyz(OnGrass.x), ...appear, ...about(side, kind === 'area' ? { teamSizeType: 'area' } : {}) }, [], children);
  });
}

// -- Radares de cancha ------------------------------------------------------------------------------------

interface BoardLook { grass: string; lines?: string; margin?: number; at?: [number, number]; scale?: number; size?: number }
function board(name: string, { grass, lines = White, margin = 0, at = [0, 0], scale = 1, size = 0.012 }: BoardLook, extra: Options = {}, key = 'field-radar'): Piece {
  return piece(key, name, T.FieldRadar, {
    type: 'football', length: 105, width: 68, rows: 1, columns: 1,
    backgroundColor: col(grass), backgroundPadding: num(margin), lineColor: col(lines),
    teamAColor: col(Home), teamBColor: col(Away), teamCColor: col(TrackRoleColors.referee),
    playerRadius: num(size), playerHeight: num(0), ballRadius: num(size * 0.45), showNumbers: no,
    is3d: no, detachTrackPosition: yes, position: xyz(...at), scale: xyz(scale, scale, 1), scaleAll: num(scale), ...appear, ...extra,
  }, ['playerRadius', 'teamAColor', 'teamBColor', 'teamCColor', 'visibility3dAnnotations']);
}
const Corner: BoardLook = { grass: soft(Ink, 55), at: [0.06, 0.585], scale: 0.36, size: 0.014 };

// -- Textos y rótulos ---------------------------------------------------------------------------------------

const place = (x: number, y: number): Options => ({ position: xyz(x, y) });
const slide = (x: number, y: number) => both({ fade: 250, position: { ms: 400, data: xyz(x, y) } });
/** Texto dentro de un cartel: se ajusta a su tamaño. */
const inside = (name: string, content: string, look: TextLook = {}) => text('text', name, content, { fit: true, ...look });
const mark = (x: number, y: number, size: number) => box('image', 'Escudo', size, size * 0.79, { color: White, corner: 0, image: picture('logo') }, place(x, y));

// -- El catálogo ----------------------------------------------------------------------------------------------

/** Todas, con las piezas de las que está hecha cada una. */
const Designs: Readonly<Record<string, Piece>> = {
  // Anillos
  'ring-1': feet('Anillo 01', [ring('ring-outer', 'Anillo Exterior', { width: 1.5 }), glow('halo', 'Resplandor', { fade: 1.6 })]),
  'ring-2': feet('Anillo 02', [
    ring('ring', 'Anillo', { width: 2.2, radius: Feet * 0.92 }),
    ring('ring-edge', 'Borde', { width: 0.7, radius: Feet * 1.12, color: soft(White, 90), own: true }),
  ]),
  'ring-3': feet('Anillo 03', [ring('ring', 'Trozos', { width: 1.6, parts: 12, gap: 0.45 }, { ...flat, ...spin(10) }), glow('halo', 'Resplandor', { strength: 0.08, radius: Feet * 0.9 })]),
  'ring-4': feet('Anillo 04', [ring('ring', 'Anillo', { width: 1.1 }), sweep('radar', 'Radar', Feet * 0.96)]),
  'ring-5': feet('Anillo 05', [
    ring('ring-outer', 'Anillo Exterior', { width: 1, height: 0.09 }),
    ring('ring-inner', 'Anillo Interior', { width: 0.8, radius: Feet * 0.78, color: soft(White, 85), own: true }),
    glow('halo', 'Resplandor', { radius: Feet * 0.8, strength: 0.06 }),
  ]),
  'ring-6': feet('Anillo 06', [
    ring('ring-outer', 'Arcos', { width: 2, parts: 2, gap: 0.55, radius: Feet * 1.08 }, { ...flat, ...spin(6) }),
    ring('ring-inner', 'Anillo Interior', { width: 0.8, radius: Feet * 0.82, color: soft(White, 90), own: true }),
  ]),
  'ring-7': feet('Anillo 07', [
    ring('ring-outer', 'Trozos de fuera', { width: 1.6, parts: 8, gap: 0.3, radius: Feet * 1.08 }, { ...flat, ...spin(12) }),
    ring('ring-inner', 'Trozos de dentro', { width: 1.4, parts: 4, gap: 0.5, radius: Feet * 0.78, color: soft(White, 90), own: true }, { ...flat, ...spin(8, true) }),
  ]),
  'ring-8': feet('Anillo 08', [
    glow('halo-1', 'Resplandor', { height: 0.11, strength: 0.16, fade: 0.8, radius: Feet * 0.9 }),
    ring('ring', 'Trozos', { width: 1.8, parts: 3, gap: 0.35 }, { ...flat, ...spin(9) }),
  ]),
  segments: ring('ring', 'Segmentos', { width: 2, parts: 3, gap: 0.4 }, { ...ground, ...pop, ...spin(8) }),
  radar: feet('Radar', [sweep('radar', 'Barrido', 0.105, { ...flat, ...spin(5) }), ring('ring', 'Borde', { width: 0.7, radius: 0.107, color: soft(Yellow, 80) })]),

  // Focos
  'spotlight-1': glow('halo', 'Foco 01', { height: 20, strength: 0.09, fade: 0.55, radius: Feet * 0.95, edge: soft(Yellow, 90) }, { ...ground, ...both({ 'halo-fade': { ms: 400, data: num(-1) }, ...grow() }) }),
  'spotlight-2': feet('Foco 02', [
    glow('halo', 'Foco', { height: 20, strength: 0.07, fade: 1.4, radius: Feet * 0.9 }),
    ring('segments', 'Arcos', { width: 1.6, parts: 3, gap: 0.5 }, { ...flat, ...spin(7) }),
    sweep('radar', 'Radar', Feet * 0.9),
  ]),
  'spotlight-3': glow('halo', 'Foco 03', { height: 0.12, strength: 0.3, fade: 0.4, radius: Feet * 0.85, light: soft(Yellow, 60), edge: soft(Yellow, 80) }, { ...ground, ...pop }),
  'spotlight-4': feet('Foco 04', [
    glow('halo-height', 'Luz', { height: 9, strength: 0.08, fade: 0.7, radius: Feet * 0.75 }),
    glow('halo-feet', 'Pies', { height: 0.04, strength: 0.2, fade: 0.8, edge: soft(Yellow, 70) }),
  ]),

  // Nombres
  'id-1': { ...pill('shape-planar'), name: 'ID 01' },
  'id-2': { ...badge('shape-planar'), name: 'ID 02' },
  'id-3': { ...label('shape-planar', 0.09, 0.022, { color: Clear }, playerName(Lit)), name: 'ID 03' },
  'id-4': {
    ...label('shape-planar', 0.09, 0.022, { color: Clear }, playerName(Lit)), name: 'ID 04',
    children: [
      playerName(Lit),
      box('underline', 'Raya', 0.07, 0.0028, { color: soft(Yellow, 95), corner: 0.5 }, { ...team('color'), is3d: yes, isTracking: yes, position: xyz(0, 0.014) }),
    ],
  },
  'id-ring-1': loose('ID + Anillo 01', { isTracking: yes }, [
    feet('Anillo', [ring('ring-outer', 'Anillo Exterior', { width: 1.5 }), glow('halo', 'Resplandor', {})], 'ring-group'),
    pill('id-group'),
  ]),
  'id-ring-2': loose('ID + Anillo 02', { isTracking: yes }, [
    feet('Anillo', [ring('ring-outer', 'Anillo Exterior', { width: 1.6, parts: 12, gap: 0.45 }, { ...flat, ...spin(10) })], 'ring-group'),
    badge('shape-planar'),
  ]),
  speed: { ...label('shape-planar', 0.078, 0.021, { color: Panel, border: soft(Yellow, 95), borderWidth: 0.18, corner: 0.5 }, text('text', 'Velocidad', '%speed.default-kmh%', { size: 0.09, fit: true }, { is3d: yes, isTracking: yes }), team('strokeColor')), name: 'Velocidad' },

  // Uniones y caminos
  link: { ...link(), name: 'Enlace' },
  'link-ring-1': loose('Enlace + Anillo 01', { isTracking: yes }, [feet('Anillo', [ring('ring-outer', 'Anillo Exterior', { width: 1.4 }), glow('halo', 'Resplandor', { strength: 0.08 })], 'ring-group'), link()]),
  'link-ring-2': loose('Enlace + Anillo 02', { isTracking: yes }, [feet('Anillo', [ring('ring-outer', 'Anillo Exterior', { width: 1.5, parts: 8, gap: 0.35 }, { ...flat, ...spin(10) }), sweep('radar', 'Radar', Feet * 0.88)], 'ring-group'), link({ kind: 'dynamic', width: 0.7, dash: 1 })]),
  distance: line('line', 'Distancia', { width: 0.45, ends: 0.02 }, { ...flat, isTrackingLocked: yes, anchorPointVisualization: xyz(0.5, 1), ...both({ 'line-curve': 350 }), ...team('color') }, [
    text('text', 'Distancia', '%distance.default-m%', { size: 0.2, ...shaded }, { ...flat, orientateToCamera: yes, anchorPointVisualization: xyz(0, 1.4), ...both(grow()) }),
  ]),
  trace: piece('trace', 'Rastro', T.Trace, { ...nums({ widthMultiplier: 0.26, thicknessMultiplier: 0.08, dashSize: 0, edgeOpacity: 0.12 }), color: col(soft(Yellow, 90)), isDashed: no, isChromaKey: yes, ...team('color'), ...appear }, ['color', 'widthMultiplier', 'isDashed']),
  'future-trail': piece('future-trail', 'Trayecto Futuro', T.FutureTrail, { ...nums({ widthMultiplier: 0.26, thicknessMultiplier: 0.08, arrowMultiplier: 2.2, dashSize: 1.2, edgeOpacity: 0.05 }), color: col(soft(Yellow, 90)), isDashed: yes, isChromaKey: yes, ...team('color'), ...enter({ 'curve-points': 500 }), ...leave({ fade: 300 }) }, ['color', 'widthMultiplier', 'arrowMultiplier', 'isDashed']),
  magnifier: piece('magnifier', 'Lupa', T.Magnifier, { ...nums({ zoom: 0.95, radius: 0.36, strokeWidth: 0.035, shadowWidth: 0.012 }), color: col(Yellow), isTracking: yes, anchorPointTracking: xyz(0, -0.5), ...team('color'), ...both({ fade: 250, ...grow() }) }, ['zoom', 'radius', 'color', 'trackIds']),
  dragger: piece('dragger', 'Arrastre', T.Dragger, { ...nums({ threshold: 0.02, fade: 0.9, sizeFactor: 1.15, scaleFactor: 1 }), ...enter(Drag), ...leave({ 'dragger-move': 500, fade: 300 }) }, ['sizeFactor', 'scaleFactor', 'fade']),

  // Dibujos
  '3d-shape': box('shape-planar', 'Forma 3D', 0, 0, { color: soft(Yellow, 24), border: soft(Yellow, 95), borderWidth: 0.25, corner: 0 }, { ...drawn, borderRadius: num(0.04), ...enter(grow(300)), ...leave({ fade: 250 }) }, ['shapeType', 'borderRadius']),
  '2d-rectangle': box('shape-planar', 'Rectángulo 2D', 0, 0, { color: soft(Ink, 70), border: soft(Yellow, 95), borderWidth: 0.3, corner: 0 }, { is3d: no, borderRadius: num(0.05), ...appear }, ['shapeType', 'borderRadius']),
  circle: piece('circle', 'Círculo', T.Circle, { ...drawn, fillColor: col(soft(Yellow, 18)), borderColor: col(Yellow), borderWidth: num(0.3), ...pop }, ['fillColor', 'borderColor', 'fillType']),
  'circle-radar': piece('group', 'Radar con Círculo', T.Group, { is3d: yes, isChromaKey: yes, rotation2d: xyz(OnGrass.x), ...pop }, ['scaleAll'], [
    piece('circle', 'Círculo', T.Circle, { ...drawn, fillColor: col(soft(Yellow, 12)), borderColor: col(soft(Yellow, 95)), borderWidth: num(0.28), radius: xy(0.16, 0.16) }, ['fillColor', 'borderColor']),
    sweep('radar', 'Radar', 0.158, { ...drawn, ...spin(3) }),
  ]),
  'arrow-1': line('line', 'Flecha 01', { width: 0.7, tip: 2.6, ends: 0.05 }, { ...drawn, ...trace }),
  'arrow-2': line('line', 'Flecha 02', { width: 0.9, tip: 2.4, kind: 'dashed', dash: 2, curve: 0.08 }, { ...drawn, ...trace }),
  'arrow-3': line('line', 'Flecha 03', { width: 0.8, tip: 2.6, curve: 0.14, color: soft(White, 95) }, { ...drawn, isChromaKey: no, ...trace }),
  'arrow-4': line('line', 'Flecha 04', { width: 0.7, tip: 2.8, thickness: 0.12, arc: 0.04, color: soft(White, 95) }, { ...drawn, isChromaKey: no, ...trace }),
  polygon: piece('polygon', 'Polígono', T.Polygon, { ...drawn, color: col(soft(Yellow, 95)), fillColor: col(soft(Yellow, 22)), fillType: { selected: 'solid' }, ...nums({ widthMultiplier: 0.28, dashSize: 1.4, thicknessMultiplier: 0, height: 0, heightCenter: 0, curvature: 0 }), ...both({ fade: 250 }) }, ['color', 'fillColor', 'fillType', 'arrowType']),
  freehand: piece('freehand', 'Mano Alzada', T.Freehand, { ...drawn, color: col(soft(Yellow, 95)), ...nums({ widthMultiplier: 1.1, thicknessMultiplier: 0, arrowMultiplier: 2.4, edgeOpacity: 0.03 }), ...both({ 'curve-points': 450 }) }, ['color', 'widthMultiplier', 'arrowMultiplier']),

  // Imágenes
  'image-new': box('shape-planar', 'Imagen', 0, 0, { color: White, corner: 0, image: '*image required*' }, { is3d: no, ...appear }, ['image', 'scaleAll']),
  'image-field': box('shape-planar', 'Campo', 0.9, 0.601, { color: White, corner: 0, image: picture('field') }, { is3d: no, imageSize: xy(922, 616), ...appear }, ['image', 'scaleAll']),
  ...Object.fromEntries([['icon-1', 'Icono 01', Yellow, Ink], ['icon-2', 'Icono 02', Ink, White]].map(([id, name, fill, ink]) => [id,
    piece('circle', name, T.Circle, { is3d: no, isTracking: yes, fillColor: col(fill), radius: xy(0.03, 0.03), borderWidth: num(1.1), borderColor: col(id === 'icon-1' ? White : Yellow), ...team(id === 'icon-1' ? 'fillColor' : 'borderColor'), ...pop }, ['fillColor', 'borderColor', 'trackIds'],
      [text('text', 'Número', '10', { size: 0.17, color: ink }, { is3d: no, isTracking: yes })]),
  ])),
  ...Object.fromEntries([['shirt-1', 'Camiseta 01', Yellow, Ink], ['shirt-2', 'Camiseta 02', White, Ink]].map(([id, name, fill, ink]) => [id,
    box('image', name, 0.115, 0.083, { color: fill, corner: 0, image: picture('shirt-fill') }, { is3d: no, isTracking: yes, anchorPointTracking: xyz(0, -0.5), ...(id === 'shirt-1' ? team('color') : {}), ...appear }, ['trackIds'],
      [text('text', 'Número', '10', { size: 0.22, color: ink }, { is3d: no, isTracking: yes, anchorPointVisualization: xyz(0, 0.2) })]),
  ])),
  ...Object.fromEntries([['tick-3d', 'Marca 3D', '#2fd27a', 'tick'], ['cross-3d', 'Cruz 3D', '#ff4d42', 'cross']].map(([id, name, color, file]) => [id,
    box('shape-planar', name, 0.1, 0.1, { color, corner: 0, image: picture(file) }, { ...ground, ...both({ fade: 250, ...grow(300) }) }, ['image', 'trackIds']),
  ])),

  // Textos
  'text-2d': text('text', 'Texto 2D', 'Texto', { size: 0.17, ...shaded }, { is3d: no, ...appear }),
  'text-3d': text('text', 'Texto 3D', 'TEXTO', { size: 0.32, spacing: 0.04, color: Yellow, ...shaded }, { is3d: yes, isChromaKey: yes, ...pop }),
  'title-1': piece('group', 'Título 01', T.Group, { ...onScreen, ...place(0.36, 0.86), ...slide(-0.7, 0) }, ['scaleAll'], [
    box('shape-top', 'Antetítulo', 0.24, 0.045, { color: Yellow, corner: 0.12 }, place(-0.17, -0.068), [], [inside('Antetítulo', 'JUGADA', { color: Ink, spacing: 0.08 })]),
    box('shape-bottom', 'Título', 0.58, 0.085, { color: Panel, corner: 0.1 }, {}, [], [inside('Título', 'Escribe el título')]),
    mark(0.25, -0.001, 0.06),
  ]),
  'title-2': box('shape-planar', 'Título 02', 0.62, 0.1, { color: Panel, border: soft(Yellow, 95), borderWidth: 0.16, corner: 0.5 }, { ...onScreen, isTracking: yes, ...place(8 / 9, 0.88), ...slide(0, 0.2) }, ['scaleAll'], [inside('Texto', 'Escribe el título')]),
  'timer-1': box('shape-planar', 'Cronómetro 01', 0.15, 0.058, { color: Panel, border: soft(Yellow, 95), borderWidth: 0.14, corner: 0.5 }, { is3d: no, ...appear }, ['scaleAll'], [inside('Tiempo', '%timer%', { spacing: 0.05 })]),
  'timer-2': box('shape-planar', 'Cronómetro 02', 0.15, 0.058, { color: Yellow, corner: 0.16 }, { is3d: no, ...appear }, ['scaleAll'], [inside('Tiempo', '%timer%', { color: Ink, spacing: 0.05 })]),
  scoreboard: piece('group', 'Marcador', T.Group, { ...onScreen, ...place(0.3, 0.085) }, ['scaleAll'], ([
    ['shape-home', 'Local', 'LOC', -0.125, 0, 0.12, Panel, White], ['shape-score', 'Marcador', '0 - 0', 0, 0, 0.13, Yellow, Ink],
    ['shape-away', 'Visitante', 'VIS', 0.125, 0, 0.12, Panel, White], ['shape-time', 'Tiempo', "90'", 0, 0.045, 0.09, soft(Ink, 70), White],
  ] as const).map(([key, name, words, x, y, width, color, ink]) => box(key, name, width, key === 'shape-time' ? 0.036 : 0.05, { color, corner: 0 }, { ...place(x, y), ...appear }, [], [inside(name, words, { color: ink, spacing: 0.05 })]))),
  'side-text-1': box('shape-planar', 'Texto Lateral 01', 0.72, 0.075, { color: Panel, corner: 0.16 }, { is3d: no, ...place(0.42, 0.91), ...slide(0, 0.16) }, ['scaleAll'], [
    box('stripe', 'Franja', 0.012, 0.075, { color: Yellow, corner: 0 }, place(-0.354, 0)),
    text('text', 'Texto', 'Escribe aquí', { size: 0.17, align: 'left' }, { ...place(-0.26, 0), anchorPointVisualization: xyz(0.5) }),
    mark(-0.305, 0, 0.052),
  ]),
  'side-text-2': piece('group', 'Texto Lateral 02', T.Group, { is3d: no, ...place(0.71, 0.5), ...appear }, ['scaleAll'], [
    text('text-1', 'Primera línea', 'Qué mirar', { size: 0.18, color: Yellow, ...shaded }, { ...place(0, -0.022), anchorPointVisualization: xyz(0.5) }),
    text('text-2', 'Segunda línea', 'Por qué importa', { size: 0.14, ...shaded }, { ...place(0, 0.028), anchorPointVisualization: xyz(0.5) }),
    mark(-0.05, 0, 0.06),
  ]),

  // Tácticas
  'team-size-lines': piece('team-size', 'Líneas de Tamaño de Equipo', T.TeamSize, { isChromaKey: yes, rotation2d: xyz(OnGrass.x) }, ['team'], teamSize('line', 0.16, true)),
  'team-size-area': piece('team-size', 'Área de Tamaño de Equipo', T.TeamSize, { isChromaKey: yes, rotation2d: xyz(OnGrass.x) }, ['team'], teamSize('area', 0.16, true)),
  offside: piece('offside', 'Fuera de Juego', T.Offside, { isChromaKey: yes, automaticColor: yes, rotation2d: xyz(OnGrass.x), ...appear }, ['team', 'automaticColor'], [
    box('shape-planar-gradient', 'Sombra', 1, 1, { color: soft(Ink, 62), corner: 0 }, { ...fixed, detachTrackPosition: yes, isGradient: yes, fade: num(1), metadata: { type: 'offside' } }),
    line('attack-line', 'Ataque', { width: 0.42 }, { ...fixed, ...across, metadata: { type: 'offside', subType: 'attack' } }),
    line('defense-line', 'Defensa', { width: 0.42, color: soft(White, 95) }, { ...fixed, ...across, metadata: { type: 'offside', subType: 'defense' } }),
  ]),
  channels: loose('Canales', { isTrackingLocked: yes, isTracking: no }, [
    zone('far-wide-shape-planar', 'Banda lejana', 0.5, 0.066, 1, 0.132), zone('far-half-space-shape-planar', 'Carril interior lejano', 0.5, 0.184, 1, 0.105, Yellow),
    zone('center-shape-planar', 'Centro', 0.5, 0.324, 1, 0.174), zone('near-half-space-shape-planar', 'Carril interior cercano', 0.5, 0.463, 1, 0.105, Yellow),
    zone('near-wide-shape-planar', 'Banda cercana', 0.5, 0.582, 1, 0.132),
  ]),
  'half-spaces': loose('Espacios Medios', { isTrackingLocked: yes, isTracking: no }, [zone('far-half', 'Carril interior lejano', 0.5, 0.184, 1, 0.105, Yellow), zone('near-half', 'Carril interior cercano', 0.5, 0.463, 1, 0.105, Yellow)]),
  'zone-14': loose('Zona 14', { isTrackingLocked: yes, isTracking: no }, [zone('left', 'Zona 14 izquierda', 0.237, 0.324, 0.159, 0.284, Yellow), zone('right', 'Zona 14 derecha', 0.763, 0.324, 0.159, 0.284, Yellow)]),
  thirds: loose('Tercios', { isTrackingLocked: yes, isTracking: no }, [
    zone('def-shape-planar', 'Tercio defensivo', 1 / 6, 0.324, 1 / 3, 0.648), zone('mid-shape-planar', 'Tercio medio', 0.5, 0.324, 1 / 3, 0.648, Yellow), zone('att-shape-planar', 'Tercio ofensivo', 5 / 6, 0.324, 1 / 3, 0.648),
  ]),
  surface: piece('surface', 'Superficie', T.Surface, { is3dLocked: no, isTrackingLocked: no, isChromaKey: yes, detachTrackPosition: yes, surfaceIndex: { selected: '0' }, jsonFilePath: { path: '' }, startColor: col('#2b6cff'), middleColor: col(White), endColor: col(Home), ...appear }, ['surfaceOpacity', 'startColor', 'endColor']),

  // Radares de cancha
  'field-radar-2d-1': board('Radar 2D 01', { grass: '#1f5a35', margin: 1, at: [0.153, 0.021], scale: 0.95 }),
  'field-radar-2d-2': board('Radar 2D 02', { grass: soft(Ink, 45), at: [0.277, 0.087], scale: 0.79 }),
  'field-radar-2d-mini': board('Mini-Radar 2D', Corner),
  'field-radar-3d': board('Radar de Campo 3D', { grass: '#1f5a35' }, { is3d: yes }),
  'field-radar-3d-fixed': board('Radar 3D Fijo', { grass: Ink, lines: soft(Yellow, 90), margin: 1, at: [0.09, -0.05], scale: 0.8 }, {
    is3d: yes, useCamera3d: yes, camera3d: { position: xyz(0.5, 0.64, 0.5), lookAt: xyz(0.5, 0.324, 0.04), ...nums({ fov: 52, near: 0.01, far: 100 }) },
  }),
  'field-radar-2d-team-size': loose('Radar de Tamaño de Equipo', {}, [
    board('Radar de Campo', Corner, { visibility3dAnnotations: { selected: 'radar-only' } }),
    piece('team-size', 'Tamaño de Equipo', T.TeamSize, { isChromaKey: yes, rotation2d: xyz(OnGrass.x) }, ['team'], teamSize('area', 0.9, false)),
  ]),
};

/** En qué categoría sale cada una y en qué orden. */
const Shelves: Readonly<Partial<Record<G, readonly string[]>>> = {
  [G.PlayerVizs]: ['ring-1', 'spotlight-1', 'id-1', 'link', 'id-ring-1', 'link-ring-1', 'magnifier', 'trace', 'future-trail', 'distance', 'dragger', 'radar', 'segments', 'speed'],
  [G.RingVizs]: ['ring-1', 'ring-2', 'ring-3', 'ring-4', 'ring-5', 'ring-6', 'ring-7', 'ring-8', 'id-ring-1', 'id-ring-2', 'link-ring-1', 'link-ring-2'],
  [G.SpotlightVizs]: ['spotlight-1', 'spotlight-2', 'spotlight-3', 'spotlight-4'],
  [G.IdVizs]: ['id-1', 'id-2', 'id-3', 'id-4'],
  [G.DrawingVizs]: ['3d-shape', '2d-rectangle', 'circle', 'circle-radar', 'arrow-1', 'arrow-2', 'arrow-3', 'arrow-4', 'polygon', 'freehand'],
  [G.ImageVizs]: ['image-new', 'image-field', 'icon-1', 'icon-2', 'shirt-1', 'shirt-2', 'tick-3d', 'cross-3d'],
  [G.TextVizs]: ['text-2d', 'text-3d', 'title-1', 'title-2', 'timer-1', 'timer-2', 'scoreboard', 'side-text-1', 'side-text-2'],
  [G.TacticalVizs]: ['team-size-lines', 'team-size-area', 'offside', 'channels', 'half-spaces', 'zone-14', 'thirds', 'surface'],
  [G.BoardVizs]: ['field-radar-2d-1', 'field-radar-2d-2', 'field-radar-2d-mini', 'field-radar-3d', 'field-radar-2d-team-size', 'field-radar-3d-fixed'],
};

/** Las marcas de trazo fino de la barra flotante: primero en «Anillos» y en su mismo orden. */
const Simple: Readonly<Record<string, Piece>> = {
  'simple-ring': alone('Anillo', Thin),
  'simple-ring-dashed': alone('Anillo punteado', Dashed),
  'simple-link-ring': thinLink('Enlace + Anillo', Thin, ThinLink),
  'simple-link-ring-dashed': thinLink('Enlace punteado', Dashed, { ...ThinLink, kind: 'dashed' }),
  'simple-id-ring': loose('ID + Anillo', { isTracking: yes }, [
    feet('Anillo', [ring('ring', 'Anillo', Thin)], 'ring-group'),
    label('shape-planar', 0.09, 0.022, { color: Clear }, playerName(Lit)),
  ]),
  'simple-halo': { ...glow('halo', 'Halo', { height: 0.07, strength: 0.35, fade: 0.5, light: soft(Yellow, 60), edge: soft(Yellow, 95) }, { ...ground, ...pop }), favorites: ['haloColor', 'ringColor', 'height', 'trackIds'] },
};

function toData(id: string, root: Piece, categoryOrder: BuiltinPresetData['categoryOrder']): BuiltinPresetData {
  const items: BuiltinPresetItemData[] = [];
  const add = ({ key, name, type, options, favorites, children, loose: simple }: Piece, parentKey: string | null) => {
    const path = `${parentKey ?? `default-${id}`}|${key}`;
    items.push({ key: path, parentKey, type: simple ? 'group' : 'video', innerType: type, name, order: items.length, favoriteOptionIds: favorites,
      // Sin decirlo, una pieza nace en medio del video y no en el centro de su grupo.
      options: { position: xyz(), ...options } });
    children.forEach((child) => add(child, path));
  };
  add(root, null);
  const options = items.map((item) => item.options);
  const teams = [T.TeamSize, T.Offside] as T[];
  return {
    id: `builtin|${id}`,
    name: root.name,
    categories: Object.keys(categoryOrder) as G[],
    categoryOrder,
    requires: {
      atd: items.some((item) => teams.includes(item.innerType)),
      is3d: options.some((o) => o['is3dLocked']?.checked) || items.some((item) => [T.Trace, T.FutureTrail, T.Surface, ...teams].includes(item.innerType) || (item.innerType === T.FieldRadar && item.options['is3d']?.checked)),
    },
    items,
  };
}

export const BuiltinDesigns: readonly BuiltinPresetData[] = Object.entries(Designs).map(([id, root]) => toData(id, root,
  Object.fromEntries(Object.entries(Shelves).flatMap(([shelf, ids]) => (ids.includes(id) ? [[shelf, ids.indexOf(id)]] : [])))));

export const SimpleDesigns: readonly BuiltinPresetData[] = Object.entries(Simple).map(([id, root], index, all) => toData(id, root, { [G.RingVizs]: index - all.length }));
