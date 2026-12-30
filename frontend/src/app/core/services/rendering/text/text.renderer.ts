import { Observable, Subject } from 'rxjs';
import * as THREE from 'three';
import type { AnnotationBaseRendererOptions } from '../../../factories/rendering/annotation-base-options.factory';
import type { ColorField, SelectedField, TextField, ValueField } from '../../../factories/rendering/controlled-value.model';
import { VideoComponentType } from '../../../models/rendering/video-component-type.model';
import { cssAlpha, cssToThreeColor } from '../../../utils/color.utils';
import type { ReadonlyTimeCode } from '../../playback/playback.class';
import { BaseObjectRenderer, RenderingContext } from '../base-object.renderer';
import { RenderingType, type SceneUserData } from '../rendering.model';
import { ShapePlanarRenderer } from '../shapes/shape.renderers';
import { createTroikaText, getFontUrl, loadSystemFonts, needsSystemFonts, TextGlyphSize, TextMeshLike } from './text-mesh';
import { parseTextVariables, replaceTextVariables, TextVariable } from './text-variables';

export interface TextOptions extends AnnotationBaseRendererOptions {
  text: TextField;
  fontSize: ValueField;
  color: ColorField;
  fontFamily: SelectedField;
  fontTypeface: SelectedField;
  letterSpacing: ValueField;
  lineHeight: ValueField;
  textAlign: SelectedField;
  outlineColor: ColorField;
  outlineBlur: ValueField;
  outlineWidth: ValueField;
  outlineOffsetX: ValueField;
  outlineOffsetY: ValueField;
  maxWidth: ValueField;
}

/** El tamano de la opcion es 4 veces el de la malla (0,18 -> 0,045 del alto). */
export const TextSizeFactor = 0.25;
/**
 * Un desplazamiento minimo del contorno: asi troika arma el material con
 * contorno desde el principio y cambiarlo despues no recrea el shader.
 */
const MinOutlineOffset = 0.0000001;

/** Línea que une jugadores por tramos (la de «Distancia»). */
type SegmentedParent = BaseObjectRenderer<any> & {
  readonly segmentCount: number;
  readonly tracksSegments: boolean;
  segmentWorld(i: number): [THREE.Vector3, THREE.Vector3] | null;
  segmentFrame(i: number, target?: THREE.Matrix4): THREE.Matrix4;
  segmentTrackIds(i: number): [string | null, string | null];
  isSegmentHidden(i: number): boolean;
};

/** Copia del texto para otro tramo de la línea padre. */
interface SegmentCopy {
  holder: THREE.Group;
  mesh: TextMeshLike;
  text: string | null;
}

/** Ancho maximo valido (negativo o invalido = sin limite). */
export function toMaxWidth(value: number): number {
  return Number.isFinite(value) && value >= 0 ? value : Infinity;
}

/**
 * Texto sobre el video, con variables que cambian con el tiempo (%timer%,
 * %title%...). Usa texto SDF (nitido con cualquier zoom), con contorno,
 * espaciado, interlineado, alineacion y ancho maximo.
 */
export class TextRenderer extends BaseObjectRenderer<TextOptions> {
  readonly textMesh: TextMeshLike;
  private _variables: TextVariable[] = [];
  private _displayed = '';
  private readonly _synced$ = new Subject<void>();

  constructor(context: RenderingContext, rendererId: string, options: TextOptions, type = VideoComponentType.Text, renderingType = RenderingType.Annotation) {
    super(context, rendererId, options, type, renderingType);
    this.textMesh = (context.createTextMesh ?? createTroikaText)();
    this._initialize();
    this.addMesh(this.textMesh, 'text', true, false, this.groupObject);
  }

  /** Avisa cada vez que el texto termina de armarse (ya se conoce su tamano). */
  get synced$(): Observable<void> {
    return this._synced$.asObservable();
  }

  /** Texto que se ve ahora (con las variables reemplazadas). */
  get displayedText(): string {
    return this._displayed;
  }

  /** Alto del texto armado (0 si todavia no se armo). */
  getHeight(): number {
    const box = this.textMesh.geometry?.boundingBox;
    const height = box ? box.max.y - box.min.y : 0;
    return Number.isFinite(height) ? height : 0;
  }

  setText(text: string): void {
    this.options = { ...this.options, text: { text } };
    this._variables = parseTextVariables(text);
    this._refreshText(true);
  }

  /** Aplica tipografia, colores, contorno y medidas de las opciones actuales. */
  applyStyle(): void {
    const o = this.options;
    if (needsSystemFonts(o.fontFamily.selected)) {
      // Mientras se buscan las fuentes del sistema se ve con Inter; despues, con la pedida.
      void loadSystemFonts().then(() => {
        if (this.state !== 'destroyed') this.applyStyle();
      });
    }
    this._styleMesh(this.textMesh);
    for (const copy of this._segmentCopies) {
      this._styleMesh(copy.mesh);
      copy.mesh.sync(() => this.markRenderAsDirty());
    }
    this._sync();
  }

  private _styleMesh(t: TextMeshLike): void {
    const o = this.options;
    t.font = getFontUrl(o.fontFamily.selected, o.fontTypeface.selected);
    t.fontSize = o.fontSize.value * TextSizeFactor;
    t.maxWidth = toMaxWidth(o.maxWidth.value);
    t.letterSpacing = o.letterSpacing.value;
    t.lineHeight = o.lineHeight.value;
    t.textAlign = o.textAlign.selected;
    t.color = cssToThreeColor(o.color.color);
    t.fillOpacity = cssAlpha(o.color.color) * this.opacity;
    t.outlineColor = cssToThreeColor(o.outlineColor.color);
    t.outlineOpacity = cssAlpha(o.outlineColor.color) * this.opacity;
    t.outlineBlur = o.outlineBlur.value;
    t.outlineWidth = o.outlineWidth.value;
    t.outlineOffsetX = o.outlineOffsetX.value || MinOutlineOffset;
    t.outlineOffsetY = o.outlineOffsetY.value || MinOutlineOffset;
  }

  protected override onUpdate(_timeCode: ReadonlyTimeCode | null): void {
    this._refreshText(false);
    this._orientToView();
    this._updateSegmentCopies();
    // Si cambió de padre o se activó/desactivó el ajuste, la forma se vuelve a ajustar.
    const fitKey = `${this.parentId}|${!!(this.options as { fitParentBounds?: { checked: boolean } }).fitParentBounds?.checked}`;
    if (fitKey !== this._fitKey && this.textMesh.geometry?.boundingBox) {
      this._fitKey = fitKey;
      this.fitParentBounds();
    }
  }

  private _fitKey = '';

  protected override on3dPerspective(): void {
    this._orientToView();
    this._updateSegmentCopies();
  }

  private readonly _segmentCopies: SegmentCopy[] = [];

  /**
   * Como la referencia (los hijos de una línea con jugadores se instancian por tramo): si
   * el texto cuelga de una línea que une jugadores, cada tramo más allá del primero lleva
   * una copia del texto en el mismo lugar relativo a su tramo, con su propio valor (ej. una
   * distancia por cada par de jugadores). La copia cuelga de la raíz del texto, así que se
   * oculta y se mueve con él.
   */
  private _updateSegmentCopies(): void {
    const parent = this.parentId ? this.renderEngine.getRendererObject(this.parentId) : null;
    const ownTracks = this.trackIds.length > 0 || this.inheritedTrackIds.length > 0;
    const line =
      !ownTracks && parent && typeof (parent as unknown as Partial<SegmentedParent>).segmentFrame === 'function' ? (parent as unknown as SegmentedParent) : null;
    const tracking = !!line?.tracksSegments;
    const count = tracking ? line!.segmentCount : 1;
    while (this._segmentCopies.length > Math.max(0, count - 1)) {
      const copy = this._segmentCopies.pop()!;
      copy.holder.removeFromParent();
      copy.mesh.dispose();
      this.markRenderAsDirty();
    }
    // El texto del primer tramo se esconde con su tramo (un jugador que no se ve).
    const firstVisible = !(tracking && line!.isSegmentHidden(0));
    if (this.textMesh.visible !== firstVisible) {
      this.textMesh.visible = firstVisible;
      this.markRenderAsDirty();
    }
    const textParent = this.textMesh.parent;
    if (!line || count < 2 || !textParent) return;
    const root = this.rootGroupObject;
    line.groupObject.updateWorldMatrix(true, false);
    textParent.updateWorldMatrix(true, false);
    // Texto relativo al marco del primer tramo; para el tramo i: raíz⁻¹ · línea · marco i · relativo.
    const relative = line.groupObject.matrixWorld.clone().invert().multiply(textParent.matrixWorld);
    const toRoot = root.matrixWorld.clone().invert().multiply(line.rootGroupObject.matrixWorld);
    const frame = new THREE.Matrix4();
    for (let i = 1; i < count; i++) {
      let copy = this._segmentCopies[i - 1];
      if (!copy) {
        copy = this._createSegmentCopy();
        this._segmentCopies.push(copy);
      }
      if (copy.holder.parent !== root) root.add(copy.holder);
      copy.holder.matrix.copy(toRoot).multiply(line.segmentFrame(i, frame)).multiply(relative);
      copy.holder.matrixWorldNeedsUpdate = true;
      copy.holder.visible = !line.isSegmentHidden(i);
      copy.mesh.position.copy(this.textMesh.position);
      copy.mesh.scale.copy(this.textMesh.scale);
      copy.mesh.renderOrder = this.textMesh.renderOrder;
      this._orientToView(copy.mesh);
      const text = this._compute(i);
      if (text !== copy.text) {
        copy.text = text;
        copy.mesh.text = text;
        copy.mesh.sync(() => this.markRenderAsDirty());
      }
    }
    this.markRenderAsDirty();
  }

  private _createSegmentCopy(): SegmentCopy {
    const mesh = (this.context.createTextMesh ?? createTroikaText)();
    mesh.sdfGlyphSize = TextGlyphSize;
    mesh.anchorX = this.textMesh.anchorX;
    mesh.anchorY = this.textMesh.anchorY;
    const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    materials.forEach((m) => m && (m.side = THREE.DoubleSide));
    this._styleMesh(mesh);
    mesh.fillOpacity = cssAlpha(this.options.color.color) * this.opacity;
    mesh.outlineOpacity = cssAlpha(this.options.outlineColor.color) * this.opacity;
    const holder = new THREE.Group();
    holder.name = 'segment-copy';
    holder.matrixAutoUpdate = false;
    holder.add(mesh);
    return { holder, mesh, text: null };
  }

  /**
   * El texto se gira 180° en X porque la cámara 2D tiene la Y hacia abajo. En 3D
   * eso sólo sirve si la cámara mira la cancha desde abajo: la de la cancha
   * calibrada y la del radar la miran desde arriba y el texto se veía por detrás,
   * espejado («38 m» con la «m» invertida, ej. en Tamaño de equipo). Aquí se mira
   * cómo queda en pantalla con la cámara de su escena: si queda espejado se quita
   * el giro, y con «Orientar a cámara» se gira en Z si queda de cabeza (como la
   * referencia).
   */
  private _orientToView(t: TextMeshLike = this.textMesh): void {
    t.rotation.set(Math.PI, 0, 0);
    if (!this.is3d) return;
    let scene: THREE.Object3D | null = t;
    while (scene && !(scene instanceof THREE.Scene)) scene = scene.parent;
    if (!scene) return;
    const camera = (scene.userData as SceneUserData).camera ?? this.renderEngine.getActiveCamera3d();
    camera.updateMatrixWorld();
    const axes = () => {
      t.updateWorldMatrix(true, false);
      const at = (x: number, y: number) => new THREE.Vector3(x, y, 0).applyMatrix4(t.matrixWorld).project(camera);
      const origin = at(0, 0);
      const right = at(1e-3, 0).sub(origin);
      const up = at(0, 1e-3).sub(origin);
      return { right, up, ok: [origin, right, up].every((v) => Number.isFinite(v.x) && Number.isFinite(v.y)) };
    };
    let view = axes();
    if (!view.ok) return;
    if (view.right.x * view.up.y - view.right.y * view.up.x < 0) {
      t.rotation.x = 0;
      view = axes();
    }
    const orientate = (this.options as { orientateToCamera?: { checked: boolean } }).orientateToCamera?.checked;
    if (orientate && view.ok && view.up.y < 0) t.rotation.z = Math.PI;
  }

  protected override onOpacity(): void {
    this.textMesh.fillOpacity = cssAlpha(this.options.color.color) * this.opacity;
    this.textMesh.outlineOpacity = cssAlpha(this.options.outlineColor.color) * this.opacity;
    for (const { mesh } of this._segmentCopies) {
      mesh.fillOpacity = this.textMesh.fillOpacity;
      mesh.outlineOpacity = this.textMesh.outlineOpacity;
    }
    this.markRenderAsDirty();
  }

  protected override onDestroy(): void {
    this._synced$.complete();
    this.textMesh.dispose();
    for (const copy of this._segmentCopies.splice(0)) {
      copy.holder.removeFromParent();
      copy.mesh.dispose();
    }
  }

  private _initialize(): void {
    const t = this.textMesh;
    t.sdfGlyphSize = TextGlyphSize;
    t.anchorX = 'center';
    t.anchorY = 'middle';
    // La camara 2D tiene la Y hacia abajo: se gira en X para leerlo derecho.
    t.rotation.x = Math.PI;
    const materials = Array.isArray(t.material) ? t.material : [t.material];
    materials.forEach((m) => m && (m.side = THREE.DoubleSide));
    this._variables = parseTextVariables(this.options.text.text);
    this._displayed = this._compute();
    t.text = this._displayed;
    this.applyStyle();
  }

  private _textOverride: string | null = null;

  /** Texto que pone el padre (ej. tamaño de equipo cambia local por visitante); `null` vuelve al propio. */
  setTextOverride(text: string | null): void {
    if (text === this._textOverride) return;
    this._textOverride = text;
    this._variables = parseTextVariables(text ?? this.options.text.text);
    this._refreshText(true);
  }

  /** Medida de un equipo en metros (como la referencia: datos de la cancha × su largo). */
  private _teamDimension(team: 'home' | 'away', dimension: 'width' | 'length'): number | null {
    const source = this.context.trackingSource;
    const bounds = source?.getTeamBounds?.(this.mediaId, team === 'home' ? 0 : 1, this.context.timeCode?.timeCount ?? 0) ?? null;
    const fieldLength = source?.getFieldLength?.(this.mediaId) ?? null;
    if (!bounds || !fieldLength) return null;
    return (dimension === 'length' ? bounds.right - bounds.left : bounds.top - bounds.bottom) * fieldLength;
  }

  /** Piezas padre de este texto, de la más cercana a la raíz. */
  private _ancestors(): BaseObjectRenderer<any>[] {
    const out: BaseObjectRenderer<any>[] = [];
    let parentId = this.parentId;
    for (let depth = 0; parentId && depth < 32; depth++) {
      const parent = this.renderEngine.renderers.find((r): r is BaseObjectRenderer<any> => r instanceof BaseObjectRenderer && r.objectId === parentId);
      if (!parent) break;
      out.push(parent);
      parentId = parent.parentId;
    }
    return out;
  }

  /** Jugadores de la pieza padre más cercana que tenga (propios o heredados de su grupo). */
  private _ancestorTrackIds(): readonly string[] {
    for (const parent of this._ancestors()) {
      const ids = parent.trackIds.length ? parent.trackIds : parent.inheritedTrackIds;
      if (ids.length) return ids;
    }
    return [];
  }

  /** Línea padre más cercana (la de «Distancia»). */
  private _parentLine(): SegmentedParent | null {
    return (this._ancestors().find((r) => typeof (r as Partial<SegmentedParent>).segmentWorld === 'function') as SegmentedParent | undefined) ?? null;
  }

  /**
   * Metros del tramo `segment` de la línea padre (con un extremo puesto a mano). En 3D la
   * línea ya está en unidades de cancha; en 2D sus extremos se llevan al césped con la
   * cámara calibrada (la referencia muestra 0 en 2D; aquí se mide). `null` sin cancha
   * calibrada o sin línea padre.
   */
  private _segmentMeters(line: SegmentedParent, segment: number): number | null {
    const ends = line.segmentWorld(segment);
    const fieldLength = this.context.trackingSource?.getFieldLength?.(this.mediaId) ?? null;
    if (!ends || !fieldLength) return null;
    const [a, b] = line.is3d ? ends : ends.map((p) => this.renderEngine.groundPointAtCanvas(p.x, p.y));
    if (!a || !b) return null;
    const meters = Math.hypot(a.x - b.x, a.y - b.y) * fieldLength;
    return Number.isFinite(meters) ? meters : null;
  }

  /**
   * Texto del tramo `segment` de la línea padre. Como la referencia (una instancia del
   * texto por tramo): cada copia usa el jugador del inicio de su tramo y mide entre los
   * dos extremos (jugador o punto fijo).
   */
  private _compute(segment = 0): string {
    const text = this._textOverride ?? this.options.text.text;
    if (this._variables.length === 0) {
      return text;
    }
    const o = this.options as TextOptions & { startTime?: number | null; endTime?: number | null };
    const info = this.context.getTimelineInfo?.() ?? null;
    // Como la referencia: un texto dentro de otra pieza (la línea de «Distancia», la forma de
    // «Velocidad») usa los jugadores de su pieza padre si no tiene los suyos.
    const own = [...this.trackIds, ...this.inheritedTrackIds];
    const tracked = own.length ? own : this._ancestorTrackIds();
    // Sin jugadores propios, los de la línea padre van por tramo (inicio y fin del tramo).
    const line = own.length ? null : this._parentLine();
    const ends = line?.tracksSegments ? line.segmentTrackIds(segment) : null;
    const track = (requested: string | null, index = 0) => requested ?? (ends ? ends[index] : (tracked[index] ?? null));
    const time = this.context.timeCode?.timeCount ?? 0;
    return replaceTextVariables(
      text,
      {
        time,
        startTime: o.startTime ?? null,
        endTime: o.endTime ?? null,
        title: info?.name ?? null,
        notes: info?.notes ?? null,
        tags: info?.tags ?? null,
        teamDimension: (team, dimension) => this._teamDimension(team, dimension),
        // %name% es el jugador al que sigue el texto; %name.track-N%, el jugador N.
        name: (trackId) => {
          const id = track(trackId);
          return id !== null ? (this.context.playerName?.(id) ?? null) : null;
        },
        speed: (trackId) => {
          const id = track(trackId);
          return id !== null ? (this.context.playerSpeed?.(this.mediaId, id, time) ?? null) : null;
        },
        distance: (fromTrackId, toTrackId) => {
          const from = track(fromTrackId, 0);
          const to = track(toTrackId, 1);
          if (from !== null && to !== null) return this.context.playerDistance?.(this.mediaId, from, to, time) ?? null;
          // Con un punto fijo (o sin jugadores), como la referencia: entre los extremos del tramo.
          return fromTrackId === null && toTrackId === null && line ? this._segmentMeters(line, segment) : null;
        },
        distanceCovered: (trackId) => {
          const id = track(trackId);
          return id !== null ? (this.context.playerDistanceCovered?.(this.mediaId, id, o.startTime ?? time, time) ?? null) : null;
        },
        ...(this.context.getUnits?.() ?? {}),
        noMeasure: this.context.noMeasureText,
      },
      this._variables,
    );
  }

  private _refreshText(force: boolean): void {
    const next = this._compute();
    if (!force && next === this._displayed) {
      return;
    }
    this._displayed = next;
    this.textMesh.text = next;
    this._sync();
  }

  /** Arma la geometria (en segundo plano) y redibuja al terminar. */
  /**
   * Como la referencia: el anclaje se mide en el tamaño del texto armado
   * (x × ancho, y × medio alto); se rehace cada vez que cambia el texto.
   */
  protected override updateAnchorPoint(x: number, y: number, z: number): void {
    const box = this.textMesh?.geometry?.boundingBox;
    const width = box ? box.max.x - box.min.x : 0;
    const height = box ? box.max.y - box.min.y : 0;
    this.groupObject.position.set(Number.isFinite(width) ? width * x : 0, Number.isFinite(height) ? 0.5 * height * y : 0, z);
  }

  /**
   * Como la referencia: con `fitParentBounds`, la forma plana de la que cuelga
   * el texto crece para abarcarlo (se recalcula cada vez que el texto cambia).
   */
  fitParentBounds(): void {
    const parentId = this.parentId;
    if (!parentId) return;
    const parent = this.renderEngine.getRendererObject(parentId);
    if (!(parent instanceof ShapePlanarRenderer)) return;
    const fit = !!(this.options as { fitParentBounds?: { checked: boolean } }).fitParentBounds?.checked;
    const box = this.textMesh.geometry?.boundingBox;
    if (!fit || !box || box.isEmpty()) {
      parent.fitToContent(null);
      return;
    }
    // Caja del texto llevada al espacio donde cuelgan los hijos de la forma.
    this.rootGroupObject.updateWorldMatrix(true, true);
    parent.groupObject.updateWorldMatrix(true, false);
    const toParent = parent.groupObject.matrixWorld.clone().invert().multiply(this.textMesh.matrixWorld);
    parent.fitToContent(box.clone().applyMatrix4(toParent));
  }

  private _sync(): void {
    this.textMesh.sync(() => {
      const a = this.options.anchorPointVisualization;
      if (a) this.updateAnchorPoint(a.x.value, a.y.value, a.z.value);
      this.fitParentBounds();
      this.markResourcesAsReady();
      this.markRenderAsDirty();
      if (!this._synced$.closed) {
        this._synced$.next();
      }
    });
    this.markRenderAsDirty();
  }
}
