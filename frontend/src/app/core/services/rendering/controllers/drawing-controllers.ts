import { isEqual } from '../../../utils/object.utils';
import type { BaseLineRenderer, LineLikeOptions } from '../lines/base-line.renderer';
import type { CircleOptions, CircleRenderer, ShapePlanarOptions, ShapePlanarRenderer } from '../shapes/shape.renderers';
import { RendererController } from './renderer.controller';

/** Opciones que cambian como se ve una linea (material) o su forma (geometria). */
export const LineMaterialKeys = ['color', 'edgeOpacity', 'dashSize', 'arrowType', 'isDashed', 'tOpacity', 'fillColor', 'fillType', 'fillSize', 'fillRotation', 'widthMultiplier'] as const;
const LineGeometryKeys = ['points', 'curvature', 'height', 'heightCenter', 'closed', 'arrowMultiplier', 'thicknessMultiplier', 'widthMultiplier', 'dashSize', 'arrowType', 'isPlanar', 'tMax', 'fixedArrow', 'hasArrow', 'isDashed'] as const;

/** Lineas, poligonos y mano alzada. */
export class LineController<TRenderer extends BaseLineRenderer> extends RendererController<LineLikeOptions, TRenderer> {
  override updateRenderer(rendererId: string, previous: LineLikeOptions, next: LineLikeOptions): TRenderer | null {
    const renderer = super.updateRenderer(rendererId, previous, next);
    if (!renderer) {
      return null;
    }
    if (LineMaterialKeys.some((key) => !isEqual(next[key], previous[key]))) {
      renderer.updateMaterial();
    }
    if (LineGeometryKeys.some((key) => !isEqual(next[key], previous[key]))) {
      renderer.refreshGeometry();
    }
    return renderer;
  }
}

/** Circulos: radio, borde y relleno. */
export class CircleController extends RendererController<CircleOptions, CircleRenderer> {
  override updateRenderer(rendererId: string, previous: CircleOptions, next: CircleOptions): CircleRenderer | null {
    const renderer = super.updateRenderer(rendererId, previous, next);
    if (!renderer) {
      return null;
    }
    if (!isEqual(next.borderWidth, previous.borderWidth)) {
      renderer.updateGeometry();
    } else if (!isEqual(next.radius, previous.radius)) {
      renderer.setRadius();
    }
    if ((['fillColor', 'fillType', 'fillSize', 'fillRotation', 'borderColor'] as const).some((key) => !isEqual(next[key], previous[key]))) {
      renderer.updateMaterial();
    }
    return renderer;
  }
}

/** Formas planas: tamano, tipo, esquinas, borde y relleno. */
export class ShapePlanarController extends RendererController<ShapePlanarOptions, ShapePlanarRenderer> {
  override updateRenderer(rendererId: string, previous: ShapePlanarOptions, next: ShapePlanarOptions): ShapePlanarRenderer | null {
    const renderer = super.updateRenderer(rendererId, previous, next);
    if (!renderer) {
      return null;
    }
    if ((['size', 'borderRadius', 'shapeType'] as const).some((key) => !isEqual(next[key], previous[key]))) {
      renderer.updateGeometry();
      const a = next.anchorPointVisualization;
      renderer.setAnchorPoint(a.x.value, a.y.value, a.z.value);
    }
    if ((['color', 'strokeColor', 'strokeWidth', 'fade', 'isGradient', 'image', 'offset', 'repeat'] as const).some((key) => !isEqual(next[key], previous[key]))) {
      renderer.updateMaterial();
    }
    return renderer;
  }
}

