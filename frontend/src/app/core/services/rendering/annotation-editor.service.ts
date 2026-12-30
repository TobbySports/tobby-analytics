import { AutomatedTrackingDataService } from '../automated-tracking-data.service';
import { teamColorEdits } from './element-settings/team-color';
import { groupMemberChanges, trackListChanges } from './element-settings/track-list';
import { createTextAnnotationOptions } from '../../factories/rendering/text-options.factory';
import { createAnnotationBaseRendererOptions } from '../../factories/rendering/annotation-base-options.factory';
import { createGroupVideoAnnotationOptions } from '../../factories/rendering/group-options.factory';
import { createFreehandOptions } from '../../factories/rendering/line-options.factory';
import { Injectable, Injector, inject, signal } from '@angular/core';
import { createCircleOptions, createHaloOptions, createPolygonOptions, createRadarOptions, createRingAnnotationOptions, createShape3dOptions, createShapePlanarAnnotationOptions } from '../../factories/rendering/shape-options.factory';
import { createDraggerOptions, createMagnifierOptions } from '../../factories/rendering/tracking-options.factory';
import { createLineOptions } from '../../factories/rendering/line-options.factory';
import { DatabaseType } from '../../models/database/database-type.model';
import { DatabaseIndexName } from '../../models/database/database-index.model';
import { VideoComponentType } from '../../models/rendering/video-component-type.model';
import { AnnotationDatabase, AnnotationDocument } from '../database/annotation-database';
import { DatabaseService } from '../database/database-service/database.service';
import { DocumentChange } from '../database/workspace-databases';
import { WorkspaceTimeline } from '../organizer/organizer-bridges';
import { UndoRedoService } from '../undo-redo.service';
import { AnnotationType } from '../../models/rendering/annotation-type.model';
import { TimelineService } from '../organizer/timeline.service';
import { getUndoRedoId } from '../../utils/undo-redo.utils';
import { DefaultPauseMs, normalizePauses, pauseAt, type SequencePause } from '../playback/pauses';
import { commonOptionFields, drawingOptionFields, drawingOptionValue, setDrawingOption, type DrawingOptionValue } from './drawing-option-fields';
import { setTransitionState, type TransitionKind, type TransitionState } from './drawing-transitions';
import { getAt, setAt } from './element-settings/element-settings.model';
import { fontTypefaceOptions } from './text/system-fonts';

/** Herramientas de dibujo y efectos que se crean desde el lienzo. */
export type DrawingTool =
  | 'circle' | 'rectangle' | 'arrow' | 'line' | 'polygon' | 'freehand' | 'text' | 'image'
  | 'ring' | 'halo' | 'radar' | 'shape3d' | 'magnifier' | 'dragger';

/** Nombre visible de cada herramienta (tambien el nombre inicial del dibujo). */
export const DrawingToolNames: Readonly<Record<DrawingTool, string>> = {
  circle: 'Círculo', rectangle: 'Rectángulo', arrow: 'Flecha', line: 'Línea', polygon: 'Polígono', freehand: 'Mano alzada',
  text: 'Texto', image: 'Imagen', ring: 'Anillo', halo: 'Halo', radar: 'Radar', shape3d: 'Forma 3D', magnifier: 'Lupa', dragger: 'Arrastrador',
};

/** Tipo de renderer de cada herramienta. */
export const DrawingToolTypes: Readonly<Record<DrawingTool, VideoComponentType>> = {
  circle: VideoComponentType.Circle, rectangle: VideoComponentType.ShapePlanar, arrow: VideoComponentType.Line, line: VideoComponentType.Line,
  polygon: VideoComponentType.Polygon, freehand: VideoComponentType.Freehand, text: VideoComponentType.Text, image: VideoComponentType.Sprite,
  ring: VideoComponentType.Ring, halo: VideoComponentType.Halo, radar: VideoComponentType.Radar, shape3d: VideoComponentType.Shape3d,
  magnifier: VideoComponentType.Magnifier, dragger: VideoComponentType.Dragger,
};

export interface DrawingProperties {
  text?: string;
  fontSize?: number;
  name: string;
  color: string;
  borderColor: string;
  opacity: number;
  borderOpacity: number;
  x: number;
  y: number;
  thickness: number;
  scaleX: number;
  scaleY: number;
  rotation: number;
  start: number;
  end: number;
}

/** Que opcion guarda el color, el color de borde y el grosor en cada tipo (si lo tiene). */
export interface DrawingStyleFields {
  color?: string;
  border?: string;
  thickness?: string;
}

/** Duración con la que nacía el texto de una distancia, aunque su línea durara más. */
const FactoryTextMs = 1000;

const StyleFields: Readonly<Partial<Record<VideoComponentType, DrawingStyleFields>>> = {
  [VideoComponentType.Circle]: { color: 'fillColor', border: 'borderColor', thickness: 'borderWidth' },
  [VideoComponentType.ShapePlanar]: { color: 'color', border: 'strokeColor', thickness: 'strokeWidth' },
  [VideoComponentType.Line]: { color: 'color', thickness: 'widthMultiplier' },
  [VideoComponentType.Polygon]: { color: 'color', border: 'fillColor', thickness: 'widthMultiplier' },
  [VideoComponentType.Freehand]: { color: 'color', thickness: 'widthMultiplier' },
  [VideoComponentType.Text]: { color: 'color', border: 'outlineColor' },
  [VideoComponentType.Sprite]: { color: 'color' },
  [VideoComponentType.Ring]: { color: 'color', thickness: 'width' },
  [VideoComponentType.Halo]: { color: 'haloColor', border: 'ringColor' },
  [VideoComponentType.Radar]: { color: 'color' },
  [VideoComponentType.Shape3d]: { color: 'color' },
  [VideoComponentType.Magnifier]: { color: 'color', border: 'shadowColor' },
  [VideoComponentType.Dragger]: {},
  // El grupo no tiene color propio: se edita su transformación y, aparte, cada componente.
  [VideoComponentType.Group]: {},
};

export function drawingStyleFields(type: VideoComponentType): DrawingStyleFields {
  return StyleFields[type] ?? {};
}

/** Un componente de un grupo y qué tan adentro está (1 = hijo directo). */
export interface DrawingComponent {
  item: AnnotationDocument;
  depth: number;
}

/**
 * Los componentes de un dibujo agrupado, recorridos en profundidad y en el
 * orden en que se dibujan (como la lista de Dibujos), sin el propio grupo.
 */
export function drawingComponents(items: readonly AnnotationDocument[], id: string): DrawingComponent[] {
  const byParent = new Map<string, AnnotationDocument[]>();
  for (const item of items) {
    if (!item.parentId) continue;
    const siblings = byParent.get(item.parentId) ?? [];
    siblings.push(item);
    byParent.set(item.parentId, siblings);
  }
  const result: DrawingComponent[] = [];
  // Con un ciclo de padres guardado (datos viejos o corruptos), cada dibujo se visita una vez:
  // sin esto la recursión no terminaba y desbordaba la pila.
  const visited = new Set<string>([id]);
  const visit = (parentId: string, depth: number) => {
    for (const child of [...(byParent.get(parentId) ?? [])].sort((a, b) => b.order - a.order)) {
      if (visited.has(child._id)) continue;
      visited.add(child._id);
      result.push({ item: child, depth });
      visit(child._id, depth + 1);
    }
  };
  visit(id, 1);
  return result;
}

/** Los colores pueden venir como 'rgba(...)': el selector necesita '#rrggbb'. */
function toHexColor(color: string | undefined): string {
  if (!color) return '#ffffff';
  if (/^#[0-9a-f]{6}$/i.test(color)) return color.toLowerCase();
  const rgb = color.match(/rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)/i);
  if (!rgb) return '#ffffff';
  const values = rgb.slice(1, 4).map(Number);
  // Hay colores guardados en 0..1 (ej. 'rgba(1.0, 1.0, 1.0, 0.5)').
  const scale = values.every((v) => v <= 1) ? 255 : 1;
  return `#${values.map((v) => Math.round(Math.min(255, v * scale)).toString(16).padStart(2, '0')).join('')}`;
}

function colorOpacity(color: string | undefined): number {
  const value = color?.match(/rgba\([^)]*,\s*([\d.]+)\s*\)/i)?.[1];
  return value === undefined ? 100 : Math.round(Number(value) * 100);
}

export function isEditableDrawing(item: AnnotationDocument): boolean {
  return !!item.options && item.innerType in StyleFields;
}

export function drawingProperties(item: AnnotationDocument): DrawingProperties {
  const options = item.options!;
  const fields = drawingStyleFields(item.innerType);
  return {
    name: item.name,
    text: options['text']?.text,
    fontSize: options['fontSize']?.value,
    color: toHexColor(fields.color ? options[fields.color]?.color : undefined),
    borderColor: toHexColor(fields.border ? options[fields.border]?.color : fields.color ? options[fields.color]?.color : undefined),
    opacity: colorOpacity(fields.color ? options[fields.color]?.color : undefined),
    borderOpacity: colorOpacity(fields.border ? options[fields.border]?.color : fields.color ? options[fields.color]?.color : undefined),
    x: options['position'].x.value,
    y: options['position'].y.value,
    thickness: (fields.thickness ? options[fields.thickness]?.value : undefined) ?? 1,
    scaleX: options['scale'].x.value * 100,
    scaleY: options['scale'].y.value * 100,
    rotation: (options['is3d']?.checked ? options['rotation3d'] : options['rotation2d']).z.value * 180 / Math.PI,
    start: item.startTime / 1000,
    end: item.endTime / 1000,
  };
}

/** Ediciones persistentes; los movimientos intermedios pertenecen al lienzo. */
/** Un guardado de dibujos hecho en otra ventana (la segunda pantalla). */
export interface ForwardedAnnotationSave {
  workspaceId: string;
  documents: AnnotationDocument[];
  removed: AnnotationDocument[];
  groupId: string | null;
  recordHistory: boolean;
}

@Injectable({ providedIn: 'root' })
export class AnnotationEditorService {
  private readonly databases = inject(DatabaseService);
  private readonly history = inject(UndoRedoService);
  // Se pide recién al usar pausas (no hace falta para dibujar).
  private readonly injector = inject(Injector);
  readonly revision = signal(0);
  /** Cuantos dibujos hay copiados (para habilitar "Pegar"). */
  readonly clipboardSize = signal(0);
  private _clipboard: AnnotationDocument[] = [];

  /** Los dibujos de la secuencia (sin las pausas, que no se dibujan). */
  items(target: WorkspaceTimeline): AnnotationDocument[] {
    return this._all(target).filter((item) => item.type !== AnnotationType.Pause);
  }

  /** Las pausas de la secuencia (anotaciones de tipo pausa). */
  pauses(target: WorkspaceTimeline): AnnotationDocument[] {
    return this._all(target).filter((item) => item.type === AnnotationType.Pause).sort((a, b) => a.startTime - b.startTime);
  }

  /** Las pausas como tramos de la secuencia (para la reproducción y el export). */
  sequencePauses(target: WorkspaceTimeline): SequencePause[] {
    return normalizePauses(this.pauses(target).map((p) => ({ start: p.startTime, end: p.endTime })));
  }

  private _all(target: WorkspaceTimeline): AnnotationDocument[] {
    this.revision();
    const documents = this.databases.get(target.workspace.id)?.getByIndex(DatabaseType.Annotation, DatabaseIndexName.TimelineId, target.timeline._id) ?? [];
    const byId = new Map(documents.map((item) => [item._id, item]));
    // Los textos de distancia creados antes de sincronizar sus intervalos
    // terminan al segundo (la duración de fábrica), aunque la línea siga visible.
    // Con otra duración es que alguien lo recortó a propósito: se respeta.
    // Ajustar la lectura mantiene juntos el lienzo, la línea de tiempo y el export.
    return documents.map((item) => {
      if (item.innerType !== VideoComponentType.Text || !item.parentId || !item.options?.['text']?.text?.includes('%distance.')) return item;
      const parent = byId.get(item.parentId);
      if (parent?.innerType !== VideoComponentType.Line || item.startTime !== parent.startTime || item.endTime >= parent.endTime || item.endTime - item.startTime !== FactoryTextMs) return item;
      return { ...item, startTime: parent.startTime, endTime: parent.endTime,
        options: { ...item.options, startTime: parent.startTime, endTime: parent.endTime } };
    });
  }

  /**
   * Pausa en `time`: el video queda quieto `duration` ms, lo
   * que empieza después se corre y lo que la contiene se alarga, y la secuencia
   * dura eso más. Un solo paso de deshacer. Devuelve el id de la pausa.
   */
  addPause(target: WorkspaceTimeline, time: number, duration = DefaultPauseMs): string {
    const timeline = this._timeline(target);
    const start = Math.round(time);
    const length = Math.round(duration);
    if (!Number.isFinite(start) || start < timeline.start || start > timeline.end) throw new Error('La pausa tiene que estar dentro de la secuencia');
    if (!Number.isFinite(length) || length < 100 || length > 600_000) throw new Error('La pausa tiene que durar entre 0,1 s y 10 min');
    if (pauseAt(start, this.sequencePauses(target))) throw new Error('Ya hay una pausa en ese momento');
    const id = `pause|${crypto.randomUUID()}`;
    const pause = AnnotationDatabase.GetDefaultDocument(id, target.workspace.id);
    Object.assign(pause, {
      name: 'Pausa', label: 'Pausa', timelineId: target.timeline._id, mediaId: target.timeline.medias[0]?.id ?? null,
      type: AnnotationType.Pause, innerType: 'pause' as VideoComponentType, startTime: start, endTime: start + length,
      order: Number.MIN_SAFE_INTEGER, options: { startTime: start, endTime: start + length },
    });
    const shifted = this._all(target).flatMap((item) => {
      if (item.startTime > start) return [this._withTimes(item, item.startTime + length, item.endTime + length)];
      if (item.startTime <= start && start <= item.endTime) return [this._withTimes(item, item.startTime, item.endTime + length)];
      return [];
    });
    const groupId = getUndoRedoId('add-pause');
    this.save(target, [pause, ...shifted], [], groupId);
    this._timelines().updateItems([timeline], [{ end: timeline.end + length, length: timeline.length + length }], true, groupId);
    return id;
  }

  /** Quita la pausa y deshace lo que corrió (un solo paso de deshacer). */
  removePause(target: WorkspaceTimeline, id: string): void {
    const pause = this.pauses(target).find((p) => p._id === id);
    if (!pause) throw new Error('La pausa ya no existe');
    const timeline = this._timeline(target);
    const { startTime: start, endTime: end } = pause;
    const length = end - start;
    const shifted = this._all(target).flatMap((item) => {
      if (item._id === id) return [];
      if (item.startTime >= end) return [this._withTimes(item, item.startTime - length, item.endTime - length)];
      if (item.endTime <= start) return [];
      // Se superpone con la pausa: se le saca lo que duraba la pausa.
      const nextStart = Math.min(item.startTime, start);
      const nextEnd = item.endTime >= end ? item.endTime - length : start;
      return [this._withTimes(item, nextStart, Math.max(nextStart + 1, nextEnd))];
    });
    const groupId = getUndoRedoId('remove-pause');
    this.save(target, shifted, [pause], groupId);
    this._timelines().updateItems([timeline], [{ end: Math.max(timeline.start + 1, timeline.end - length), length: Math.max(1, timeline.length - length) }], true, groupId);
  }

  private _withTimes(item: AnnotationDocument, startTime: number, endTime: number): AnnotationDocument {
    const next = structuredClone(item);
    next.startTime = startTime;
    next.endTime = endTime;
    if (next.options) {
      if ('startTime' in next.options) next.options['startTime'] = startTime;
      if ('endTime' in next.options) next.options['endTime'] = endTime;
    }
    next.dateUpdate = Date.now();
    return next;
  }

  private _timelines(): TimelineService {
    return this.injector.get(TimelineService);
  }

  /** La secuencia tal como está guardada ahora (la de `target` puede ser vieja). */
  private _timeline(target: WorkspaceTimeline) {
    const timeline = this.databases.get(target.workspace.id)?.getById(DatabaseType.Timeline, target.timeline._id) ?? target.timeline;
    if (!timeline) throw new Error('La secuencia ya no existe');
    return timeline as WorkspaceTimeline['timeline'];
  }

  /** Dibujo nuevo en el centro del lienzo, desde `time` y por 5 s; `extra` pisa opciones (ej. la imagen). */
  create(target: WorkspaceTimeline, tool: DrawingTool, time: number, aspect: number, persist = true, extra: Record<string, unknown> = {}): AnnotationDocument {
    if (!Number.isFinite(time) || !Number.isFinite(aspect) || aspect <= 0) throw new Error('Coordenadas o tiempo inválidos');
    const id = `annotation|${crypto.randomUUID()}`;
    const document = AnnotationDatabase.GetDefaultDocument(id, target.workspace.id);
    const media = target.timeline.medias[0];
    const descriptor = { id: media?.id ?? '', workspaceId: target.workspace.id, timelineId: target.timeline._id, width: aspect, height: 1 };
    const position = { x: { value: aspect / 2 }, y: { value: 0.5 }, z: { value: 0 } };
    const payload = { position, startTime: Math.max(0, time), endTime: Math.max(0, time) + 5000 };
    const args = [descriptor, id, 'db', null] as const;
    document.timelineId = target.timeline._id;
    document.mediaId = media?.id ?? null;
    document.startTime = payload.startTime;
    document.endTime = payload.endTime;
    document.name = DrawingToolNames[tool];
    document.order = this.items(target).reduce((max, item) => Math.max(max, item.order + 1), 0);
    document.innerType = DrawingToolTypes[tool];
    const at = (x: number, y: number) => ({ x: { value: x }, y: { value: y }, z: { value: 0 } });
    const p = { ...payload, ...extra };
    switch (tool) {
      case 'circle':
        document.options = createCircleOptions({ radius: { x: { value: 0.08 }, y: { value: 0.08 } }, ...p }, ...args);
        break;
      case 'rectangle':
        document.options = createShapePlanarAnnotationOptions({ size: { x: { value: 0.25 }, y: { value: 0.15 } }, centeredShape: { checked: true }, ...p }, ...args);
        break;
      case 'text':
        document.options = createTextAnnotationOptions({ text: { text: 'Texto' }, maxWidth: { value: 1 }, ...p }, ...args);
        break;
      case 'image':
        document.options = { ...createAnnotationBaseRendererOptions(payload, ...args), sprite: { path: '' }, color: { color: '#ffffff' }, sizeAll: { value: 0.2 }, orientation: { selected: 'front' }, ...extra };
        break;
      case 'freehand':
        // Flecha al final, en la dirección del trazo.
        document.options = createFreehandOptions({ hasArrow: { checked: true }, points: [], ...p }, ...args);
        break;
      case 'polygon':
        document.options = { fillColor: { color: 'rgba(255, 255, 255, 0.5)' }, ...createPolygonOptions({ closed: { checked: true }, finished: { checked: true }, points: [], ...p }, ...args) };
        break;
      case 'ring':
        document.options = createRingAnnotationOptions(p, ...args);
        break;
      case 'halo':
        document.options = createHaloOptions(p, ...args);
        break;
      case 'radar':
        document.options = createRadarOptions(p, ...args);
        break;
      case 'shape3d':
        document.options = createShape3dOptions(p, descriptor, id, 'db');
        break;
      case 'magnifier':
        document.options = createMagnifierOptions(p, ...args);
        break;
      case 'dragger':
        document.options = createDraggerOptions({ startPoint: at(aspect / 2, 0.5), endPoint: at(aspect / 2 + 0.15, 0.5), ...p } as never, ...args);
        break;
      case 'line':
        document.options = createLineOptions({ finished: { checked: true }, arrowMultiplier: { value: 0 }, points: [{ x: { value: -0.12 }, y: { value: 0 } }, { x: { value: 0.12 }, y: { value: 0 } }], ...p }, ...args);
        break;
      default:
        document.options = createLineOptions({ finished: { checked: true }, points: [{ x: { value: -0.12 }, y: { value: 0 } }, { x: { value: 0.12 }, y: { value: 0 } }], ...p }, ...args);
    }
    document.options['order'] = document.order;
    // Como la referencia: los valores con que se creó, para «Restablecer» desde el panel.
    document.originalOptions = structuredClone(document.options);
    if (persist) this.save(target, [document]);
    return document;
  }

  /** Guarda las propiedades (un paso de deshacer). */
  updateProperties(target: WorkspaceTimeline, id: string, value: DrawingProperties): void {
    const next = this.buildProperties(target, id, value);
    if (next) this.save(target, [next]);
  }

  /** Cambia una opción propia del tipo de dibujo; la previsualización no persiste. */
  buildSpecificOption(target: WorkspaceTimeline, id: string, key: string, value: DrawingOptionValue): AnnotationDocument | null {
    const item = this.items(target).find(document => document._id === id);
    if (!item || !isEditableDrawing(item) || item.options?.['isLocked']?.checked) throw new Error('Selecciona un dibujo editable y desbloqueado');
    const field = [...drawingOptionFields(item.innerType), ...commonOptionFields(item.options)].find(option => option.key === key);
    if (!field) throw new Error('Esta opción no corresponde al dibujo');
    if (drawingOptionValue(item.options!, field) === value) return null;
    const next = structuredClone(item);
    setDrawingOption(next.options!, field, value);
    next.dateUpdate = Date.now();
    return next;
  }

  updateSpecificOption(target: WorkspaceTimeline, id: string, key: string, value: DrawingOptionValue): void {
    const next = this.buildSpecificOption(target, id, key, value);
    if (next) this.save(target, [next]);
  }

  /** Transiciones de entrada, salida o bucle (un paso de deshacer). */
  updateTransitions(target: WorkspaceTimeline, id: string, kind: TransitionKind, state: TransitionState): void {
    const item = this.items(target).find(document => document._id === id);
    if (!item || !isEditableDrawing(item) || item.options?.['isLocked']?.checked) throw new Error('Selecciona un dibujo editable y desbloqueado');
    this._change(target, id, (next) => setTransitionState(next.options!, kind, state));
  }

  /** Cambia solo el intervalo, sin alterar otras propiedades del dibujo. */
  updateInterval(target: WorkspaceTimeline, id: string, startTime: number, endTime: number): void {
    this.updateIntervals(target, [{ id, startTime, endTime }]);
  }

  /**
   * Lleva el inicio y/o el fin de varios dibujos a un tiempo (ajustar a la aguja,
   * alinear con el primero). Un solo paso de deshacer; si alguno quedaría al revés, no cambia nada.
   */
  setEdges(target: WorkspaceTimeline, ids: readonly string[], startTime: number | null, endTime: number | null): void {
    const items = this.items(target);
    const changes = ids.map((id) => {
      const item = items.find((document) => document._id === id);
      if (!item) throw new Error('El dibujo ya no existe');
      const next = { id, startTime: Math.round(startTime ?? item.startTime), endTime: Math.round(endTime ?? item.endTime) };
      if (next.startTime < 0 || next.endTime <= next.startTime)
        throw new Error(`«${item.name || 'Dibujo'}» quedaría con el inicio después del fin`);
      return next;
    });
    this.updateIntervals(target, changes, true);
  }

  /**
   * Varios intervalos a la vez (mover una selección): un solo paso de deshacer. Lo que cuelga de
   * cada dibujo lo acompaña (ver `followInterval`), salvo lo que también viene en `changes`.
   * Los cambios seguidos con el mismo `stepId` (una tecla repetida) se deshacen juntos.
   */
  updateIntervals(target: WorkspaceTimeline, changes: readonly { id: string; startTime: number; endTime: number }[], anyDrawing = false, stepId: string | null = null): void {
    const items = this.items(target);
    const next = new Map<string, AnnotationDocument>();
    const explicit = new Set(changes.map(({ id }) => id));
    for (const { id, startTime, endTime } of changes) {
      const item = items.find((document) => document._id === id);
      // Desde la línea de tiempo también se mueven grupos y visualizaciones (lo que no tiene inspector).
      if (!item || !(anyDrawing ? !!item.options : isEditableDrawing(item))) throw new Error('Selecciona un dibujo editable');
      if (!Number.isInteger(startTime) || !Number.isInteger(endTime) || startTime < 0 || endTime <= startTime) {
        throw new Error('El intervalo del dibujo no es válido');
      }
      if (item.startTime === startTime && item.endTime === endTime) continue;
      const interval = { startTime, endTime };
      next.set(id, withInterval(item, interval));
      for (const child of descendantsOf(items, id)) {
        if (explicit.has(child._id)) continue;
        const followed = followInterval(child, item, interval);
        if (followed.startTime !== child.startTime || followed.endTime !== child.endTime) next.set(child._id, withInterval(child, followed));
      }
    }
    if (next.size) this.save(target, [...next.values()], [], stepId);
  }

  /**
   * El dibujo con esas propiedades, sin guardarlo (para la vista previa).
   * `null` si no cambia nada; error si algún valor no sirve.
   */
  buildProperties(target: WorkspaceTimeline, id: string, value: DrawingProperties): AnnotationDocument | null {
    const item = this.items(target).find(document => document._id === id);
    if (!item || !isEditableDrawing(item)) throw new Error('Selecciona un dibujo editable de esta secuencia');
    if (![value.start, value.end, value.thickness, value.scaleX, value.scaleY, value.rotation, value.opacity, value.borderOpacity, value.x, value.y].every(Number.isFinite)
      || value.start < 0 || value.end <= value.start || value.thickness < 0 || value.thickness > 20
      || value.scaleX < 1 || value.scaleX > 1000 || value.scaleY < 1 || value.scaleY > 1000
      || value.rotation < -360 || value.rotation > 360
      || value.opacity < 0 || value.opacity > 100 || value.borderOpacity < 0 || value.borderOpacity > 100) {
      throw new Error('Revisa el intervalo, grosor, posición, escalas y opacidad (0–100 %)');
    }
    if (![value.color, value.borderColor].every(color => /^#[0-9a-f]{6}$/i.test(color))) throw new Error('Usa colores hexadecimales de seis dígitos');
    const next = structuredClone(item);
    const options = next.options!;
    next.name = value.name.trim();
    next.startTime = Math.round(value.start * 1000);
    next.endTime = Math.round(value.end * 1000);
    if (next.endTime <= next.startTime) throw new Error('La duración mínima es un milisegundo');
    options['startTime'] = next.startTime;
    options['endTime'] = next.endTime;
    options['scale'].x.value = value.scaleX / 100;
    options['scale'].y.value = value.scaleY / 100;
    const rotation = (options['is3d']?.checked ? options['rotation3d'] : options['rotation2d']).z;
    const radians = value.rotation * Math.PI / 180;
    if (Math.abs(rotation.value - radians) > 1e-9) rotation.value = radians;
    options['position'].x.value = value.x;
    options['position'].y.value = value.y;
    const fields = drawingStyleFields(item.innerType);
    const withAlpha = (key: string, hex: string, opacity: number) => {
      const [r, g, b] = [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16));
      options[key] = { ...(options[key] ?? {}), color: opacity < 100 ? `rgba(${r}, ${g}, ${b}, ${opacity / 100})` : hex };
    };
    if (fields.color && (toHexColor(options[fields.color]?.color) !== value.color.toLowerCase() || colorOpacity(options[fields.color]?.color) !== value.opacity)) withAlpha(fields.color, value.color, value.opacity);
    if (fields.border && (toHexColor(options[fields.border]?.color) !== value.borderColor.toLowerCase() || colorOpacity(options[fields.border]?.color) !== value.borderOpacity)) withAlpha(fields.border, value.borderColor, value.borderOpacity);
    if (fields.thickness && options[fields.thickness]) options[fields.thickness].value = value.thickness;
    if (options['text']) {
      if (!Number.isFinite(value.fontSize) || value.fontSize! < 0.01 || value.fontSize! > 4) throw new Error('Tamaño de texto entre 0,01 y 4');
      options['text'].text = value.text ?? '';
      options['fontSize'].value = value.fontSize;
    }
    if (JSON.stringify(next) === JSON.stringify(item)) return null;
    next.dateUpdate = Date.now();
    return next;
  }

  /**
   * Como la referencia (updateAnnotationOptionsByAction): cambia ajustes del
   * panel por su ruta en las opciones. El 3D y el chroma key pasan también a
   * lo que cuelga del dibujo; la escala «Todo» cambia X e Y; al cambiar la
   * familia de fuente se busca un estilo que tenga; un destello nuevo dura lo
   * que su animación. Devuelve los dibujos cambiados (sin guardarlos).
   */
  buildOptions(target: WorkspaceTimeline, id: string, changes: readonly { path: string; value: unknown }[], all: readonly AnnotationDocument[] = this.items(target)): AnnotationDocument[] {
    const item = all.find((v) => v._id === id);
    if (!item?.options) throw new Error('El dibujo ya no existe');
    const affected = new Map<string, AnnotationDocument>();
    const touch = (doc: AnnotationDocument) => {
      let next = affected.get(doc._id);
      if (!next) {
        next = structuredClone(doc);
        affected.set(doc._id, next);
      }
      return next;
    };
    const root = touch(item);
    for (const { path, value } of changes) {
      const before = getAt(root.options, path);
      setAt(root.options!, path, structuredClone(value));
      if (path === 'is3d' || path === 'isChromaKey') {
        for (const child of descendantsOf(all, id)) {
          if (!child.options) continue;
          const next = touch(child);
          next.options![path] = { ...(next.options![path] ?? {}), ...(value as object) };
        }
      }
      if (path === 'scaleAll') {
        const scale = (value as { value: number }).value;
        root.options!['scale'] = { ...root.options!['scale'], x: { value: scale }, y: { value: scale } };
      }
      if (path === 'fontFamily') {
        const faces = fontTypefaceOptions(String((value as { selected?: string }).selected ?? 'default'));
        const current = root.options!['fontTypeface']?.selected;
        if (!faces.some((face) => face.id === current)) root.options!['fontTypeface'] = { ...(root.options!['fontTypeface'] ?? {}), selected: faces.find((face) => face.id === 'regular')?.id ?? faces[0].id };
      }
      if (/^transitions(In|Out|Loop)$/.test(path)) {
        // Un destello recién agregado dura lo que dura su animación.
        const previous = ((before as { values?: { id: string }[] } | undefined)?.values ?? []).map((v) => v.id);
        for (const animation of (value as { values?: { id: string; duration?: number; targetParams?: { data?: any }[] }[] }).values ?? []) {
          if (animation.id === 'sprite' && !previous.includes('sprite')) {
            const duration = animation.targetParams?.[0]?.data?.options?.duration?.value;
            if (typeof duration === 'number') {
              const list = getAt(root.options, path).values as { id: string; duration?: number }[];
              list.find((v) => v.id === 'sprite')!.duration = duration;
            }
          }
        }
      }
    }
    const now = Date.now();
    return [...affected.values()].filter((next) => {
      const original = all.find((v) => v._id === next._id)!;
      if (JSON.stringify(next) === JSON.stringify(original)) return false;
      next.dateUpdate = now;
      return true;
    });
  }

  /** Cambios de varios dibujos a la vez, en orden: cada uno parte de lo que dejó el anterior (sin guardarlos). */
  buildChanges(target: WorkspaceTimeline, changes: readonly { id: string; path: string; value: unknown }[]): AnnotationDocument[] {
    let all: readonly AnnotationDocument[] = this.items(target);
    const next = new Map<string, AnnotationDocument>();
    for (let i = 0; i < changes.length;) {
      const { id } = changes[i];
      const same = [];
      while (changes[i]?.id === id) same.push(changes[i++]);
      for (const document of this.buildOptions(target, id, same, all)) next.set(document._id, document);
      all = all.map((item) => next.get(item._id) ?? item);
    }
    return [...next.values()];
  }

  /** Guarda cambios del panel (un paso de deshacer). */
  updateOptions(target: WorkspaceTimeline, id: string, changes: readonly { path: string; value: unknown }[]): void {
    const next = this.buildOptions(target, id, changes);
    if (next.length) this.save(target, next);
  }

  /** Jugadores a los que sigue un dibujo («Tracking de Jugadores»), con sus piezas si es un grupo; un paso de deshacer. */
  setTrackIds(target: WorkspaceTimeline, id: string, values: readonly string[]): void {
    const all = this.items(target);
    const item = all.find((v) => v._id === id);
    if (!item?.options) throw new Error('El dibujo ya no existe');
    const colors = this.injector.get(AutomatedTrackingDataService).teamColors(target.timeline.medias[0]?.id, values);
    const edits = new Map<string, { path: string; value: unknown }[]>();
    for (const e of [{ id, changes: trackListChanges(item, values) }, ...groupMemberChanges(all, item, values), ...teamColorEdits(all, item, colors)]) edits.set(e.id, [...(edits.get(e.id) ?? []), ...e.changes]);
    const byId = new Map<string, AnnotationDocument>();
    for (const [editedId, changes] of edits) for (const doc of this.buildOptions(target, editedId, changes)) byId.set(doc._id, doc);
    if (byId.size) this.save(target, [...byId.values()]);
  }

  /** Ajustes favoritos (★) de un dibujo. */
  setFavorites(target: WorkspaceTimeline, id: string, favoriteOptionIds: readonly string[]): void {
    this._change(target, id, (next) => (next.favoriteOptionIds = [...new Set(favoriteOptionIds)]));
  }

  /**
   * Como la referencia (convertGroup): un grupo enlazado (mueve a sus
   * componentes) pasa a estándar (cada uno con su posición) o al revés. El
   * grupo nuevo reemplaza al anterior; un solo paso de deshacer. Devuelve su id.
   */
  convertGroup(target: WorkspaceTimeline, id: string, to: AnnotationType.Group | AnnotationType.Video): string {
    const all = this.items(target);
    const root = all.find((v) => v._id === id);
    if (!root?.options || root.innerType !== VideoComponentType.Group) throw new Error('Selecciona un grupo');
    if (root.type === to) return id;
    const children = all.filter((v) => v.parentId === id);
    let reference = children.find((v) => v.type === AnnotationType.Video && !v.options?.['detachTrackPosition']?.checked);
    const zero = { x: { value: 0 }, y: { value: 0 }, z: { value: 0 } };
    const group = AnnotationDatabase.GetDefaultDocument(`annotation|${crypto.randomUUID()}`, target.workspace.id);
    group.timelineId = root.timelineId;
    group.mediaId = root.mediaId;
    group.innerType = VideoComponentType.Group;
    group.type = to;
    group.name = to === AnnotationType.Group ? 'Grupo Estándar' : 'Grupo Enlazado';
    group.startTime = root.startTime;
    group.endTime = root.endTime;
    group.order = root.order;
    group.parentId = root.parentId;
    group.storageType = root.storageType;
    group.favoriteOptionIds = [...(root.favoriteOptionIds ?? [])];
    group.options = createGroupVideoAnnotationOptions({ position: zero, startTime: group.startTime, endTime: group.endTime }, null, group._id, 'db', null);
    group.options['order'] = group.order;
    group.options['parentDataId'] = group.parentId;
    group.options['parentAnnotationId'] = group.parentId;
    group.options['isTracking'] = { ...(group.options['isTracking'] ?? {}), checked: !!root.options['isTracking']?.checked };
    if (to === AnnotationType.Video) {
      if (reference) {
        group.options['is3d'] = { ...(group.options['is3d'] ?? {}), checked: !!reference.options!['is3d']?.checked };
        group.options['isChromaKey'] = { ...(group.options['isChromaKey'] ?? {}), checked: !!reference.options!['isChromaKey']?.checked };
        group.options['position'] = structuredClone(reference.options!['position'] ?? zero);
      } else {
        reference = children.find((v) => v.type === AnnotationType.Video);
      }
    }
    group.originalOptions = structuredClone(group.options);
    const rootPosition = root.options['position'] ?? zero;
    const nextChildren = children.map((child) => {
      const next = structuredClone(child);
      next.parentId = group._id;
      if (next.options) {
        next.options['parentDataId'] = group._id;
        next.options['parentAnnotationId'] = group._id;
        if (to === AnnotationType.Video && reference?.options) {
          next.options['is3d'] = { ...(next.options['is3d'] ?? {}), checked: !!reference.options['is3d']?.checked };
          next.options['isChromaKey'] = { ...(next.options['isChromaKey'] ?? {}), checked: !!reference.options['isChromaKey']?.checked };
        }
        if (child.type === AnnotationType.Video && !child.options?.['detachTrackPosition']?.checked && next.options['position']) {
          const sign = to === AnnotationType.Group ? 1 : -1;
          const base = to === AnnotationType.Group ? rootPosition : group.options!['position'];
          const p = next.options['position'];
          next.options['position'] = { x: { value: p.x.value + sign * base.x.value }, y: { value: p.y.value + sign * base.y.value }, z: { value: (p.z?.value ?? 0) + sign * (base.z?.value ?? 0) } };
        }
      }
      return next;
    });
    this.save(target, [group, ...nextChildren], [root]);
    return group._id;
  }

  selectedTree(target: WorkspaceTimeline, ids: readonly string[]): AnnotationDocument[] {
    const all = this.items(target);
    const selected = new Set(ids);
    let changed = true;
    while (changed) {
      changed = false;
      for (const item of all) if (item.parentId && selected.has(item.parentId) && !selected.has(item._id)) { selected.add(item._id); changed = true; }
    }
    return all.filter(item => selected.has(item._id));
  }

  /**
   * Como la referencia (groupParental): los elegidos pasan a ser hijos del
   * dibujo `parentId`, que se queda donde está. Los hijos toman su inicio y fin.
   * Si el padre estaba bajo uno de los elegidos, sale de esa cadena para no
   * formar un ciclo. Un solo paso de deshacer.
   */
  groupParental(target: WorkspaceTimeline, parentId: string, ids: readonly string[]): void {
    const all = this.items(target);
    const parent = all.find(v => v._id === parentId);
    if (!parent?.options) throw new Error('Elige el dibujo padre');
    const chosen = new Set(ids.filter(id => id !== parentId));
    const children = all.filter(v => chosen.has(v._id) && v.options);
    if (!children.length) throw new Error('Selecciona al menos dos dibujos');
    const updated = new Map<string, AnnotationDocument>();
    const next = (doc: AnnotationDocument) => updated.get(doc._id) ?? doc;
    // Sacar al padre de cualquier cadena que pase por uno de los hijos elegidos, a cualquier
    // altura: con C > M > P y C elegido como hijo de P, antes solo se miraba el padre directo
    // (M, no elegido) y se guardaba el ciclo C → P → M → C, que hacía desaparecer los dibujos.
    // Se sube por toda la cadena; el dibujo que cuelga de un elegido pasa al padre de ese elegido,
    // y se repite hasta que en la cadena no quede ninguno.
    const byId = new Map(all.map(v => [v._id, v]));
    const lift = (doc: AnnotationDocument, parentDocId: string | null) => {
      const moved = structuredClone(doc);
      moved.parentId = parentDocId;
      if (moved.options) {
        moved.options['parentDataId'] = parentDocId;
        moved.options['parentAnnotationId'] = parentDocId;
      }
      updated.set(moved._id, moved);
    };
    for (let guard = 0; guard <= all.length; guard++) {
      let cursor = next(parent);
      const seen = new Set<string>([cursor._id]);
      let changed = false;
      while (cursor.parentId) {
        const original = byId.get(cursor.parentId);
        if (!original) break;
        const up = next(original);
        // Un ciclo que ya estaba guardado se corta aquí.
        if (seen.has(up._id)) { lift(cursor, null); changed = true; break; }
        seen.add(up._id);
        if (chosen.has(up._id)) { lift(cursor, up.parentId ?? null); changed = true; break; }
        cursor = up;
      }
      if (!changed) break;
    }
    const newParent = next(parent);
    for (const child of children) {
      const moved = structuredClone(child);
      moved.parentId = newParent._id;
      moved.startTime = newParent.startTime;
      moved.endTime = newParent.endTime;
      if (moved.options) {
        moved.options['parentDataId'] = newParent._id;
        moved.options['parentAnnotationId'] = newParent._id;
        moved.options['startTime'] = newParent.startTime;
        moved.options['endTime'] = newParent.endTime;
      }
      updated.set(moved._id, moved);
    }
    this.save(target, [...updated.values()]);
  }

  /**
   * Agrupa los elegidos en un grupo nuevo. Los dibujos planos se mueven juntos (grupo enlazado).
   * Con alguno de la cancha, o si sólo algunos usan chroma key, el grupo es estándar, como en la
   * referencia (groupStandard): sólo los reúne y cada uno conserva su lugar.
   */
  group(target: WorkspaceTimeline, ids: readonly string[]): string {
    const items = this.items(target).filter(item => ids.includes(item._id) && !item.parentId && item.options);
    if (items.length < 2) throw new Error('Selecciona al menos dos dibujos sin agrupar');
    const group = AnnotationDatabase.GetDefaultDocument(`annotation|${crypto.randomUUID()}`, target.workspace.id);
    group.timelineId = target.timeline._id;
    group.innerType = VideoComponentType.Group;
    const drawings = this.selectedTree(target, items.map(item => item._id)).filter(item => item.type !== AnnotationType.Group);
    const count = (option: 'is3d' | 'isChromaKey') => drawings.filter(item => item.options?.[option]?.checked).length;
    const onField = count('is3d');
    const chroma = count('isChromaKey');
    const standard = onField > 0 || (chroma > 0 && chroma < drawings.length);
    if (standard) group.type = AnnotationType.Group;
    group.name = 'Grupo';
    group.startTime = Math.min(...items.map(item => item.startTime));
    group.endTime = Math.max(...items.map(item => item.endTime));
    // El grupo ocupa el lugar del más alto de sus dibujos (en la lista y al dibujar).
    group.order = Math.max(...items.map(item => item.order));
    group.mediaId = items[0].mediaId;
    group.options = createGroupVideoAnnotationOptions({ position: { x: { value: 0 }, y: { value: 0 }, z: { value: 0 } }, startTime: group.startTime, endTime: group.endTime }, null, group._id, 'db', null);
    group.options['order'] = group.order;
    group.options['is3d'] = { ...(group.options['is3d'] ?? {}), checked: onField > 0 && onField === drawings.length };
    group.options['isChromaKey'] = { ...(group.options['isChromaKey'] ?? {}), checked: !standard && chroma > 0 };
    const children = items.map(item => ({ ...structuredClone(item), parentId: group._id, options: { ...structuredClone(item.options), parentDataId: group._id, parentAnnotationId: group._id } }));
    this.save(target, [group, ...children]);
    return group._id;
  }

  /** Deshace los grupos elegidos (uno dentro de otro también) en un solo paso; devuelve lo que contenían. */
  ungroup(target: WorkspaceTimeline, ids: string | readonly string[]): string[] {
    const chosen = new Set(typeof ids === 'string' ? [ids] : ids);
    const items = this.items(target);
    const groups = new Map(items.filter(item => chosen.has(item._id) && item.innerType === VideoComponentType.Group).map(item => [item._id, item]));
    if (!groups.size) return [];
    const children = items.filter(item => !groups.has(item._id) && groups.has(item.parentId ?? '')).map(item => {
      const next = structuredClone(item);
      const seen = new Set<string>();
      for (let group = groups.get(next.parentId ?? ''); group && !seen.has(group._id); group = groups.get(next.parentId ?? '')) {
        seen.add(group._id);
        next.parentId = group.parentId;
        // La posición de un grupo de la otra escena está en otras unidades (pantalla o cancha): no movía a la pieza.
        const sameScene = !!next.options!['is3d']?.checked === !!group.options!['is3d']?.checked;
        if (sameScene) for (const axis of ['x', 'y', 'z']) next.options!['position'][axis].value += group.options!['position'][axis].value;
      }
      next.options!['parentDataId'] = next.parentId;
      next.options!['parentAnnotationId'] = next.parentId;
      return next;
    });
    this.save(target, children, [...groups.values()]);
    return children.map(item => item._id);
  }

  editPoint(target: WorkspaceTimeline, id: string, index: number, action: 'insert' | 'remove'): void {
    const item = this.items(target).find(item => item._id === id);
    if (!item || ![VideoComponentType.Line, VideoComponentType.Polygon, VideoComponentType.Freehand].includes(item.innerType)) throw new Error('Selecciona una línea o un polígono');
    const next = structuredClone(item);
    const points = next.options!['points'];
    if (!Number.isInteger(index) || index < 0 || index >= points.length) throw new Error('Punto inválido');
    if (action === 'remove') {
      const minimum = item.innerType === VideoComponentType.Polygon ? 3 : 2;
      if (points.length <= minimum) throw new Error(minimum === 3 ? 'El polígono necesita al menos tres puntos' : 'La línea necesita al menos dos puntos');
      points.splice(index, 1);
    } else {
      // El último tramo de un polígono vuelve al inicio. Una línea abierta termina allí.
      const openEnd = index === points.length - 1 && item.innerType !== VideoComponentType.Polygon;
      const from = openEnd ? index - 1 : index;
      const a = points[from], b = points[(from + 1) % points.length];
      points.splice(from + 1, 0, { x: { value: (a.x.value + b.x.value) / 2 }, y: { value: (a.y.value + b.y.value) / 2 } });
    }
    this.save(target, [next]);
  }

  /** Elimina los dibujos y todo lo que tengan adentro (un paso de deshacer). */
  remove(target: WorkspaceTimeline, ids: readonly string[]): void {
    this.save(target, [], this.selectedTree(target, ids));
  }

  rename(target: WorkspaceTimeline, id: string, name: string): void {
    this._change(target, id, (next) => (next.name = name.trim() || next.name));
  }

  setVisible(target: WorkspaceTimeline, id: string, visible: boolean): void {
    this._change(target, id, (next) => (next.options!['isVisible'] = { ...(next.options!['isVisible'] ?? {}), checked: visible }));
  }

  /** Bloqueado: no se mueve ni se edita con el ratón. Varios a la vez son un solo paso de deshacer. */
  setLocked(target: WorkspaceTimeline, ids: string | readonly string[], locked: boolean): void {
    const chosen = new Set(typeof ids === 'string' ? [ids] : ids);
    const changed = this.items(target)
      .filter((item) => chosen.has(item._id) && item.options && !!item.options['isLocked']?.checked !== locked)
      .map((item) => {
        const next = structuredClone(item);
        next.options!['isLocked'] = { ...(next.options!['isLocked'] ?? {}), checked: locked };
        next.dateUpdate = Date.now();
        return next;
      });
    if (changed.length) this.save(target, changed);
  }

  /** Con chroma key el dibujo queda por debajo de los jugadores (pinta el césped). */
  setChromaKey(target: WorkspaceTimeline, id: string, enabled: boolean): void {
    this._change(target, id, (next) => (next.options!['isChromaKey'] = { ...(next.options!['isChromaKey'] ?? {}), checked: enabled }));
  }

  /** Imagen de un dibujo de imagen (ruta de un archivo local). */
  setImagePath(target: WorkspaceTimeline, id: string, path: string): void {
    this._change(target, id, (next) => {
      if (next.innerType !== VideoComponentType.Sprite) throw new Error('Selecciona un dibujo de imagen');
      next.options!['sprite'] = { ...(next.options!['sprite'] ?? {}), path };
    });
  }

  /**
   * Sube o baja un puesto los dibujos elegidos entre sus hermanos (lo de más arriba se dibuja
   * encima). Varios juntos se mueven en bloque, sin cambiar el orden entre ellos: de uno en uno,
   * dos vecinos se intercambiaban y quedaban igual. Un solo paso de deshacer.
   */
  moveOrder(target: WorkspaceTimeline, ids: string | readonly string[], direction: 'up' | 'down'): void {
    const chosen = new Set(typeof ids === 'string' ? [ids] : ids);
    const all = this.items(target);
    const parentOf = (item: AnnotationDocument) => item.parentId ?? null;
    const changed: AnnotationDocument[] = [];
    for (const parent of new Set(all.filter((item) => chosen.has(item._id)).map(parentOf))) {
      const before = all.filter((item) => parentOf(item) === parent).sort((a, b) => a.order - b.order);
      const siblings = [...before];
      const [from, to, step] = direction === 'up' ? [siblings.length - 2, -1, -1] : [1, siblings.length, 1];
      for (let at = from; at !== to && at >= 0 && at < siblings.length; at += step) {
        const next = at - step;
        if (chosen.has(siblings[at]._id) && !chosen.has(siblings[next]._id)) [siblings[at], siblings[next]] = [siblings[next], siblings[at]];
      }
      if (siblings.every((item, at) => item === before[at])) continue;
      // Los mismos puestos de antes; si dos dibujos compartían el suyo, se separan.
      let last = -Infinity;
      siblings.forEach((item, at) => {
        const order = Math.max(before[at].order, last + 1);
        last = order;
        if (order === item.order) return;
        const next = structuredClone(item);
        next.order = order;
        if (next.options) next.options['order'] = order;
        changed.push(next);
      });
    }
    if (changed.length) this.save(target, changed);
  }

  /** Copia en memoria (con los hijos) para pegar en esta u otra secuencia. */
  copy(target: WorkspaceTimeline, ids: readonly string[]): number {
    const tree = this.selectedTree(target, ids);
    this._clipboard = tree.length ? structuredClone(tree) : this._clipboard;
    this.clipboardSize.set(this._clipboard.length);
    return tree.length;
  }

  /** Pega lo copiado empezando en `time`; devuelve los ids de arriba (para seleccionarlos). */
  paste(target: WorkspaceTimeline, time: number): string[] {
    if (!this._clipboard.length) return [];
    const start = Math.min(...this._clipboard.map((item) => item.startTime));
    const copies = this._cloneTree(target, this._clipboard, Math.max(0, time) - start, 0, 0);
    this.save(target, copies);
    return copies.filter((item) => !item.parentId || !copies.some((v) => v._id === item.parentId)).map((item) => item._id);
  }

  /**
   * Como la referencia (Alt + arrastrar): copia los dibujos (con lo que cuelga
   * de ellos) corridos `dx`, `dy` en el espacio de su grupo. Un paso de deshacer.
   */
  duplicateAt(target: WorkspaceTimeline, ids: readonly string[], dx: number, dy: number): string[] {
    const tree = this.selectedTree(target, ids);
    if (!tree.length) return [];
    const copies = this._cloneTree(target, tree, 0, dx, dy);
    this.save(target, copies);
    const copied = new Set(copies.map((item) => item._id));
    return copies.filter((item) => !item.parentId || !copied.has(item.parentId)).map((item) => item._id);
  }

  /** Duplica en el mismo momento, un poco corrido para que se vea. */
  duplicate(target: WorkspaceTimeline, ids: readonly string[]): string[] {
    const tree = this.selectedTree(target, ids);
    if (!tree.length) return [];
    const copies = this._cloneTree(target, tree, 0, 0.02, 0.02);
    this.save(target, copies);
    return copies.filter((item) => !item.parentId || !copies.some((v) => v._id === item.parentId)).map((item) => item._id);
  }

  /**
   * Parte en dos, en `time`, los dibujos elegidos que están ahí. Cada mitad conserva sus ajustes, sus jugadores y lo que
   * cuelga de ella, y en el corte no hay transición: el vídeo se ve igual que antes. La izquierda acaba un
   * milisegundo antes: con el mismo tiempo, las dos se verían en ese cuadro. Un solo paso de deshacer.
   * Devuelve los de la derecha.
   */
  split(target: WorkspaceTimeline, ids: readonly string[], time: number): string[] {
    const at = Math.round(time);
    const crosses = (item: AnnotationDocument) => item.startTime < at - 1 && item.endTime > at;
    const roots = this.items(target).filter((item) => ids.includes(item._id) && item.options && crosses(item));
    const tree = this.selectedTree(target, roots.map((item) => item._id));
    // Lo que dentro de un grupo empieza después del corte pasa entero a la mitad de la derecha.
    const later = tree.filter((item) => item.endTime > at);
    const left = tree.filter(crosses).map((item) => withoutTransition(withInterval(item, { startTime: item.startTime, endTime: at - 1 }), 'Out'));
    const right = this._cloneTree(target, later, 0, 0, 0).map((copy, index) => {
      const item = later[index];
      copy.order = item.order;
      if (copy.options) copy.options['order'] = item.order;
      return crosses(item) ? withoutTransition(withInterval(copy, { startTime: at, endTime: item.endTime }), 'In') : copy;
    });
    this.save(target, [...left, ...right], later.filter((item) => !crosses(item)));
    return right.filter((_, index) => roots.includes(later[index])).map((item) => item._id);
  }

  save(target: WorkspaceTimeline, documents: AnnotationDocument[], removed: AnnotationDocument[] = [], groupId: string | null = null, recordHistory = true): void {
    if ([...documents, ...removed].some(item => item.workspaceId !== target.workspace.id || item.timelineId !== target.timeline._id)) throw new Error('El dibujo pertenece a otra secuencia');
    this.saveInWorkspace(target.workspace.id, documents, removed, groupId, recordHistory);
  }

  /**
   * Guarda dibujos de cualquier secuencia de un proyecto (lo usa el organizador
   * al crear, duplicar o borrar secuencias), con su paso de deshacer.
   */
  /** Lo que acaba de cambiar deshacer o rehacer; `revived`: volvió algo que no estaba. */
  readonly travelled = signal<{ workspaceId: string; ids: readonly string[]; revived: boolean } | null>(null);

  private _forward: ((save: ForwardedAnnotationSave) => void) | null = null;

  /**
   * Segunda pantalla: lo que se guarda se ve al instante aquí y se manda a la
   * ventana principal, que lo guarda y lleva el deshacer.
   */
  forwardSavesTo(forward: ((save: ForwardedAnnotationSave) => void) | null): void {
    this._forward = forward;
  }

  saveInWorkspace(workspaceId: string, documents: AnnotationDocument[], removed: AnnotationDocument[] = [], groupId: string | null = null, recordHistory = true): void {
    const target = { workspace: { id: workspaceId } };
    const db = this.databases.get(target.workspace.id);
    if (!db) throw new Error('Proyecto cerrado');
    const after: DocumentChange[] = [...documents.map(document => ({ dbType: DatabaseType.Annotation, id: document._id, document: structuredClone(document) })), ...removed.map(document => ({ dbType: DatabaseType.Annotation, id: document._id, document: null }))];
    if (!after.length) return;
    const before = after.map(change => ({ ...change, document: db.getById(DatabaseType.Annotation, change.id) }));
    const apply = (changes: DocumentChange[]) => {
      const current = this.databases.get(target.workspace.id);
      if (!current) throw new Error('Proyecto cerrado');
      current.applyChanges(changes);
      this.revision.update(value => value + 1);
    };
    apply(after);
    if (this._forward) {
      this._forward({ workspaceId, documents: structuredClone(documents), removed: structuredClone(removed), groupId, recordHistory });
      return;
    }
    const travel = (changes: DocumentChange[], from: DocumentChange[]) => {
      apply(changes);
      const ids = changes.filter(change => change.document).map(change => change.id);
      const revived = from.some((change, index) => !change.document && !!changes[index].document);
      this.travelled.set({ workspaceId, ids, revived });
    };
    if (recordHistory) this.history.add({ groupId, undo: () => travel(before, after), redo: () => travel(after, before) });
  }

  private _change(target: WorkspaceTimeline, id: string, change: (next: AnnotationDocument) => void): void {
    const item = this.items(target).find((v) => v._id === id);
    if (!item || !item.options) throw new Error('El dibujo ya no existe');
    const next = structuredClone(item);
    change(next);
    if (JSON.stringify(next) === JSON.stringify(item)) return;
    next.dateUpdate = Date.now();
    this.save(target, [next]);
  }

  /** Copias con ids nuevos, en esta secuencia, corridas en tiempo y posición (solo las de arriba). */
  private _cloneTree(target: WorkspaceTimeline, items: readonly AnnotationDocument[], timeShift: number, dx: number, dy: number): AnnotationDocument[] {
    const ids = new Map(items.map((item) => [item._id, `annotation|${crypto.randomUUID()}`]));
    const existing = this.items(target);
    const order = existing.reduce((max, item) => Math.max(max, item.order + 1), 0);
    // Como la referencia: lo copiado de adentro de un grupo queda en ese mismo grupo (si está en esta secuencia).
    const keptParent = (id: string | null) => (id && existing.some((item) => item._id === id) ? id : null);
    const media = target.timeline.medias[0];
    return items.map((item, i) => {
      const next = structuredClone(item);
      const id = ids.get(item._id)!;
      const isTop = !item.parentId || !ids.has(item.parentId);
      const parentId = item.parentId ? (ids.get(item.parentId) ?? keptParent(item.parentId)) : null;
      next._id = id;
      next.workspaceId = target.workspace.id;
      next.timelineId = target.timeline._id;
      next.mediaId = media?.id ?? null;
      next.parentId = parentId;
      next.startTime = item.startTime + timeShift;
      next.endTime = item.endTime + timeShift;
      next.order = order + i;
      next.dateCreation = Date.now();
      next.dateUpdate = next.dateCreation;
      const options = next.options;
      if (options) {
        Object.assign(options, { dataId: id, parentDataId: parentId, parentAnnotationId: parentId, timelineId: target.timeline._id, workspaceId: target.workspace.id, mediaId: media?.id ?? null, startTime: next.startTime, endTime: next.endTime, order: next.order });
        if (isTop && (dx || dy)) {
          for (const key of ['position', ...(item.innerType === VideoComponentType.Dragger ? ['startPoint', 'endPoint'] : [])]) {
            const p = options[key];
            if (p) options[key] = { ...p, x: { value: p.x.value + dx }, y: { value: p.y.value + dy } };
          }
        }
      }
      return next;
    });
  }
}

/** Lo que cuelga de un dibujo (a cualquier profundidad). */
interface Interval {
  startTime: number;
  endTime: number;
}

function withInterval(item: AnnotationDocument, { startTime, endTime }: Interval): AnnotationDocument {
  const copy = structuredClone(item);
  copy.startTime = startTime;
  copy.endTime = endTime;
  if (copy.options) {
    copy.options['startTime'] = startTime;
    copy.options['endTime'] = endTime;
  }
  return copy;
}

function withoutTransition(item: AnnotationDocument, side: 'In' | 'Out'): AnnotationDocument {
  const key = `hasTransition${side}`;
  if (item.options?.[key]) item.options[key] = { ...item.options[key], checked: false };
  return item;
}

/**
 * Tiempos de una pieza cuando su grupo pasa de `from` a `to`. Al mover el grupo se mueve igual; al
 * alargarlo o recortarlo, el borde que coincidía con el del grupo lo sigue. La referencia iguala
 * siempre toda la familia; aquí un grupo puede tener dibujos con tiempos propios y se respetan.
 */
export function followInterval(child: Interval, from: Interval, to: Interval): Interval {
  const shift = to.startTime - from.startTime;
  if (shift === to.endTime - from.endTime) return { startTime: Math.max(0, child.startTime + shift), endTime: Math.max(1, child.endTime + shift) };
  const duration = child.endTime - child.startTime;
  let startTime = child.startTime === from.startTime ? to.startTime : child.startTime;
  let endTime = child.endTime === from.endTime ? to.endTime : child.endTime;
  // El borde que se movió pasó por encima del otro: conserva su duración dentro del grupo.
  if (endTime <= startTime) {
    if (startTime === to.startTime) endTime = Math.min(to.endTime, startTime + duration);
    else startTime = Math.max(to.startTime, endTime - duration);
  }
  return { startTime, endTime };
}

function descendantsOf(items: readonly AnnotationDocument[], id: string): AnnotationDocument[] {
  const result: AnnotationDocument[] = [];
  const visit = (parentId: string) => {
    for (const item of items) {
      if (item.parentId === parentId && !result.includes(item)) {
        result.push(item);
        visit(item._id);
      }
    }
  };
  visit(id);
  return result;
}
