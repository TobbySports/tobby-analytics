import { invoke } from '@tauri-apps/api/core';
import { createMediaFromMetadata } from '../../factories/media.factory';
import { isAbsolutePath, joinPath } from '../../libs/path';
import type { MediaDataFile, TimelineMedia } from '../../models/database/media.model';
import { copyAnalysis } from '../../utils/analysis-files';
import { getByPath, isEqual, mergeButArrays, setByPath } from '../../utils/object.utils';
import { isContainerElement, isTimelineElement, OrganizerElement } from '../../utils/organizer/organizer-item.utils';
import { pitchSizeFileName } from '../pitch-size';
import type { ContainerDocument } from '../database/container-database';
import type { TimelineDocument } from '../database/timeline-database';

/** Prefijo de las acciones que cambian un timeline (desde el panel de opciones). */
export const TimelineActionBaseId = 'timeline';

/** Un cambio de una opcion: de `from` a `to` en la ruta `baseId.id`. */
export interface TimelineAction {
  id: string;
  baseId?: string;
  from: unknown;
  to: unknown;
}

/** Reacciones especiales a ciertos cambios (las agregan otras partes de la app). */
export interface TimelineActionHooks {
  /** Cambio de calibracion de campo (tracking, se porta despues). */
  onCalibration?: (payload: TimelineDocument, baseActionId: string, action: TimelineAction) => boolean;
  /** Cambio de chroma key (ej. tipo de mascara). */
  onChromaKey?: (action: TimelineAction) => void;
}

/**
 * Aplica una accion a un timeline (y al payload que se va a guardar).
 * `action.id` puede ser una ruta, ej. 'medias[0].chromaKey.colors'.
 * Devuelve true si el payload cambio por una reaccion extra.
 */
export function updateTimelinePayloadByAction(timeline: TimelineDocument, payload: TimelineDocument, action: TimelineAction, hooks: TimelineActionHooks = {}): boolean {
  const baseId = action.baseId;
  if (baseId === undefined) {
    console.warn(`Base ID is not provided when updating timeline payload by action '${action.id}'`);
    return false;
  }
  const baseActionId = baseId.replace(`${TimelineActionBaseId}.`, '');
  const actionId = `${baseActionId}.${action.id}`;
  setByPath(timeline, actionId, mergeButArrays(getByPath(timeline, actionId), structuredClone(action.from)));
  setByPath(payload, actionId, mergeButArrays(getByPath(payload, actionId), structuredClone(action.to)));
  if (isEqual(timeline, payload)) {
    return false;
  }
  if (actionId.includes('calibration')) {
    return hooks.onCalibration?.(payload, baseActionId, action) ?? false;
  }
  if (actionId.includes('chromaKey') && action.id === 'maskType') {
    hooks.onChromaKey?.(action);
  }
  return false;
}

/** Donde esta cada workspace (para copiar archivos entre ellos). */
export interface WorkspaceLocation {
  id: string;
  folderPath: string;
}

function pathExists(path: string): Promise<boolean> {
  return invoke('path_exists', { path });
}

function copyFile(from: string, to: string): Promise<boolean> {
  return invoke('copy_file', { from, to });
}

type DataFileKey = 'tracking' | 'calibration' | 'calibrationStatus';
const DataFileKeys: DataFileKey[] = ['tracking', 'calibration', 'calibrationStatus'];

interface DataFilePlan {
  createPath: boolean;
  copyFile: boolean;
}

/**
 * Que hacer con un archivo de datos al copiar un media ("compartido" = el
 * original no tiene `originalFilePath`):
 *   mismo WS, compartido, existe   -> reusar la ruta (se copia recien si se modifica)
 *   mismo WS, compartido, no existe -> ruta nueva, propia, sin copiar
 *   mismo WS, propio, existe       -> ruta nueva, copiar bytes
 *   otro WS, existe                -> ruta nueva, copiar bytes
 *   sin archivo                    -> ruta nueva, propia, sin copiar
 */
async function planDataFile(file: MediaDataFile, fromFolder: string, isDifferentWorkspace: boolean, copyFiles: boolean): Promise<DataFilePlan> {
  const couldBeShared = !file.originalFilePath;
  const exists = file.filePath ? await pathExists(joinPath(fromFolder, file.filePath)) : false;
  return {
    createPath: copyFiles && (isDifferentWorkspace || !couldBeShared || !exists),
    copyFile: copyFiles && exists && (isDifferentWorkspace || !couldBeShared),
  };
}

/**
 * Copia un video (o una imagen) guardado dentro de un proyecto a otro. `copied` recuerda los ya
 * llevados: varias secuencias del mismo video lo comparten. Devuelve la ruta en el destino.
 */
async function copyOwnVideo(filePath: string, from: WorkspaceLocation, to: WorkspaceLocation, copied: Map<string, string>): Promise<string> {
  const known = copied.get(filePath);
  if (known) return known;
  let next = filePath;
  for (let n = 2; await pathExists(joinPath(to.folderPath, next)); n++) next = filePath.replace(/(\.[^./\\]+)?$/, `-${n}$1`);
  // Si el original no está (disco sin conectar), la secuencia queda para volver a enlazarla.
  if (!(await copyFile(joinPath(from.folderPath, filePath), joinPath(to.folderPath, next)))) return filePath;
  copied.set(filePath, next);
  return next;
}

/** Copia los medias de un timeline a otro workspace (o al mismo), con sus archivos de datos y su análisis. */
export async function copyMedias(timeline: TimelineDocument, from: WorkspaceLocation, to: WorkspaceLocation, copyFiles = true, copiedVideos = new Map<string, string>()): Promise<TimelineMedia[]> {
  const isDifferentWorkspace = from.folderPath !== to.folderPath;
  const toMedias: TimelineMedia[] = [];
  for (const fromMedia of timeline.medias) {
    const payload = structuredClone(fromMedia);
    const plans = {} as Record<DataFileKey, DataFilePlan>;
    for (const key of DataFileKeys) {
      plans[key] = await planDataFile(fromMedia[key], from.folderPath, isDifferentWorkspace, copyFiles);
      if (plans[key].createPath) {
        // Ruta vacia = la fabrica genera una nueva.
        payload[key] = { ...payload[key], filePath: '', originalFilePath: '' };
      }
    }
    const toMedia = createMediaFromMetadata(fromMedia.name, fromMedia.type, fromMedia.video, timeline._id, to.id, payload);
    for (const key of DataFileKeys) {
      const plan = plans[key];
      if (plan.copyFile) {
        const copied = await copyFile(joinPath(from.folderPath, fromMedia[key].filePath), joinPath(to.folderPath, toMedia[key].filePath));
        if (copied) {
          toMedia[key].originalFilePath = fromMedia[key].filePath;
        }
      } else if (plan.createPath) {
        // Archivo nuevo vacio pero propio: no se vuelve a generar mas tarde.
        toMedia[key].originalFilePath = fromMedia[key].filePath ?? toMedia[key].filePath;
      }
    }
    // Las superficies se copian solo entre workspaces distintos.
    if (copyFiles && isDifferentWorkspace) {
      for (const surface of toMedia.surfaces) {
        await copyFile(joinPath(from.folderPath, surface.filePath), joinPath(to.folderPath, surface.filePath));
      }
    }
    const video = fromMedia.video.filePath;
    if (isDifferentWorkspace && video && !isAbsolutePath(video)) toMedia.video.filePath = await copyOwnVideo(video, from, to, copiedVideos);
    await copyAnalysis({ folderPath: from.folderPath, mediaId: fromMedia.id }, { folderPath: to.folderPath, mediaId: toMedia.id });
    if (isDifferentWorkspace && video) {
      const size = (folder: string, path: string) => joinPath(joinPath(folder, 'tracking'), pitchSizeFileName(path));
      await copyFile(size(from.folderPath, video), size(to.folderPath, toMedia.video.filePath));
    }
    toMedias.push(toMedia);
  }
  return toMedias;
}

/**
 * Orden para un elemento nuevo entre sus hermanos: al final si no se pide;
 * 0 si no hay hermanos; y sin dejar huecos (pedir 6 con maximo 4 da 5).
 */
export function processPayloadOrder(workspaceElements: readonly { parentId: string | null; order: number }[], parentId: string | null, order: number | undefined): number {
  const siblings = workspaceElements.filter((v) => v.parentId === parentId);
  if (order === undefined) {
    return siblings.length;
  }
  if (siblings.length === 0) {
    return 0;
  }
  const maxOrder = Math.max(...siblings.map((v) => v.order));
  return order > maxOrder + 1 ? maxOrder + 1 : order;
}

export function splitElementsByType(elements: readonly OrganizerElement[]): { timelines: TimelineDocument[]; containers: ContainerDocument[] } {
  return { timelines: elements.filter(isTimelineElement), containers: elements.filter(isContainerElement) };
}

export function splitElementsByIdMaps(elements: readonly OrganizerElement[]): { timelinesById: Map<string, TimelineDocument>; containersById: Map<string, ContainerDocument> } {
  const { timelines, containers } = splitElementsByType(elements);
  return { timelinesById: new Map(timelines.map((v) => [v._id, v])), containersById: new Map(containers.map((v) => [v._id, v])) };
}
