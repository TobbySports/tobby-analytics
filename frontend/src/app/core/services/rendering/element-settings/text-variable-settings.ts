import { DecimalsType, DimensionType, DistanceType, SpeedType, TeamType } from '../../../models/units.model';
import { parseTextVariables, TextVariableType, type TextVariable } from '../text/text-variables';
import type { SettingsControl } from './element-settings.model';

// Sección «Variables» de un texto, como la referencia (text-variables.component):
// una sección por cada variable con ajustes (Nombre 1, Velocidad 1, ...) y
// sus controles; al cambiar un control se reescribe esa variable en el texto.

export interface TextVariableGroup {
  /** 'speed-0', 'timer-1'... */
  id: string;
  label: string;
  variable: TextVariable;
  /** Cuál de las apariciones de ese mismo texto de variable es. */
  occurrence: number;
  controls: SettingsControl[];
  /** Valor de cada control (por id). */
  values: Record<string, unknown>;
}

/** Unidades de la secuencia (para «La del lienzo»). */
export interface CanvasUnits {
  speedUnit: SpeedType;
  distanceUnit: DistanceType;
}

const Decimals = [DecimalsType.None, DecimalsType.Tenths, DecimalsType.Hundredths, DecimalsType.Thousands];
const DecimalsOptions = [
  { id: DecimalsType.None, label: 'Ninguno' },
  { id: DecimalsType.Tenths, label: '.0' },
  { id: DecimalsType.Hundredths, label: '.00' },
  { id: DecimalsType.Thousands, label: '.000' },
];
const NoTrack = { id: '', label: 'Ninguno' };
const dropdown = (id: string, label: string, options: { id: string; label: string }[]): SettingsControl => ({ id, label, type: 'Dropdown', values: { options } });

const track = (id: string | null) => (id ? `track-${id}` : '');
/** Los jugadores del seguimiento; el que ya no existe (se borró o se unió) queda marcado. */
const trackOptions = (tracks: readonly { id: string; label: string }[], current: string | null) =>
  [NoTrack, ...(current && !tracks.some((v) => v.id === track(current)) ? [{ id: track(current), label: `Jugador ${current} (ya no está)` }] : []), ...tracks];

/** Las secciones de las variables de un texto (título, notas y etiquetas no tienen ajustes). */
export function textVariableGroups(text: string, tracks: readonly { id: string; label: string }[] = []): TextVariableGroup[] {
  const counters = new Map<TextVariableType, number>();
  const seen = new Map<string, number>();
  const groups: TextVariableGroup[] = [];
  for (const variable of parseTextVariables(text)) {
    const occurrence = seen.get(variable.match) ?? 0;
    seen.set(variable.match, occurrence + 1);
    const i = counters.get(variable.type) ?? 0;
    const build = (prefix: string, label: string, controls: SettingsControl[], values: Record<string, unknown>) => {
      counters.set(variable.type, i + 1);
      groups.push({ id: `${prefix}-${i}`, label: `${label} ${i + 1}`, variable, occurrence, controls, values });
    };
    const decimals = Decimals[variable.decimals] ?? DecimalsType.None;
    switch (variable.type) {
      case TextVariableType.Name:
        build('name', 'Nombre', [dropdown(`name-track-${i}`, 'Jugador', trackOptions(tracks, variable.trackId))], { [`name-track-${i}`]: track(variable.trackId) });
        break;
      case TextVariableType.Speed:
        build('speed', 'Velocidad', [
          dropdown(`speed-track-${i}`, 'Jugador', trackOptions(tracks, variable.trackId)),
          dropdown(`speed-unit-${i}`, 'Unidad de Velocidad', [{ id: '', label: 'La del lienzo' }, { id: SpeedType.Kmh, label: 'Km/h' }, { id: SpeedType.Mph, label: 'Mph' }]),
          dropdown(`speed-decimals-${i}`, 'Decimales', DecimalsOptions),
        ], { [`speed-track-${i}`]: track(variable.trackId), [`speed-unit-${i}`]: variable.useDefault ? '' : variable.unit, [`speed-decimals-${i}`]: decimals });
        break;
      case TextVariableType.Distance:
        build('distance', 'Distancia', [
          dropdown(`distance-from-track-${i}`, 'Desde Jugador', trackOptions(tracks, variable.trackId)),
          dropdown(`distance-to-track-${i}`, 'A Jugador', trackOptions(tracks, variable.toTrackId)),
          dropdown(`distance-unit-${i}`, 'Unidad de Distancia', [{ id: '', label: 'La del lienzo' }, { id: DistanceType.Meters, label: 'Metros' }, { id: DistanceType.Yards, label: 'Yardas' }]),
          dropdown(`distance-decimals-${i}`, 'Decimales', DecimalsOptions),
        ], {
          [`distance-from-track-${i}`]: track(variable.trackId), [`distance-to-track-${i}`]: track(variable.toTrackId),
          [`distance-unit-${i}`]: variable.useDefault ? '' : variable.unit, [`distance-decimals-${i}`]: decimals,
        });
        break;
      case TextVariableType.DistanceCovered:
        build('distance-covered', 'Distancia Recorrida', [
          dropdown(`distance-covered-track-${i}`, 'Jugador', trackOptions(tracks, variable.trackId)),
          dropdown(`distance-covered-unit-${i}`, 'Unidad de Distancia', [{ id: '', label: 'La del lienzo' }, { id: DistanceType.Meters, label: 'Metros' }, { id: DistanceType.Yards, label: 'Yardas' }]),
          dropdown(`distance-covered-decimals-${i}`, 'Decimales', DecimalsOptions),
        ], { [`distance-covered-track-${i}`]: track(variable.trackId), [`distance-covered-unit-${i}`]: variable.useDefault ? '' : variable.unit, [`distance-covered-decimals-${i}`]: decimals });
        break;
      case TextVariableType.Timer:
        build('timer', 'Cronómetro', [
          { id: `countdown-${i}`, label: 'Cuenta Atrás', type: 'Checkbox', values: {} },
          dropdown(`timer-decimals-${i}`, 'Decimales', DecimalsOptions),
          {
            id: `start-time-${i}`, label: 'Tiempo Inicial', type: 'Positional', values: {
              x: { unit: 'Minutes', label: '', min: 0, max: 99, step: 1, decimals: 0 },
              y: { unit: 'Seconds', label: '', min: 0, max: 59, step: 1, decimals: 0 },
            },
          },
        ], {
          [`countdown-${i}`]: variable.countdown, [`timer-decimals-${i}`]: decimals,
          [`start-time-${i}`]: { x: Math.floor(variable.startOffsetSeconds / 60), y: variable.startOffsetSeconds % 60 },
        });
        break;
      case TextVariableType.Dimension:
        build('dimension', 'Dimensión', [
          dropdown(`dimension-unit-${i}`, 'Unidad de Distancia', [{ id: DistanceType.Meters, label: 'Metros' }, { id: DistanceType.Yards, label: 'Yardas' }]),
          dropdown(`dimension-type-${i}`, 'Dimensión', [{ id: DimensionType.Width, label: 'Ancho' }, { id: DimensionType.Length, label: 'Longitud' }]),
          dropdown(`dimension-team-${i}`, 'Equipo', [{ id: TeamType.Home, label: 'Local' }, { id: TeamType.Away, label: 'Visitante' }]),
          dropdown(`dimension-decimals-${i}`, 'Decimales', DecimalsOptions),
        ], {
          [`dimension-unit-${i}`]: variable.unit, [`dimension-type-${i}`]: variable.dimension, [`dimension-team-${i}`]: variable.team, [`dimension-decimals-${i}`]: decimals,
        });
        break;
      default:
        break;
    }
  }
  return groups;
}

/** Valores por defecto de cada control (lo que pone «Restablecer», como la referencia). */
export function textVariableDefaults(group: TextVariableGroup): Record<string, unknown> {
  const values: Record<string, unknown> = {};
  for (const control of group.controls) {
    if (control.type === 'Checkbox') values[control.id] = false;
    else if (control.type === 'Positional') values[control.id] = { x: 0, y: 0 };
    else if (control.id.includes('decimals')) values[control.id] = DecimalsType.None;
    else if (control.id.startsWith('dimension-type')) values[control.id] = DimensionType.Length;
    else if (control.id.startsWith('dimension-team')) values[control.id] = TeamType.Home;
    else values[control.id] = '';
  }
  return values;
}

/** El texto de una variable con estos valores (como `_getTextFromGroup` de la referencia). */
export function textVariableText(group: TextVariableGroup, values: Record<string, unknown>, units: CanvasUnits): string {
  const ordered = group.controls.map((control) => values[control.id]);
  const decimals = (value: unknown) => `.${Math.max(0, Decimals.indexOf(value as DecimalsType))}`;
  const trackPart = (value: unknown) => (value ? `.${value}` : '');
  switch (group.variable.type) {
    case TextVariableType.Name:
      return `%name${trackPart(ordered[0])}%`;
    case TextVariableType.Speed: {
      const unit = ordered[1] as string;
      const mph = unit ? unit === SpeedType.Mph : units.speedUnit === SpeedType.Mph;
      return `%speed.${unit ? '' : 'default-'}${mph ? 'mph' : 'kmh'}${trackPart(ordered[0])}${decimals(ordered[2])}%`;
    }
    case TextVariableType.Distance: {
      const [from, to, unit] = ordered as string[];
      const fromText = from ? `.${from}` : to ? '.' : '';
      const toText = to ? `.${to}` : from ? '.' : '';
      const yards = unit ? unit === DistanceType.Yards : units.distanceUnit === DistanceType.Yards;
      return `%distance.${unit ? '' : 'default-'}${yards ? 'yd' : 'm'}${fromText}${toText}${decimals(ordered[3])}%`;
    }
    case TextVariableType.DistanceCovered: {
      const unit = ordered[1] as string;
      const yards = unit ? unit === DistanceType.Yards : units.distanceUnit === DistanceType.Yards;
      return `%distance-covered.${unit ? '' : 'default-'}${yards ? 'yd' : 'm'}${trackPart(ordered[0])}${decimals(ordered[2])}%`;
    }
    case TextVariableType.Timer: {
      const start = (ordered[2] as { x: number; y: number } | undefined) ?? { x: 0, y: 0 };
      return `%${ordered[0] ? 'countdown' : 'timer'}${decimals(ordered[1])}+${start.x}:${start.y}%`;
    }
    case TextVariableType.Dimension: {
      const unit = ordered[0] as string;
      const yards = unit ? unit === DistanceType.Yards : units.distanceUnit === DistanceType.Yards;
      const width = !ordered[1] || ordered[1] === DimensionType.Width;
      const home = !ordered[2] || ordered[2] === TeamType.Home;
      return `%dimension.${yards ? 'yd' : 'm'}.${width ? 'width' : 'length'}.${home ? 'home' : 'away'}${decimals(ordered[3])}%`;
    }
    default:
      return group.variable.match;
  }
}

/** Reemplaza la n-ésima aparición de `search` (como la referencia). */
export function replaceNthOccurrence(text: string, search: string, n: number, replacement: string): string {
  let index = -1;
  for (let i = 0; i <= n; i++) {
    index = text.indexOf(search, index + 1);
    if (index < 0) return text;
  }
  return text.slice(0, index) + replacement + text.slice(index + search.length);
}

/** El texto completo con una variable cambiada. */
export function updateTextVariable(text: string, group: TextVariableGroup, values: Record<string, unknown>, units: CanvasUnits): string {
  return replaceNthOccurrence(text, group.variable.match, group.occurrence, textVariableText(group, values, units));
}
