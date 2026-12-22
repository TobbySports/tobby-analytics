import type { AnnotationBaseRendererOptions } from '../../../factories/rendering/annotation-base-options.factory';
import type { BaseRendererOptions } from '../../../factories/rendering/base-renderer-options.factory';
import type { BaseFieldOptions, FieldRadarOptions } from '../../../factories/rendering/field-options.factory';
import { VideoComponentType } from '../../../models/rendering/video-component-type.model';
import { isEqual } from '../../../utils/object.utils';
import { BaseFieldRenderer } from '../fields/base-field.renderer';
import { Field3dRenderer } from '../fields/field-3d.renderer';
import { FieldRadarRenderer } from '../fields/field-radar.renderer';
import { BaseLineRenderer, LineLikeOptions } from '../lines/base-line.renderer';
import { FreehandRenderer, LineRenderer, PolygonRenderer } from '../lines/line.renderers';
import { CanvasRenderer } from '../media/canvas.renderer';
import { GroupVideoOptions, GroupVideoRenderer, SlideOptions, SlideRenderer, SpriteOptions, SpriteRenderer, TacticalBoardOptions, TacticalBoardRenderer } from '../media/image.renderers';
import { TextOptions, TextRenderer } from '../text/text.renderer';
import { CircleOptions, CircleRenderer, ShapePlanarOptions, ShapePlanarRenderer } from '../shapes/shape.renderers';
import { VideoRenderer } from '../media/video.renderer';
import { ChromaKeyRenderer } from '../effects/chroma-key.renderer';
import { HaloRenderer, RadarRenderer, RingRenderer, Shape3dRenderer } from '../effects/marker.renderers';
import { OffsideRenderer, TeamSizeRenderer, TrailOptions, TrailRenderer } from '../effects/tracking-overlays.renderers';
import { SurfaceOptions, SurfaceRenderer } from '../effects/surface.renderer';
import { DraggerOptions, DraggerRenderer, MagnifierRenderer } from '../effects/video-effects.renderers';
import type { BaseObjectRenderer } from '../base-object.renderer';
import { RendererController } from './renderer.controller';
import { RenderingController } from './rendering.controller';

/** Canchas: ademas de lo comun, deporte/medidas y color de lineas. */
export class FieldController<TOptions extends BaseFieldOptions, TRenderer extends BaseFieldRenderer<TOptions>> extends RendererController<TOptions, TRenderer> {
  override updateRenderer(rendererId: string, previous: TOptions, next: TOptions): TRenderer | null {
    const renderer = super.updateRenderer(rendererId, previous, next);
    if (!renderer) {
      return null;
    }
    if (next.type !== previous.type || next.length !== previous.length || next.width !== previous.width || next.rows !== previous.rows || next.columns !== previous.columns) {
      renderer.setField({ type: next.type, length: next.length, width: next.width, rows: next.rows, columns: next.columns });
    }
    if (!isEqual(next.lineColor, previous.lineColor)) {
      renderer.setLineColor(next.lineColor.color);
    }
    return renderer;
  }
}

/** Radar: fondo, jugadores, balon, camara y donde se ven las anotaciones 3D. */
export class FieldRadarController extends FieldController<FieldRadarOptions, FieldRadarRenderer> {
  override updateRenderer(rendererId: string, previous: FieldRadarOptions, next: FieldRadarOptions): FieldRadarRenderer | null {
    const renderer = super.updateRenderer(rendererId, previous, next);
    if (!renderer) {
      return null;
    }
    const changed = <K extends keyof FieldRadarOptions>(key: K) => !isEqual(next[key], previous[key]);
    if (changed('backgroundColor')) renderer.setBackgroundColor(next.backgroundColor.color);
    if (changed('backgroundPadding')) renderer.setBackgroundPadding(next.backgroundPadding.value);
    if (changed('visibility3dAnnotations')) renderer.setVisibility3dAnnotations(next.visibility3dAnnotations.selected);
    if (changed('showPlayers')) renderer.setShowPlayers(next.showPlayers.checked);
    if (changed('showNumbers')) renderer.setShowNumbers(next.showNumbers.checked);
    if (changed('playerRadius')) renderer.setPlayerRadius(next.playerRadius.value);
    if (changed('playerHeight')) renderer.setPlayerHeight(next.playerHeight.value);
    if (changed('teamAColor')) renderer.setTeamColor(0, next.teamAColor.color);
    if (changed('teamBColor')) renderer.setTeamColor(1, next.teamBColor.color);
    if (changed('teamCColor')) renderer.setTeamColor(2, next.teamCColor.color);
    if (changed('showBall')) renderer.setShowBall(next.showBall.checked);
    if (changed('ballRadius')) renderer.setBallRadius(next.ballRadius.value);
    if (changed('ballHeight')) renderer.setBallHeight(next.ballHeight.value);
    if (changed('useCamera3d')) renderer.setUseCamera3d(next.useCamera3d.checked);
    if (changed('camera3d')) renderer.setCamera3d(next.camera3d);
    return renderer;
  }
}

export { CircleController, ShapePlanarController, LineController } from './drawing-controllers';
import { CircleController, ShapePlanarController, LineController, LineMaterialKeys } from './drawing-controllers';

/** Textos: contenido (con variables) y estilo. */
export class TextController extends RendererController<TextOptions, TextRenderer> {
  override updateRenderer(rendererId: string, previous: TextOptions, next: TextOptions): TextRenderer | null {
    const renderer = super.updateRenderer(rendererId, previous, next);
    if (!renderer) {
      return null;
    }
    if (next.text.text !== previous.text.text) {
      renderer.setText(next.text.text);
    }
    const styleKeys = ['fontSize', 'color', 'fontFamily', 'fontTypeface', 'letterSpacing', 'lineHeight', 'textAlign', 'outlineColor', 'outlineBlur', 'outlineWidth', 'outlineOffsetX', 'outlineOffsetY', 'maxWidth'] as const;
    if (styleKeys.some((key) => !isEqual(next[key], previous[key]))) {
      renderer.applyStyle();
    }
    return renderer;
  }
}

/** Slides: color de fondo e imagen. */
export class SlideController extends RendererController<SlideOptions, SlideRenderer> {
  override updateRenderer(rendererId: string, previous: SlideOptions, next: SlideOptions): SlideRenderer | null {
    const renderer = super.updateRenderer(rendererId, previous, next);
    if (!renderer) {
      return null;
    }
    if (!isEqual(next.color, previous.color)) {
      renderer.setColor();
    }
    if (next.image.path !== previous.image.path) {
      void renderer.setImagePath(next.image.path);
    }
    return renderer;
  }
}

/** Pizarra tactica: fondo, imagen, cancha (color, margen, lineas) y camara. */
export class TacticalBoardController extends RendererController<SlideOptions, TacticalBoardRenderer> {
  override updateRenderer(rendererId: string, previousOptions: SlideOptions, nextOptions: SlideOptions): TacticalBoardRenderer | null {
    const previous = previousOptions as unknown as TacticalBoardOptions;
    const next = nextOptions as unknown as TacticalBoardOptions;
    // La base de los slides lee `color` e `image`: se traducen desde los campos de la pizarra.
    const asSlide = (o: TacticalBoardOptions): SlideOptions => ({ ...o, color: o.backgroundColor, image: o.backgroundImage });
    const renderer = super.updateRenderer(rendererId, asSlide(previous), asSlide(next));
    if (!renderer) {
      return null;
    }
    if (!isEqual(next.backgroundColor, previous.backgroundColor)) renderer.setColor();
    if (next.backgroundImage.path !== previous.backgroundImage.path) void renderer.setImagePath(next.backgroundImage.path);
    if (!isEqual(next.fieldColor, previous.fieldColor)) renderer.setFieldColor(next.fieldColor.color);
    if (!isEqual(next.fieldPadding, previous.fieldPadding)) renderer.setFieldPadding(next.fieldPadding.value);
    if (!isEqual(next.fieldLineColor, previous.fieldLineColor)) renderer.setFieldLineColor(next.fieldLineColor.color);
    if (!isEqual(next.camera3d, previous.camera3d)) renderer.setCamera3d(next.camera3d);
    if (next.field && !isEqual(next.field, previous.field)) renderer.setField(next.field);
    return renderer;
  }
}

/** Sprites: imagen, color, orientacion y tamano. */
export class SpriteController extends RendererController<SpriteOptions, SpriteRenderer> {
  override updateRenderer(rendererId: string, previous: SpriteOptions, next: SpriteOptions): SpriteRenderer | null {
    const renderer = super.updateRenderer(rendererId, previous, next);
    if (!renderer) {
      return null;
    }
    if (next.sprite?.path !== previous.sprite?.path) void renderer.setImagePath(next.sprite?.path ?? '');
    if (!isEqual(next.color, previous.color)) renderer.updateColor();
    if (!isEqual(next.orientation, previous.orientation)) renderer.updateOrientation();
    if (!isEqual(next.sizeAll, previous.sizeAll)) renderer.markUpdateAsDirty();
    return renderer;
  }
}

/** Grupos: la opacidad del grupo se aplica en el proximo update. */
export class GroupVideoController extends RendererController<GroupVideoOptions, GroupVideoRenderer> {
  override updateRenderer(rendererId: string, previous: GroupVideoOptions, next: GroupVideoOptions): GroupVideoRenderer | null {
    const renderer = super.updateRenderer(rendererId, previous, next);
    if (renderer && !isEqual(next.opacity, previous.opacity)) {
      renderer.markUpdateAsDirty();
    }
    return renderer;
  }
}

/** Lo que se rehace entero con `updateGeometry` y `updateMaterial` (marcadores, lupa...). */
interface EffectRenderer {
  updateGeometry(): void;
  updateMaterial(): void;
}

/**
 * Efectos: si cambio alguna opcion propia (no de la base) se rehacen forma y
 * material; cada renderer recalcula solo si de verdad cambio algo.
 */
export class EffectController<TOptions extends AnnotationBaseRendererOptions, TRenderer extends BaseObjectRenderer<TOptions> & EffectRenderer> extends RendererController<TOptions, TRenderer> {
  override updateRenderer(rendererId: string, previous: TOptions, next: TOptions): TRenderer | null {
    const renderer = super.updateRenderer(rendererId, previous, next);
    if (renderer && !isEqual(next, previous)) {
      renderer.updateGeometry();
      renderer.updateMaterial();
      renderer.markUpdateAsDirty();
    }
    return renderer;
  }
}

/** Estelas: lo de cualquier linea y, si cambia su fuente, se vuelve a pedir el recorrido. */
export class TrailController extends RendererController<TrailOptions, TrailRenderer> {
  override updateRenderer(rendererId: string, previous: TrailOptions, next: TrailOptions): TrailRenderer | null {
    const renderer = super.updateRenderer(rendererId, previous, next);
    if (!renderer) {
      return null;
    }
    if (
      next.startTime !== previous.startTime ||
      next.endTime !== previous.endTime ||
      next.showFuture !== previous.showFuture ||
      !isEqual(next.trackIds, previous.trackIds) ||
      !isEqual(next.isTracking, previous.isTracking)
    ) {
      renderer.reloadSamples();
    }
    if (LineMaterialKeys.some((key) => !isEqual(next[key], previous[key]))) {
      renderer.updateMaterial();
    }
    renderer.refreshGeometry();
    return renderer;
  }
}

/** Arrastrador: material y, si se movio el origen, vuelve a medir el color del cesped. */
export class DraggerController extends RendererController<DraggerOptions, DraggerRenderer> {
  override updateRenderer(rendererId: string, previous: DraggerOptions, next: DraggerOptions): DraggerRenderer | null {
    const renderer = super.updateRenderer(rendererId, previous, next);
    if (!renderer) {
      return null;
    }
    // Como la referencia, el cesped se vuelve a medir si cambia la zona (posicion o escala).
    if (!isEqual(next.position, previous.position) || next.scaleFactor.value !== previous.scaleFactor.value) {
      renderer.resetChromaColor();
    }
    renderer.updateMaterial();
    renderer.markUpdateAsDirty();
    return renderer;
  }
}

/**
 * Registro con los tipos que ya tienen renderer (video, lienzo, canchas,
 * lineas, poligonos, mano alzada, circulos, formas planas, textos, slides,
 * pizarras, sprites, grupos, marcadores (anillo, halo, radar, forma 3D),
 * lupa, arrastrador, chroma key, estelas, fuera de juego, tamano de equipo y
 * superficie).
 * Cada tanda de visualizaciones agrega los suyos.
 */
export function createDefaultRenderingController(): RenderingController {
  return new RenderingController()
    .register(VideoComponentType.Canvas, new RendererController<BaseRendererOptions, CanvasRenderer>((c, id, o, t) => new CanvasRenderer(c, id, o, VideoComponentType.Canvas, t)))
    .register(VideoComponentType.Video, new RendererController<AnnotationBaseRendererOptions, VideoRenderer>((c, id, o, t) => new VideoRenderer(c, id, o, VideoComponentType.Video, t)))
    .register(VideoComponentType.Field3d, new FieldController<BaseFieldOptions, Field3dRenderer>((c, id, o, t) => new Field3dRenderer(c, id, o, VideoComponentType.Field3d, t)))
    .register(VideoComponentType.FieldRadar, new FieldRadarController((c, id, o, t) => new FieldRadarRenderer(c, id, o, VideoComponentType.FieldRadar, t)))
    .register(VideoComponentType.Line, new LineController<LineRenderer>((c, id, o, t) => new LineRenderer(c, id, o, VideoComponentType.Line, t)))
    .register(VideoComponentType.Polygon, new LineController<PolygonRenderer>((c, id, o, t) => new PolygonRenderer(c, id, o, VideoComponentType.Polygon, t)))
    .register(VideoComponentType.Freehand, new LineController<FreehandRenderer>((c, id, o, t) => new FreehandRenderer(c, id, o, VideoComponentType.Freehand, t)))
    .register(VideoComponentType.Circle, new CircleController((c, id, o, t) => new CircleRenderer(c, id, o, VideoComponentType.Circle, t)))
    .register(VideoComponentType.ShapePlanar, new ShapePlanarController((c, id, o, t) => new ShapePlanarRenderer(c, id, o, VideoComponentType.ShapePlanar, t)))
    .register(VideoComponentType.Text, new TextController((c, id, o, t) => new TextRenderer(c, id, o, VideoComponentType.Text, t)))
    .register(VideoComponentType.Slide, new SlideController((c, id, o, t) => new SlideRenderer(c, id, o, VideoComponentType.Slide, t)))
    .register(VideoComponentType.TacticalBoard, new TacticalBoardController((c, id, o, t) => new TacticalBoardRenderer(c, id, o as unknown as TacticalBoardOptions, VideoComponentType.TacticalBoard, t)))
    .register(VideoComponentType.Sprite, new SpriteController((c, id, o, t) => new SpriteRenderer(c, id, o, VideoComponentType.Sprite, t)))
    .register(VideoComponentType.Group, new GroupVideoController((c, id, o, t) => new GroupVideoRenderer(c, id, o, VideoComponentType.Group, t)))
    .register(VideoComponentType.Ring, new EffectController((c, id, o, t) => new RingRenderer(c, id, o, VideoComponentType.Ring, t)))
    .register(VideoComponentType.Halo, new EffectController((c, id, o, t) => new HaloRenderer(c, id, o, VideoComponentType.Halo, t)))
    .register(VideoComponentType.Radar, new EffectController((c, id, o, t) => new RadarRenderer(c, id, o, VideoComponentType.Radar, t)))
    .register(VideoComponentType.Shape3d, new EffectController((c, id, o, t) => new Shape3dRenderer(c, id, o, VideoComponentType.Shape3d, t)))
    .register(VideoComponentType.Magnifier, new EffectController((c, id, o, t) => new MagnifierRenderer(c, id, o, VideoComponentType.Magnifier, t)))
    .register(VideoComponentType.Dragger, new DraggerController((c, id, o, t) => new DraggerRenderer(c, id, o, VideoComponentType.Dragger, t)))
    .register(VideoComponentType.ChromaKey, new RendererController<AnnotationBaseRendererOptions, ChromaKeyRenderer>((c, id, o, t) => new ChromaKeyRenderer(c, id, o, VideoComponentType.ChromaKey, t)))
    .register(VideoComponentType.Trace, new TrailController((c, id, o, t) => new TrailRenderer(c, id, o, VideoComponentType.Trace, t)))
    .register(VideoComponentType.FutureTrail, new TrailController((c, id, o, t) => new TrailRenderer(c, id, o, VideoComponentType.FutureTrail, t)))
    .register(VideoComponentType.Offside, new EffectController((c, id, o, t) => new OffsideRenderer(c, id, o, VideoComponentType.Offside, t)))
    .register(VideoComponentType.TeamSize, new EffectController((c, id, o, t) => new TeamSizeRenderer(c, id, o, VideoComponentType.TeamSize, t)))
    .register(VideoComponentType.Surface, new EffectController<SurfaceOptions, SurfaceRenderer>((c, id, o, t) => new SurfaceRenderer(c, id, o, VideoComponentType.Surface, t)));
}
