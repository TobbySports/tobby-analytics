import type { BaseRendererOptions } from '../../../factories/rendering/base-renderer-options.factory';
import type { VideoComponentType } from '../../../models/rendering/video-component-type.model';
import { isEqual } from '../../../utils/object.utils';
import type { BaseObjectRenderer, RenderingContext } from '../base-object.renderer';
import { RenderingType } from '../rendering.model';

export type RendererFactory<TOptions extends BaseRendererOptions, TRenderer extends BaseObjectRenderer<TOptions>> = (
  context: RenderingContext,
  rendererId: string,
  options: TOptions,
  renderingType: RenderingType,
) => TRenderer;

const TransitionKeys = ['hasTransitionIn', 'hasTransitionOut', 'hasTransitionLoop', 'transitionsIn', 'transitionsOut', 'transitionsLoop'] as const;

/**
 * Crea, actualiza y quita los renderers de un tipo. Al actualizar compara las
 * opciones anteriores con las nuevas y aplica solo lo que cambio
 * (visibilidad, 3D, chroma key, posicion, rotacion, escala, anclaje, orden,
 * transiciones). Cada tipo extiende `updateRenderer` con lo suyo.
 */
export class RendererController<TOptions extends BaseRendererOptions = BaseRendererOptions, TRenderer extends BaseObjectRenderer<TOptions> = BaseObjectRenderer<TOptions>> {
  protected context: RenderingContext | null = null;
  readonly renderers = new Map<string, TRenderer>();

  constructor(private readonly _factory: RendererFactory<TOptions, TRenderer>) {}

  setup(context: RenderingContext): void {
    this.context = context;
  }

  tearDown(): void {
    for (const id of [...this.renderers.keys()]) {
      this.removeRenderer(id);
    }
    this.context = null;
  }

  getRenderer(rendererId: string): TRenderer | null {
    return this.renderers.get(rendererId) ?? null;
  }

  /** Crea el renderer (con una copia de las opciones: la entrada puede cambiarlas). */
  addRenderer(rendererId: string, options: TOptions, renderingType = RenderingType.Annotation): TRenderer | null {
    if (!this.context) {
      return null;
    }
    this.removeRenderer(rendererId);
    const renderer = this._factory(this.context, rendererId, structuredClone(options), renderingType);
    renderer.create();
    this.renderers.set(rendererId, renderer);
    return renderer;
  }

  removeRenderer(rendererId: string): void {
    const renderer = this.renderers.get(rendererId);
    if (!renderer) {
      return;
    }
    renderer.destroy();
    this.renderers.delete(rendererId);
  }

  markAsReady(rendererId: string): TRenderer | null {
    const renderer = this.renderers.get(rendererId);
    renderer?.markAsReady();
    return renderer ?? null;
  }

  setParentId(rendererId: string, parentId: string | null, parentType: VideoComponentType | null): void {
    this.renderers.get(rendererId)?.setParentId(parentId, parentType);
  }

  updateHierarchy(rendererId: string): void {
    this.renderers.get(rendererId)?.updateHierarchy();
  }

  /** Aplica las diferencias entre `previous` y `next`; devuelve el renderer (o null). */
  updateRenderer(rendererId: string, previous: TOptions, next: TOptions): TRenderer | null {
    const renderer = this.renderers.get(rendererId);
    if (!renderer) {
      return null;
    }
    renderer.setOptions(structuredClone(next));
    let updateIsDirty = false;
    if (!isEqual(next.isVisible, previous.isVisible)) {
      renderer.setVisible(next.isVisible.checked);
    }
    if (!isEqual(next.isLocked, previous.isLocked)) {
      updateIsDirty = true;
    }
    const is3dChanged = next.is3d.checked !== previous.is3d.checked;
    if (is3dChanged) {
      renderer.set3dPerspective(next.is3d.checked);
      updateIsDirty = true;
    }
    const chromaKeyChanged = next.isChromaKey.checked !== previous.isChromaKey.checked;
    if (chromaKeyChanged) {
      renderer.setChromaKey(next.isChromaKey.checked);
    }
    if (renderer.renderingType !== RenderingType.Animation) {
      if (!isEqual(next.position, previous.position) || is3dChanged) {
        renderer.setPosition(next.position.x.value, next.position.y.value, next.position.z.value);
        updateIsDirty = true;
      }
      const nextRotation = next.is3d.checked ? next.rotation3d : next.rotation2d;
      const previousRotation = previous.is3d.checked ? previous.rotation3d : previous.rotation2d;
      if (!isEqual(nextRotation, previousRotation) || is3dChanged) {
        renderer.setRotation(nextRotation.x.value, nextRotation.y.value, nextRotation.z.value);
        updateIsDirty = true;
      }
      if (!isEqual(next.scale, previous.scale) || is3dChanged) {
        renderer.setScale(next.scale.x.value, next.scale.y.value, next.scale.z.value);
        updateIsDirty = true;
      }
      if (!isEqual(next.anchorPointVisualization, previous.anchorPointVisualization)) {
        const a = next.anchorPointVisualization;
        renderer.setAnchorPoint(a.x.value, a.y.value, a.z.value);
        updateIsDirty = true;
      }
      if (!isEqual(next.fitParentBounds, previous.fitParentBounds)) {
        updateIsDirty = true;
      }
      if (next.order !== previous.order) {
        renderer.setOrder(next.order);
      }
      if (TransitionKeys.some((key) => !isEqual(next[key], previous[key])) || is3dChanged || chromaKeyChanged || !isEqual(timeRange(next), timeRange(previous))) {
        renderer.reloadAnimations();
        updateIsDirty = true;
      }
    }
    if (updateIsDirty) {
      renderer.markUpdateAsDirty();
    }
    renderer.markRenderAsDirty();
    return renderer;
  }
}

function timeRange(options: BaseRendererOptions): [unknown, unknown] {
  const o = options as unknown as { startTime?: unknown; endTime?: unknown };
  return [o.startTime, o.endTime];
}
