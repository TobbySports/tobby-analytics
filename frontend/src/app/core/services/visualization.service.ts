import { ReferencePlayerHeight, ReferencePlayerMeters } from './rendering/base-object.renderer';
import { mediaTimeAt, type SequencePause } from './playback/pauses';
import type { DrawingSessionService } from './rendering/drawing-session.service';
import { Injectable, computed, inject, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { of, switchMap } from 'rxjs';
import { VisualizationGroupType } from '../../features/visualizations/models/visualization-group.model';
import type { AnnotationDocument } from './database/annotation-database';
import { LocalStorageService } from './local-storage/local-storage.service';
import type { VisualizationGroupMetadata, VisualizationsSettings } from './local-storage/settings-local-storages';
import type { WorkspaceTimeline } from './organizer/organizer-bridges';
import { AnnotationEditorService, DrawingTool, DrawingToolNames } from './rendering/annotation-editor.service';
import { BuiltinInsertDurationMs, BuiltinPresetItem, BuiltinVisualization, loadBuiltinVisualizations } from './visualization-catalog';
import { createGroupVideoAnnotationOptions } from '../factories/rendering/group-options.factory';
import { createAnnotationBaseRendererOptions } from '../factories/rendering/annotation-base-options.factory';
import { AnnotationType } from '../models/rendering/annotation-type.model';
import { createCircleOptions, createHaloOptions, createPolygonOptions, createRadarOptions, createRingAnnotationOptions, createShape3dOptions, createShapePlanarAnnotationOptions, createSurfaceOptions } from '../factories/rendering/shape-options.factory';
import { createFreehandOptions, createFutureTrailOptions, createLineOptions, createTraceOptions } from '../factories/rendering/line-options.factory';
import { createTextAnnotationOptions } from '../factories/rendering/text-options.factory';
import { createDraggerOptions, createMagnifierOptions, createOffsideOptions, createTeamSizeOptions } from '../factories/rendering/tracking-options.factory';
import { createFieldRadarOptions, withTrackRoleColors } from '../factories/rendering/field-options.factory';
import { convertFileSrc, invoke } from '@tauri-apps/api/core';
import { writeInOrder } from '../utils/ordered-writes';
import { FileDialogService } from './file-dialog.service';
import { buildPresetFile, packPresetAssets, PresetFileExtension, readPresetFile, unpackPresetAssets } from './visualization-preset-file';
import { placeFieldZone } from './visualization-field-zones';
import { VideoComponentType } from '../models/rendering/video-component-type.model';
import { FieldTrackingService } from './field-tracking.service';
import { AutomatedTrackingDataService } from './automated-tracking-data.service';
import { TimelineService } from './organizer/timeline.service';
import { getDataFilePath, MediaDataFileType } from '../factories/media.factory';
import { generateObjectId } from '../utils/object-id.utils';
import { getAbsolutePath } from '../utils/workspace.utils';
import type { MediaSurface } from '../models/database/media.model';

/** Un grupo de herramientas del catálogo. */
export interface VisualizationToolGroup {
  id: VisualizationGroupType;
  name: string;
  tools: readonly DrawingTool[];
}

/** Herramientas incluidas, agrupadas como en el panel. */
export const VisualizationToolGroups: readonly VisualizationToolGroup[] = [
  { id: VisualizationGroupType.DrawingVizs, name: 'Dibujo', tools: ['arrow', 'line', 'circle', 'rectangle', 'polygon', 'freehand'] },
  { id: VisualizationGroupType.TextVizs, name: 'Texto e imagen', tools: ['text', 'image'] },
  { id: VisualizationGroupType.RingVizs, name: 'Marcadores', tools: ['ring', 'halo', 'radar', 'shape3d'] },
  { id: VisualizationGroupType.SpotlightVizs, name: 'Vídeo', tools: ['magnifier', 'dragger'] },
];

export function toolName(tool: DrawingTool): string {
  return DrawingToolNames[tool];
}

/** Un dibujo dentro de un preset (sin ids ni tiempos absolutos). */
export interface VisualizationPresetItem {
  key: string;
  parentKey: string | null;
  innerType: AnnotationDocument['innerType'];
  name: string;
  /** Inicio relativo al primer dibujo y duración, en ms. */
  offset: number;
  duration: number;
  order: number;
  options: Record<string, any>;
  /** Ajustes marcados con ★ (se copian al insertar, como la referencia). */
  favoriteOptionIds?: string[];
  /** Agrupación simple ('group') o dibujo ('video'). */
  itemType?: 'video' | 'group';
}

export interface VisualizationPreset {
  id: string;
  name: string;
  groupId: string | null;
  createdAt: number;
  items: VisualizationPresetItem[];
}

export interface VisualizationCustomGroup {
  id: string;
  name: string;
}

/** Arma las opciones completas de cada tipo a partir de las de un preset (los valores del preset pisan los por defecto). */
type OptionsFactory = (payload: Record<string, any>) => Record<string, any>;
const BuiltinFactories: Partial<Record<string, OptionsFactory>> = {
  [VideoComponentType.Sprite]: (p) => ({ ...createAnnotationBaseRendererOptions(), sprite: { path: '' }, color: { color: '#ffffff' }, sizeAll: { value: 0.2 }, orientation: { selected: 'front' }, ...p }),
  [VideoComponentType.Group]: (p) => createGroupVideoAnnotationOptions(p),
  [VideoComponentType.Ring]: (p) => createRingAnnotationOptions(p, null, null, null, null),
  [VideoComponentType.Halo]: (p) => createHaloOptions(p, null, null, null, null),
  [VideoComponentType.Radar]: (p) => createRadarOptions(p, null, null, null, null),
  [VideoComponentType.Circle]: (p) => createCircleOptions(p),
  [VideoComponentType.Polygon]: (p) => createPolygonOptions(p, null, null, null, null),
  [VideoComponentType.ShapePlanar]: (p) => createShapePlanarAnnotationOptions(p, null, null, null, null),
  [VideoComponentType.Shape3d]: (p) => createShape3dOptions(p),
  [VideoComponentType.Line]: (p) => createLineOptions(p, null, null, null, null),
  [VideoComponentType.Freehand]: (p) => createFreehandOptions(p, null, null, null, null),
  [VideoComponentType.Text]: (p) => createTextAnnotationOptions(p, null, null, null, null),
  [VideoComponentType.Magnifier]: (p) => createMagnifierOptions(p, null, null, null, null),
  [VideoComponentType.Dragger]: (p) => createDraggerOptions(p),
  [VideoComponentType.Trace]: (p) => createTraceOptions(p),
  [VideoComponentType.FutureTrail]: (p) => createFutureTrailOptions(p),
  [VideoComponentType.Offside]: (p) => createOffsideOptions(p, null, null, null, null),
  [VideoComponentType.TeamSize]: (p) => createTeamSizeOptions(p, null, null, null, null),
  [VideoComponentType.Surface]: (p) => createSurfaceOptions(p, null, null, null, null),
  [VideoComponentType.FieldRadar]: (p) => createFieldRadarOptions(p),
};

/** Un texto con una medida que sale de la cancha (velocidad, distancia o tamaño de equipo). */
const MeasureVariable = /%(speed|distance|distance-covered|dimension)\./;

/** Por qué no se puede usar una visualización incluida (null = se puede). */
export function builtinUnavailableReason(preset: Pick<BuiltinVisualization, 'requiresTracking' | 'requires3d'>, context: { hasCalibration: boolean; hasTracking: boolean }): string | null {
  if (preset.requiresTracking && !(context.hasTracking && context.hasCalibration)) return 'Necesita datos de seguimiento automático y la cancha calibrada';
  if (preset.requires3d && !context.hasCalibration) return 'Necesita la cancha calibrada';
  return null;
}

/**
 * Opciones completas de una pieza de una visualización incluida, como la
 * referencia (getPresetFactory): sin calibración lo 3D pasa a 2D y lo que sólo
 * puede ser 3D devuelve null (no se agrega; en miniaturas se dibuja en 2D);
 * la raíz y lo que cuelga de agrupaciones simples van a `center`, salvo lo fijo
 * en la cancha; se quitan los jugadores asignados.
 */
export function builtinItemOptions(item: BuiltinPresetItem, parent: BuiltinPresetItem | undefined, hasCalibration: boolean, center: { x: number; y: number }, forThumbnail = false): Record<string, any> | null {
  const factory = BuiltinFactories[item.innerType];
  if (!factory) throw new Error(`Tipo sin soporte: ${item.innerType}`);
  const options = factory(structuredClone(item.options));
  if (options['is3d']?.checked && options['is3dLocked']?.checked && !hasCalibration && !forThumbnail) return null;
  if (!options['is3dLocked']?.checked && item.options['is3d'] === undefined) options['is3d'] = { checked: hasCalibration };
  if (options['is3d']?.checked && !hasCalibration) options['is3d'] = { checked: false };
  if (item.itemType === 'group') {
    // Grupo estándar (como la referencia): no tiene transformación propia, sus hijos se ubican solos.
    options['position'] = { x: { value: 0 }, y: { value: 0 }, z: { value: 0 } };
  } else if (!options['detachTrackPosition']?.checked && (!parent || parent.itemType === 'group')) {
    const p = options['position'] ?? { z: { value: 0 } };
    options['position'] = { ...p, x: { value: center.x }, y: { value: center.y }, z: p.z ?? { value: 0 } };
  }
  if (options['trackIds']) options['trackIds'] = { values: [] };
  return options;
}

/** Paso en el lienzo para medir el factor 2D→3D (la referencia usa medio ancho de jugador: 0,02 / 2). */
const FieldFactorStep = 0.01;

/**
 * Tamaños de una pieza llevados de unidades del lienzo a unidades de cancha, con los
 * mismos campos que la referencia (updatePayloadByFactor). Los bordes no se escalan.
 */
export function scaleSizesToField(innerType: string, options: Record<string, any>, factor: number): void {
  const scale = (field: { value?: number } | undefined, by = factor) => {
    if (field && typeof field.value === 'number') field.value *= by;
  };
  switch (innerType) {
    case VideoComponentType.ShapePlanar:
      scale(options['size']?.x);
      scale(options['size']?.y);
      // El rectángulo guarda la raíz del radio: escalada igual que el tamaño, sus esquinas quedaban casi
      // cuadradas. Triángulo y hexágono guardan el radio.
      scale(options['borderRadius'], ['triangle', 'hexagon'].includes(options['shapeType']?.selected) ? factor : Math.sqrt(factor));
      break;
    case VideoComponentType.Ring:
    case VideoComponentType.Halo:
      scale(options['radius']);
      scale(options['height']);
      break;
    case VideoComponentType.Radar:
      scale(options['radius']);
      break;
    case VideoComponentType.Text:
      scale(options['fontSize']);
      break;
    case VideoComponentType.Circle:
      scale(options['radius']?.x);
      scale(options['radius']?.y);
      break;
    case VideoComponentType.Line:
    case VideoComponentType.Polygon:
    case VideoComponentType.Freehand:
      scale(options['widthMultiplier']);
      break;
    default:
      break;
  }
  // Las animaciones de imagen (destellos) también tienen tamaño.
  for (const key of ['transitionsIn', 'transitionsOut', 'transitionsLoop']) {
    for (const transition of options[key]?.values ?? []) {
      if (transition?.id !== 'sprite') continue;
      for (const target of transition.targetParams ?? []) scale(target?.data?.options?.sizeAll);
    }
  }
}

const PlayerGroundMarks = new Set<string>([VideoComponentType.Ring, VideoComponentType.Halo, VideoComponentType.Radar, VideoComponentType.Circle]);

/** Piezas de la etiqueta que acompaña a una marca del suelo («ID + Anillo»): van a su misma escala. */
const PlayerLabels = new Set<string>([VideoComponentType.ShapePlanar, VideoComponentType.Text]);

/** Unidades de cancha por unidad del lienzo a la escala de un jugador de estatura media. */
export function playerFieldFactor(fieldLengthM: number): number {
  return ReferencePlayerMeters / fieldLengthM / ReferencePlayerHeight;
}

/** Imagen elegida para una visualización que la pide al insertarse («Nueva Imagen...»). */
export interface ChosenImage {
  path: string;
  width: number;
  height: number;
}

/** Marca de la referencia para «hay que elegir la imagen al insertar». */
const ImageRequired = '*image required*';

/**
 * Opciones por defecto de un tipo (para «Restablecer» los dibujos guardados
 * antes de tener sus valores originales).
 */
export function defaultItemOptions(innerType: VideoComponentType): Record<string, any> | null {
  return BuiltinFactories[innerType]?.({}) ?? null;
}

/** Pone la imagen elegida y adapta el alto (o el ancho) a su proporción, como la referencia. */
export function applyChosenImage(options: Record<string, any>, image: ChosenImage): void {
  options['image'] = { ...(options['image'] ?? {}), path: image.path };
  options['imageSize'] = { x: { value: image.width || 1 }, y: { value: image.height || 1 } };
  const aspect = (image.width || 1) / (image.height || 1);
  const width = options['size']?.x?.value || 1;
  const height = options['size']?.y?.value || 1;
  options['size'] = aspect >= 1
    ? { x: { value: width }, y: { value: width / aspect } }
    : { x: { value: height * aspect }, y: { value: height } };
}

/** Opciones con ids de la secuencia de origen: se rehacen al insertar. */
const IdOptionKeys = ['dataId', 'parentDataId', 'parentAnnotationId', 'timelineId', 'workspaceId', 'mediaId', 'startTime', 'endTime'] as const;

/** Un preset propio con radar pudo guardarse con los colores de equipo de la referencia. */
function withCurrentRadars(preset: VisualizationPreset): VisualizationPreset {
  if (!preset.items.some((item) => item.innerType === VideoComponentType.FieldRadar)) return preset;
  return { ...preset, items: preset.items.map((item) => ({ ...item, options: withTrackRoleColors(item.innerType, item.options) })) };
}

/**
 * Catálogo de visualizaciones: las herramientas incluidas y los presets
 * propios (uno o varios dibujos guardados para reutilizarlos en cualquier
 * secuencia). Los presets se guardan en las preferencias del perfil, con
 * favoritos, marca para el modo presentación y grupos propios.
 */
@Injectable({ providedIn: 'root' })
export class VisualizationService {
  private readonly _storage = inject(LocalStorageService);
  private readonly _editor = inject(AnnotationEditorService);
  private readonly _dialogs = inject(FileDialogService);
  private readonly _fieldTracking = inject(FieldTrackingService);
  private readonly _playerTracking = inject(AutomatedTrackingDataService);
  private readonly _timelines = inject(TimelineService);
  private readonly _data = toSignal(this._storage.ready$.pipe(switchMap((ready) => (ready ? this._storage.visualizations.data$ : of(null)))), { initialValue: null });

  readonly presets = computed<readonly VisualizationPreset[]>(() => ((this._data()?.customPresets ?? []) as VisualizationPreset[]).map(withCurrentRadars));
  private readonly _builtins = signal<readonly BuiltinVisualization[]>([]);
  /** Las incluidas (mismo catálogo que la referencia). Se cargan en diferido. */
  readonly builtins = this._builtins.asReadonly();
  /** Se resuelve cuando el catálogo incluido ya está cargado. */
  readonly builtinsReady = loadBuiltinVisualizations().then((list) => {
    this._builtins.set(list);
    return list;
  });

  /** Un preset propio o incluido. */
  /**
   * Como la referencia (getRootPresetId): la visualización de la que salió el
   * dibujo, si lo insertado sigue teniendo las mismas piezas; si no, `null`.
   */
  rootPresetId(items: readonly AnnotationDocument[], id: string): string | null {
    const byId = new Map(items.map((item) => [item._id, item]));
    let root = byId.get(id);
    const visited = new Set<string>();
    while (root?.parentId && byId.has(root.parentId) && !visited.has(root._id)) {
      visited.add(root._id);
      root = byId.get(root.parentId);
    }
    if (!root?.presetId) return null;
    const preset = this.find(root.presetId);
    if (!preset) return null;
    const hierarchy = [root];
    for (let i = 0; i < hierarchy.length; i++) hierarchy.push(...items.filter((item) => item.parentId === hierarchy[i]._id));
    const inserted = hierarchy.map((item) => item.presetAnnotationId ?? '').sort((a, b) => a.localeCompare(b));
    const keys = preset.items.map((item) => item.key).sort((a, b) => a.localeCompare(b));
    return inserted.length === keys.length && inserted.every((key, i) => key === keys[i]) ? preset.id : null;
  }

  /** Ajustes ★ de un dibujo: los de su visualización si los tiene (compartidos por todas sus copias), si no los propios. */
  favoritesOf(items: readonly AnnotationDocument[], item: AnnotationDocument): readonly string[] {
    const presetId = item.presetAnnotationId ? this.rootPresetId(items, item._id) : null;
    const shared = presetId ? this._data()?.presetsFavoriteOptionIds?.get(presetId)?.get(item.presetAnnotationId!) : undefined;
    return shared ?? item.favoriteOptionIds ?? [];
  }

  /** Guarda los ★ de una pieza de una visualización: valen para todas sus copias y las que se inserten después. */
  updatePresetFavorites(presetId: string, presetAnnotationId: string, favoriteOptionIds: readonly string[]): void {
    const all = new Map(this._data()?.presetsFavoriteOptionIds ?? []);
    const pieces = new Map(all.get(presetId) ?? []);
    pieces.set(presetAnnotationId, [...favoriteOptionIds]);
    all.set(presetId, pieces);
    this._update({ presetsFavoriteOptionIds: all });
  }

  find(id: string): VisualizationPreset | BuiltinVisualization | null {
    return this.presets().find((p) => p.id === id) ?? this._builtins().find((p) => p.id === id) ?? null;
  }

  /** Calibración y tracking realmente cargados para el primer video de la secuencia.
   * Si se indica el tiempo, la calibración sólo cuenta cuando existe un cuadro válido
   * en ese instante; tener un archivo parcial no debe habilitar toda la secuencia. */
  sceneContext(target: WorkspaceTimeline | null, time?: number, pauses?: SequencePause[]): { hasCalibration: boolean; hasTracking: boolean } {
    const media = target?.timeline.medias[0];
    const mediaId = media?.id;
    const player = mediaId ? this._fieldTracking.player(mediaId) : null;
    const hasCalibration = !!player && (time === undefined || (
      typeof player.frameAt === 'function' && !!player.frameAt(mediaTimeAt(time, pauses ?? this._editor.sequencePauses(target!)) + (media?.video.fromTime ?? 0))
    ));
    return {
      hasCalibration,
      hasTracking: !!mediaId && !!this._playerTracking.result(mediaId),
    };
  }

  /** Comparte la consulta de cancha entre las tarjetas, sin reconstruir el panel en cada cuadro. */
  observeScene(session: Pick<DrawingSessionService, 'target' | 'frameTime'>) {
    const pauses = computed(() => {
      const target = session.target();
      return target ? this._editor.sequencePauses(target) : [];
    });
    return computed(() => this.sceneContext(session.target(), session.frameTime(), pauses()), {
      equal: (a, b) => a.hasCalibration === b.hasCalibration && a.hasTracking === b.hasTracking,
    });
  }

  /** Por qué no se puede usar (null = se puede). Los presets propios siempre se pueden. */
  unavailableReason(presetId: string, target: WorkspaceTimeline | null, time?: number): string | null {
    const preset = this.find(presetId);
    return preset && 'builtin' in preset ? builtinUnavailableReason(preset, this.sceneContext(target, time)) : null;
  }

  /** Se puede usar, pero todavía no mostrará su medida (metros o velocidad sin la cancha calibrada), o null. */
  measureNotice(presetId: string, target: WorkspaceTimeline | null, time?: number): string | null {
    const measures = this.find(presetId)?.items.some((item) => MeasureVariable.test(item.options['text']?.text ?? ''));
    if (!target || !measures || this.unavailableReason(presetId, target, time) || this.sceneContext(target, time).hasCalibration) return null;
    return 'Mide sobre la cancha calibrada: hasta que calibres este clip mostrará «–»';
  }

  readonly groups = computed<readonly VisualizationCustomGroup[]>(() => (this._data()?.customGroups ?? []) as VisualizationCustomGroup[]);
  readonly favoriteIds = computed(() => new Set(this._groupIds(VisualizationGroupType.Favorites)));
  private readonly recentKey = 'tobby.catalog.recent.v1';
  readonly recentIds = signal<string[]>(this.readRecent());

  private readRecent(): string[] {
    try {
      const ids = JSON.parse(localStorage.getItem(this.recentKey) ?? '[]');
      return Array.isArray(ids) ? ids.filter(id => typeof id === 'string').slice(0, 12) : [];
    } catch { return []; }
  }

  rememberPreset(id: string): void {
    this.recentIds.update(ids => [id, ...ids.filter(value => value !== id)].slice(0, 12));
    try { localStorage.setItem(this.recentKey, JSON.stringify(this.recentIds())); }
    catch { /* Disponible en memoria si el almacenamiento está lleno. */ }
  }
  readonly showcaseIds = computed(() => new Set(this._groupIds(VisualizationGroupType.Showcase)));

  /** Guarda los dibujos (con sus hijos) como preset; devuelve su id. */
  savePreset(name: string, documents: readonly AnnotationDocument[], groupId: string | null = null): string {
    const preset = this.presetFromDocuments(`preset|${crypto.randomUUID()}`, name, groupId, documents, Date.now());
    this._update({ customPresets: [...this.presets(), preset] });
    return preset.id;
  }

  /**
   * Como la referencia (updatePreset): reemplaza el contenido de un preset guardado
   * por los dibujos dados, con el mismo id, nombre, grupo y fecha. Los presets de
   * fábrica no se pueden actualizar.
   */
  updatePreset(presetId: string, documents: readonly AnnotationDocument[]): void {
    const old = this.presets().find((p) => p.id === presetId);
    if (!old) throw new Error('Solo se pueden actualizar los presets guardados');
    const preset = this.presetFromDocuments(presetId, old.name, old.groupId ?? null, documents, old.createdAt);
    this._update({ customPresets: this.presets().map((p) => (p.id === presetId ? preset : p)) });
  }

  private presetFromDocuments(id: string, name: string, groupId: string | null, documents: readonly AnnotationDocument[], createdAt: number): VisualizationPreset {
    const trimmed = name.trim();
    if (!trimmed) throw new Error('Ponle un nombre al preset');
    const items = documents.filter((item) => item.options);
    if (!items.length) throw new Error('Selecciona al menos un dibujo');
    const start = Math.min(...items.map((item) => item.startTime));
    const keys = new Map(items.map((item, i) => [item._id, `item-${i}`]));
    const preset: VisualizationPreset = {
      id,
      name: trimmed,
      groupId,
      createdAt,
      items: items.map((item) => {
        const options = structuredClone(item.options!) as Record<string, any>;
        for (const key of IdOptionKeys) delete options[key];
        return {
          key: keys.get(item._id)!,
          parentKey: item.parentId ? (keys.get(item.parentId) ?? null) : null,
          innerType: item.innerType,
          name: item.name,
          offset: item.startTime - start,
          duration: Math.max(1, item.endTime - item.startTime),
          order: item.order,
          options,
          favoriteOptionIds: [...(item.favoriteOptionIds ?? [])],
          itemType: item.type === AnnotationType.Group ? 'group' : 'video',
        };
      }),
    };
    return preset;
  }

  renamePreset(id: string, name: string): void {
    if (!name.trim()) throw new Error('El nombre no puede quedar vacío');
    this._update({ customPresets: this.presets().map((p) => (p.id === id ? { ...p, name: name.trim() } : p)) });
  }

  setPresetGroup(id: string, groupId: string | null): void {
    this._update({ customPresets: this.presets().map((p) => (p.id === id ? { ...p, groupId } : p)) });
  }

  removePreset(id: string): void {
    const metadata = this._metadata();
    for (const [group, list] of metadata) metadata.set(group, list.filter((v) => v.id !== id));
    this._update({ customPresets: this.presets().filter((p) => p.id !== id), groupIdToMetadata: metadata });
  }

  toggleFavorite(id: string): void {
    this._toggleIn(VisualizationGroupType.Favorites, id);
  }

  /** Marca el preset para que aparezca en el modo presentación. */
  toggleShowcase(id: string): void {
    this._toggleIn(VisualizationGroupType.Showcase, id);
  }

  addGroup(name: string): string {
    if (!name.trim()) throw new Error('Ponle un nombre al grupo');
    const group = { id: `group|${crypto.randomUUID()}`, name: name.trim() };
    this._update({ customGroups: [...this.groups(), group] });
    return group.id;
  }

  renameGroup(id: string, name: string): void {
    if (!name.trim()) throw new Error('El nombre no puede quedar vacío');
    this._update({ customGroups: this.groups().map((g) => (g.id === id ? { ...g, name: name.trim() } : g)) });
  }

  /**
   * Exporta presets a un archivo: un grupo con los suyos, o todos. Devuelve cuántos presets
   * lleva (0 si se canceló). Los archivos son de Tobby: no usan la forma de los de Metrica.
   */
  async exportPresets(groupId: string | null = null): Promise<number> {
    let file = buildPresetFile(this.groups(), this.presets(), groupId);
    if (!file.presets.length) throw new Error(groupId ? 'El grupo no tiene presets' : 'No hay presets guardados');
    const name = groupId ? (this.groups().find((group) => group.id === groupId)?.name ?? 'presets') : 'presets';
    const path = await this._dialogs.showSaveDialog('Exportar presets', [{ name: 'Presets', extensions: [PresetFileExtension] }], `${name}.${PresetFileExtension}`);
    if (!path) return 0;
    file = await packPresetAssets(file, (imagePath) => invoke<string>('read_binary_file_base64', { path: imagePath }));
    const content = JSON.stringify(file);
    // Rust limita la lectura a 64 MB; no crear un archivo que Tobby no podría volver a importar.
    if (new TextEncoder().encode(content).byteLength > 64 * 1024 * 1024)
      throw new Error('El preset supera 64 MB. Reduce el tamaño o la cantidad de imágenes.');
    await writeInOrder('write_text_file', { path, content });
    return file.presets.length;
  }

  /** Importa presets de un archivo, con sus grupos. Devuelve cuántos presets entraron (0 si se canceló). */
  async importPresets(path: string | null = null): Promise<number> {
    path ??= await this._dialogs.showOpenDialog('Importar presets', [{ name: 'Presets', extensions: [PresetFileExtension] }]);
    if (!path) return 0;
    const imported = readPresetFile<VisualizationPreset>(await invoke<string>('read_text_file', { path }), () => crypto.randomUUID());
    const presets = await unpackPresetAssets(imported.presets, imported.assets, (name, contentBase64) =>
      invoke<string>('write_preset_asset', { name, contentBase64 }));
    this._update({ customGroups: [...this.groups(), ...imported.groups], customPresets: [...this.presets(), ...presets] });
    return imported.presets.length;
  }

  /** Quita el grupo; sus presets quedan sin grupo. */
  removeGroup(id: string): void {
    this._update({
      customGroups: this.groups().filter((g) => g.id !== id),
      customPresets: this.presets().map((p) => (p.groupId === id ? { ...p, groupId: null } : p)),
    });
  }

  /**
   * Arma los dibujos del preset para una secuencia: ids nuevos, empezando en
   * `time` y en el centro del lienzo de `aspect` (no los guarda).
   */
  buildPreset(presetId: string, target: WorkspaceTimeline, time: number, aspect: number, at: { x: number; y: number } | null = null, image: ChosenImage | null = null): AnnotationDocument[] {
    const preset = this.find(presetId);
    if (!preset) throw new Error('El preset ya no existe');
    if ('builtin' in preset) return this._buildBuiltin(preset, target, time, aspect, at, image);
    // Los incluidos están armados alrededor de (0, 0). Los propios conservan
    // posiciones absolutas; al soltarlos se traslada el conjunto completo.
    const builtin = 'builtin' in preset;
    const byKey = new Map(preset.items.map((item) => [item.key, item]));
    const positions = preset.items.filter((item) => item.innerType !== VideoComponentType.Group).map((item) => {
      let x = 0, y = 0;
      let current: VisualizationPresetItem | undefined = item;
      let depth = 0;
      while (current && depth++ < preset.items.length) {
        x += current.options['position']?.x?.value ?? 0;
        y += current.options['position']?.y?.value ?? 0;
        current = current.parentKey ? byKey.get(current.parentKey) : undefined;
      }
      return { x, y };
    });
    const xs = positions.map((point) => point.x).filter(Number.isFinite);
    const ys = positions.map((point) => point.y).filter(Number.isFinite);
    const origin = builtin || !xs.length || !ys.length ? { x: 0, y: 0 } : {
      x: (Math.min(...xs) + Math.max(...xs)) / 2,
      y: (Math.min(...ys) + Math.max(...ys)) / 2,
    };
    const destination = at ?? { x: aspect / 2, y: 0.5 };
    const shift = { x: destination.x - origin.x, y: destination.y - origin.y };
    const ids = new Map(preset.items.map((item) => [item.key, `annotation|${crypto.randomUUID()}`]));
    const order = this._editor.items(target).reduce((max, item) => Math.max(max, item.order + 1), 0);
    return preset.items.map((item, i) => {
      // Documento nuevo de esta secuencia (proyecto, media y fechas).
      const base = this._editor.create(target, 'circle', time, aspect, false);
      const id = ids.get(item.key)!;
      const parentId = item.parentKey ? (ids.get(item.parentKey) ?? null) : null;
      const startTime = Math.max(0, time) + item.offset;
      const options = structuredClone(item.options);
      if (!item.parentKey) {
        for (const key of ['position', ...(item.innerType === VideoComponentType.Dragger ? ['startPoint', 'endPoint'] : [])]) {
          const p = options[key] ?? { x: { value: 0 }, y: { value: 0 }, z: { value: 0 } };
          options[key] = { ...p, x: { value: p.x.value + shift.x }, y: { value: p.y.value + shift.y }, z: p.z ?? { value: 0 } };
        }
      }
      const document = {
        ...base,
        _id: id,
        type: item.itemType === 'group' ? AnnotationType.Group : AnnotationType.Video,
        name: item.name,
        innerType: item.innerType,
        parentId,
        presetId: preset.id,
        presetAnnotationId: item.key,
        favoriteOptionIds: [...(item.favoriteOptionIds ?? [])],
        startTime,
        endTime: startTime + item.duration,
        order: order + i,
        // Las opciones guardadas ya estan completas; solo se rehacen ids y tiempos.
        options: {
          ...options,
          dataId: id,
          parentDataId: parentId,
          parentAnnotationId: parentId,
          timelineId: base.options!['timelineId'],
          workspaceId: base.options!['workspaceId'],
          mediaId: base.options!['mediaId'],
          startTime,
          endTime: startTime + item.duration,
        },
      } as AnnotationDocument;
      // Como la referencia: los valores con que se creó, para «Restablecer».
      document.originalOptions = structuredClone(document.options);
      return document;
    });
  }

  /**
   * Una visualización incluida, como la referencia (getPresetFactory y
   * applyUpdateAnnotationsForPreset): empieza en `time` y dura 1 s; la raíz
   * (y lo que cuelga de agrupaciones simples) va al centro del lienzo salvo
   * que esté fija en la cancha; sin calibración, lo 3D pasa a 2D y lo que
   * sólo puede ser 3D no se inserta; se quitan los jugadores asignados y los
   * dibujos heredan de su raíz 3D, chroma key y tracking.
   */
  private _buildBuiltin(preset: BuiltinVisualization, target: WorkspaceTimeline, time: number, aspect: number, at: { x: number; y: number } | null, image: ChosenImage | null): AnnotationDocument[] {
    const { hasCalibration } = this.sceneContext(target, time);
    const byKey = new Map(preset.items.map((item) => [item.key, item]));
    const skipped = new Set<string>();
    const startTime = Math.max(0, time);
    const endTime = startTime + BuiltinInsertDurationMs;
    const ids = new Map(preset.items.map((item) => [item.key, `annotation|${crypto.randomUUID()}`]));
    const order = this._editor.items(target).reduce((max, item) => Math.max(max, item.order + 1), 0);
    const center = at ?? { x: 0.5 * aspect, y: 0.5 };
    const built = new Map<string, Record<string, any>>();
    const documents: AnnotationDocument[] = [];
    for (const item of preset.items) {
      if (item.parentKey && skipped.has(item.parentKey)) {
        skipped.add(item.key);
        continue;
      }
      const parent = item.parentKey ? byKey.get(item.parentKey) : undefined;
      const options = builtinItemOptions(item, parent, hasCalibration, center);
      if (!options) {
        // Sólo puede ser 3D y no hay cancha calibrada: no se agrega (con lo que cuelga de ella).
        skipped.add(item.key);
        continue;
      }
      if (options['image']?.path === ImageRequired) {
        if (!image) throw new Error('Elige una imagen para esta visualización');
        applyChosenImage(options, image);
      }
      built.set(item.key, options);
      const base = this._editor.create(target, 'circle', startTime, aspect, false);
      const id = ids.get(item.key)!;
      const parentId = item.parentKey ? (ids.get(item.parentKey) ?? null) : null;
      documents.push({
        ...base,
        _id: id,
        // Como la referencia: las agrupaciones simples son grupos estándar (no mueven a sus hijos).
        type: item.itemType === 'group' ? AnnotationType.Group : AnnotationType.Video,
        name: item.name,
        innerType: item.innerType,
        parentId,
        presetId: preset.id,
        presetAnnotationId: item.key,
        favoriteOptionIds: [...item.favoriteOptionIds],
        startTime,
        endTime,
        order: order + item.order,
        options: {
          ...options,
          dataId: id,
          parentDataId: parentId,
          parentAnnotationId: parentId,
          timelineId: base.options!['timelineId'],
          workspaceId: base.options!['workspaceId'],
          mediaId: base.options!['mediaId'],
          startTime,
          endTime,
        },
      } as AnnotationDocument);
    }
    // Cada dibujo hereda de su raíz (subiendo por padres de tipo dibujo) el 3D, el chroma key y el tracking.
    const docByKey = new Map(preset.items.filter((item) => built.has(item.key)).map((item, i) => [item.key, documents[i]]));
    for (const item of preset.items) {
      const doc = docByKey.get(item.key);
      if (!doc || item.itemType !== 'video') continue;
      let root: BuiltinPresetItem = item;
      while (root.parentKey) {
        const next = byKey.get(root.parentKey);
        if (!next || next.itemType !== 'video' || !docByKey.has(next.key)) break;
        root = next;
      }
      const rootOptions = docByKey.get(root.key)!.options!;
      for (const key of ['is3d', 'isChromaKey', 'isTracking']) doc.options![key] = { ...(doc.options![key] ?? {}), checked: !!rootOptions[key]?.checked };
    }
    if (hasCalibration) this._toField(preset, docByKey, target, time, aspect);
    for (const doc of documents) doc.originalOptions = structuredClone(doc.options);
    return documents;
  }

  /**
   * Como la referencia (applyUpdateAnnotationsForPreset + updatePayloadByFactor): los
   * presets guardan valores 2D; al insertarlos en 3D la raíz pasa a coordenadas de la
   * cancha y los tamaños (y las posiciones relativas de las piezas) se multiplican por
   * el factor 2D→3D medido en el centro del video. Sin esto las piezas 3D quedaban en
   * el punto (0,89; 0,5) de la cancha y con tamaños de pantalla (textos gigantes).
   */
  private _toField(preset: BuiltinVisualization, docByKey: Map<string, AnnotationDocument>, target: WorkspaceTimeline, time: number, aspect: number): void {
    const space = this._fieldSpace(target, time, aspect);
    if (!space) return;
    const { player, toField } = space;
    // Lo fijo en la cancha (tercios, canales, Zona 14) va a sus medidas reales.
    for (const [key, doc] of docByKey) placeFieldZone(key, doc.options as Record<string, any>, player.file.fieldLengthM, player.file.fieldWidthM);
    const center = { x: 0.5 * aspect, y: 0.5 };
    const a = toField(center.x, center.y);
    const factor = space.factorAt(center);
    if (!a || !factor) return;
    const byKey = new Map(preset.items.map((item) => [item.key, item]));
    const withMark = preset.items.some((item) => PlayerGroundMarks.has(item.innerType));
    for (const item of preset.items) {
      const doc = docByKey.get(item.key);
      const options = doc?.options as Record<string, any> | undefined;
      if (!doc || !options || item.itemType !== 'video' || !options['is3d']?.checked || options['detachTrackPosition']?.checked) continue;
      let root = item;
      while (root.parentKey) {
        const next = byKey.get(root.parentKey);
        if (!next || next.itemType !== 'video') break;
        root = next;
      }
      // Las marcas del suelo que siguen a un jugador salen a su medida, sin depender del zoom ni de
      // qué parte de la cancha hay en el centro del video al insertarlas.
      const onPlayer = options['isTracking']?.checked && (PlayerGroundMarks.has(item.innerType) || (withMark && PlayerLabels.has(item.innerType)));
      const scale = onPlayer ? playerFieldFactor(player.file.fieldLengthM) : factor;
      scaleSizesToField(item.innerType, options, scale);
      const position = options['position'];
      if (!position) continue;
      if (root.key === item.key) {
        // Raíz: su punto del lienzo pasa al punto de la cancha que se ve ahí.
        const field = toField(position.x?.value ?? center.x, position.y?.value ?? center.y) ?? a;
        options['position'] = { ...position, x: { value: field.x }, y: { value: field.y } };
      } else {
        // Pieza dentro de otra: su posición es un desplazamiento y se escala.
        options['position'] = { ...position, x: { value: (position.x?.value ?? 0) * scale }, y: { value: (position.y?.value ?? 0) * scale } };
      }
    }
  }

  /** Paso entre el lienzo (0..aspecto, 0..1) y el césped (1 = largo de la cancha) en ese momento. */
  private _fieldSpace(target: WorkspaceTimeline, time: number, aspect: number) {
    const media = target.timeline.medias[0];
    const player = media ? this._fieldTracking.player(media.id) : null;
    if (!player || typeof player.unproject !== 'function') return null;
    const { videoWidth, videoHeight, fieldLengthM } = player.file;
    // Tiempo del video (descuenta las pausas de la secuencia, como el reproductor).
    const videoTimeMs = mediaTimeAt(time, this._editor.sequencePauses(target)) + (media?.video.fromTime ?? 0);
    const point = (p: { x: number; y: number } | null, x: number, y: number) => (p && Number.isFinite(p.x) && Number.isFinite(p.y) ? { x: p.x * x, y: p.y * y } : null);
    const toField = (x: number, y: number) => point(player.unproject((x / aspect) * videoWidth, y * videoHeight, videoTimeMs), 1 / fieldLengthM, 1 / fieldLengthM);
    const toCanvas = (x: number, y: number) => point(player.project(x * fieldLengthM, y * fieldLengthM, videoTimeMs), aspect / videoWidth, 1 / videoHeight);
    // Con el mismo paso que la referencia (medio ancho de jugador).
    const factorAt = (at: { x: number; y: number }): number | null => {
      const a = toField(at.x, at.y);
      const b = toField(at.x + FieldFactorStep, at.y);
      const factor = a && b ? Math.hypot(b.x - a.x, b.y - a.y) / FieldFactorStep : 0;
      return Number.isFinite(factor) && factor > 0 ? factor : null;
    };
    return { player, toField, toCanvas, factorAt };
  }

  /**
   * Fija un dibujo a la cancha, con lo que cuelga de él, o lo devuelve a la pantalla. Como la
   * referencia (_updatePayloadByIs3d), sus medidas y su lugar pasan a las unidades del otro
   * espacio: sin eso, un anillo quedaba cuatro veces más grande o más pequeño. Devuelve los
   * dibujos cambiados, sin guardarlos.
   */
  buildOnField(target: WorkspaceTimeline, id: string, checked: boolean, time: number, aspect: number): AnnotationDocument[] {
    const all = this._editor.items(target);
    const space = this._fieldSpace(target, time, aspect);
    if (!space) throw new Error('Calibra la cancha en este momento del vídeo para fijar dibujos al campo');
    const changed: AnnotationDocument[] = [];
    const parentOf = (item: AnnotationDocument) => (item.parentId ? all.find((v) => v._id === item.parentId) : undefined);
    const follows = (item: AnnotationDocument | undefined): boolean => {
      if (!item) return false;
      if (item.options?.['detachTrackPosition']?.checked) return false;
      // Una línea necesita dos jugadores para ir con ellos (como la referencia).
      const least = item.innerType === VideoComponentType.Line ? 2 : 1;
      return (item.options?.['isTracking']?.checked !== false && (item.options?.['trackIds']?.values?.length ?? 0) >= least) || follows(parentOf(item));
    };
    const shift = (p: any, x: number, y: number) => ({ ...p, x: { ...p?.x, value: x }, y: { ...p?.y, value: y } });

    const convert = (source: AnnotationDocument, root: AnnotationDocument, onPlayer: boolean, factor: number) => {
      for (const child of all) if (child.parentId === source._id && child.options) convert(child, root, onPlayer, factor);
      if (!source.options?.['is3d'] || !!source.options['is3d'].checked === checked) return;
      const next = structuredClone(source);
      const options = next.options as Record<string, any>;
      options['is3d'] = { ...options['is3d'], checked };
      scaleSizesToField(next.innerType, options, factor);
      if (next.originalOptions) scaleSizesToField(next.innerType, next.originalOptions as Record<string, any>, factor);
      const from = { x: options['position']?.x?.value ?? 0, y: options['position']?.y?.value ?? 0 };
      const points = options['points'] as { x: { value: number }; y: { value: number } }[] | undefined;
      if (source === root && !onPlayer) {
        const across = (x: number, y: number) => {
          const p = checked ? space.toField(x, y) : space.toCanvas(x, y);
          if (!p) throw new Error('Una parte del dibujo no cae sobre la cancha: muévelo y vuelve a intentarlo');
          return p;
        };
        const to = across(from.x, from.y);
        options['position'] = shift(options['position'], to.x, to.y);
        if (points) options['points'] = points.map((p) => {
          const q = across(from.x + p.x.value, from.y + p.y.value);
          return shift(p, q.x - to.x, q.y - to.y);
        });
      } else {
        // Va con un jugador o dentro de otro dibujo: su lugar es un desplazamiento.
        options['position'] = shift(options['position'], from.x * factor, from.y * factor);
        if (points) options['points'] = points.map((p) => shift(p, p.x.value * factor, p.y.value * factor));
      }
      next.dateUpdate = Date.now();
      changed.push(next);
    };

    const visit = (item: AnnotationDocument) => {
      // Un grupo estándar no tiene lugar propio: cada pieza va por su cuenta.
      if (item.type === AnnotationType.Group) {
        for (const child of all) if (child.parentId === item._id) visit(child);
        return;
      }
      // Una pieza que exige una perspectiva concreta conserva ese espacio
      // al alternar el resto de un grupo estándar.
      if (item.options?.['is3dLocked']?.checked || !item.options?.['is3d'] || !!item.options['is3d'].checked === checked) return;
      const onPlayer = follows(item);
      const at = { x: item.options?.['position']?.x?.value ?? 0, y: item.options?.['position']?.y?.value ?? 0 };
      const seen = checked ? at : space.toCanvas(at.x, at.y);
      const visible = seen && seen.x >= 0 && seen.x <= aspect && seen.y >= 0 && seen.y <= 1 ? seen : { x: 0.5 * aspect, y: 0.5 };
      const factor = onPlayer ? playerFieldFactor(space.player.file.fieldLengthM) : space.factorAt(visible);
      if (!factor) throw new Error('La cancha no se ve en este momento del vídeo');
      convert(item, item, onPlayer, checked ? factor : 1 / factor);
    };
    const item = all.find((v) => v._id === id);
    if (!item?.options) throw new Error('El dibujo ya no existe');
    visit(item);
    return changed;
  }

  /**
   * Herramienta con la que se dibuja una visualización de una sola pieza de
   * dibujo que viene sin forma (flechas, polígono, mano alzada): en la
   * referencia se agrega vacía y se dibuja con el ratón.
   */
  drawingToolFor(presetId: string): DrawingTool | null {
    const preset = this.find(presetId);
    if (!preset || !('builtin' in preset)) return null;
    const drawable = this._drawablePiece(preset);
    return drawable ? drawable.tool : null;
  }

  /**
   * La pieza que se dibuja con el ratón: una línea, polígono o mano alzada sin
   * forma, y todo lo demás de la visualización colgado de ella (como el texto
   * de la distancia, que va con su línea).
   */
  private _drawablePiece(preset: BuiltinVisualization): { key: string; tool: DrawingTool } | null {
    const pieces = preset.items.filter((item) => item.innerType !== VideoComponentType.Group);
    const toolOf = (item: BuiltinPresetItem): DrawingTool | null => {
      const points = (item.options['points'] ?? []) as { x: { value: number }; y: { value: number } }[];
      switch (item.innerType) {
        case VideoComponentType.Line:
          return points.length === 2 && points[0].x.value === points[1].x.value && points[0].y.value === points[1].y.value ? 'arrow' : null;
        case VideoComponentType.Polygon:
          return points.length < 3 ? 'polygon' : null;
        case VideoComponentType.Freehand:
          return points.length < 2 ? 'freehand' : null;
        // Rectángulo y forma 3D sin tamaño se dibujan arrastrando (la imagen nueva pide antes el archivo).
        case VideoComponentType.ShapePlanar:
          return !item.options['size']?.x?.value && !item.options['size']?.y?.value && item.options['image']?.path !== ImageRequired ? 'rectangle' : null;
        case VideoComponentType.Circle:
          return !item.options['radius']?.x?.value && !item.options['radius']?.y?.value ? 'circle' : null;
        // El arrastrador se dibuja desde el jugador hasta donde se lo lleva.
        case VideoComponentType.Dragger: {
          const a = item.options['startPoint'];
          const b = item.options['endPoint'];
          return a?.x?.value === b?.x?.value && a?.y?.value === b?.y?.value ? 'dragger' : null;
        }
        default:
          return null;
      }
    };
    const drawable = pieces.filter((item) => toolOf(item));
    if (drawable.length !== 1) return null;
    const root = drawable[0];
    const byKey = new Map(preset.items.map((item) => [item.key, item]));
    const hangsFromRoot = (item: BuiltinPresetItem): boolean => {
      for (let current = item.parentKey ? byKey.get(item.parentKey) : undefined; current; current = current.parentKey ? byKey.get(current.parentKey) : undefined) {
        if (current.key === root.key) return true;
      }
      return false;
    };
    if (!pieces.every((item) => item === root || hangsFromRoot(item))) return null;
    return { key: root.key, tool: toolOf(root)! };
  }

  /** Lo que acompaña a la pieza que se está dibujando (se agrega cuando se termina de dibujar). */
  private _companions: { drawnId: string; documents: AnnotationDocument[] } | null = null;

  /** La pieza de dibujo de una visualización, lista para que el gesto le dé forma. */
  drawingSource(presetId: string, target: WorkspaceTimeline, time: number, aspect: number): AnnotationDocument | null {
    const preset = this.find(presetId);
    const docs = this.buildPreset(presetId, target, time, aspect);
    const drawable = preset && 'builtin' in preset ? this._drawablePiece(preset) : null;
    const index = drawable ? preset!.items.findIndex((item) => item.key === drawable.key) : -1;
    const source = (index >= 0 ? docs[index] : docs.find((doc) => doc.innerType !== VideoComponentType.Group)) ?? null;
    // Lo que cuelga de la pieza dibujada (ej. el texto de la distancia) se guarda junto con ella.
    this._companions = source ? { drawnId: source._id, documents: docs.filter((doc) => doc !== source && doc.innerType !== VideoComponentType.Group) } : null;
    return source;
  }

  /** Las piezas que acompañan a la recién dibujada (una sola vez). */
  takeDrawingCompanions(drawnId: string): AnnotationDocument[] {
    if (!this._companions || this._companions.drawnId !== drawnId) return [];
    const documents = this._companions.documents;
    this._companions = null;
    return documents;
  }

  /** La visualización pide elegir una imagen al insertarse. */
  needsImage(presetId: string): boolean {
    const preset = this.find(presetId);
    return !!preset && 'builtin' in preset && preset.items.some((item) => item.options['image']?.path === ImageRequired);
  }

  /**
   * Inserta como desde el panel: si la visualización pide una imagen, primero
   * se elige (si se cancela no se agrega nada, como en la referencia).
   */
  async insertPresetInteractive(presetId: string, target: WorkspaceTimeline, time: number, aspect: number, at: { x: number; y: number } | null = null): Promise<string[]> {
    if (!(await this._importSurfaceIfNeeded(presetId, target))) return [];
    const image = await this._chooseImageIfNeeded(presetId);
    if (image === false) return [];
    return this.insertPreset(presetId, target, time, aspect, at, image);
  }

  /**
   * Como `insertPresetInteractive` pero sin guardar: los dibujos del preset para
   * la capa temporal del Showcase (vacío si se cancela la imagen).
   */
  async buildPresetInteractive(presetId: string, target: WorkspaceTimeline, time: number, aspect: number, at: { x: number; y: number } | null = null): Promise<AnnotationDocument[]> {
    const reason = this.unavailableReason(presetId, target, time);
    if (reason) throw new Error(`${reason}: todavía no se puede insertar`);
    if (!(await this._importSurfaceIfNeeded(presetId, target))) return [];
    const image = await this._chooseImageIfNeeded(presetId);
    if (image === false) return [];
    return this.buildPreset(presetId, target, time, aspect, at, image);
  }

  /**
   * Como la referencia: una superficie necesita datos en el video. Si el preset
   * tiene una y el video todavía no, se pide el JSON (false = se canceló).
   */
  private async _importSurfaceIfNeeded(presetId: string, target: WorkspaceTimeline): Promise<boolean> {
    const preset = this.find(presetId);
    if (!preset?.items.some((item) => item.innerType === VideoComponentType.Surface)) return true;
    const media = target.timeline.medias[0];
    if (!media || (media.surfaces?.length ?? 0) > 0) return true;
    return (await this.importSurface(target)) !== null;
  }

  /**
   * Importa una superficie (JSON `{ fps, width, height, low, high, frames }`, y
   * opcional `startTime` en segundos del video) al
   * video de la secuencia: se pasa a sus cuadros por segundo, se guarda como
   * `.srf` en `files/` y se agrega a `media.surfaces`. Devuelve la superficie
   * (null si se canceló el diálogo).
   */
  async importSurface(target: WorkspaceTimeline): Promise<MediaSurface | null> {
    const media = target.timeline.medias[0];
    if (!media) throw new Error('La secuencia no tiene video');
    const jsonPath = await this._dialogs.showOpenDialog('Elegir superficie', [{ name: 'Superficie (JSON)', extensions: ['json'] }]);
    if (!jsonPath) return null;
    const stored = this._timelines.getItemFromDb(target.workspace.id, target.timeline._id) ?? target.timeline;
    const current = stored.medias.find((m) => m.id === media.id) ?? media;
    const name = `Superficie ${(current.surfaces?.length ?? 0) + 1}`;
    const suffix = generateObjectId();
    const filePath = getDataFilePath(name, media.id, MediaDataFileType.Surface, suffix);
    await invoke('surface_import_json', { jsonPath, outputPath: getAbsolutePath(target.workspace, { filePath }), targetFps: media.video.fps > 0 ? media.video.fps : null });
    const surface: MediaSurface = { id: `surface|${suffix}`, name, filePath, dateUpdate: Date.now() };
    const medias = stored.medias.map((m) => (m.id === media.id ? { ...m, surfaces: [...(m.surfaces ?? []), surface] } : m));
    this._timelines.updateItems([stored], [{ medias }]);
    return surface;
  }

  /** La imagen que pide el preset (`null` si no pide; `false` si se canceló). */
  private async _chooseImageIfNeeded(presetId: string): Promise<ChosenImage | null | false> {
    if (!this.needsImage(presetId)) return null;
    const path = await this._dialogs.showOpenDialog('Elegir imagen', [{ name: 'Imágenes', extensions: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'apng', 'bmp', 'svg'] }]);
    if (!path) return false;
    return { path, ...(await imageDimensions(path)) };
  }

  /** Inserta el preset en la secuencia (un solo paso de deshacer); devuelve los ids de arriba. */
  insertPreset(presetId: string, target: WorkspaceTimeline, time: number, aspect: number, at: { x: number; y: number } | null = null, image: ChosenImage | null = null): string[] {
    const reason = this.unavailableReason(presetId, target, time);
    if (reason) throw new Error(`${reason}: todavía no se puede insertar`);
    const documents = this.buildPreset(presetId, target, time, aspect, at, image);
    this._editor.save(target, documents);
    if (documents.length) this.rememberPreset(presetId);
    return documents.filter((item) => !item.parentId).map((item) => item._id);
  }

  private _groupIds(group: VisualizationGroupType): string[] {
    return (this._data()?.groupIdToMetadata.get(group) ?? []).map((v) => v.id);
  }

  private _metadata(): Map<string, VisualizationGroupMetadata[]> {
    return new Map(this._data()?.groupIdToMetadata ?? []);
  }

  private _toggleIn(group: VisualizationGroupType, id: string): void {
    const metadata = this._metadata();
    const list = metadata.get(group) ?? [];
    metadata.set(group, list.some((v) => v.id === id) ? list.filter((v) => v.id !== id) : [...list, { id, order: list.length }]);
    this._update({ groupIdToMetadata: metadata });
  }

  private _update(data: Partial<VisualizationsSettings>): void {
    const storage = this._data() ? this._storage.visualizations : null;
    if (!storage || !storage.update(data)) throw new Error('No se pudieron guardar las preferencias');
  }
}

/** Ancho y alto de una imagen del disco (1 × 1 si no se puede leer). */
export function imageDimensions(path: string): Promise<{ width: number; height: number }> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve({ width: img.naturalWidth || 1, height: img.naturalHeight || 1 });
    img.onerror = () => resolve({ width: 1, height: 1 });
    // Con la misma dirección, una imagen reemplazada daría el tamaño de la anterior.
    img.src = `${convertFileSrc(path)}?v=${Date.now()}`;
  });
}
