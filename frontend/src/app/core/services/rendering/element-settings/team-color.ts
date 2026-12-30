import { colorToCss } from '../../../components/controls/edit-event';
import { TrackRoleColors } from '../../../constants/tracking-data.constants';
import { parseCssColor } from '../../../utils/color.utils';
import type { AnnotationDocument } from '../../database/annotation-database';

/** Color de Tobby: el de las marcas que no siguen a nadie, o a jugadores de equipos distintos. */
export const TobbyYellow = '#ffe60a';

/** Los que pone Tobby solo. Un color que eligió el usuario no se toca. */
const Automatic = new Set([TobbyYellow, ...Object.values(TrackRoleColors)].map((color) => color.toLowerCase()));

/** Lo que cambia en una pieza al elegir jugadores: sus partes `teamColor` toman el color de su equipo. */
export function teamColorChanges(options: Record<string, any> | null | undefined, playerColors: readonly string[]): { path: string; value: unknown }[] {
  const fields: string[] = options?.['teamColor']?.fields ?? [];
  const sameTeam = playerColors.length > 0 && playerColors.every((color) => color === playerColors[0]);
  const next = (sameTeam ? playerColors[0] : TobbyYellow).toLowerCase();
  return fields.flatMap((path) => {
    const now = parseCssColor(options![path]?.color ?? '');
    const color = now && `#${[now.r, now.g, now.b].map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')}`;
    if (!now?.a || !color || !Automatic.has(color) || color === next) return [];
    return [{ path, value: { ...options![path], color: colorToCss({ color: next, opacity: Math.round(now.a * 100) }) } }];
  });
}

/** Los mismos cambios para el dibujo y todas las piezas que lleva dentro. */
export function teamColorEdits(items: readonly AnnotationDocument[], root: AnnotationDocument, playerColors: readonly string[]): { id: string; changes: { path: string; value: unknown }[] }[] {
  const inside = new Set([root._id]);
  // Los hijos pueden venir antes que su padre: se repite hasta que no entra ninguno más.
  for (let size = 0; size !== inside.size; ) {
    size = inside.size;
    for (const item of items) if (item.parentId && inside.has(item.parentId)) inside.add(item._id);
  }
  return items.filter((item) => inside.has(item._id))
    .map((item) => ({ id: item._id, changes: teamColorChanges(item.options, playerColors) }))
    .filter(({ changes }) => changes.length > 0);
}
