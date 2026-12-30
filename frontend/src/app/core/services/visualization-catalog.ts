import { simpleVisualizations } from './visualization-simple';
import { VisualizationGroupType } from '../../features/visualizations/models/visualization-group.model';
import { withTrackRoleColors } from '../factories/rendering/field-options.factory';
import type { VideoComponentType } from '../models/rendering/video-component-type.model';
import type { VisualizationPreset, VisualizationPresetItem } from './visualization.service';

// Catálogo de visualizaciones incluidas: los mismos datos que la referencia
// (piezas, opciones, colores, animaciones y requisitos), importados con
// tools/import-metrica-visualizations.cjs en visualization-catalog.data.ts.
// Los datos se cargan en diferido para no agrandar la carga inicial.

/** Una pieza tal como viene en los datos del catálogo. */
export interface BuiltinPresetItemData {
  key: string;
  parentKey: string | null;
  /** 'video' (dibujo o grupo de dibujos) o 'group' (agrupación simple). */
  type: 'video' | 'group';
  innerType: VideoComponentType;
  name: string;
  order: number;
  /** Ajustes que la referencia marca como favoritos (★). */
  favoriteOptionIds: string[];
  options: Record<string, any>;
}

/** Una visualización tal como viene en los datos del catálogo. */
export interface BuiltinPresetData {
  id: string;
  name: string;
  categories: VisualizationGroupType[];
  /** Lugar dentro de cada categoria (como la referencia). */
  categoryOrder: Partial<Record<VisualizationGroupType, number>>;
  requires: {
    /** Necesita datos de seguimiento automático (fuera de juego, tamaño de equipo). */
    atd: boolean;
    /** Sólo funciona sobre la cancha calibrada (una pieza bloqueada en 3D o fija en la cancha). */
    is3d: boolean;
  };
  items: BuiltinPresetItemData[];
}

/** Una pieza de una visualización incluida, con lo que hace falta para insertarla como la referencia. */
export interface BuiltinPresetItem extends VisualizationPresetItem {
  itemType: 'video' | 'group';
  favoriteOptionIds: string[];
}

/** Una visualización incluida: en qué categorías aparece y qué necesita para usarse. */
export interface BuiltinVisualization extends VisualizationPreset {
  builtin: true;
  categories: VisualizationGroupType[];
  /** Lugar dentro de cada categoria (como la referencia). */
  categoryOrder: Partial<Record<VisualizationGroupType, number>>;
  items: BuiltinPresetItem[];
  /** Necesita datos de seguimiento automático (y la cancha calibrada). */
  requiresTracking: boolean;
  /** Necesita la cancha calibrada. */
  requires3d: boolean;
  description: string;
}

/** Duración con la que se inserta una visualización (como la referencia: 1 s desde el momento actual). */
export const BuiltinInsertDurationMs = 1000;

function describe(data: BuiltinPresetData): string {
  if (data.requires.atd) return 'Necesita datos de seguimiento automático y la cancha calibrada.';
  if (data.requires.is3d) return 'Necesita la cancha calibrada.';
  const pieces = data.items.filter((item) => item.innerType !== 'group').length;
  return pieces === 1 ? '1 elemento' : `${pieces} elementos`;
}

/**
 * Etiquetas que muestran el nombre (o el número) del jugador elegido. La referencia trae un
 * texto de ejemplo («10 | PLAYER») que había que escribir a mano en cada una.
 */
const NamedLabels = new Set(['builtin|id-ring-1', 'builtin|id-ring-2']);

/** Las opciones de la referencia, con lo que Tobby cambia de ellas. */
function itemOptions(data: BuiltinPresetData, item: BuiltinPresetItemData): Record<string, any> {
  if (NamedLabels.has(data.id) && item.innerType === 'text') return { ...item.options, text: { text: '%name%' } };
  return withTrackRoleColors(item.innerType, item.options);
}

/** Convierte los datos del catálogo al formato de los presets. */
export function toBuiltinVisualization(data: BuiltinPresetData): BuiltinVisualization {
  return {
    id: data.id,
    name: data.name,
    groupId: null,
    createdAt: 0,
    builtin: true,
    categories: [...data.categories],
    categoryOrder: { ...data.categoryOrder },
    requiresTracking: data.requires.atd,
    requires3d: data.requires.is3d,
    description: describe(data),
    items: data.items.map((item) => ({
      key: item.key,
      parentKey: item.parentKey,
      itemType: item.type,
      innerType: item.innerType,
      name: item.name,
      offset: 0,
      duration: BuiltinInsertDurationMs,
      order: item.order,
      favoriteOptionIds: item.favoriteOptionIds,
      options: itemOptions(data, item),
    })),
  };
}

/** Carga el catálogo (una sola vez). */
let loading: Promise<readonly BuiltinVisualization[]> | null = null;
export function loadBuiltinVisualizations(): Promise<readonly BuiltinVisualization[]> {
  loading ??= import('./visualization-catalog.data').then((m) => {
    const catalog = m.BuiltinPresetsData.map(toBuiltinVisualization);
    return [...catalog, ...simpleVisualizations(catalog)];
  });
  return loading;
}

const G = VisualizationGroupType;

/** Categorías del panel, en el orden y con los nombres de la referencia. */
export const VisualizationCategories: readonly { id: VisualizationGroupType; name: string }[] = [
  { id: G.PlayerVizs, name: 'Visualizaciones de Jugador' },
  { id: G.DrawingVizs, name: 'Dibujos' },
  { id: G.RingVizs, name: 'Anillos' },
  { id: G.SpotlightVizs, name: 'Focos' },
  { id: G.IdVizs, name: 'IDs' },
  { id: G.TextVizs, name: 'Textos' },
  { id: G.ImageVizs, name: 'Imágenes' },
  { id: G.TacticalVizs, name: 'Visualizaciones Tácticas' },
  { id: G.BoardVizs, name: 'Visualizaciones de Tablero' },
];
