import { VideoComponentType } from '../../core/models/rendering/video-component-type.model';
import { icons, type IconName } from './icons';

const TypeIcons: Readonly<Partial<Record<string, IconName>>> = {
  [VideoComponentType.Shape3d]: 'shape3d',
  [VideoComponentType.ShapePlanar]: 'rectangle',
  [VideoComponentType.Sprite]: 'image',
  [VideoComponentType.Trace]: 'freehand',
  [VideoComponentType.FutureTrail]: 'arrow',
  [VideoComponentType.FieldRadar]: 'radar',
};

/** Icono de la figura que da `quickSymbol`: en Propiedades y en la línea de tiempo es el mismo. */
export function drawingIcon(symbol: string): IconName {
  return TypeIcons[symbol] ?? (Object.hasOwn(icons, symbol) ? symbol as IconName : 'layers');
}
