import { VideoComponentType } from '../../models/rendering/video-component-type.model';
import { RendererUserData, RenderingType } from './rendering.model';

/** Componentes que son el "fondo" de un timeline (se dibujan antes que las anotaciones). */
export const MediaVideoComponents: readonly VideoComponentType[] = [VideoComponentType.Video, VideoComponentType.Slide, VideoComponentType.TacticalBoard];

/** Lo que el orden necesita de un objeto de la escena. */
export interface OrderableObject {
  userData: RendererUserData;
  renderOrder: number;
  /** Profundidad en 2D (mas chico = mas atras). */
  z: number;
}

const first = (a: boolean, b: boolean): number => (a && !b ? -1 : !a && b ? 1 : 0);

/**
 * Orden de dibujo entre dos objetos raiz (negativo = `a` antes, o sea mas atras):
 *   1. el fondo del lienzo;
 *   2. lo que no es de edicion (las ayudas de edicion van arriba de todo);
 *   3. lo guardado/en vivo antes que lo automatico (marca de agua, titulos);
 *   4. los medias (video, slide, pizarra);
 *   5. lo que usa chroma key (se pinta sobre la imagen recortada) y enseguida el recorte;
 *   6. el orden del grupo de anotaciones;
 *   7. el `renderOrder` propio; 8. la Z en 2D; 9. la fecha de creacion.
 */
export function compareRenderObjects(a: OrderableObject, b: OrderableObject): number {
  const ua = a.userData;
  const ub = b.userData;
  return (
    first(ua.rendererType === VideoComponentType.Canvas, ub.rendererType === VideoComponentType.Canvas) ||
    first(!ua.isEdition, !ub.isEdition) ||
    first(!!ua.storageType, !!ub.storageType) ||
    first(MediaVideoComponents.includes(ua.rendererType as VideoComponentType), MediaVideoComponents.includes(ub.rendererType as VideoComponentType)) ||
    first(!!ua.useChromaKey, !!ub.useChromaKey) ||
    // El recorte del chroma key va justo después de lo marcado: tapa solo eso, no lo demás.
    first(ua.rendererType === VideoComponentType.ChromaKey, ub.rendererType === VideoComponentType.ChromaKey) ||
    (ua.storageType === 'db' && ub.storageType === 'db' && (ua.groupOrder ?? 0) !== (ub.groupOrder ?? 0) ? (ua.groupOrder ?? 0) - (ub.groupOrder ?? 0) : 0) ||
    (a.renderOrder !== b.renderOrder ? a.renderOrder - b.renderOrder : 0) ||
    (!ua.is3d && !ub.is3d && a.z !== b.z ? a.z - b.z : 0) ||
    (ua.date ?? 0) - (ub.date ?? 0)
  );
}

/**
 * Si un objeto (ya ordenado) necesita una escena nueva respecto del anterior:
 * cambia 2D/3D, empieza o termina un chroma key, cambia el tipo de guardado o
 * empiezan las ayudas de edicion. Cada escena limpia la profundidad, asi lo
 * de una escena siempre queda encima de la anterior.
 */
export function needsNewScene(current: { is3d: boolean; isExternal: boolean } | null, previous: RendererUserData | null, next: RendererUserData): boolean {
  if (!current || current.isExternal) {
    return true;
  }
  const wasChromaKey = previous?.rendererType === VideoComponentType.ChromaKey;
  const startOtherStorage = !!previous && previous.storageType !== next.storageType;
  const startEdition = (!previous || !previous.isEdition) && !!next.isEdition;
  return !!next.is3d !== current.is3d || next.rendererType === VideoComponentType.ChromaKey || wasChromaKey || startOtherStorage || startEdition;
}

/**
 * `renderOrder` final de un objeto dentro de su escena: posicion de la raiz
 * (de a 1000), nivel en la jerarquia de anotaciones (los hijos despues de los
 * padres), orden del grupo y orden propio. Las animaciones van encima de todo.
 */
export function computeRenderOrder(rootIndex: number, hierarchyLevel: number, userData: RendererUserData): number {
  const base = rootIndex * 1000;
  if (userData.renderingType === RenderingType.Animation) {
    return base * 1000;
  }
  return base + hierarchyLevel * 100 + (userData.groupOrder ?? 0) + (userData.originalRenderOrder ?? 0);
}
