import type { BaseRendererOptions } from '../../../factories/rendering/base-renderer-options.factory';
import { VideoComponentType } from '../../../models/rendering/video-component-type.model';
import type { BaseObjectRenderer, RenderingContext } from '../base-object.renderer';
import { RenderingType } from '../rendering.model';
import type { RendererController } from './renderer.controller';

type AnyController = RendererController<any, any>;

/**
 * Registro de controladores por tipo de componente. Las anotaciones de un
 * lienzo pasan por aca: se crean, actualizan, cuelgan unas de otras y se
 * quitan sin que quien las maneja sepa que renderer usa cada tipo. Un tipo
 * puede tener varios controladores (ej. el video y su chroma key).
 */
export class RenderingController {
  private readonly _controllers = new Map<VideoComponentType, AnyController[]>();
  private _context: RenderingContext | null = null;

  register(type: VideoComponentType, ...controllers: AnyController[]): this {
    this._controllers.set(type, [...(this._controllers.get(type) ?? []), ...controllers]);
    if (this._context) {
      controllers.forEach((v) => v.setup(this._context!));
    }
    return this;
  }

  hasType(type: VideoComponentType): boolean {
    return this._controllers.has(type);
  }

  setup(context: RenderingContext): void {
    this._context = context;
    this._all().forEach((v) => v.setup(context));
  }

  tearDown(): void {
    this._all().forEach((v) => v.tearDown());
    this._context = null;
  }

  getRenderer(id: string, type: VideoComponentType): BaseObjectRenderer | null {
    return this._controllers.get(type)?.[0]?.getRenderer(id) ?? null;
  }

  /** Crea los renderers de ese tipo (vacio si el tipo no esta registrado). */
  addRenderer(id: string, type: VideoComponentType, options: BaseRendererOptions, renderingType = RenderingType.Annotation): BaseObjectRenderer[] {
    return (this._controllers.get(type) ?? []).map((v) => v.addRenderer(id, options, renderingType)).filter((v): v is BaseObjectRenderer => v !== null);
  }

  updateRenderer(id: string, type: VideoComponentType, previous: BaseRendererOptions, next: BaseRendererOptions): void {
    this._controllers.get(type)?.forEach((v) => v.updateRenderer(id, previous, next));
  }

  removeRenderer(id: string, type: VideoComponentType): void {
    this._controllers.get(type)?.forEach((v) => v.removeRenderer(id));
  }

  setParentId(id: string, type: VideoComponentType, parentId: string | null, parentType: VideoComponentType | null): void {
    this._controllers.get(type)?.forEach((v) => v.setParentId(id, parentId, parentType));
  }

  updateHierarchy(id: string, type: VideoComponentType): void {
    this._controllers.get(type)?.forEach((v) => v.updateHierarchy(id));
  }

  markAsReady(id: string, type: VideoComponentType): void {
    this._controllers.get(type)?.forEach((v) => v.markAsReady(id));
  }

  private _all(): AnyController[] {
    return [...this._controllers.values()].flat();
  }
}
