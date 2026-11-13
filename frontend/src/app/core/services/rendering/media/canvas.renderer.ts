import * as THREE from 'three';
import type { BaseRendererOptions } from '../../../factories/rendering/base-renderer-options.factory';
import { VideoComponentType } from '../../../models/rendering/video-component-type.model';
import { BaseObjectRenderer, RenderingContext } from '../base-object.renderer';
import { InputOrder, RenderingType } from '../rendering.model';

/**
 * Capa de fondo del lienzo: no dibuja nada propio, pero va primero y recibe
 * los clics que no caen sobre ningun otro objeto (ej. para deseleccionar o
 * empezar un dibujo).
 */
export class CanvasRenderer extends BaseObjectRenderer {
  private readonly _canvasMesh = new THREE.Mesh();

  constructor(context: RenderingContext, rendererId: string, options: BaseRendererOptions, type = VideoComponentType.Canvas, renderingType = RenderingType.Annotation) {
    super(context, rendererId, options, type, renderingType);
    this.addMesh(this._canvasMesh, 'canvas-mesh', true, true, this.groupObject, InputOrder.Video);
  }

  get canvasMesh(): THREE.Mesh {
    return this._canvasMesh;
  }
}
