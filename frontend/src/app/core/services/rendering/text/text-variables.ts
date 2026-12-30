import { DistanceLabels, DistanceType, KmhToMphFactor, MetersToYardsFactor, MsToKmhFactor, SpeedLabels, SpeedType } from '../../../models/units.model';

// Variables dentro de un texto, entre signos de porcentaje. Ejemplos:
//   %timer%                    tiempo desde que aparece (m:ss)
//   %countdown.1+5:00%         cuenta regresiva con una decima, empezando en 5:00
//   %title% %notes% %tags%     datos del clip
//   %name.track-7%             nombre del jugador 7
//   %speed.kmh.1%              velocidad con un decimal
//   %distance.m.track-1.track-2.0%   distancia entre dos jugadores
//   %distance-covered.m.0%     distancia recorrida
//   %dimension.m.width.home.0% ancho del equipo local
// "default-" usa la unidad elegida en las preferencias.

export enum TextVariableType {
  Name = 'name',
  Speed = 'speed',
  Distance = 'distance',
  DistanceCovered = 'distance-covered',
  Timer = 'timer',
  Dimension = 'dimension',
  Title = 'title',
  Notes = 'notes',
  Tags = 'tags',
}

const Patterns: ReadonlyArray<[TextVariableType, RegExp]> = [
  [TextVariableType.Name, /^%name(\.track-[0-9]+)?%$/],
  [TextVariableType.Speed, /^%speed\.(default-)?(kmh|mph)(\.track-[0-9]+)?(\.(0|1|2|3))?%$/],
  // Se puede haber elegido solo uno de los dos jugadores: `.track-1.` o `..track-2`.
  [TextVariableType.Distance, /^%distance\.(default-)?(m|yd)(\.(track-[0-9]+)?\.(track-[0-9]+)?)?(\.(0|1|2|3))?%$/],
  [TextVariableType.DistanceCovered, /^%distance-covered\.(default-)?(m|yd)(\.track-[0-9]+)?(\.(0|1|2|3))?%$/],
  [TextVariableType.Timer, /^%(timer|countdown)(\.[0-3])?(\+[0-9]+:[0-9]+)?%$/],
  [TextVariableType.Dimension, /^%dimension\.(default-)?(m|yd)\.(width|length)\.(home|away)\.(0|1|2|3)%$/],
  [TextVariableType.Title, /^%title%$/],
  [TextVariableType.Notes, /^%notes%$/],
  [TextVariableType.Tags, /^%tags%$/],
];

const VariableRegex = /%[^%\s]+%/g;

export interface TextVariable {
  type: TextVariableType;
  /** El texto exacto encontrado (para reemplazarlo). */
  match: string;
  /** Usar la unidad de las preferencias. */
  useDefault: boolean;
  /** Unidad de velocidad o distancia, si aplica. */
  unit: SpeedType | DistanceType | null;
  decimals: number;
  trackId: string | null;
  toTrackId: string | null;
  countdown: boolean;
  /** Segundos a sumar al temporizador (`+m:ss`). */
  startOffsetSeconds: number;
  dimension: 'width' | 'length' | null;
  team: 'home' | 'away' | null;
}

/** Ejemplos listos para insertar desde la interfaz. */
export const TextVariableExamples = {
  name: (trackId: string | null = null) => `%name${trackId !== null ? `.track-${trackId}` : ''}%`,
  speed: (trackId: string | null = null) => `%speed.default-kmh${trackId !== null ? `.track-${trackId}` : ''}.1%`,
  distance: (from: string | null = null, to: string | null = null) => `%distance.default-m${from !== null && to !== null ? `.track-${from}.track-${to}` : ''}.0%`,
  distanceCovered: (trackId: string | null = null) => `%distance-covered.default-m${trackId !== null ? `.track-${trackId}` : ''}.0%`,
  timer: '%timer%',
  countdown: '%countdown%',
  homeWidth: '%dimension.m.width.home.0%',
  homeLength: '%dimension.m.length.home.0%',
  awayWidth: '%dimension.m.width.away.0%',
  awayLength: '%dimension.m.length.away.0%',
  title: '%title%',
  notes: '%notes%',
  tags: '%tags%',
} as const;

/** Variables reconocidas en el texto (las desconocidas quedan como estan). */
export function parseTextVariables(text: string): TextVariable[] {
  const result: TextVariable[] = [];
  for (const match of text.match(VariableRegex) ?? []) {
    const variable = parseVariable(match);
    if (variable) {
      result.push(variable);
    }
  }
  return result;
}

function parseVariable(match: string): TextVariable | null {
  const entry = Patterns.find(([, regex]) => regex.test(match));
  if (!entry) {
    return null;
  }
  const type = entry[0];
  const body = match.slice(1, -1);
  const parts = body.split('.');
  // En una distancia cuenta el lugar: puede faltar el primero o el segundo.
  const tracks = type === TextVariableType.Distance
    ? parts.slice(2, 4).map((part) => /^track-([0-9]+)$/.exec(part)?.[1] ?? null)
    : [...body.matchAll(/track-([0-9]+)/g)].map((m) => m[1]);
  const lastDigit = /\.(0|1|2|3)$/.exec(body.split('+')[0]);
  const variable: TextVariable = {
    type,
    match,
    useDefault: parts[1]?.startsWith('default-') ?? false,
    unit: null,
    decimals: 1,
    trackId: tracks[0] ?? null,
    toTrackId: tracks[1] ?? null,
    countdown: false,
    startOffsetSeconds: 0,
    dimension: null,
    team: null,
  };
  switch (type) {
    case TextVariableType.Speed:
      variable.unit = parts[1].endsWith('mph') ? SpeedType.Mph : SpeedType.Kmh;
      variable.decimals = lastDigit ? Number(lastDigit[1]) : 1;
      break;
    case TextVariableType.Distance:
    case TextVariableType.DistanceCovered:
      variable.unit = parts[1].endsWith('yd') ? DistanceType.Yards : DistanceType.Meters;
      variable.decimals = lastDigit ? Number(lastDigit[1]) : 1;
      break;
    case TextVariableType.Timer: {
      variable.countdown = body.startsWith('countdown');
      const [head, offset] = body.split('+');
      const decimals = head.split('.')[1];
      variable.decimals = decimals ? Number(decimals) : 0;
      if (offset) {
        const [minutes, seconds] = offset.split(':').map(Number);
        variable.startOffsetSeconds = (minutes || 0) * 60 + (seconds || 0);
      }
      break;
    }
    case TextVariableType.Dimension:
      variable.unit = parts[1].endsWith('yd') ? DistanceType.Yards : DistanceType.Meters;
      variable.dimension = parts[2] === 'width' ? 'width' : 'length';
      variable.team = parts[3] === 'home' ? 'home' : 'away';
      variable.decimals = Number(parts[4]);
      break;
    default:
      break;
  }
  return variable;
}

/**
 * Lo que se ve donde falta una medida (sin cancha calibrada, sin jugador...). La referencia muestra
 * «0.0», que parece una medida de verdad.
 */
export const NoMeasureText = '–';

/**
 * De donde salen los valores. Lo que depende del tracking (nombre,
 * velocidad, distancias, tamano del equipo) devuelve `null` hasta tenerlo y
 * se muestra un valor neutro.
 */
export interface TextVariableSource {
  /** Tiempo actual y rango del objeto en el timeline (ms). */
  time: number;
  startTime: number | null;
  endTime: number | null;
  title?: string | null;
  notes?: string | null;
  tags?: readonly string[] | null;
  speedUnit?: SpeedType;
  distanceUnit?: DistanceType;
  name?(trackId: string | null): string | null;
  /** m/s */
  speed?(trackId: string | null): number | null;
  /** metros */
  distance?(fromTrackId: string | null, toTrackId: string | null): number | null;
  /** metros desde que aparece el objeto */
  distanceCovered?(trackId: string | null): number | null;
  /** metros */
  teamDimension?(team: 'home' | 'away', dimension: 'width' | 'length'): number | null;
  /** En lugar de una medida que falta (por defecto, `NoMeasureText`). */
  noMeasure?: string;
}

/** m:ss con los decimales pedidos. */
export function formatTimer(seconds: number, decimals: number): string {
  // Se corta en el último decimal: redondearlo solo a él daba 5,97 → «0:05.0».
  const unit = 10 ** Math.max(0, decimals);
  const total = Math.floor(Math.max(0, seconds) * unit + 1e-6) / unit;
  const minutes = Math.floor(total / 60);
  const secs = String(Math.floor(total % 60)).padStart(2, '0');
  const fraction = decimals > 0 ? `.${total.toFixed(decimals).split('.')[1]}` : '';
  return `${minutes}:${secs}${fraction}`;
}

/** Reemplaza cada variable por su valor actual. */
export function replaceTextVariables(text: string, source: TextVariableSource, variables = parseTextVariables(text)): string {
  let output = text;
  for (const v of variables) {
    output = output.split(v.match).join(valueOf(v, source));
  }
  return output;
}

/** Sin datos se muestran los mismos textos que la referencia («Name», «Title», «Notes», «Tags»). */
function valueOf(v: TextVariable, s: TextVariableSource): string {
  switch (v.type) {
    case TextVariableType.Timer: {
      const seconds = v.countdown ? ((s.endTime ?? s.time) - s.time) / 1000 : (s.time - (s.startTime ?? 0)) / 1000;
      return formatTimer(Math.max(0, seconds) + v.startOffsetSeconds, v.decimals);
    }
    case TextVariableType.Title:
      return s.title ?? 'Title';
    case TextVariableType.Notes:
      return s.notes ?? 'Notes';
    case TextVariableType.Tags:
      return s.tags ? s.tags.join(', ') : 'Tags';
    case TextVariableType.Name:
      return s.name?.(v.trackId) ?? 'Name';
    case TextVariableType.Speed: {
      const unit = (v.useDefault ? (s.speedUnit ?? v.unit) : v.unit) as SpeedType;
      const label = SpeedLabels[unit];
      const ms = s.speed?.(v.trackId) ?? null;
      if (ms === null) return `${s.noMeasure ?? NoMeasureText} ${label}`;
      const kmh = ms * MsToKmhFactor;
      return `${(unit === SpeedType.Kmh ? kmh : kmh * KmhToMphFactor).toFixed(v.decimals)} ${label}`;
    }
    case TextVariableType.Distance:
    case TextVariableType.DistanceCovered: {
      const unit = (v.useDefault ? (s.distanceUnit ?? v.unit) : v.unit) as DistanceType;
      const meters = v.type === TextVariableType.Distance ? (s.distance?.(v.trackId, v.toTrackId) ?? null) : (s.distanceCovered?.(v.trackId) ?? null);
      return formatDistance(meters, unit, v.decimals, s.noMeasure);
    }
    case TextVariableType.Dimension: {
      const meters = s.teamDimension?.(v.team!, v.dimension!) ?? null;
      return formatDistance(meters, v.unit as DistanceType, v.decimals, s.noMeasure);
    }
  }
}

function formatDistance(meters: number | null, unit: DistanceType, decimals: number, noMeasure = NoMeasureText): string {
  const label = DistanceLabels[unit];
  if (meters === null) return `${noMeasure} ${label}`;
  const value = unit === DistanceType.Meters ? meters : meters * MetersToYardsFactor;
  return `${value.toFixed(decimals)} ${label}`;
}
