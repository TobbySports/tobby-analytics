import type { TrackRole } from '../services/automated-tracking-data.service';

// Tamano por defecto de la caja de un jugador en el preview en vivo, normalizado al frame.
// Duplicado en crates/tracking-engine/src/constants/tracking.rs.
export const DEFAULT_TRACK_BOX_WIDTH = 0.02;
export const DEFAULT_TRACK_BOX_HEIGHT = 0.07;

/**
 * Color de cada rol en los recuadros del video (paleta sin verde, como el prototipo). Los radares usan los mismos,
 * salvo que solo tienen tres colores: ahí «otro» (los porteros) va con los árbitros.
 */
export const TrackRoleColors: Readonly<Record<TrackRole, string>> = {
  team0: '#ff3b30',
  team1: '#32d2ff',
  referee: '#ffd60a',
  other: '#a0a4ab',
};
