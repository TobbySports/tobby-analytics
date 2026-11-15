import { VideoComponentType } from '../../models/rendering/video-component-type.model';

export type DrawingOptionValue = number | string | boolean;
export interface DrawingOptionField {
  key: string;
  label: string;
  kind: 'number' | 'select' | 'boolean';
  min?: number;
  max?: number;
  step?: number;
  choices?: readonly { value: string; label: string }[];
  /** Valor que se muestra (y se crea al editar) en dibujos guardados antes de que existiera la opción. */
  fallback?: DrawingOptionValue;
  /** Aclaración corta bajo el control. */
  hint?: string;
  /** Se muestra = guardado × factor (ej. radianes → grados). min/max van en lo que se muestra. */
  factor?: number;
}

const number = (key: string, label: string, min: number, max: number, step = 0.01, extra: Partial<DrawingOptionField> = {}): DrawingOptionField =>
  ({ key, label, kind: 'number', min, max, step, ...extra });
const choice = (key: string, label: string, choices: readonly (readonly [string, string])[], extra: Partial<DrawingOptionField> = {}): DrawingOptionField =>
  ({ key, label, kind: 'select', choices: choices.map(([value, text]) => ({ value, label: text })), ...extra });
const check = (key: string, label: string, extra: Partial<DrawingOptionField> = {}): DrawingOptionField => ({ key, label, kind: 'boolean', ...extra });
const fills = [['solid', 'Pleno'], ['stripes', 'Rayas'], ['squared', 'Cuadros']] as const;
const arrows = [['static', 'Continua'], ['dashed', 'Discontinua'], ['dynamic', 'Con flechas']] as const;

/** Ajustes compartidos por todo lo que se dibuja como línea (línea, polígono, mano alzada). */
const fadeIn = number('tOpacity', 'Fundido', 0, 1, 0.01, { fallback: 0, hint: 'La línea aparece de a poco desde el inicio' });
const arrowWidth = number('arrowMultiplier', 'Ancho de punta', 0, 10, 0.1, { hint: 'Menos de 1 = sin punta' });
const thickness3d = number('thicknessMultiplier', 'Grosor', 0, 10, 0.1, { fallback: 1, hint: 'Volumen sobre el césped (sólo en 3D)' });
const edgeFade = number('edgeOpacity', 'Desvanecido de los extremos', 0, 1, 0.01, { hint: 'Cuánto del largo tarda en aparecer (y en irse, sin punta)' });
const visibleLength = number('tMax', 'Longitud visible', 0.05, 1, 0.01, { fallback: 1, hint: '1 = la línea completa' });
const planar = check('isPlanar', 'Plana sobre el césped (sin grosor)', { fallback: false });
const fixedArrow = check('fixedArrow', 'Punta visible mientras se dibuja', { fallback: true });

/** Ajustes propios de cada figura. Los campos comunes se editan en el inspector principal. */
const Fields: Readonly<Partial<Record<VideoComponentType, readonly DrawingOptionField[]>>> = {
  [VideoComponentType.Circle]: [
    number('radius.x', 'Radio horizontal', 0.001, 2, 0.001), number('radius.y', 'Radio vertical', 0.001, 2, 0.001),
    choice('fillType', 'Relleno', fills), number('fillSize', 'Tamaño del patrón', 0.001, 5, 0.001),
    number('fillRotation', 'Giro del patrón', -180, 180, 1, { factor: 180 / Math.PI }),
  ],
  [VideoComponentType.ShapePlanar]: [
    number('size.x', 'Ancho', 0.002, 4, 0.001), number('size.y', 'Alto', 0.002, 4, 0.001),
    choice('shapeType', 'Forma', [['rectangle', 'Rectángulo'], ['triangle', 'Triángulo'], ['hexagon', 'Hexágono'], ['circle', 'Círculo']]),
    number('borderRadius', 'Esquinas redondeadas', 0, 0.5, 0.01), check('isGradient', 'Degradado'),
    number('fade', 'Desvanecimiento', 0, 1, 0.01),
  ],
  [VideoComponentType.Line]: [
    choice('arrowType', 'Tipo de línea', arrows), fadeIn, arrowWidth, thickness3d,
    number('height', 'Altura', 0, 2, 0.01, { fallback: 0, hint: 'Arco del pase (en 3D, altura sobre el césped)' }),
    number('heightCenter', 'Punto más alto', -1, 1, 0.01, { fallback: 0, hint: '-1 sale arriba, 1 llega arriba (sólo en 3D)' }),
    number('curvature', 'Curvatura', -2, 2, 0.01, { fallback: 0 }), number('dashSize', 'Longitud de guiones', 0.1, 20, 0.1),
    edgeFade, visibleLength, check('closed', 'Cerrar recorrido'), fixedArrow, planar,
  ],
  [VideoComponentType.Polygon]: [
    choice('arrowType', 'Tipo de línea', arrows), fadeIn, arrowWidth, thickness3d,
    number('dashSize', 'Longitud de guiones', 0.1, 20, 0.1), edgeFade, visibleLength,
    check('closed', 'Cerrar recorrido'), choice('fillType', 'Relleno', fills),
    number('fillSize', 'Tamaño del patrón', 0.001, 5, 0.001), number('fillRotation', 'Giro del patrón', -180, 180, 1, { factor: 180 / Math.PI }), planar,
  ],
  [VideoComponentType.Freehand]: [
    check('hasArrow', 'Con flecha al final'), check('isDashed', 'Línea discontinua'), fadeIn, number('arrowMultiplier', 'Ancho de punta', 0, 10, 0.1), thickness3d,
    number('dashSize', 'Longitud de guiones', 0.1, 20, 0.1), edgeFade, fixedArrow, planar,
  ],
  [VideoComponentType.Text]: [
    choice('textAlign', 'Alineación', [['left', 'Izquierda'], ['center', 'Centro'], ['right', 'Derecha']]),
    number('maxWidth', 'Ancho máximo', 0.05, 5, 0.01), number('letterSpacing', 'Espacio entre letras', -0.2, 0.5, 0.01),
    number('lineHeight', 'Interlineado', 0.5, 3, 0.01), number('outlineWidth', 'Ancho del contorno', 0, 0.2, 0.001),
    number('outlineBlur', 'Suavizado del contorno', 0, 0.2, 0.001),
    number('outlineOffsetX', 'Sombra horizontal', -0.2, 0.2, 0.001, { fallback: 0 }),
    number('outlineOffsetY', 'Sombra vertical', -0.2, 0.2, 0.001, { fallback: 0 }),
    choice('fontTypeface', 'Peso de letra', [['regular', 'Normal'], ['bold', 'Negrita']], { fallback: 'regular' }),
  ],
  [VideoComponentType.Sprite]: [number('sizeAll', 'Tamaño de imagen', 0.01, 5, 0.01)],
  [VideoComponentType.Ring]: [
    number('radius', 'Radio', 0.001, 2, 0.001), number('segments', 'Arcos', 0, 64, 1),
    number('gap', 'Separación de arcos', 0, 10, 0.01), number('height', 'Altura 3D', 0, 2, 0.01),
  ],
  [VideoComponentType.Halo]: [
    number('radius', 'Radio', 0.001, 2, 0.001), number('height', 'Altura', 0, 2, 0.01),
    number('heightOpacity', 'Opacidad vertical', 0, 1, 0.01), number('fade', 'Desvanecimiento', 0, 1, 0.01),
  ],
  [VideoComponentType.Radar]: [number('radius', 'Radio', 0.001, 2, 0.001)],
  [VideoComponentType.Shape3d]: [
    choice('type', 'Forma 3D', [['cube', 'Cubo'], ['sphere', 'Esfera'], ['cylinder', 'Cilindro']]),
    number('size.x', 'Ancho', 0.001, 4, 0.001), number('size.y', 'Alto', 0.001, 4, 0.001),
    number('size.z', 'Profundidad', 0.001, 4, 0.001),
  ],
  [VideoComponentType.Magnifier]: [
    number('radius', 'Tamaño de lupa', 0.02, 4, 0.001), number('zoom', 'Aumento', 0, 1.5, 0.01),
    number('strokeWidth', 'Ancho del borde', 0.005, 0.1, 0.001), number('shadowWidth', 'Ancho de la sombra', 0, 0.05, 0.001),
  ],
  [VideoComponentType.Dragger]: [
    number('threshold', 'Detección del césped', 0, 1, 0.01), number('smoothing', 'Suavizado del recorte', 0, 0.5, 0.01),
    number('sourceOpacity', 'Opacidad del origen', 0, 1, 0.01), number('fade', 'Desvanecimiento', 0, 1, 0.01),
    number('sizeFactor', 'Tamaño del recorte', 0.1, 4, 0.01), number('scaleFactor', 'Escala del jugador', 0.1, 4, 0.01),
  ],
};

export function drawingOptionFields(type: VideoComponentType): readonly DrawingOptionField[] { return Fields[type] ?? []; }

const Degrees = 180 / Math.PI;

/** Ajustes que tienen todos los dibujos (además de posición, escala, giro y tiempos del inspector). */
const CommonFields: readonly DrawingOptionField[] = [
  number('anchorPointVisualization.x', 'Punto de anclaje X', -2, 2, 0.001, { fallback: 0, hint: 'Centro para girar y escalar' }),
  number('anchorPointVisualization.y', 'Punto de anclaje Y', -2, 2, 0.001, { fallback: 0 }),
  check('isSelectable', 'Se puede seleccionar en el lienzo', { fallback: true }),
];

/** Sólo con perspectiva 3D: en 2D no tienen efecto. */
const Common3dFields: readonly DrawingOptionField[] = [
  number('position.z', 'Altura (Z)', -5, 5, 0.001, { fallback: 0 }),
  number('rotation3d.x', 'Inclinación X', -360, 360, 1, { fallback: 0, factor: Degrees }),
  number('rotation3d.y', 'Inclinación Y', -360, 360, 1, { fallback: 0, factor: Degrees }),
];

export function commonOptionFields(options: Record<string, any> | null | undefined): readonly DrawingOptionField[] {
  return options?.['is3d']?.checked ? [...CommonFields, ...Common3dFields] : CommonFields;
}

/** Sólo recorre campos declarados; nunca acepta rutas arbitrarias del usuario. */
export function drawingOptionValue(options: Record<string, any>, field: DrawingOptionField): DrawingOptionValue | null {
  const parts = field.key.split('.');
  let node: any = options;
  for (const part of parts) node = node?.[part];
  const value = node?.[field.kind === 'boolean' ? 'checked' : field.kind === 'select' ? 'selected' : 'value'];
  if (typeof value === (field.kind === 'boolean' ? 'boolean' : field.kind === 'select' ? 'string' : 'number'))
    return field.kind === 'number' && field.factor ? Math.round(value * field.factor * 1e6) / 1e6 : value;
  return node === undefined ? (field.fallback ?? null) : null;
}

export function setDrawingOption(options: Record<string, any>, field: DrawingOptionField, value: DrawingOptionValue): void {
  const parts = field.key.split('.');
  let parent: any = options;
  for (const part of parts.slice(0, -1)) parent = parent?.[part];
  const leaf = parts[parts.length - 1];
  // Dibujos guardados antes de que existiera la opción: se crea con su valor por defecto.
  if (parent && typeof parent === 'object' && parent[leaf] === undefined && field.fallback !== undefined) parent[leaf] = {};
  const node = parent?.[leaf];
  if (!node || typeof node !== 'object') throw new Error(`La opción ${field.label} no está disponible`);
  if (field.kind === 'number') {
    if (typeof value !== 'number' || !Number.isFinite(value) || value < field.min! || value > field.max!
      || (field.step === 1 && !Number.isInteger(value))) throw new Error(`Valor inválido para ${field.label}`);
    node.value = field.factor ? value / field.factor : value;
  } else if (field.kind === 'select') {
    if (typeof value !== 'string' || !field.choices?.some(choice => choice.value === value)) throw new Error(`Opción inválida para ${field.label}`);
    node.selected = value;
  } else {
    if (typeof value !== 'boolean') throw new Error(`Valor inválido para ${field.label}`);
    node.checked = value;
  }
}
