import * as THREE from 'three';
import type { AnnotationBaseRendererOptions } from '../../../factories/rendering/annotation-base-options.factory';
import type { ColorField, SelectedField, ValueField, Vector2 } from '../../../factories/rendering/controlled-value.model';
import type { VideoComponentType } from '../../../models/rendering/video-component-type.model';
import { cssAlpha, cssToThreeColor } from '../../../utils/color.utils';
import type { ReadonlyTimeCode } from '../../playback/playback.class';
import { BaseObjectRenderer, PlayerFoot, RenderingContext } from '../base-object.renderer';
import type { Vec3 } from '../geometry/curve.utils';
import { FillMaterial, FillType } from '../geometry/fill-material';
import { RibbonLineMaterial } from '../geometry/line-material';
import { cumulativeLengths } from '../geometry/curve.utils';
import type { LineMaterialStyle } from '../geometry/line-material';
import { buildArrowHead, buildChevrons, buildRibbon, mergeRibbons, RibbonData, toBufferGeometry } from '../geometry/ribbon-geometry';
import { RenderingType } from '../rendering.model';
import { buildPolylineCurve, buildShadowPath, SegmentSettings, slicePath } from './line-path.utils';

/** Opciones comunes de lo que se dibuja como linea (linea, poligono, mano alzada). */
export interface LineLikeOptions extends AnnotationBaseRendererOptions {
  color: ColorField;
  edgeOpacity: ValueField;
  arrowMultiplier: ValueField;
  thicknessMultiplier: ValueField;
  widthMultiplier: ValueField;
  dashSize: ValueField;
  isPlanar: { checked: boolean };
  points: Vector2[];
  arrowType?: SelectedField;
  height?: ValueField;
  heightCenter?: ValueField;
  curvature?: ValueField;
  fillColor?: ColorField;
  fillType?: SelectedField;
  fillSize?: ValueField;
  fillRotation?: ValueField;
  closed?: { checked: boolean };
  fixedArrow?: { checked: boolean };
  tMax?: ValueField;
  hasArrow?: { checked: boolean };
  isDashed?: { checked: boolean };
  /** `false`: trazo liso, sin el brillo que recorre la línea (lápiz y resaltador). */
  hasShine?: { checked: boolean };
  tOpacity?: ValueField;
  /** Cantidad explícita de chevrones para flechas dinámicas (0 = automática). */
  nSegments?: ValueField;
}

/** Ancho de una linea por unidad de `widthMultiplier` (como la referencia: 0,01 a cada lado). */
export const LineUnitWidth = 0.02;
/** Grosor base en 3D (multiplicado por `thicknessMultiplier`). */
export const LineUnitThickness = 0.0025;
/** Largo fijo de la punta de flecha; la base mide `arrowMultiplier` anchos de linea. */
export const ArrowHeadLength = 0.015;
/** Hueco fijo entre guiones; el guion mide `2 × dashSize` huecos (como minimo uno). */
export const DashGap = 0.0075;
/** Largo de cada chevron de las flechas dinamicas por medio ancho de linea. */
const ChevronLength = 0.025;
/** Corrimiento de la sombra en pixeles. */
const ShadowOffsetPixels = 3;
/** Corrimiento de la sombra en 3D, en unidades de la cancha. */
export const ShadowOffset3d = 0.0025;
/** Unidad del anclaje a lo ancho (la referencia: 0,01 por unidad de ancho). */
const LineAnchorUnit = 0.01;

/**
 * Base de todo lo que se dibuja como linea: la linea (con su ancho, grosor,
 * guiones, bordes difuminados), la punta de flecha, una sombra y, si es
 * cerrada, el relleno. Los puntos son relativos a la posicion del renderer.
 * Las transiciones 'curveIn' y 'curveOut' la dibujan o borran de a poco.
 */
export abstract class BaseLineRenderer<TOptions extends LineLikeOptions = LineLikeOptions> extends BaseObjectRenderer<TOptions> {
  protected readonly lineMaterial = new RibbonLineMaterial();
  protected readonly shadowMaterial = new RibbonLineMaterial({ color: 0x000000 });
  protected readonly fillMaterial = new FillMaterial({ sweepSpeed: 0.75 });
  readonly lineMesh = new THREE.Mesh(new THREE.BufferGeometry(), this.lineMaterial);
  readonly shadowMesh = new THREE.Mesh(new THREE.BufferGeometry(), this.shadowMaterial);
  readonly fillMesh = new THREE.Mesh(new THREE.BufferGeometry(), this.fillMaterial);
  private _geometryKey = '';
  private _path: Vec3[] = [];

  constructor(context: RenderingContext, rendererId: string, options: TOptions, type: VideoComponentType, renderingType = RenderingType.Annotation) {
    super(context, rendererId, options, type, renderingType);
    this.shadowMesh.renderOrder = -1;
    this.fillMesh.renderOrder = -2;
    this.addMesh(this.fillMesh, 'fill-mesh', true, false, this.rootGroupObject);
    this.addMesh(this.shadowMesh, 'shadow-mesh', false, false, this.rootGroupObject);
    this.addMesh(this.lineMesh, 'line-mesh', true, false, this.rootGroupObject);
    this.updateMaterial();
    this.refreshGeometry(true);
  }

  /** Recorrido completo de la linea (antes de recortarla por progreso). */
  get path(): readonly Vec3[] {
    return this._path;
  }

  /** Ancho de la linea en unidades del lienzo. */
  get lineWidth(): number {
    return LineUnitWidth * this.options.widthMultiplier.value;
  }

  // -- Para las subclases --------------------------------------------------------

  /** Puntos que unir (relativos a la posicion). */
  protected getPoints(): Vec3[] {
    return this._pointsOverride ?? this.options.points.map((p): Vec3 => [p.x.value, p.y.value, 0]);
  }

  private _pointsOverride: Vec3[] | null = null;
  private _colorOverride: string | null = null;

  /** Puntos que pone el padre en cada cuadro (ej. el largo del equipo); `null` vuelve a los propios. */
  setPointsOverride(points: Vec3[] | null): void {
    this._pointsOverride = points;
    this.refreshGeometry();
  }

  /** Une a los jugadores que sigue (línea y polígono, como la referencia con dos jugadores por tramo). */
  protected get joinsTracks(): boolean {
    return false;
  }

  /**
   * Como la referencia (onUpdateTrackIds + _updateTracking): los jugadores reemplazan los
   * puntos de la línea empezando por el final; los primeros (puntos − jugadores) quedan
   * fijos donde se pusieron (TrackSource.Custom). Con un jugador y dos puntos, la línea
   * sale del punto fijo y termina en el jugador; con más jugadores que puntos, pasa por
   * todos en el orden en que se agregaron (si el primero se repite al final, el polígono
   * se cierra en él). Si a un jugador no se lo ve, se esconden los tramos que lo tocan.
   */
  protected override applyTrackPositions(feet: readonly (PlayerFoot | null)[]): boolean {
    if (!this.joinsTracks || feet.length < 1) {
      this._trackIdsByPoint = [];
      if (this._pointsOverride && this.joinsTracks) {
        this._hiddenSegments = null;
        this.setPointsOverride(null);
      }
      return false;
    }
    const ids = this.trackIds;
    const own = this.options.points.map((p): Vec3 => [p.x.value, p.y.value, 0]);
    // El jugador que cierra el polígono (el primero repetido al final) no cuenta cuando
    // quedan puntos fijos: como la referencia, se quita al empezar a usarlos.
    const closing = ids.length > 1 && ids[0] === ids[ids.length - 1];
    const unique = closing ? feet.length - 1 : feet.length;
    const custom = Math.max(0, own.length - unique);
    const trackFeet = custom > 0 && closing ? feet.slice(0, -1) : feet;
    const trackIds = custom > 0 && closing ? ids.slice(0, -1) : ids;
    this._trackIdsByPoint = [...own.slice(0, custom).map(() => null), ...trackIds.slice(0, trackFeet.length)];
    // En 3D los pies se llevan al césped (antes se usaban las coordenadas del lienzo y la
    // línea caía fuera de la cancha).
    const world = trackFeet.map((f) => (f ? this.trackedWorldPoint(f) : null));
    // Con todos los puntos en el mismo sitio nadie ha puesto ninguno (el enlace recién creado): hasta que
    // haya dos jugadores no hay nada que unir, y la línea salía de un lugar cualquiera del vídeo.
    const unplaced = custom > 0 && trackFeet.length === 1 && own.every((p) => p[0] === own[0][0] && p[1] === own[0][1]);
    if (unplaced || (!custom && world.every((p) => !p))) {
      this.setTrackingHidden(true);
      return true;
    }
    this.setTrackingHidden(false);
    const root = this.rootGroupObject;
    root.updateWorldMatrix(true, false);
    const tracked = world.map((p): Vec3 | null => {
      if (!p) return null;
      const local = root.worldToLocal(p.clone());
      return [local.x, local.y, this.is3d ? local.z : 0];
    });
    // Los puntos fijos son los propios (relativos a la posición, como en la referencia:
    // posición + punto).
    this.setTrackSegments([...own.slice(0, custom), ...tracked]);
    return true;
  }

  /** Jugador de cada punto de la línea (`null` = punto fijo puesto a mano). */
  private _trackIdsByPoint: (string | null)[] = [];

  /** Cantidad de tramos (pares de puntos seguidos). */
  get segmentCount(): number {
    return Math.max(0, this.getPoints().length - 1);
  }

  /** La línea une jugadores en este cuadro (cada tramo lleva su propia copia de los hijos). */
  get tracksSegments(): boolean {
    return this._trackIdsByPoint.some((id) => id !== null);
  }

  /** Jugadores en los extremos del tramo `i` (`null` = punto fijo). */
  segmentTrackIds(i: number): [string | null, string | null] {
    return [this._trackIdsByPoint[i] ?? null, this._trackIdsByPoint[i + 1] ?? null];
  }

  /** El tramo `i` no se dibuja porque a uno de sus jugadores no se lo ve. */
  isSegmentHidden(i: number): boolean {
    return !!this._hiddenSegments?.has(i);
  }

  /**
   * Marco del tramo `i` (en el espacio de la raíz de la línea): donde va lo que cuelga de
   * ese tramo, con el mismo anclaje que el primero (como las instancias por tramo de la
   * referencia).
   */
  segmentFrame(i: number, target = new THREE.Matrix4()): THREE.Matrix4 {
    const points = this.getPoints();
    const a = this.options.anchorPointVisualization;
    const frame = this._anchorFrame(points[i], points[i + 1], a.x.value, a.y.value, a.z.value);
    return target.compose(frame.position, new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), frame.rotation), new THREE.Vector3(1, 1, 1));
  }

  /**
   * Tramos visibles de una línea que une jugadores: como la referencia (un tramo por
   * par de jugadores), si a uno no se lo ve sólo se esconden los tramos que lo tocan;
   * el resto sigue a la vista. Sin huecos es una sola línea.
   */
  protected setTrackSegments(points: (Vec3 | null)[]): void {
    if (points.every((p) => !!p)) {
      this._hiddenSegments = null;
      this.setPointsOverride(points as Vec3[]);
      return;
    }
    // Se dibuja la línea entera con los puntos que faltan interpolados de sus vecinos y se
    // ocultan (con un hueco) los tramos que tocan a un jugador que no se ve.
    const filled = points.map((p, i) => p ?? points.slice(i + 1).find((q) => !!q) ?? [...points].slice(0, i).reverse().find((q) => !!q)!) as Vec3[];
    this._hiddenSegments = new Set(points.flatMap((p, i) => (p ? [] : [i - 1, i])).filter((i) => i >= 0 && i < points.length - 1));
    this.setPointsOverride(filled);
  }

  /** Tramos (índice del primer punto) que no se dibujan porque falta un jugador. */
  private _hiddenSegments: Set<number> | null = null;
  protected get hiddenSegments(): ReadonlySet<number> | null {
    return this._hiddenSegments;
  }

  /**
   * Extremos del tramo `i` en coordenadas del mundo (lienzo en 2D, cancha en 3D). Lo usa
   * el texto de «Distancia» para medir cuando un extremo es un punto puesto a mano, como
   * la referencia con los puntos sin jugador (TrackSource.Custom).
   */
  segmentWorld(i: number): [THREE.Vector3, THREE.Vector3] | null {
    const points = this.getPoints();
    if (i < 0 || i + 1 >= points.length) return null;
    const root = this.rootGroupObject;
    root.updateWorldMatrix(true, false);
    return [new THREE.Vector3(...points[i]).applyMatrix4(root.matrixWorld), new THREE.Vector3(...points[i + 1]).applyMatrix4(root.matrixWorld)];
  }

  /** Color que pone el padre (ej. fuera de juego automatico); `null` vuelve al propio. */
  setColorOverride(color: string | null): void {
    if (color === this._colorOverride) return;
    this._colorOverride = color;
    this.updateMaterial();
  }

  /**
   * Como la referencia: lo que cuelga de la linea va en el punto del largo
   * que pide el anclaje X (0 = inicio, 0,5 = medio), corrido a un costado
   * segun el anclaje Y (en anchos de linea) y girado con la linea.
   */
  protected override updateAnchorPoint(x: number, y: number, z: number): void {
    const points = this.getPoints();
    const group = this.groupObject;
    if (points.length < 2) {
      group.position.set(points[0]?.[0] ?? 0, points[0]?.[1] ?? 0, z);
      group.rotation.z = 0;
      return;
    }
    const frame = this._anchorFrame(points[0], points[1], x, y, z);
    group.position.copy(frame.position);
    group.rotation.z = frame.rotation;
  }

  /** Punto y giro del anclaje sobre el tramo de `a` a `b`. */
  private _anchorFrame(a: Vec3 | undefined, b: Vec3 | undefined, x: number, y: number, z: number): { position: THREE.Vector3; rotation: number } {
    if (!a || !b) return { position: new THREE.Vector3(a?.[0] ?? 0, a?.[1] ?? 0, z), rotation: 0 };
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const length = Math.hypot(dx, dy) || 0.0001;
    const side = 2 * LineAnchorUnit * this.options.widthMultiplier.value * y;
    return { position: new THREE.Vector3(a[0] + dx * x + (dy / length) * side, a[1] + dy * x - (dx / length) * side, z), rotation: Math.atan2(dy, dx) };
  }

  /** Recorrido a dibujar a partir de los puntos. */
  protected buildPath(points: Vec3[]): Vec3[] {
    return buildPolylineCurve(points, this.segmentSettings, this.isClosed);
  }

  protected get segmentSettings(): SegmentSettings {
    return { curvature: this.options.curvature?.value ?? 0, height: this.options.height?.value ?? 0, heightCenter: this.options.heightCenter?.value ?? 0, is3d: this.is3d, fieldAspectRatio: this.fieldAspectRatio };
  }

  /**
   * Proporción de la cancha calibrada (largo / ancho), como la referencia: en 3D
   * multiplica la altura del arco y el grosor. Sin cancha vale 1.
   */
  protected get fieldAspectRatio(): number {
    const height = this.context.trackingSource?.getFieldHeight?.(this.mediaId) ?? null;
    return this.is3d && height ? 1 / height : 1;
  }

  /** Corrimiento de la sombra: 3 píxeles en 2D y 0,0025 de la cancha en 3D (como la referencia). */
  private get _shadowOffset(): number {
    return this.is3d ? ShadowOffset3d : ((ShadowOffsetPixels * this.renderEngine.getDisplayScale()) / Math.max(1, this.renderEngine.getWidth())) * this.renderEngine.getAspectRatio();
  }

  protected get isClosed(): boolean {
    return !!this.options.closed?.checked;
  }

  protected get hasArrow(): boolean {
    return this.options.hasArrow ? this.options.hasArrow.checked : this.options.arrowMultiplier.value >= 1;
  }

  protected get arrowType(): string {
    return this.options.arrowType?.selected ?? (this.options.isDashed?.checked ? 'dashed' : 'static');
  }

  protected get hasShadow(): boolean {
    return true;
  }

  /** Pintada sobre el césped, sin volumen en 3D. */
  protected get isPlanar(): boolean {
    return this.options.isPlanar.checked;
  }

  /** Como se pinta la linea (la mano alzada tiene su propio brillo). */
  protected get materialStyle(): LineMaterialStyle {
    return 'line';
  }

  /** Sin flecha, la linea tambien se desvanece al final. */
  private get _hasTail(): boolean {
    return this.options.arrowMultiplier.value <= 1;
  }

  /** Largo de guion como la referencia (0 = continua). */
  private get _dashLength(): number {
    return this.arrowType === 'dashed' ? Math.max(DashGap, DashGap * 2 * this.options.dashSize.value) : 0;
  }

  // -- Cambios ---------------------------------------------------------------

  setEdgeOpacity(edgeOpacity: number): void {
    this.lineMaterial.update({ edgeOpacity });
    this.shadowMaterial.update({ edgeOpacity });
    this.markRenderAsDirty();
  }

  /** Recalcula la geometria si cambio algo que la afecta (o siempre con `force`). */
  refreshGeometry(force = false): void {
    const key = JSON.stringify([
      this.getPoints(),
      this.segmentSettings,
      this.isClosed,
      this.hasArrow,
      this.arrowType,
      this.options.widthMultiplier.value,
      this.options.thicknessMultiplier.value,
      this.options.arrowMultiplier.value,
      this.options.dashSize.value,
      this.isPlanar,
      this.options.tMax?.value ?? 1,
      this.options.fixedArrow?.checked ?? true,
      this.options.nSegments?.value ?? 0,
      this.animationDatas['curveIn']?.progress,
      this.animationDatas['curveOut']?.progress,
      this.renderEngine.getWidth(),
      this._hiddenSegments ? [...this._hiddenSegments] : null,
    ]);
    if (!force && key === this._geometryKey) {
      return;
    }
    this._geometryKey = key;
    this._rebuild();
    this.markRenderAsDirty();
  }

  /** Aplica color, transparencia, guiones y relleno de las opciones actuales. */
  override updateMaterial(): void {
    const opacity = this.opacity;
    const color = this._colorOverride ?? this.options.color.color;
    const dash = { dashSize: this._dashLength, dashGap: DashGap, tail: this._hasTail, edgeOpacity: this.options.edgeOpacity.value };
    this.lineMaterial.update({
      ...dash,
      style: this.materialStyle,
      color: cssToThreeColor(color),
      opacity: cssAlpha(color) * opacity,
      fadeStart: this.options.tOpacity?.value ?? 0,
      shine: this.options.hasShine?.checked === false ? 0 : 1,
    });
    this.shadowMaterial.update({ ...dash, style: 'shadow', opacity: cssAlpha(color) * opacity });
    const fillColor = this.options.fillColor?.color ?? 'rgba(255, 255, 255, 0.5)';
    this.fillMaterial.update({
      color: cssToThreeColor(fillColor),
      opacity: cssAlpha(fillColor) * opacity,
      type: (this.options.fillType?.selected ?? 'solid') as FillType,
      size: this.options.fillSize?.value ?? 1,
      rotation: this.options.fillRotation?.value ?? 0,
    });
    this.markRenderAsDirty();
  }

  protected override onUpdate(timeCode: ReadonlyTimeCode | null): void {
    this.refreshGeometry();
    // El brillo que recorre la linea sigue el tiempo del video (en segundos).
    if (timeCode) {
      this.setSweepTime(timeCode.timeCount / 1000);
    }
  }

  /** Reloj del brillo en segundos. */
  setSweepTime(seconds: number): void {
    this.lineMaterial.update({ time: seconds });
    this.fillMaterial.update({ time: seconds });
    this.markRenderAsDirty();
  }

  protected override onOpacity(): void {
    this.updateMaterial();
  }

  protected override onResize(): void {
    this.refreshGeometry();
  }

  protected override on3dPerspective(): void {
    this.refreshGeometry(true);
  }

  protected override onDestroy(): void {
    for (const mesh of [this.lineMesh, this.shadowMesh, this.fillMesh]) {
      mesh.geometry.dispose();
    }
    this.lineMaterial.dispose();
    this.shadowMaterial.dispose();
    this.fillMaterial.dispose();
  }

  // -- Armado ----------------------------------------------------------------

  /** Cuanto se ve: hasta `tMax` y segun las transiciones de dibujar/borrar. */
  private _visibleRange(): [number, number] {
    return this.visibleRange();
  }

  /** Tramo visible [desde, hasta] de la curva (0..1); las estelas lo cambian. */
  protected visibleRange(): [number, number] {
    const tMax = this.options.tMax?.value ?? 1;
    const inProgress = this.animationDatas['curveIn']?.progress;
    const outProgress = this.animationDatas['curveOut']?.progress;
    const to = tMax * (inProgress !== undefined ? Math.min(1, Math.max(0, inProgress)) : 1);
    const from = outProgress !== undefined ? Math.min(1, Math.max(0, outProgress)) : 0;
    return [from, to];
  }

  /**
   * Como la referencia, una linea de varios puntos (y el poligono) se dibuja
   * tramo por tramo: cada lado tiene su propio inicio oscuro, desvanecido,
   * guiones, flecha y sombra. La mano alzada y las estelas son una sola curva.
   */
  protected get drawsBySegment(): boolean {
    return true;
  }

  /** Tramos de la linea: cada par de puntos seguidos (y el cierre si es cerrada). */
  private _segments(points: Vec3[]): [Vec3, Vec3][] {
    const segments: [Vec3, Vec3][] = [];
    const hidden = this._hiddenSegments;
    for (let i = 0; i < points.length - 1; i++) if (!hidden?.has(i)) segments.push([points[i], points[i + 1]]);
    if (this.isClosed && points.length > 2 && !hidden?.has(points.length - 1)) segments.push([points[points.length - 1], points[0]]);
    return segments;
  }

  private _rebuildBySegment(points: Vec3[]): void {
    const [from, to] = this._visibleRange();
    const thickness = this.is3d && !this.isPlanar ? LineUnitThickness * this.fieldAspectRatio * this.options.thicknessMultiplier.value : 0;
    const offset = this._shadowOffset;
    const lines: RibbonData[] = [];
    const shadows: RibbonData[] = [];
    for (const [a, b] of this._segments(points)) {
      // Cada tramo se dibuja (y se borra) de a poco por su cuenta, como la referencia.
      const path = slicePath(this.buildPath([a, b]), from, to);
      lines.push(withSegmentData(this._buildLine(path, thickness, false, to)));
      if (this.hasShadow) {
        const shadowPath = slicePath(buildShadowPath([a, b], this.segmentSettings, offset, false), from, to);
        shadows.push(withSegmentData(this._buildLine(shadowPath, 0, false, to)));
      }
    }
    const line = mergeSegments(lines);
    toBufferGeometry(line, this.lineMesh.geometry);
    this.lineMesh.visible = line.positions.length > 0;
    if (this.hasShadow) {
      const shadow = mergeSegments(shadows);
      toBufferGeometry(shadow, this.shadowMesh.geometry);
      this.shadowMesh.visible = shadow.positions.length > 0;
    } else {
      this.shadowMesh.visible = false;
    }
  }

  private _rebuild(): void {
    const points = this.getPoints();
    this._path = this.buildPath(points);
    const gaps = !!this._hiddenSegments?.size;
    if (gaps || (this.drawsBySegment && (points.length > 2 || (this.isClosed && points.length > 2)))) {
      this._rebuildBySegment(points);
      // Con un jugador fuera de cuadro el área no está completa: sin relleno.
      if (gaps) this.fillMesh.visible = false;
      else this._rebuildFill(points);
      const anchor = this.options.anchorPointVisualization;
      this.updateAnchorPoint(anchor.x.value, anchor.y.value, anchor.z.value);
      return;
    }
    const [from, to] = this._visibleRange();
    const closed = this.isClosed && from <= 0 && to >= 1;
    const visible = slicePath(this._path, from, to);
    const thickness = this.is3d && !this.isPlanar ? LineUnitThickness * this.fieldAspectRatio * this.options.thicknessMultiplier.value : 0;
    const line = this._buildLine(visible, thickness, closed, to);
    toBufferGeometry(line.data, this.lineMesh.geometry);
    this.lineMaterial.update({ lineLength: Math.max(line.data.length, 1e-6), dashEnd: line.dashEnd });
    this.lineMesh.visible = line.data.positions.length > 0;

    if (this.hasShadow && points.length >= 2) {
      // Sombra: la misma forma, plana y corrida unos pixeles (sobre el suelo si tiene altura).
      const offset = this._shadowOffset;
      const shadowPath = slicePath(buildShadowPath(points, this.segmentSettings, offset, this.isClosed), from, to);
      const shadow = this._buildLine(shadowPath, 0, closed, to);
      toBufferGeometry(shadow.data, this.shadowMesh.geometry);
      this.shadowMaterial.update({ lineLength: Math.max(shadow.data.length, 1e-6), dashEnd: shadow.dashEnd });
      this.shadowMesh.visible = shadow.data.positions.length > 0;
    } else {
      this.shadowMesh.visible = false;
    }
    this._rebuildFill(points);
    const anchor = this.options.anchorPointVisualization;
    this.updateAnchorPoint(anchor.x.value, anchor.y.value, anchor.z.value);
  }

  /**
   * Forma de la linea como la referencia: una cinta de `widthMultiplier`
   * y, con flecha, una punta de largo fijo que se afina hasta el final; las
   * flechas dinamicas son chevrones seguidos. `dashEnd` es donde empieza la punta.
   */
  private _buildLine(visible: Vec3[], thickness: number, closed: boolean, to: number): { data: RibbonData; dashEnd: number } {
    const width = this.lineWidth;
    const lengths = visible.length >= 2 ? cumulativeLengths(visible) : [0];
    const total = lengths[lengths.length - 1];
    if (this.arrowType === 'dynamic' && !closed) {
      let count = this.options.nSegments?.value ?? 0;
      if (count <= 0) count = total / ChevronLength / (this.options.widthMultiplier.value * 0.5);
      const height = this.options.height?.value ?? 0;
      if ((this.options.nSegments?.value ?? 0) <= 0 && this.is3d && height > 0) count *= 1 + height * 5;
      return { data: buildChevrons(visible, Math.max(1, Math.round(count)), width, thickness), dashEnd: 1 };
    }
    const fixedArrow = this.options.fixedArrow?.checked ?? true;
    const showArrow = this.hasArrow && !closed && total > 0 && (fixedArrow || to >= 1);
    if (!showArrow) {
      return { data: buildRibbon(visible, { width, thickness, closed }), dashEnd: 1 };
    }
    // Si queda muy poca linea antes de la punta, solo la punta.
    const step = (DashGap * 0.5) / Math.max(0.5, this.options.widthMultiplier.value);
    let head = Math.min(ArrowHeadLength, total);
    if (total - head <= 2 * step) head = total;
    const split = (total - head) / total;
    const parts: RibbonData[] = [];
    if (split > 0) {
      parts.push(buildRibbon(slicePath(visible, 0, split), { width, thickness, uTo: split }));
    }
    const arrowWidth = width * Math.max(1, this.options.arrowMultiplier.value);
    const headPath = slicePath(visible, split, 1);
    const base = headPath[0];
    const tip = visible[visible.length - 1];
    if (fixedArrow) {
      // Punta recta: de donde termina la linea hacia el final.
      const length = Math.hypot(tip[0] - base[0], tip[1] - base[1]);
      const behind: Vec3 = [2 * base[0] - tip[0], 2 * base[1] - tip[1], base[2]];
      parts.push(buildArrowHead([behind, base], arrowWidth, length, thickness, Math.max(split, 1e-4)));
    } else {
      // Punta que sigue la curva, afinandose hasta cero.
      const n = headPath.length;
      const widths = headPath.map((_, i) => arrowWidth * (1 - i / Math.max(1, n - 1)));
      parts.push(buildRibbon(headPath, { width: arrowWidth, widths, thickness, uFrom: split, uTo: 1 }));
    }
    const data = mergeRibbons(parts);
    data.length = total;
    return { data, dashEnd: split };
  }

  /** Relleno de una linea cerrada (con 3 puntos o mas). */
  private _rebuildFill(points: Vec3[]): void {
    if (!this.isClosed || points.length < 3) {
      this.fillMesh.visible = false;
      return;
    }
    const shape = new THREE.Shape(points.map(([x, y]) => new THREE.Vector2(x, y)));
    const geometry = new THREE.ShapeGeometry(shape);
    this.fillMesh.geometry.dispose();
    this.fillMesh.geometry = geometry;
    geometry.computeBoundingBox();
    this.fillMesh.visible = true;
  }
}

/** Marca cada vertice del tramo con su largo y donde empieza su punta. */
function withSegmentData(line: { data: RibbonData; dashEnd: number }): RibbonData {
  const count = line.data.positions.length / 3;
  return {
    ...line.data,
    segmentLengths: new Array(count).fill(Math.max(line.data.length, 1e-6)),
    segmentDashEnds: new Array(count).fill(line.dashEnd),
  };
}

/** Une los tramos en una geometria, con el largo de cada uno por vertice. */
function mergeSegments(parts: readonly RibbonData[]): RibbonData {
  const merged = mergeRibbons(parts);
  merged.segmentLengths = parts.flatMap((p) => p.segmentLengths ?? []);
  merged.segmentDashEnds = parts.flatMap((p) => p.segmentDashEnds ?? []);
  return merged;
}
