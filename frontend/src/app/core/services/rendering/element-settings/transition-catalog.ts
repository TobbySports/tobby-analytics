import type { CatalogTransition, SettingsControl, TransitionCatalog } from './element-settings.model';
import { choice, color, pair, slider } from './settings-panel';

// Animaciones que se pueden añadir a un dibujo y con qué se ajusta cada una. Los `id`, y las rutas de lo que
// mueven, están en los proyectos guardados: no se cambian.

const HalfSecond = 500;
const axes = (x: number, y: number, z: number) => ({ x: { value: x }, y: { value: y }, z: { value: z } });

/** Una propiedad que va de un valor a otro al entrar, y al revés al salir. */
interface Movement {
  id: string;
  name: string;
  /** Nombre del ajuste que mueve y dónde se guarda. */
  target: string;
  /** Al entrar va del valor de abajo al normal (`grows`) o se quita lo añadido. */
  grows?: boolean;
  /** El dibujo lleva la cuenta por separado al entrar y al salir. */
  container: string | { in: string; out: string };
  data?: unknown;
}

const Sparkle = {
  options: {
    sprite: { path: 'app:visualizations/sparkle.apng', filterType: 'Image' },
    color: { color: '#ffffff' },
    duration: { value: 1000 },
    orientation: { selected: 'billboard' },
    sizeAll: { value: 0.3 },
  },
};

const Common: readonly Movement[] = [
  { id: 'fade', name: 'Fundido', target: 'fade', container: 'opacity', grows: true },
  { id: 'scale', name: 'Escala', target: 'scale', container: 'scale', grows: true, data: axes(0, 0, 1) },
  { id: 'position', name: 'Desplazamiento', target: 'position', container: 'position', data: axes(0, 0, 0) },
  { id: 'rotation', name: 'Giro', target: 'rotation', container: 'rotation', data: axes(0, 0, 0) },
  { id: 'sprite', name: 'Destello', target: 'sprite', container: { in: 'sprite', out: 'sprite' }, data: Sparkle },
];

/** Las de un tipo de dibujo. */
const Own: Readonly<Record<string, Movement>> = {
  Line: { id: 'line-curve', name: 'Trazado de la línea', target: 'lineCurve', container: { in: 'curveIn', out: 'curveOut' } },
  Curve: { id: 'curve-points', name: 'Trazado a mano', target: 'curve', container: { in: 'curveIn', out: 'curveOut' } },
  Dragger: { id: 'dragger-move', name: 'Arrastre', target: 'draggerMove', container: { in: 'moveIn', out: 'moveOut' } },
  Halo: { id: 'halo-fade', name: 'Brillo del halo', target: 'haloFade', container: 'haloFade', data: { value: 1 } },
  Ring: { id: 'ring-width', name: 'Grosor del anillo', target: 'ringWidth', container: 'width', data: { value: 1 } },
  ShapePlanar: { id: 'shape-stroke', name: 'Grosor del borde', target: 'shapeStroke', container: 'stroke', data: { value: 15 } },
  FieldRadar: { id: 'camera-position', name: 'Movimiento de cámara', target: 'cameraPosition', container: { in: 'cameraPosition', out: 'cameraPosition' }, data: axes(0, 0, 0) },
};

function once(movement: Movement, type: 'in' | 'out'): CatalogTransition {
  const { id, target, container, data } = movement;
  const separate = typeof container !== 'string';
  // Con cuenta aparte siempre avanza de 0 a 1; si no, al salir se recorre al revés.
  const forward = separate || !!movement.grows === (type === 'in');
  return {
    id, type, duration: HalfSecond,
    targetParams: [{ id: target, from: forward ? 0 : 1, to: forward ? 1 : 0, container: separate ? container[type] : container, key: '', ...(data !== undefined && { data: structuredClone(data) }) }],
  };
}

/** Una que se repite mientras el dibujo se ve: va y vuelve, o da vueltas. */
function repeated(id: string, target: string, container: string, data: unknown, { from = 0, to = 1, turns = false } = {}): CatalogTransition {
  return {
    id, type: 'loop', duration: turns ? 3000 : HalfSecond, loop: true, direction: turns ? 'normal' : 'alternate', offsetFactor: 0, amplitudeFactor: 1,
    targetParams: [{ id: target, from, to, container, key: '', data }],
  };
}

const EachAxis = [['x', axes(1, 0, 0)], ['y', axes(0, 1, 0)], ['z', axes(0, 0, 1)]] as const;
const BackToNormal = { from: 1, to: 0 };
const throb = (type: string) => {
  const { id, target, container } = Own[type];
  return [repeated(id, target, container as string, { value: 1 }, BackToNormal)];
};

const byType = (type: 'in' | 'out') => ({
  common: Common.map((movement) => once(movement, type)),
  ...Object.fromEntries(Object.entries(Own).map(([name, movement]) => [name, [once(movement, type)]])),
});

export const Transitions: TransitionCatalog = {
  In: byType('in'),
  Out: byType('out'),
  Loop: {
    common: [
      ...EachAxis.map(([axis, data]) => repeated(`position-${axis}`, 'position', 'position', data, BackToNormal)),
      ...EachAxis.map(([axis, data]) => repeated(`rotation-${axis}`, 'rotation', 'rotation', { ...data, loop: true }, { to: Math.PI * 2, turns: true })),
      repeated('scale-xy', 'scale', 'scale', { ...axes(1, 1, 0), loop: true }),
      ...EachAxis.map(([axis, data]) => repeated(`scale-${axis}`, 'scale', 'scale', { ...data, loop: true })),
    ],
    Ring: throb('Ring'),
    Halo: throb('Halo'),
    ShapePlanar: throb('ShapePlanar'),
  },
};

export const TransitionNames: Readonly<Record<string, string>> = {
  ...Object.fromEntries([...Common, ...Object.values(Own)].map(({ id, name }) => [id, name])),
  ...Object.fromEntries(EachAxis.flatMap(([axis]) => [[`position-${axis}`, `Desplazamiento ${axis.toUpperCase()}`], [`rotation-${axis}`, `Giro ${axis.toUpperCase()}`], [`scale-${axis}`, `Escala ${axis.toUpperCase()}`]])),
  'scale-xy': 'Escala completa',
};

// -- Ajustes de cada animación ------------------------------------------------------------------------------

const Data = 'targetParams[0].data';
const byAxis = (label: string, min: number, max: number) => (['x', 'y', 'z'] as const).map((axis) => slider(`${Data}.${axis}.value`, `${label} ${axis.toUpperCase()}`, [min, max], 0.01, { value: 0 }));
const single = (label: string, limit: number) => [slider(`${Data}.value`, label, [-limit, limit], 0.01, { value: 0 })];
const angle = { unit: 'Degree', value: 0, min: -180, max: 180, step: 1, decimals: 0 } as const;
const where = { unit: 'NoUnit', value: 0, min: -1, max: 2, step: 0.01, decimals: 2 } as const;
const percent = (id: string, label: string, value?: number) => slider(`${Data}.${id}.value`, label, [1, 500], 1, { unit: 'Percentage', value });

const Images = {
  sparkle: 'Destello', 'sparkle-2': 'Destello 2', paintbrush: 'Pincel', circle: 'Círculo', 'circle-2': 'Círculo 2',
  explosion: 'Explosión', 'explosion-2': 'Explosión 2', 'explosion-3': 'Explosión 3', 'magic-2': 'Magia', shape: 'Forma', 'shape-2': 'Forma 2',
};

/** Lo que tienen todas: cuánto duran y, si se repiten, cuánto se mueven. */
export const EntranceControls: readonly SettingsControl[] = [slider('duration', 'Duración', [0, 2], 0.1, { unit: 'Seconds', value: HalfSecond })];
export const RepeatControls: readonly SettingsControl[] = [
  slider('duration', 'Cada', [0, 5], 0.1, { unit: 'Seconds', value: HalfSecond }),
  slider('amplitudeFactor', 'Cuánto se mueve', [0, 100], 1, { unit: 'Percentage', value: 0 }),
  slider('offsetFactor', 'Empezar más adelante', [-100, 100], 1, { unit: 'Percentage', value: 0 }),
];

/** Los propios de cada una, por su `id`. */
export const TransitionControls: Readonly<Record<string, readonly SettingsControl[]>> = {
  position: [pair(Data, 'Desde dónde', where, where), slider(`${Data}.z.value`, 'Altura (3D)', [-0.5, 0.5], 0.01, { value: 0 })],
  rotation: [slider(`${Data}.z.value`, 'Giro', [-180, 180], 1, { unit: 'Degree', value: 0 }), pair(Data, 'Inclinación (3D)', angle, angle)],
  scale: [percent('all', 'Tamaño', 1), percent('x', 'Ancho'), percent('y', 'Alto'), percent('z', 'Profundidad (3D)')],
  sprite: [
    choice(`${Data}.options.sprite.path`, 'Imagen', Object.fromEntries(Object.entries(Images).map(([file, name]) => [`app:visualizations/${file}.apng`, name]))),
    color(`${Data}.options.color.color`, 'Color'),
    slider(`${Data}.options.sizeAll.value`, 'Tamaño', [1, 200], 1, { unit: 'Percentage', value: 1 }),
    choice(`${Data}.options.orientation`, 'Orientación', { billboard: 'De frente', perspective: 'En la cancha' }),
  ],
  'halo-fade': single('Difuminado', 3),
  'ring-width': single('Ancho', 5),
  'shape-stroke': single('Ancho', 1),
  'camera-position': byAxis('Cámara', -1, 1),
};
