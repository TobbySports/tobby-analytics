import { Observable, Subject } from 'rxjs';
import * as THREE from 'three';
import type { AnnotationBaseRendererOptions } from '../../../factories/rendering/annotation-base-options.factory';
import type { ColorField, SelectedField, TextField, ValueField } from '../../../factories/rendering/controlled-value.model';
import { VideoComponentType } from '../../../models/rendering/video-component-type.model';
import { cssAlpha, cssToThreeColor } from '../../../utils/color.utils';
import type { ReadonlyTimeCode } from '../../playback/playback.class';
import { BaseObjectRenderer, RenderingContext } from '../base-object.renderer';
import { RenderingType } from '../rendering.model';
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
    const t = this.textMesh;
    if (needsSystemFonts(o.fontFamily.selected)) {
      // Mientras se buscan las fuentes del sistema se ve con Inter; despues, con la pedida.
      void loadSystemFonts().then(() => {
        if (this.state !== 'destroyed') this.applyStyle();
      });
    }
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
    this._sync();
  }

  protected override onUpdate(_timeCode: ReadonlyTimeCode | null): void {
    this._refreshText(false);
    // Si cambió de padre o se activó/desactivó el ajuste, la forma se vuelve a ajustar.
    const fitKey = `${this.parentId}|${!!(this.options as { fitParentBounds?: { checked: boolean } }).fitParentBounds?.checked}`;
    if (fitKey !== this._fitKey && this.textMesh.geometry?.boundingBox) {
      this._fitKey = fitKey;
      this.fitParentBounds();
    }
  }

  private _fitKey = '';

  protected override onOpacity(): void {
    this.textMesh.fillOpacity = cssAlpha(this.options.color.color) * this.opacity;
    this.textMesh.outlineOpacity = cssAlpha(this.options.outlineColor.color) * this.opacity;
    this.markRenderAsDirty();
  }

  protected override onDestroy(): void {
    this._synced$.complete();
    this.textMesh.dispose();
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

  private _compute(): string {
    const text = this._textOverride ?? this.options.text.text;
    if (this._variables.length === 0) {
      return text;
    }
    const o = this.options as TextOptions & { startTime?: number | null; endTime?: number | null };
    const info = this.context.getTimelineInfo?.() ?? null;
    return replaceTextVariables(
      text,
      {
        time: this.context.timeCode?.timeCount ?? 0,
        startTime: o.startTime ?? null,
        endTime: o.endTime ?? null,
        title: info?.name ?? null,
        notes: info?.notes ?? null,
        tags: info?.tags ?? null,
        teamDimension: (team, dimension) => this._teamDimension(team, dimension),
        // %name% es el jugador al que sigue el texto; %name.track-N%, el jugador N.
        name: (trackId) => {
          const id = trackId ?? this.trackIds[0] ?? this.inheritedTrackIds[0] ?? null;
          return id !== null ? (this.context.playerName?.(id) ?? null) : null;
        },
        ...(this.context.getUnits?.() ?? {}),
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
