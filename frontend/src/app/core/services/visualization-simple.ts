import type { BuiltinPresetItem, BuiltinVisualization } from './visualization-catalog';
import { VisualizationGroupType } from '../../features/visualizations/models/visualization-group.model';

type Options = Record<string, any>;
/** Qué piezas quedan (por el final de su clave) y lo que cambia de cada una. */
type Pieces = Readonly<Record<string, Options>>;

const Yellow = 'rgba(255, 230, 10, 0.95)';
const still = { transitionsLoop: { values: [] } };
/** 1,2 m de radio y unos 3 px de trazo cuando el jugador mide lo normal en una cámara táctica. */
const thin = { ...still, segments: { value: 0 }, gap: { value: 0 }, radius: { value: 0.0467 }, width: { value: 0.9 }, height: { value: 0 }, color: { color: Yellow } };
const dashed = { ...thin, segments: { value: 14 }, gap: { value: 0.6 }, width: { value: 1.1 } };
const link = { color: { color: Yellow }, widthMultiplier: { value: 0.2 }, thicknessMultiplier: { value: 0 }, edgeOpacity: { value: 0 } };

function pick(source: BuiltinVisualization, id: string, name: string, pieces: Pieces): BuiltinVisualization {
  const items = source.items.flatMap((item): BuiltinPresetItem[] => {
    const key = Object.keys(pieces).find((end) => item.key.endsWith(end));
    if (key === undefined) return [];
    return [{ ...item, name: item.parentKey ? item.name : name, options: { ...structuredClone(item.options), ...structuredClone(pieces[key]) } }];
  });
  const kept = new Set(items.map((item) => item.key));
  for (const item of items) if (item.parentKey && !kept.has(item.parentKey)) item.parentKey = null;
  return { ...source, id, name, items, description: 'Trazo fino, como en la barra de dibujo.', categories: [VisualizationGroupType.RingVizs] };
}

/** La pieza sola, sin su grupo: hereda de él el lugar, la inclinación y la entrada. */
function alone(source: BuiltinVisualization, groupEnd: string, pieceEnd: string, id: string, name: string, options: Options): BuiltinVisualization {
  const group = source.items.find((item) => item.key.endsWith(groupEnd))!;
  const own = Object.fromEntries(['position', 'rotation2d', 'rotation3d', 'hasTransitionIn', 'transitionsIn', 'hasTransitionOut', 'transitionsOut'].map((key) => [key, group.options[key]]));
  const result = pick(source, id, name, { [pieceEnd]: { ...own, ...options } });
  result.items[0] = { ...result.items[0], name, favoriteOptionIds: [...result.items[0].favoriteOptionIds, 'trackIds'] };
  return result;
}

/**
 * Las marcas de trazo fino de la barra flotante. Se arman con piezas del catálogo, así que se
 * insertan, siguen a los jugadores y se editan igual que las demás.
 */
export function simpleVisualizations(catalog: readonly BuiltinVisualization[]): BuiltinVisualization[] {
  const find = (id: string) => catalog.find((v) => v.id === id);
  const linked = find('builtin|link-ring-1');
  const named = find('builtin|id-ring-1');
  const spot = find('builtin|spotlight-1');
  const list: BuiltinVisualization[] = [];
  if (linked) {
    list.push(
      alone(linked, '|ring-group', '|ring-outer', 'builtin|simple-ring', 'Anillo', thin),
      alone(linked, '|ring-group', '|ring-outer', 'builtin|simple-ring-dashed', 'Anillo punteado', dashed),
      pick(linked, 'builtin|simple-link-ring', 'Enlace + Anillo', { '-1|group': {}, '|ring-group': {}, '|ring-outer': thin, '|line': link }),
      pick(linked, 'builtin|simple-link-ring-dashed', 'Enlace punteado', { '-1|group': {}, '|ring-group': {}, '|ring-outer': dashed, '|line': { ...link, arrowType: { selected: 'dashed' }, dashSize: { value: 1.5 } } }),
    );
  }
  if (named) {
    const clear = { color: { color: 'rgba(255, 255, 255, 0)' }, strokeColor: { color: 'rgba(255, 255, 255, 0)' }, strokeWidth: { value: 0 } };
    list.push(pick(named, 'builtin|simple-id-ring', 'ID + Anillo', { '-1|group': {}, '|ring-group': {}, '|ring-outer': thin, '|id-group': clear, '|shape-planar': clear, '|text': {} }));
  }
  if (spot) {
    const glow = { haloColor: { color: 'rgba(255, 230, 10, 0.6)' }, ringColor: { color: Yellow }, height: { value: 0.07 }, heightOpacity: { value: 0.35 }, fade: { value: 0.5 }, radius: { value: 0.0467 } };
    list.push(pick(spot, 'builtin|simple-halo', 'Halo', { '|halo': glow }));
  }
  // Primero en «Anillos» y en el mismo orden que en la barra.
  return list.map((item, index) => ({ ...item, categoryOrder: { [VisualizationGroupType.RingVizs]: index - list.length } }));
}
