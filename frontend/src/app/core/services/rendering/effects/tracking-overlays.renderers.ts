import * as THREE from 'three';
import type { AnnotationBaseRendererOptions } from '../../../factories/rendering/annotation-base-options.factory';
import type { ColorField, SelectedField } from '../../../factories/rendering/controlled-value.model';
import { VideoComponentType } from '../../../models/rendering/video-component-type.model';
import type { ReadonlyTimeCode } from '../../playback/playback.class';
import { BaseObjectRenderer, RenderingContext } from '../base-object.renderer';
import { cumulativeLengths, smoothThroughPoints, Vec3 } from '../geometry/curve.utils';
import { BaseLineRenderer, LineLikeOptions } from '../lines/base-line.renderer';
import { RenderingType } from '../rendering.model';
import { TextRenderer } from '../text/text.renderer';

// Dibujos que dependen de donde estan los jugadores: estelas (rastro y
// trayectoria futura), linea de fuera de juego y tamano de cada equipo.
// Los datos los da una fuente (`context.trackingSource`); hasta tener
// tracking no hay fuente y estos dibujos quedan ocultos.

/** Posicion de lo seguido en un momento (ms del timeline, coordenadas de la cancha). */
export interface TrailSample {
  time: number;
  x: number;
  y: number;
  z?: number;
}

/** Rectangulo que ocupa un equipo en la cancha (x crece hacia el arco rival del local). */
export interface TeamBounds {
  left: number;
  right: number;
  bottom: number;
  top: number;
}

/** Datos de posiciones; cada metodo es opcional (sin el, ese dibujo no se ve). */
export interface TrackingOverlaySource {
  /** Recorrido de lo que sigue la estela entre `start` y `end`, ordenado por tiempo. */
  getTrail?(rendererId: string, mediaId: string | null, start: number, end: number): readonly TrailSample[] | null;
  /** Rectangulo de un equipo (0 = local, 1 = visitante) en ese momento. */
  getTeamBounds?(mediaId: string | null, team: 0 | 1, time: number): TeamBounds | null;
  /** Alto de la cancha en sus unidades (las lineas van de lado a lado). */
  getFieldHeight?(mediaId: string | null): number | null;
  /** Metros que mide una unidad de la cancha (su largo), para las medidas en los textos. */
  getFieldLength?(mediaId: string | null): number | null;
}

type HomeAway = 'home' | 'away';

// -- Utilidades ---------------------------------------------------------------

/** Douglas-Peucker: quita puntos que casi no cambian la forma (`tolerance` en unidades). */
export function simplifyPolyline(points: readonly Vec3[], tolerance: number): Vec3[] {
  if (points.length <= 2) {
    return points.map((p): Vec3 => [p[0], p[1], p[2]]);
  }
  const keep = new Uint8Array(points.length);
  keep[0] = 1;
  keep[points.length - 1] = 1;
  const stack: [number, number][] = [[0, points.length - 1]];
  const tolerance2 = tolerance * tolerance;
  while (stack.length) {
    const [first, last] = stack.pop()!;
    let maxDistance = 0;
    let index = -1;
    for (let i = first + 1; i < last; i++) {
      const d = segmentDistance2(points[i], points[first], points[last]);
      if (d > maxDistance) {
        maxDistance = d;
        index = i;
      }
    }
    if (index !== -1 && maxDistance > tolerance2) {
      keep[index] = 1;
      stack.push([first, index], [index, last]);
    }
  }
  return points.filter((_, i) => keep[i]).map((p): Vec3 => [p[0], p[1], p[2]]);
}

function segmentDistance2(p: Vec3, a: Vec3, b: Vec3): number {
  const abx = b[0] - a[0];
  const aby = b[1] - a[1];
  const abz = b[2] - a[2];
  const length2 = abx * abx + aby * aby + abz * abz;
  const t = length2 > 0 ? Math.min(1, Math.max(0, ((p[0] - a[0]) * abx + (p[1] - a[1]) * aby + (p[2] - a[2]) * abz) / length2)) : 0;
  const dx = a[0] + abx * t - p[0];
  const dy = a[1] + aby * t - p[1];
  const dz = a[2] + abz * t - p[2];
  return dx * dx + dy * dy + dz * dz;
}

/** Posicion interpolada en `time` (null si esta fuera del recorrido). */
export function sampleAt(samples: readonly TrailSample[], time: number): Vec3 | null {
  return interpolateSample(samples, time)?.point ?? null;
}

function interpolateSample(samples: readonly TrailSample[], time: number): { point: Vec3; lo: number; hi: number; t: number } | null {
  if (!samples.length || time < samples[0].time || time > samples[samples.length - 1].time) {
    return null;
  }
  let lo = 0, hi = samples.length - 1;
  while (hi - lo > 1) {
    const mid = Math.floor((lo + hi) / 2);
    if (samples[mid].time < time) lo = mid;
    else hi = mid;
  }
  const a = samples[lo], b = samples[hi];
  const t = b.time > a.time ? (time - a.time) / (b.time - a.time) : 1;
  return { lo, hi, t, point: [a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t, (a.z ?? 0) + ((b.z ?? 0) - (a.z ?? 0)) * t] };
}

/**
 * Parte del recorrido que se ve en `time`: el rastro va del inicio hasta
 * ahora; la trayectoria futura, de ahora hasta el final. Sin tiempo, todo.
 */
export function trailWindow(samples: readonly TrailSample[], time: number | null, showFuture: boolean): Vec3[] {
  const toVec = (s: TrailSample): Vec3 => [s.x, s.y, s.z ?? 0];
  if (time === null) {
    return samples.map(toVec);
  }
  const current = sampleAt(samples, time);
  if (showFuture) {
    const rest = samples.filter((s) => s.time > time).map(toVec);
    if (!current) {
      return samples.length && time < samples[0].time ? samples.map(toVec) : [];
    }
    return [current, ...rest];
  }
  const past = samples.filter((s) => s.time < time).map(toVec);
  if (!current) {
    return samples.length && time > samples[samples.length - 1].time ? samples.map(toVec) : [];
  }
  return [...past, current];
}

// -- Estelas ------------------------------------------------------------------------

export interface TrailOptions extends LineLikeOptions {
  showFuture: boolean;
  startTime: number | null;
  endTime: number | null;
}

/** Cuanto se simplifica el recorrido (unidades de la cancha). */
const TrailSimplifyTolerance = 0.001;
/** Cuánto sigue la flecha después del último punto (unidades de la cancha, unos 3 m), como la referencia. */
const TrailArrowExtension = 0.03;

/** Alarga el recorrido en su última dirección para que la punta no tape el final. */
function extendForArrow(points: Vec3[]): Vec3[] {
  const last = points.at(-1);
  const previous = points.at(-2);
  if (!last || !previous) return points;
  const dx = last[0] - previous[0];
  const dy = last[1] - previous[1];
  const length = Math.hypot(dx, dy);
  if (!(length > 0)) return points;
  return [...points, [last[0] + (dx / length) * TrailArrowExtension, last[1] + (dy / length) * TrailArrowExtension, last[2]]];
}

/**
 * Lugar del momento `time` a lo largo del recorrido, como fraccion de su
 * largo (0 al inicio, 1 al final); `null` si no hay recorrido.
 */
export function trailProgress(samples: readonly TrailSample[], time: number): number | null {
  if (samples.length < 2) return null;
  let total = 0;
  let done = 0;
  for (let i = 1; i < samples.length; i++) {
    const a = samples[i - 1];
    const b = samples[i];
    const length = Math.hypot(b.x - a.x, b.y - a.y, (b.z ?? 0) - (a.z ?? 0));
    total += length;
    if (time >= b.time) done += length;
    else if (time > a.time) done += length * ((time - a.time) / (b.time - a.time || 1));
  }
  return total > 0 ? done / total : null;
}

export interface ClosestCurvePosition {
  /** Fracción del largo de la curva donde cae la proyección. */
  progress: number;
  /** Segmento de la polilínea suavizada que contiene la proyección. */
  segment: number;
  /** Distancia al cuadrado entre la posición y la curva. */
  distance2: number;
}

/**
 * Proyecta un punto sobre una curva y devuelve su avance por distancia real.
 * `firstSegment`/`lastSegment` permiten buscar cerca del resultado anterior:
 * eso evita saltar a otra rama cuando el recorrido se cruza consigo mismo.
 */
export function closestCurvePosition(
  points: readonly Vec3[],
  point: Vec3,
  firstSegment = 0,
  lastSegment = points.length - 2,
  lengths = cumulativeLengths(points),
  expectedLength?: number,
): ClosestCurvePosition | null {
  if (points.length < 2) return null;
  const total = lengths[lengths.length - 1];
  if (!(total > 0)) return null;
  const first = Math.max(0, Math.min(points.length - 2, Math.floor(firstSegment)));
  const last = Math.max(first, Math.min(points.length - 2, Math.ceil(lastSegment)));
  let best: ClosestCurvePosition | null = null;
  let bestScore = Infinity;
  for (let i = first; i <= last; i++) {
    const a = points[i];
    const b = points[i + 1];
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const dz = b[2] - a[2];
    const length2 = dx * dx + dy * dy + dz * dz;
    if (!(length2 > 0)) continue;
    const t = Math.min(1, Math.max(0, ((point[0] - a[0]) * dx + (point[1] - a[1]) * dy + (point[2] - a[2]) * dz) / length2));
    const ex = a[0] + dx * t - point[0];
    const ey = a[1] + dy * t - point[1];
    const ez = a[2] + dz * t - point[2];
    const distance2 = ex * ex + ey * ey + ez * ez;
    const along = lengths[i] + Math.sqrt(length2) * t;
    // Al cruzar su propio recorrido, preferir la rama de la distancia ya recorrida.
    const score = distance2 + (expectedLength === undefined ? 0 : ((along - expectedLength) * .05) ** 2);
    if (score < bestScore) {
      bestScore = score;
      best = { progress: along / total, segment: i, distance2 };
    }
  }
  return best;
}

/**
 * Estela de un jugador o del balon, como la referencia: se dibuja todo el
 * recorrido del tiempo de la estela y se esconde lo que no corresponde según
 * dónde está ahora el jugador (`tOpacity`). El rastro (`showFuture` falso)
 * muestra por dónde pasó (el recorrido va al revés, desde el final); la
 * trayectoria futura, por dónde va a pasar, con flecha. Se pinta como la mano
 * alzada (brillo que la recorre y borde de aparición `edgeOpacity`).
 */
export class TrailRenderer extends BaseLineRenderer<TrailOptions> {
  private _samples: readonly TrailSample[] = [];
  private _samplesKey = '';
  private _time: number | null = null;
  private _curvePoints: Vec3[] = [];
  private _lengths: number[] = [];
  private _sampleLengths: number[] = [];

  constructor(context: RenderingContext, rendererId: string, options: TrailOptions, type = VideoComponentType.Trace, renderingType = RenderingType.Annotation) {
    super(context, rendererId, options, type, renderingType);
  }

  /** Recorrido completo que dio la fuente. */
  get samples(): readonly TrailSample[] {
    return this._samples;
  }

  /** Vuelve a pedir el recorrido a la fuente (ej. cambio el tracking). */
  reloadSamples(): void {
    this._samplesKey = '';
    this.markUpdateAsDirty();
  }

  protected override get hasArrow(): boolean {
    return this.options.showFuture && this.options.arrowMultiplier.value >= 1;
  }

  protected override get materialStyle(): 'freehand' {
    return 'freehand';
  }

  /** La estela es una sola curva (como la referencia). */
  protected override get drawsBySegment(): boolean {
    return false;
  }

  /** Desde dónde se ve el recorrido (fracción de su largo) en el momento actual. */
  get visibleFrom(): number {
    if (this._time === null) return 0;
    if (this._samples.length < 2 || this._curvePoints.length < 2) return 1;
    if (this._time <= this._samples[0].time) return this.options.showFuture ? 0 : 1;
    // En el último cuadro todavía queda la punta de la flecha, después ya no.
    if (this._time > this._samples[this._samples.length - 1].time) return this.options.showFuture ? 1 : 0;
    const sample = interpolateSample(this._samples, this._time);
    if (!sample) return 1;
    const { point: current, lo, hi, t } = sample;
    const origin = this.rootGroupObject.position;
    const local: Vec3 = [current[0] - origin.x, current[1] - origin.y, current[2] - origin.z];
    // La misma posición al reproducir, retroceder o saltar directamente a un cuadro.
    const total = this._sampleLengths.at(-1) ?? 0;
    if (!(total > 0)) return 1;
    const done = (this._sampleLengths[lo] * (1 - t) + this._sampleLengths[hi] * t) / total;
    const length = Math.max(0, this._lengths.at(-1)! - (this.hasArrow ? TrailArrowExtension : 0));
    const expected = (this.options.showFuture ? done : 1 - done) * length;
    const closest = closestCurvePosition(this._curvePoints, local, 0, this._curvePoints.length - 2, this._lengths, expected);
    if (!closest) return 1;
    // El rastro ya está invertido en getPoints(); por eso la posición encontrada sobre
    // la curva renderizada sirve directamente tanto para rastro como para futuro.
    return closest.progress;
  }

  override updateMaterial(): void {
    super.updateMaterial();
    if (this._samples) this.lineMaterial.update({ fadeStart: this.visibleFrom });
  }

  protected override get hasShadow(): boolean {
    return false;
  }

  /**
   * El volumen lo decide sólo «Grosor» (0 = pintada sobre el césped): las estelas no
   * tienen otro control para eso, igual que en la referencia.
   */
  protected override get isPlanar(): boolean {
    return false;
  }

  protected override getPoints(): Vec3[] {
    // La base arma la geometria en su constructor, antes que los campos de esta clase.
    if (this._samplesKey === undefined) {
      return [];
    }
    this._loadSamples();
    // El recorrido está en coordenadas absolutas de la cancha y el dibujo dibuja sus puntos
    // relativos a su posición: se le resta (antes quedaba corrido dos veces y fuera de la cancha).
    const origin = this.rootGroupObject.position;
    const points = this._samples.map((s): Vec3 => [s.x - origin.x, s.y - origin.y, (s.z ?? 0) - origin.z]);
    // El rastro va al revés: empieza donde termina y llega a donde empezó.
    if (!this.options.showFuture) points.reverse();
    const simplified = simplifyPolyline(points, TrailSimplifyTolerance);
    return this.hasArrow ? extendForArrow(simplified) : simplified;
  }

  /**
   * La estela no se mueve con el jugador: el recorrido ya dice dónde estuvo (la referencia
   * la ancla al primer punto de la curva). Se ve aunque en el cuadro no se lo vea.
   */
  protected override applyTrackPositions(): boolean {
    this.setTrackingHidden(false);
    return true;
  }

  /**
   * Como la referencia (BaseTrailRenderer._getGeometryOptions): el trayecto futuro se dibuja
   * con «Entrada» (crece hacia el futuro) y el rastro se borra con «Salida» desde su punta
   * más vieja (el recorrido va al revés), dejando lo más cercano al jugador.
   */
  protected override visibleRange(): [number, number] {
    const clamp = (v: number) => Math.min(1, Math.max(0, v));
    const tMax = this.options.tMax?.value ?? 1;
    if (this.options.showFuture) {
      const progress = this.animationDatas['curveIn']?.progress;
      return [0, tMax * (progress !== undefined ? clamp(progress) : 1)];
    }
    const progress = this.animationDatas['curveOut']?.progress;
    return [0, tMax * (progress !== undefined ? 1 - clamp(progress) : 1)];
  }

  protected override buildPath(points: Vec3[]): Vec3[] {
    const path = points.length >= 3 ? smoothThroughPoints(points) : points.map((point): Vec3 => [...point]);
    this._curvePoints = path;
    this._lengths = cumulativeLengths(path);
    return path;
  }

  protected override onUpdate(timeCode: ReadonlyTimeCode | null): void {
    this._time = timeCode ? timeCode.timeCount : null;
    super.onUpdate(timeCode);
    this.lineMaterial.update({ fadeStart: this.visibleFrom });
    this.markRenderAsDirty();
  }

  protected override onMedia(): void {
    this.reloadSamples();
  }

  private _loadSamples(): void {
    const { startTime, endTime } = this.options;
    const key = JSON.stringify([this.mediaId, startTime, endTime]);
    if (key === this._samplesKey) {
      return;
    }
    this._samplesKey = key;
    const source = this.context.trackingSource;
    const samples = source?.getTrail && startTime !== null && endTime !== null ? source.getTrail(this.objectId, this.mediaId, startTime, endTime) : null;
    this._samples = samples ? [...samples].sort((a, b) => a.time - b.time) : [];
    this._sampleLengths = cumulativeLengths(this._samples.map(s => [s.x, s.y, s.z ?? 0]));
  }
}

// -- Fuera de juego -----------------------------------------------------------------

export interface OffsideOptions extends AnnotationBaseRendererOptions {
  team: SelectedField<HomeAway>;
  automaticColor: { checked: boolean };
  defenseColor?: ColorField;
  attackColor?: ColorField;
  areaColor?: ColorField;
}

export interface OffsideState {
  /** Ultimo defensor del rival del equipo elegido. */
  defense: number | null;
  /** Atacante mas adelantado del equipo elegido. */
  attack: number | null;
  isOffside: boolean;
}

/**
 * El local ataca hacia la derecha: si se elige el local, la defensa es el
 * borde derecho del visitante y el ataque el borde derecho del local (y al
 * reves si se elige el visitante).
 * Es una comparación de extremos, como la referencia (OffsideController con
 * TeamHandler.calculateData): no usa balón, mitad del campo ni instante del pase.
 */
export function computeOffside(home: TeamBounds | null, away: TeamBounds | null, homeSelected: boolean): OffsideState {
  const defense = (homeSelected ? away?.right : home?.left) ?? null;
  const attack = (homeSelected ? home?.right : away?.left) ?? null;
  const isOffside = defense !== null && attack !== null && (homeSelected ? attack > defense : attack < defense);
  return { defense, attack, isOffside };
}

/**
 * Rectángulo que ocupa un equipo, como la referencia (TeamHandler.calculateData): cada eje
 * ignora las posiciones negativas (fuera de la cancha por la izquierda o por arriba).
 */
export function teamBoundsOf(points: readonly { x: number; y: number }[]): TeamBounds | null {
  const xs = points.map((point) => point.x).filter((x) => x >= 0);
  const ys = points.map((point) => point.y).filter((y) => y >= 0);
  if (!xs.length || !ys.length) return null;
  return { left: Math.min(...xs), right: Math.max(...xs), bottom: Math.min(...ys), top: Math.max(...ys) };
}

export const OffsideColors = { offside: '#ff0000', onside: '#00ff00' } as const;

/** Lo que el renderer de un grupo de la referencia necesita de cada pieza. */
type Piece = BaseObjectRenderer<any>;

/** Piezas que cuelgan de un renderer (en el motor de dibujo). */
function childPieces(owner: BaseObjectRenderer<any>, parentId: string): Piece[] {
  return owner.renderEngine.renderers.filter((r): r is Piece => r instanceof BaseObjectRenderer && r.parentId === parentId);
}

/** Datos de una pieza que la referencia guarda en `metadata`. */
function metadataOf(piece: Piece): { teamType?: HomeAway; subType?: string; type?: string } {
  return (piece.getOptions() as { metadata?: { teamType?: HomeAway; subType?: string; type?: string } }).metadata ?? {};
}

/** Pone la pieza en su posicion propia mas un corrimiento. */
function placePiece(piece: Piece, dx: number, dy: number, transform?: (x: number, y: number) => [number, number]): void {
  const p = piece.getOptions().position;
  const [x, y] = transform ? transform(p.x.value + dx, p.y.value + dy) : [p.x.value + dx, p.y.value + dy];
  piece.setPosition(x, y, p.z.value);
}

/**
 * Fuera de juego como la referencia: sus piezas (la linea de defensa, la de
 * ataque y el degradado) se ubican en cada cuadro con los datos de los
 * equipos. La de defensa va en el borde del rectángulo del equipo rival, la de
 * ataque en el borde del propio (roja o verde con `automaticColor`) y el
 * degradado desde la defensa hasta el arco, sólo si no hay fuera de juego.
 * Sin datos, las piezas no se ven.
 */
export class OffsideRenderer extends BaseObjectRenderer<OffsideOptions> {
  private _offside: OffsideState = { defense: null, attack: null, isOffside: false };

  constructor(context: RenderingContext, rendererId: string, options: OffsideOptions, type = VideoComponentType.Offside, renderingType = RenderingType.Annotation) {
    super(context, rendererId, options, type, renderingType);
  }

  get offside(): OffsideState {
    return this._offside;
  }

  /** Las piezas se vuelven a ubicar en el proximo cuadro. */
  override updateGeometry(): void {
    this.markUpdateAsDirty();
  }

  override updateMaterial(): void {
    this.markUpdateAsDirty();
  }

  protected override onUpdate(timeCode: ReadonlyTimeCode | null): void {
    const source = this.context.trackingSource;
    const time = timeCode?.timeCount ?? 0;
    const home = source?.getTeamBounds?.(this.mediaId, 0, time) ?? null;
    const away = source?.getTeamBounds?.(this.mediaId, 1, time) ?? null;
    const homeSelected = this.options.team.selected !== 'away';
    // Como la referencia (OffsideController): la defensa es el borde del rectángulo del
    // equipo rival y el ataque el borde del propio, sin balón ni mitad de cancha.
    this._offside = computeOffside(home, away, homeSelected);
    const { defense, attack, isOffside } = this._offside;
    const hasData = !!home && !!away && defense !== null && attack !== null;
    // Alto de la cancha (la referencia: fieldAspectRatioInv).
    const height = source?.getFieldHeight?.(this.mediaId) ?? 1;
    for (const piece of childPieces(this, this.objectId)) {
      const sub = metadataOf(piece).subType;
      const o = piece.getOptions();
      if (sub === 'defense' || sub === 'attack') {
        const x = sub === 'defense' ? defense : attack;
        piece.setSuppressed(!hasData);
        if (x !== null) placePiece(piece, x, 0);
        piece.setScale(o.scale.x.value, height, o.scale.z.value);
        if (sub === 'attack' && piece instanceof BaseLineRenderer) {
          piece.setColorOverride(this.options.automaticColor.checked ? (isOffside ? OffsideColors.offside : OffsideColors.onside) : null);
        }
      } else {
        piece.setSuppressed(!(hasData && !isOffside));
        if (defense !== null) {
          placePiece(piece, homeSelected ? defense + (1 - defense) / 2 : defense / 2, height / 2);
          piece.setScale(homeSelected ? 1 - defense : -defense, height, o.scale.z.value);
        }
      }
    }
  }
}

// -- Tamano de equipo ---------------------------------------------------------------

export interface TeamSizeOptions extends AnnotationBaseRendererOptions {
  team: SelectedField<HomeAway>;
}

/** Medida con un decimal (para mostrar fuera de los textos de la visualización). */
export function formatTeamMeasure(value: number): string {
  return `${value.toFixed(1).replace('.', ',')} m`;
}

/** Rectangulo de un equipo como lo usa la referencia: esquina, largo y ancho. */
interface TeamSizeData {
  left: number;
  bottom: number;
  length: number;
  width: number;
}

/**
 * Tamaño de equipo como la referencia: cada equipo es un grupo con sus piezas
 * (un rectángulo o las líneas del largo y del ancho, y los textos con las
 * medidas). En cada cuadro el grupo va al centro del rectángulo que ocupan
 * sus jugadores, el rectángulo toma su tamaño, las líneas van por dos lados
 * (el local abajo a la izquierda, el visitante arriba a la derecha) y los
 * textos al lado de cada línea. `team` elige cuál se dibuja primero. Sin
 * datos, el grupo no se ve.
 */
export class TeamSizeRenderer extends BaseObjectRenderer<TeamSizeOptions> {
  private _data: [TeamSizeData | null, TeamSizeData | null] = [null, null];

  constructor(context: RenderingContext, rendererId: string, options: TeamSizeOptions, type = VideoComponentType.TeamSize, renderingType = RenderingType.Annotation) {
    super(context, rendererId, options, type, renderingType);
  }

  /** Datos usados en el ultimo cuadro (local y visitante). */
  get data(): readonly [TeamSizeData | null, TeamSizeData | null] {
    return this._data;
  }

  /** Las piezas se vuelven a ubicar en el proximo cuadro. */
  override updateGeometry(): void {
    this.markUpdateAsDirty();
  }

  override updateMaterial(): void {
    this.markUpdateAsDirty();
  }

  protected override onUpdate(timeCode: ReadonlyTimeCode | null): void {
    const source = this.context.trackingSource;
    const time = timeCode?.timeCount ?? 0;
    const toData = (b: TeamBounds | null): TeamSizeData | null => (b ? { left: b.left, bottom: b.bottom, length: b.right - b.left, width: b.top - b.bottom } : null);
    this._data = [toData(source?.getTeamBounds?.(this.mediaId, 0, time) ?? null), toData(source?.getTeamBounds?.(this.mediaId, 1, time) ?? null)];
    const teamOrder = this.options.team.selected === 'away' ? 1 : 0;
    const area = (d: TeamSizeData | null) => (d ? d.length * d.width : Number.NaN);
    // Como la referencia: el área más grande va debajo, para que no tape a la otra.
    const firstIsBigger = area(this._data[teamOrder]) > area(this._data[(1 + teamOrder) % 2]);
    for (const group of childPieces(this, this.objectId)) {
      const i = metadataOf(group).teamType === 'away' ? 1 : 0;
      const team = this._data[(i + teamOrder) % 2];
      group.setSuppressed(!(team && area(team) > 0));
      if (!team) continue;
      placePiece(group, team.left + team.length / 2, team.bottom + team.width / 2);
      // El local de la referencia lleva sus medidas del otro lado.
      const flipX = (x: number, y: number): [number, number] => (i === 0 ? [-x, y] : [x, y]);
      const flipY = (x: number, y: number): [number, number] => (i === 0 ? [x, -y] : [x, y]);
      for (const piece of childPieces(this, group.objectId)) {
        const sub = metadataOf(piece).subType;
        const o = piece.getOptions();
        if (!sub) {
          // El rectangulo toma el tamaño del equipo.
          piece.setScale(team.length, team.width, o.scale.z.value);
          const order = (i === 0) === firstIsBigger ? 2 : 3;
          if (piece.rootGroupObject.userData['groupOrder'] !== order) piece.setOrder(order);
        } else if (piece instanceof BaseLineRenderer) {
          const points = (o.points ?? []) as { x: { value: number }; y: { value: number } }[];
          const start: Vec3 = [points[0]?.x.value ?? 0, points[0]?.y.value ?? 0, 0];
          if (sub === 'length') {
            placePiece(piece, -team.length / 2, team.width / 2, (x, y) => [x, i === 0 ? -y : y]);
            piece.setPointsOverride([start, [team.length, points[1]?.y.value ?? 0, 0]]);
          } else {
            placePiece(piece, team.length / 2, -team.width / 2, (x, y) => [i === 0 ? -x : x, y]);
            piece.setPointsOverride([start, [points[1]?.x.value ?? 0, team.width, 0]]);
          }
        } else {
          if (sub === 'width') placePiece(piece, team.length / 2, 0, flipX);
          else placePiece(piece, 0, team.width / 2, flipY);
          // Con el visitante primero, los textos muestran las medidas del otro equipo.
          if (piece instanceof TextRenderer) {
            const text = (o.text?.text ?? '') as string;
            piece.setTextOverride(teamOrder === 1 ? text.replace(/\b(home|away)\b/g, (m) => (m === 'home' ? 'away' : 'home')) : null);
          }
        }
      }
    }
  }
}
