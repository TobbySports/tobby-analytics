import { AnnotationType } from '../../../models/rendering/annotation-type.model';
import { VideoComponentType } from '../../../models/rendering/video-component-type.model';
import type { AnnotationDocument } from '../../database/annotation-database';

/** Dibujos de un solo punto: al anclarlos, su posición pasa a ser un desplazamiento desde los pies del jugador. */
const FollowsFeet: ReadonlySet<string> = new Set([
  VideoComponentType.Ring, VideoComponentType.Halo, VideoComponentType.Radar, VideoComponentType.Shape3d,
  VideoComponentType.ShapePlanar, VideoComponentType.Circle, VideoComponentType.Magnifier, VideoComponentType.Text,
  VideoComponentType.Sprite, VideoComponentType.Group,
]);

/** «Zona 14», «Tercios» y 2 más. Las piezas de un grupo que también está no se nombran. */
export function namesOf(items: readonly AnnotationDocument[]): string {
  const own = new Set(items.map((item) => item._id));
  const shown = items.filter((item) => !item.parentId || !own.has(item.parentId));
  const names = shown.slice(0, 3).map((item) => `«${item.name}»`);
  if (shown.length > names.length) return `${names.join(', ')} y ${shown.length - names.length} más`;
  return names.length > 1 ? `${names.slice(0, -1).join(', ')} y ${names.at(-1)}` : names.join('');
}

/** Dibujos que necesitan la calibración (los de la cancha) o los jugadores (los que los siguen). */
export function dependentsOf(items: readonly AnnotationDocument[], on: 'field' | 'players'): AnnotationDocument[] {
  return items.filter((item) => (on === 'field' ? item.options?.['is3d']?.checked === true : trackIdsOf(item).length > 0));
}

/** Qué dibujos dejan de verse al borrar la calibración (los de la cancha) o los jugadores (los que los siguen); `null`: ninguno. */
export function describeHidden(items: readonly AnnotationDocument[], without: 'field' | 'players'): string | null {
  const affected = dependentsOf(items, without);
  if (!affected.length) return null;
  const names = namesOf(affected);
  return without === 'field'
    ? `Hasta entonces no se verán: ${names}.`
    : `No se verán: ${names}. Al detectar otra vez los números serán otros: habrá que elegir de nuevo a sus jugadores.`;
}

/** Jugadores a los que sigue un dibujo («Tracking de Jugadores»). */
export function trackIdsOf(item: AnnotationDocument | null | undefined): string[] {
  return [...(((item?.options as Record<string, any> | undefined)?.['trackIds']?.values as string[] | undefined) ?? [])];
}

/**
 * Cambios al cambiar la lista de jugadores de un dibujo. Como la referencia, la posición
 * de un dibujo anclado se suma a la del jugador: al anclar el primero se pone en cero
 * (queda justo en sus pies) y al quitar el último vuelve al centro de la imagen.
 */
export function trackListChanges(item: AnnotationDocument | null | undefined, values: readonly string[], path = 'trackIds'): { path: string; value: unknown }[] {
  const options = item?.options as Record<string, any> | undefined;
  const before: string[] = options?.[path]?.values ?? [];
  const changes: { path: string; value: unknown }[] = [{ path, value: { ...(options?.[path] ?? {}), values: [...values] } }];
  if (item && FollowsFeet.has(item.innerType) && (before.length === 0) !== (values.length === 0)) {
    const z = options?.['position']?.z?.value ?? 0;
    const anchored = values.length > 0;
    changes.push({ path: 'position', value: { x: { value: anchored ? 0 : 8 / 9 }, y: { value: anchored ? 0 : 0.5 }, z: { value: z } } });
  }
  return changes;
}

/** Une a varios jugadores (enlace, enlace con anillos, distancia, polígono): se eligen uno tras otro. */
export function linksPlayers(items: readonly AnnotationDocument[], root: AnnotationDocument | null | undefined): boolean {
  if (!root?.options?.['isTracking']) return false;
  const joins = (item: AnnotationDocument): boolean => item.innerType === VideoComponentType.Line || item.innerType === VideoComponentType.Polygon;
  if (root.innerType !== VideoComponentType.Group) return joins(root);
  const inside = (id: string, depth: number): boolean =>
    depth < 8 && items.some((child) => child.parentId === id && (joins(child) ? !!child.options?.['isTracking']?.checked : inside(child._id, depth + 1)));
  return inside(root._id, 0);
}

/**
 * Lista después de tocar a un jugador en el video: si no estaba, se agrega; un polígono o
 * una línea con más de dos jugadores se cierra al volver a tocar el primero; tocar al
 * último lo quita (para corregir un clic de más).
 */
export function toggleTrack(values: readonly string[], trackId: string): string[] {
  const last = values[values.length - 1];
  if (last === trackId) return values.slice(0, -1);
  if (!values.includes(trackId)) return [...values, trackId];
  if (values[0] === trackId && values.length > 2) return [...values, trackId];
  return [...values];
}

/**
 * Piezas de un grupo al anclarlo: como la referencia, las que no tienen «Desvincular
 * Posición de Jugador» pasan a estar en los pies del jugador (su posición, que era donde se
 * agregó la visualización, se pone en cero); al quitar el último jugador vuelven al centro.
 */
export function groupMemberChanges(items: readonly AnnotationDocument[], item: AnnotationDocument, values: readonly string[]): { id: string; changes: { path: string; value: unknown }[] }[] {
  if (item.innerType !== VideoComponentType.Group) return [];
  const before = trackIdsOf(item);
  if ((before.length === 0) === (values.length === 0)) return [];
  const anchored = values.length > 0;
  return items
    .filter((child) => child.parentId === item._id && child.type === AnnotationType.Video && child.options && !child.options['detachTrackPosition']?.checked)
    .map((child) => {
      const z = child.options?.['position']?.z?.value ?? 0;
      return { id: child._id, changes: [{ path: 'position', value: { x: { value: anchored ? 0 : 8 / 9 }, y: { value: anchored ? 0 : 0.5 }, z: { value: z } } }] };
    });
}

/** Lo que se apoya en el césped, a los pies de quien sigue. */
const OnTheGround: ReadonlySet<string> = new Set([VideoComponentType.Ring, VideoComponentType.Halo, VideoComponentType.Radar, VideoComponentType.Circle]);

/** Cambios para devolver a los pies del jugador un anillo (o los de un grupo) que se guardó desplazado; vacío si ya lo están. */
export function toFeetChanges(items: readonly AnnotationDocument[], leader: AnnotationDocument): { id: string; path: string; value: unknown }[] {
  if (!trackIdsOf(leader).length) return [];
  const rings = [leader, ...items.filter((child) => child.parentId === leader._id)].filter((item) => OnTheGround.has(item.innerType) && !item.options?.['detachTrackPosition']?.checked);
  if (!rings.length) return [];
  // La posición de un grupo mueve también a los anillos que lleva dentro.
  return [...new Set([leader, ...rings])].flatMap((item) => {
    const at = item.options?.['position'];
    const x = at?.x?.value ?? 0;
    const y = at?.y?.value ?? 0;
    return Math.hypot(x, y) < 0.003 ? [] : [{ id: item._id, path: 'position', value: { x: { value: 0 }, y: { value: 0 }, z: { value: at?.z?.value ?? 0 } } }];
  });
}
