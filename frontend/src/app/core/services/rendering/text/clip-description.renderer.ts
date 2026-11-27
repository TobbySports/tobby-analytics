import { Subscription } from 'rxjs';
import { createBaseRendererOptions } from '../../../factories/rendering/base-renderer-options.factory';
import { createShapePlanarRendererOptions } from '../../../factories/rendering/shape-options.factory';
import { createTextRendererOptions } from '../../../factories/rendering/text-options.factory';
import { VideoComponentType } from '../../../models/rendering/video-component-type.model';
import type { ClipDescriptionSettings } from '../../local-storage/settings-local-storages';
import { BaseObjectRenderer, RenderingContext } from '../base-object.renderer';
import { RenderingType } from '../rendering.model';
import { ShapePlanarRenderer } from '../shapes/shape.renderers';
import { TextOptions, TextRenderer } from './text.renderer';

/** Lo que se muestra: datos del clip o del evento que se esta reproduciendo. */
export interface ClipDescriptionTexts {
  title: string;
  notes: string;
  tags: string;
}

/** Margen interno y separacion entre lineas (unidades del lienzo). */
export const ClipDescriptionPadding = 0.012;

type Part = 'title' | 'notes' | 'tags';
const Parts: readonly Part[] = ['title', 'notes', 'tags'];

/**
 * Recuadro con titulo, notas y etiquetas apilados, sobre un fondo opcional.
 * Va encima de las anotaciones (no se guarda), con el ancho y la posicion de
 * las preferencias: `groupPosition` 0..1 lo lleva de un borde al otro sin
 * salirse del lienzo.
 */
export class ClipDescriptionRenderer extends BaseObjectRenderer {
  private _settings: ClipDescriptionSettings;
  private _texts: ClipDescriptionTexts;
  private readonly _textRenderers = new Map<Part, TextRenderer>();
  private _background: ShapePlanarRenderer | null = null;
  private readonly _subscriptions = new Subscription();
  private _contentHeight = 0;

  constructor(context: RenderingContext, rendererId: string, settings: ClipDescriptionSettings, texts: ClipDescriptionTexts) {
    super(context, rendererId, createBaseRendererOptions({}, rendererId, null), VideoComponentType.ClipDescription, RenderingType.Annotation);
    this._settings = settings;
    this._texts = texts;
  }

  get contentHeight(): number {
    return this._contentHeight;
  }

  getText(part: Part): TextRenderer | null {
    return this._textRenderers.get(part) ?? null;
  }

  get background(): ShapePlanarRenderer | null {
    return this._background;
  }

  /** Ancho del recuadro en unidades del lienzo. */
  get boxWidth(): number {
    return this._settings.width.value * this.renderEngine.getAspectRatio();
  }

  /** Cambian los ajustes: se rearma todo. */
  setSettings(settings: ClipDescriptionSettings): void {
    this._settings = settings;
    this._rebuild();
  }

  /** Cambian los textos: se rearman solo los que aparecen o desaparecen. */
  setTexts(texts: ClipDescriptionTexts): void {
    this._texts = texts;
    this._rebuild();
  }

  protected override onReady(): void {
    this._rebuild();
  }

  protected override onResize(): void {
    this._rebuild();
  }

  protected override onDestroy(): void {
    this._subscriptions.unsubscribe();
    this._destroyChildren();
  }

  private _destroyChildren(): void {
    this._textRenderers.forEach((t) => t.destroy());
    this._textRenderers.clear();
    this._background?.destroy();
    this._background = null;
  }

  private _rebuild(): void {
    if (!this.isReady) {
      return;
    }
    this._destroyChildren();
    const s = this._settings;
    const maxWidth = Math.max(0, this.boxWidth - ClipDescriptionPadding * 2);
    if (s.hasBackground.checked) {
      this._background = this._child(
        new ShapePlanarRenderer(
          this.context,
          `background-${this.objectId}`,
          {
            ...createShapePlanarRendererOptions({ strokeWidth: { value: 0 }, size: { x: { value: 1 }, y: { value: 1 } }, color: { color: s.backgroundColor.color }, order: 2 }, null, null),
            startTime: null,
            endTime: null,
            mediaId: null,
            parentAnnotationId: null,
          },
          VideoComponentType.ShapePlanar,
        ),
      );
    }
    const style: Record<Part, { has: boolean; color: string; size: number; font: string; align: string }> = {
      title: { has: s.hasTitle.checked, color: s.titleColor.color, size: s.titleSize.value, font: s.titleFont.selected, align: s.titleAlignment.selected },
      notes: { has: s.hasNotes.checked, color: s.notesColor.color, size: s.notesSize.value, font: s.notesFont.selected, align: s.notesAlignment.selected },
      tags: { has: s.hasTags.checked, color: s.tagsColor.color, size: s.tagsSize.value, font: s.tagsFont.selected, align: s.tagsAlignment.selected },
    };
    for (const part of Parts) {
      const text = this._texts[part];
      if (!style[part].has || !text) {
        continue;
      }
      const options: TextOptions = {
        ...createTextRendererOptions(
          {
            text: { text },
            fontSize: { value: style[part].size },
            fontFamily: { selected: style[part].font },
            color: { color: style[part].color },
            textAlign: { selected: style[part].align },
            maxWidth: { value: maxWidth },
            order: 3,
          },
          null,
          null,
        ),
        startTime: null,
        endTime: null,
        mediaId: null,
        parentAnnotationId: null,
      };
      const renderer = this._child(new TextRenderer(this.context, `${part}-${this.objectId}`, options));
      // Alineado arriba a la izquierda: se apilan uno debajo del otro.
      renderer.textMesh.anchorX = 'left';
      renderer.textMesh.anchorY = 'top';
      // Se rearma ya: si no, en un lienzo quieto (diapositiva, tablero) queda armado centrado hasta el próximo redibujo.
      renderer.applyStyle();
      this._subscriptions.add(renderer.synced$.subscribe(() => this._layout()));
      this._textRenderers.set(part, renderer);
    }
    this._layout();
  }

  private _child<T extends BaseObjectRenderer<any>>(renderer: T): T {
    renderer.create();
    renderer.setParentId(this.objectId, this.type);
    renderer.markAsReady();
    return renderer;
  }

  /** Apila los textos, ajusta el fondo y ubica el recuadro. */
  private _layout(): void {
    let y = ClipDescriptionPadding;
    for (const part of Parts) {
      const text = this._textRenderers.get(part);
      if (!text) {
        continue;
      }
      text.setPosition(ClipDescriptionPadding, y, 0);
      y += text.getHeight() + ClipDescriptionPadding * 0.5;
    }
    this._contentHeight = this._textRenderers.size > 0 ? y + ClipDescriptionPadding * 0.5 : 0;
    const width = this.boxWidth;
    if (this._background) {
      this._background.setScale(width, this._contentHeight, 1);
      this._background.setVisible(this._contentHeight > 0);
    }
    const aspect = this.renderEngine.getAspectRatio();
    const position = this._settings.groupPosition;
    this.setPosition(Math.max(0, position.x.value * (aspect - width)), Math.max(0, position.y.value * (1 - this._contentHeight)), 0);
  }
}
