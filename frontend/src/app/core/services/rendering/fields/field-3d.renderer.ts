import type { BaseFieldOptions } from '../../../factories/rendering/field-options.factory';
import { VideoComponentType } from '../../../models/rendering/video-component-type.model';
import type { RenderingContext } from '../base-object.renderer';
import { RenderingType } from '../rendering.model';
import { BaseFieldRenderer } from './base-field.renderer';

/**
 * Cancha en 3D sobre el video: se ve con la camara 3D del lienzo, asi que
 * coincide con el video recien cuando esa camara esta calibrada.
 */
export class Field3dRenderer extends BaseFieldRenderer {
  constructor(context: RenderingContext, rendererId: string, options: BaseFieldOptions, type = VideoComponentType.Field3d, renderingType = RenderingType.Annotation) {
    super(context, rendererId, options, type, renderingType);
    this.createFieldObjects(this.groupObject);
  }

  protected override onFieldChanged(): void {
    this.createFieldObjects(this.groupObject);
  }
}
