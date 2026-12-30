import { displaySize } from '../../utils/video-rotation';
import { ExportFileNamePartType, ExportFileNameSeparatorType } from '../../models/export/export-file-name.model';
import { MediaType } from '../../models/database/media.model';
import { getAbsolutePath, type WorkspaceInfo } from '../../utils/workspace.utils';
import type { TimelineDocument } from '../database/timeline-database';
import type { ExportVideoSettings } from '../local-storage/settings-local-storages';
import { mediaChunks, type SequencePause } from '../playback/pauses';
import { trimEndChars } from '../../utils/trim-chars.utils';

/** Un tramo de archivo para FFmpeg (lo que recibe Rust). */
export interface ExportSegment {
  path: string;
  startMs: number;
  endMs: number;
  hasAudio: boolean;
  /** Pausas: el primer/último cuadro repetido (y silencio) antes/después del tramo, en ms. */
  padBeforeMs?: number;
  padAfterMs?: number;
}

/** Lo que exporta un archivo: uno o varios timelines seguidos. */
export interface ExportItem {
  workspace: Pick<WorkspaceInfo, 'id' | 'folderPath'> & { name?: string };
  timeline: TimelineDocument;
  /** Pausas de la secuencia (el video queda quieto en ellas). */
  pauses?: readonly SequencePause[];
  /** Tramo de otra secuencia (un evento de codificación): sus dibujos son los de esa secuencia. */
  sourceTimelineId?: string;
}

export interface ExportFilePlan {
  name: string;
  outputPath: string;
  items: ExportItem[];
  segments: ExportSegment[];
  width: number;
  height: number;
  fps: number;
}

/** Capas: solo el video original o lo que se ve en el lienzo (video + dibujos). */
export const ExportLayers = {
  Video: 'video',
  VideoAnnotations: 'video-annotations',
} as const;

/** Rango visible de un timeline (ms del timeline). */
export function timelineRange(timeline: Pick<TimelineDocument, 'start' | 'end' | 'startOffset' | 'endOffset'>): { start: number; end: number } {
  const start = Math.min(timeline.start + timeline.startOffset, timeline.end);
  return { start, end: Math.max(start, timeline.end - timeline.endOffset) };
}

/** El tramo del archivo que muestra el timeline; `null` si no tiene video. */
export function timelineSegment(item: ExportItem): ExportSegment | null {
  const media = item.timeline.medias.find((m) => m.type === MediaType.Video && m.video.filePath && m.video.hasVideo !== false);
  if (!media) return null;
  const { start, end } = timelineRange(item.timeline);
  if (end <= start) return null;
  const from = media.video.fromTime ?? 0;
  return { path: getAbsolutePath(item.workspace, media.video), startMs: start + from, endMs: end + from, hasAudio: media.video.hasAudio !== false };
}

/**
 * Los tramos del archivo que arman la secuencia: sin pausas es uno solo; cada
 * pausa corta el tramo y agrega el cuadro congelado. `[]` si no tiene video.
 */
export function timelineSegments(item: ExportItem): ExportSegment[] {
  const base = timelineSegment(item);
  if (!base || !item.pauses?.length) return base ? [base] : [];
  const { start, end } = timelineRange(item.timeline);
  const from = base.startMs - start;
  const frame = 1000 / Math.max(1, item.timeline.fps || 25);
  return mediaChunks(start, end, item.pauses, frame).map((chunk) => ({
    ...base,
    startMs: chunk.mediaStart + from,
    endMs: chunk.mediaEnd + from,
    padBeforeMs: chunk.padBefore,
    padAfterMs: chunk.padAfter,
  }));
}

/** El valor que más se repite (el primero si empatan). */
export function mostRepeated<T>(values: readonly T[], key: (value: T) => string = String): T | null {
  const counts = new Map<string, { value: T; count: number }>();
  for (const value of values) {
    const k = key(value);
    const entry = counts.get(k) ?? { value, count: 0 };
    entry.count += 1;
    counts.set(k, entry);
  }
  let best: { value: T; count: number } | null = null;
  for (const entry of counts.values()) if (!best || entry.count > best.count) best = entry;
  return best?.value ?? null;
}

/** Tamaño de salida (par): el más repetido de los videos o el elegido. */
export function outputSize(settings: Pick<ExportVideoSettings, 'videoSizeType' | 'videoResolution'>, items: readonly ExportItem[]): { width: number; height: number } {
  const even = (v: number, max: number) => Math.min(max, Math.max(2, Math.round((Number.isFinite(v) ? v : 2) / 2) * 2));
  if (settings.videoSizeType.selected !== 'most-repeated') {
    return { width: even(settings.videoResolution.x.value, 7680), height: even(settings.videoResolution.y.value, 4320) };
  }
  const sizes = items.map((item) => item.timeline.medias[0]?.video).filter((v) => v && v.width > 0 && v.height > 0).map((v) => displaySize(v!));
  const size = mostRepeated(sizes, (s) => `${s.width}x${s.height}`) ?? { width: 1920, height: 1080 };
  return { width: even(size.width, 7680), height: even(size.height, 4320) };
}

/** Cuadros por segundo de salida: el más repetido o el elegido ('25', '30'...). */
export function outputFps(settings: Pick<ExportVideoSettings, 'videoFrameRateType' | 'customFrameRate'>, items: readonly ExportItem[]): number {
  if (settings.videoFrameRateType.selected === 'custom') {
    return Math.min(240, Math.max(1, Number(settings.customFrameRate?.value) || 30));
  }
  const chosen = Number(settings.videoFrameRateType.selected);
  if (Number.isFinite(chosen) && chosen > 0) return chosen;
  const rates = items.map((item) => item.timeline.fps || item.timeline.medias[0]?.video.fps || 0).filter((fps) => fps > 0);
  return Math.round((mostRepeated(rates, (fps) => fps.toFixed(2)) ?? 25) * 1000) / 1000;
}

/** Cuadros por segundo de la vista previa rápida. */
export const PreviewFps = 25;

const previewTag = (now: Date) => `vista previa ${String(now.getHours()).padStart(2, '0')}.${String(now.getMinutes()).padStart(2, '0')}.${String(now.getSeconds()).padStart(2, '0')}`;

/** Los mismos ajustes a 25 cuadros por segundo, con «vista previa» y la hora en el nombre para no chocar con el video final. */
export function previewSettings(settings: ExportVideoSettings, now: Date): ExportVideoSettings {
  const parts = [...settings.fileNameParts.parts, { type: ExportFileNamePartType.FreeText, text: previewTag(now) }];
  return { ...settings, videoFrameRateType: { ...settings.videoFrameRateType, selected: String(PreviewFps) }, fileNameParts: { ...settings.fileNameParts, parts: parts as typeof settings.fileNameParts.parts } };
}

/** Nombre de la vista previa cuando todo va en un solo archivo. */
export function previewName(name: string, now: Date): string {
  return `${name} ${previewTag(now)}`.trim();
}

const Separators: Record<ExportFileNameSeparatorType, string> = {
  [ExportFileNameSeparatorType.None]: '',
  [ExportFileNameSeparatorType.Hyphen]: '-',
  [ExportFileNameSeparatorType.Underscore]: '_',
  [ExportFileNameSeparatorType.Dot]: '.',
};

/** "01:23" o "1:02:03" a partir de ms. */
function clock(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const pad = (v: number) => String(v).padStart(2, '0');
  return h ? `${h}.${pad(m)}.${pad(s)}` : `${pad(m)}.${pad(s)}`;
}

/** Quita lo que Windows no acepta en un nombre de archivo. */
export function sanitizeFileName(name: string): string {
  const clean = trimEndChars(name.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '').replace(/\s+/g, ' ').trim(), '. ');
  return clean || 'video';
}

/** Nombre del archivo según las partes elegidas (nombre, notas, orden...). */
export function exportFileName(settings: Pick<ExportVideoSettings, 'fileNameParts' | 'fileNameSeparator' | 'fileNameSpaces'>, item: ExportItem, order: number): string {
  const parts = settings.fileNameParts.parts.map((part) => {
    switch (part.type) {
      case ExportFileNamePartType.Name:
        return item.timeline.name;
      case ExportFileNamePartType.ContainerName:
        return item.workspace.name ?? '';
      case ExportFileNamePartType.Notes:
        return item.timeline.notes;
      case ExportFileNamePartType.Tags:
        return item.timeline.tags.join(' ');
      case ExportFileNamePartType.StartTime:
        return clock(timelineRange(item.timeline).start);
      case ExportFileNamePartType.Order:
        return String(order).padStart(2, '0');
      case ExportFileNamePartType.FreeText:
        return part.text ?? '';
    }
  });
  let name = parts.map((p) => p?.trim()).filter(Boolean).join(Separators[settings.fileNameSeparator] ?? '-');
  if (!settings.fileNameSpaces) name = name.replace(/\s+/g, '_');
  return sanitizeFileName(name);
}

/** Une carpeta y nombre con el separador de la carpeta. */
function join(folder: string, name: string): string {
  const separator = folder.includes('\\') ? '\\' : '/';
  return folder.endsWith(separator) ? `${folder}${name}` : `${folder}${separator}${name}`;
}

/** Evita pisar archivos con el mismo nombre dentro del mismo export. */
function unique(name: string, used: Set<string>): string {
  let candidate = name;
  for (let i = 2; used.has(candidate.toLowerCase()); i++) candidate = `${name} (${i})`;
  used.add(candidate.toLowerCase());
  return candidate;
}

/**
 * Qué archivos salen de exportar esos timelines: uno solo con todos seguidos
 * o uno por timeline. Los timelines sin video se dejan afuera.
 */
export function planExport(settings: ExportVideoSettings, items: readonly ExportItem[], folder: string, singleName?: string): ExportFilePlan[] {
  const playable = items.map((item) => ({ item, segments: timelineSegments(item) })).filter((x) => x.segments.length > 0);
  if (!playable.length) return [];
  const groups = settings.singleFile.checked ? [playable] : playable.map((x) => [x]);
  const used = new Set<string>();
  return groups.map((group, i) => {
    const groupItems = group.map((x) => x.item);
    const { width, height } = outputSize(settings, groupItems);
    const base = settings.singleFile.checked && singleName?.trim() ? sanitizeFileName(singleName) : exportFileName(settings, groupItems[0], i + 1);
    const name = unique(base, used);
    return { name, outputPath: join(folder, `${name}.mp4`), items: groupItems, segments: group.flatMap((x) => x.segments), width, height, fps: outputFps(settings, groupItems) };
  });
}
