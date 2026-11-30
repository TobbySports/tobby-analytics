import { VideoComponentType } from '../../../models/rendering/video-component-type.model';
import type { RenderingContext } from '../base-object.renderer';
import { smoothFreehand, Vec3 } from '../geometry/curve.utils';
import { RenderingType } from '../rendering.model';
import { BaseLineRenderer, LineLikeOptions } from './base-line.renderer';

/** Linea o flecha entre puntos (pase, desmarque...), curvable y con altura. */
export class LineRenderer extends BaseLineRenderer {
  constructor(context: RenderingContext, rendererId: string, options: LineLikeOptions, type = VideoComponentType.Line, renderingType = RenderingType.Annotation) {
    super(context, rendererId, options, type, renderingType);
  }

  protected override get joinsTracks(): boolean {
    return true;
  }
}

/** Poligono: linea cerrada (punteada por defecto) con relleno. */
export class PolygonRenderer extends BaseLineRenderer {
  constructor(context: RenderingContext, rendererId: string, options: LineLikeOptions, type = VideoComponentType.Polygon, renderingType = RenderingType.Annotation) {
    super(context, rendererId, options, type, renderingType);
  }

  protected override get hasArrow(): boolean {
    return false;
  }

  protected override get joinsTracks(): boolean {
    return true;
  }
}

/**
 * Trazo a mano alzada: los puntos del raton suavizados, sin sombra, con
 * flecha opcional, punteado opcional, desvanecido desde el inicio y un brillo
 * que lo recorre con el tiempo del video.
 */
export class FreehandRenderer extends BaseLineRenderer {
  constructor(context: RenderingContext, rendererId: string, options: LineLikeOptions, type = VideoComponentType.Freehand, renderingType = RenderingType.Annotation) {
    super(context, rendererId, options, type, renderingType);
  }

  /** Brillo propio (mas lento) y aparicion desde `tOpacity`, como la referencia. */
  protected override get materialStyle(): 'freehand' {
    return 'freehand';
  }

  /** La mano alzada es una sola curva (como la referencia). */
  protected override get drawsBySegment(): boolean {
    return false;
  }

  protected override buildPath(points: Vec3[]): Vec3[] {
    // Como la referencia: curva mas suave que pasa entre los puntos.
    return smoothFreehand(points);
  }

  protected override get hasShadow(): boolean {
    return false;
  }

  protected override get hasArrow(): boolean {
    return !!this.options.hasArrow?.checked;
  }

  protected override get isClosed(): boolean {
    return false;
  }
}
