import { Injectable, inject, signal } from '@angular/core';
import { getVersion } from '@tauri-apps/api/app';
import { invoke } from '@tauri-apps/api/core';
import { filter, take } from 'rxjs';
import { DatasPath, ImagesPath, VideosPath, XmlsPath } from '../../constants/app.constants';
import { NotificationType } from '../../components/notifications-center/notification-center.model';
import { DatabaseType } from '../../models/database/database-type.model';
import { MediaType } from '../../models/database/media.model';
import { basenamePath, extnamePath, isAbsolutePath, joinPath } from '../../libs/path';
import { generateObjectId } from '../../utils/object-id.utils';
import type { MediaProbe } from '../../utils/video-media.utils';
import { getAbsolutePath } from '../../utils/workspace.utils';
import type { AnnotationDocument } from '../database/annotation-database';
import type { ContainerDocument } from '../database/container-database';
import { DatabaseService } from '../database/database-service/database.service';
import type { TimelineDocument } from '../database/timeline-database';
import { LocalStorageService } from '../local-storage/local-storage.service';
import { NotificationsCenterService } from '../notifications-center.service';
import type { WorkspaceTimeline } from '../organizer/organizer-bridges';
import { AnnotationEditorService } from '../rendering/annotation-editor.service';
import { MediaProcessService } from './media-process.service';
import { trimRange } from './video-conversion.service';
import { trimChars } from '../../utils/trim-chars.utils';

export { ContainerExtension } from '../../constants/app.constants';

export interface ContainerExportSourceItem { source: WorkspaceTimeline; timeline: TimelineDocument }
export interface ContainerExportFolderItem { workspaceId: string; folder: ContainerDocument }
export type ContainerValidation = 'checking' | 'ready' | 'conversion' | 'missing';
export interface ContainerDraftNode {
  id: string; parentId: string | null; order: number; kind: 'folder' | 'timeline'; name: string;
  item?: ContainerExportSourceItem; validation?: ContainerValidation; message?: string;
}
export interface ContainerDraft { name: string; nodes: readonly ContainerDraftNode[] }
export interface ContainerJobItem { id: string; name: string; status: 'pending' | 'running' | 'finished' | 'error' | 'canceled'; message?: string }
export interface ContainerExportJob {
  id: string; name: string; outputPath: string; status: 'pending' | 'running' | 'finished' | 'error' | 'canceled';
  progress: number; createdAt: number; message: string | null; items: readonly ContainerJobItem[];
}
export type ContainerElement = TimelineDocument & { currentElementProgress: null; annotations: AnnotationDocument[]; codingItemsByType: Record<string, unknown[]>; containerName: string | null };
export interface ContainerManifest { version: string; userId: string; userEmail: string; elements: Record<string, unknown>[]; videos: string[]; datas: string[]; images: string[]; xmls: string[] }

export function buildContainerElement(timeline: TimelineDocument, order: number, range: { from: number; to: number }, videoName: string, probe: MediaProbe,
  annotations: readonly AnnotationDocument[], codingOrNow: Record<string, unknown[]> | number = {}, now = Date.now()): ContainerElement {
  const codingItemsByType = typeof codingOrNow === 'number' ? {} : codingOrNow;
  if (typeof codingOrNow === 'number') now = codingOrNow;
  const next = structuredClone(timeline);
  next.start = range.from; next.end = range.to; next.startOffset = 0; next.endOffset = 0;
  for (const media of next.medias) {
    media.timelineId = next._id;
    const extra = media as unknown as Record<string, { filePath?: string } | undefined>;
    for (const key of ['tracking', 'calibration', 'calibrationStatus']) if (extra[key]?.filePath) extra[key]!.filePath = '';
  }
  const media = next.medias[0];
  if (media) {
    const fps = probe.fps || media.video.fps;
    Object.assign(media.video, { filePath: `${VideosPath}/${videoName}`, exists: true, isChecked: true, needsConversion: false, warnConversion: false, isConverted: true,
      hasVideo: probe.hasVideo, hasAudio: probe.hasAudio, width: probe.width || media.video.width, height: probe.height || media.video.height, rotation: 0,
      fps, length: probe.durationMs, frames: Math.round((probe.durationMs / 1000) * fps), fromTime: range.from, fromFrame: Math.round((range.from / 1000) * fps), dateUpdate: now });
  }
  const copied = annotations.map((annotation) => {
    const copy = structuredClone(annotation); copy.timelineId = next._id;
    if (copy.options && 'timelineId' in copy.options) copy.options['timelineId'] = next._id;
    return copy;
  });
  return { ...next, order, currentElementProgress: null, annotations: copied, codingItemsByType: structuredClone(codingItemsByType), containerName: null };
}

export function containerVideoName(input: string, id: string): string {
  const base = basenamePath(input).replace(/\.[^.]+$/, '');
  const safe = trimChars(base.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^A-Za-z0-9._-]+/g, '-'), '-').slice(0, 60) || 'video';
  return `${safe}-${id}.mp4`;
}

@Injectable({ providedIn: 'root' })
export class ExportContainerService {
  private readonly _processes = inject(MediaProcessService);
  private readonly _editor = inject(AnnotationEditorService);
  private readonly _notifications = inject(NotificationsCenterService);
  private readonly _databases = inject(DatabaseService);
  private readonly _storage = inject(LocalStorageService);
  private readonly _progress = signal<{ name: string; done: number; total: number; progress: number } | null>(null);
  private readonly _draft = signal<ContainerDraft | null>(null);
  private readonly _jobs = signal<readonly ContainerExportJob[]>([]);
  private readonly _queue: { jobId: string; draft: ContainerDraft; outputPath: string }[] = [];
  private _currentId: string | null = null;
  private _running = false;
  readonly progress = this._progress.asReadonly();
  readonly draft = this._draft.asReadonly();
  readonly jobs = this._jobs.asReadonly();

  constructor() {
    this._storage.ready$.pipe(filter(Boolean), take(1)).subscribe(() => {
      const saved = (this._storage.exportHistory.data.containerProcesses ?? []) as ContainerExportJob[];
      this._jobs.set(saved.map((job) => job.status === 'running' || job.status === 'pending' ? { ...job, status: 'canceled', message: 'Interrumpido al cerrar Tobby' } : job));
    });
  }

  prepareItems(items: readonly ContainerExportSourceItem[], name: string, includedFolders: readonly ContainerExportFolderItem[] = []): void {
    const nodes: ContainerDraftNode[] = [], folderIds = new Map<string, string>();
    const containersByWorkspace = new Map<string, Map<string, ContainerDocument>>();
    const containerMap = (workspaceId: string): Map<string, ContainerDocument> => {
      let map = containersByWorkspace.get(workspaceId);
      if (!map) { map = new Map((this._databases.get(workspaceId)?.getAll(DatabaseType.Container) ?? []).map((folder) => [folder._id, folder])); containersByWorkspace.set(workspaceId, map); }
      return map;
    };
    const addFolder = (workspaceId: string, originalId: string | null): string | null => {
      if (!originalId) return null;
      const key = `${workspaceId}:${originalId}`, existing = folderIds.get(key); if (existing) return existing;
      const folder = containerMap(workspaceId).get(originalId); if (!folder) return null;
      const parentId = addFolder(workspaceId, folder.parentId); const id = `container|export-${generateObjectId()}`;
      folderIds.set(key, id); nodes.push({ id, parentId, order: nodes.length, kind: 'folder', name: folder.name }); return id;
    };
    // Se agregan primero todas las carpetas elegidas, incluso las que estén vacías.
    for (const entry of includedFolders) { containerMap(entry.workspaceId).set(entry.folder._id, entry.folder); addFolder(entry.workspaceId, entry.folder._id); }
    for (const item of items) nodes.push({ id: `draft|${generateObjectId()}`, parentId: addFolder(item.source.workspace.id, item.timeline.parentId), order: nodes.length, kind: 'timeline', name: item.timeline.name || 'Sin nombre', item, validation: 'checking' });
    this._draft.set({ name, nodes }); void this._validateDraft();
  }
  prepareTimelines(source: WorkspaceTimeline, timelines: readonly TimelineDocument[], name: string): void { this.prepareItems(timelines.map((timeline) => ({ source, timeline })), name); }
  closeDraft(): void { this._draft.set(null); }
  updateDraftNodes(nodes: readonly ContainerDraftNode[]): void { const draft = this._draft(); if (draft) this._draft.set({ ...draft, nodes: nodes.map((node, order) => ({ ...node, order })) }); }
  addDraftFolder(): void { const draft = this._draft(); if (draft) this.updateDraftNodes([...draft.nodes, { id: `container|export-${generateObjectId()}`, parentId: null, order: draft.nodes.length, kind: 'folder', name: 'Nueva carpeta' }]); }
  renameDraftNode(id: string, name: string): void { const draft = this._draft(); if (draft) this.updateDraftNodes(draft.nodes.map((node) => node.id === id ? { ...node, name: name.trim() || node.name } : node)); }

  async uniqueOutputPath(path: string): Promise<string> {
    if (!path.toLowerCase().endsWith('.tobbycontainer')) path += '.tobbycontainer';
    const ext = '.tobbycontainer', base = path.slice(0, -ext.length); let candidate = path, index = 2;
    // También las rutas de los contenedores en cola o en curso, que todavía no existen en disco:
    // si no, dos exportaciones con el mismo nombre recibían la misma ruta y la segunda pisaba a la primera.
    const reserved = new Set([...this._queue.map((item) => item.outputPath), ...this._jobs().filter((job) => job.status === 'pending' || job.status === 'running').map((job) => job.outputPath)]
      .map((value) => value.replace(/\\/g, '/').toLowerCase()));
    const taken = async (value: string) => reserved.has(value.replace(/\\/g, '/').toLowerCase()) || await invoke<boolean>('path_exists', { path: value }).catch(() => false);
    while (await taken(candidate)) candidate = `${base} (${index++})${ext}`;
    return candidate;
  }
  async enqueueDraft(outputPath: string): Promise<ContainerExportJob | null> {
    const draft = this._draft(); if (!draft) return null;
    const timelines = draft.nodes.filter((node) => node.kind === 'timeline');
    if (!timelines.length) throw new Error('El contenedor no tiene secuencias');
    if (timelines.some((node) => node.validation === 'missing' || node.validation === 'checking')) throw new Error('Corrige los vídeos no disponibles antes de exportar');
    outputPath = await this.uniqueOutputPath(outputPath);
    const job: ContainerExportJob = { id: generateObjectId(), name: draft.name, outputPath, status: 'pending', progress: 0, createdAt: Date.now(), message: null,
      items: timelines.map((node) => ({ id: node.id, name: node.name, status: 'pending' })) };
    this._jobs.update((jobs) => [job, ...jobs].slice(0, 50)); this._queue.push({ jobId: job.id, draft: structuredClone(draft), outputPath });
    this._saveHistory(); this._draft.set(null); void this._runQueue(); return job;
  }
  /** Quita un trabajo de la lista; si estaba esperando en la cola, también deja de exportarse. */
  removeJob(id: string): void {
    const index = this._queue.findIndex((item) => item.jobId === id);
    if (index >= 0) this._queue.splice(index, 1);
    this._jobs.update((jobs) => jobs.filter((job) => job.id !== id || job.status === 'running'));
    this._saveHistory();
  }

  async exportTimelines(source: WorkspaceTimeline, timelines: readonly TimelineDocument[], outputPath: string, name: string): Promise<number> { return this.exportItems(timelines.map((timeline) => ({ source, timeline })), outputPath, name); }
  async exportItems(items: readonly ContainerExportSourceItem[], outputPath: string, name: string): Promise<number> {
    const nodes = items.map((item, order): ContainerDraftNode => ({ id: `draft|${generateObjectId()}`, parentId: null, order, kind: 'timeline', name: item.timeline.name, item, validation: 'ready' }));
    return this._export({ name, nodes }, outputPath, null);
  }
  cancel(): Promise<boolean> { return this._currentId ? this._processes.cancel(this._currentId) : Promise.resolve(false); }

  private async _validateDraft(): Promise<void> {
    const draft = this._draft(); if (!draft) return;
    for (const node of draft.nodes.filter((item) => item.kind === 'timeline')) {
      const sourceMedia = node.item?.source.timeline.medias[0], media = sourceMedia?.video; let validation: ContainerValidation = 'ready', message = '';
      if (sourceMedia?.type === MediaType.Video && !media?.filePath) { validation = 'missing'; message = 'Sin archivo de vídeo'; }
      else if (media?.filePath) {
        const path = getAbsolutePath(node.item!.source.workspace, media);
        try {
          if (!(await invoke<boolean>('path_exists', { path }))) { validation = 'missing'; message = 'El archivo ya no existe'; }
          else if (sourceMedia?.type === MediaType.Video) { const probe = await invoke<MediaProbe>('probe_media', { path }); if (!probe.hasVideo) { validation = 'missing'; message = 'El archivo no contiene vídeo'; } else if (media.needsConversion) { validation = 'conversion'; message = 'Se convertirá al exportar'; } }
        } catch (error) { validation = 'missing'; message = String(error); }
      }
      const current = this._draft(); if (!current) return;
      this._draft.set({ ...current, nodes: current.nodes.map((item) => item.id === node.id ? { ...item, validation, message } : item) });
    }
  }
  private async _runQueue(): Promise<void> {
    if (this._running) return; this._running = true;
    try { while (this._queue.length) {
      const task = this._queue.shift()!; this._updateJob(task.jobId, { status: 'running' });
      try { await this._export(task.draft, task.outputPath, task.jobId); this._updateJob(task.jobId, { status: 'finished', progress: 1 }); }
      catch (error) {
        const canceled = String(error).toLowerCase().includes('cancel');
        this._jobs.update((jobs) => jobs.map((job) => job.id !== task.jobId ? job : { ...job, items: job.items.map((item) => item.status === 'finished' ? item : {
          ...item, status: item.status === 'running' && !canceled ? 'error' : 'canceled', message: item.status === 'running' ? String(error) : item.message,
        }) }));
        this._updateJob(task.jobId, { status: canceled ? 'canceled' : 'error', message: String(error) });
      }
      this._saveHistory();
    } } finally { this._running = false; }
  }

  private _coding(sourceId: string, exportedId: string, from: number, to: number, workspaceId: string): Record<string, unknown[]> {
    const db = this._databases.get(workspaceId); if (!db) return {}; const result: Record<string, unknown[]> = {};
    for (const type of [DatabaseType.CodingImport, DatabaseType.CodingTagGroup, DatabaseType.CodingTag, DatabaseType.CodingCode, DatabaseType.CodingStatic, DatabaseType.CodingLink] as const) {
      const docs = db.getAll(type).filter((doc) => doc.timelineIds.includes(sourceId)).map((doc) => ({ ...structuredClone(doc), timelineIds: [exportedId] }));
      if (docs.length) result[type] = docs;
    }
    const events = db.getAll(DatabaseType.CodingEvent).filter((event) => event.timelineId === sourceId && event.endTime >= from && event.startTime <= to)
      .map((event) => ({ ...structuredClone(event), timelineId: exportedId, startTime: Math.max(from, event.startTime), endTime: Math.min(to, event.endTime), eventTime: Math.min(to, Math.max(from, event.eventTime)) }));
    if (events.length) result[DatabaseType.CodingEvent] = events; return result;
  }

  private async _packAssets(value: unknown, folder: string, tmp: string, files: { path: string; name: string }[], datas: string[], images: string[], xmls: string[], cache: Map<string, string>): Promise<void> {
    if (!value || typeof value !== 'object') return;
    for (const [key, raw] of Object.entries(value as Record<string, unknown>)) {
      if (typeof raw === 'string' && (key === 'path' || key === 'filePath')) {
        if (!raw.trim()) continue;
        const ext = extnamePath(raw).toLowerCase();
        const target = ['.png', '.jpg', '.jpeg', '.webp', '.gif', '.bmp', '.apng'].includes(ext) ? ImagesPath : ext === '.xml' ? XmlsPath : DatasPath;
        if (/^(app:|data:|https?:)/i.test(raw)) continue;
        const absolute = isAbsolutePath(raw) ? raw : joinPath(folder, raw);
        if (!(await invoke<boolean>('path_exists', { path: absolute }).catch(() => false))) continue;
        let name = cache.get(absolute);
        if (!name) {
          const base = basenamePath(raw).replace(/[^A-Za-z0-9._-]+/g, '-'); name = `${base.slice(0, Math.max(1, base.length - ext.length))}-${generateObjectId().slice(-8)}${ext}`;
          await invoke('copy_file', { from: absolute, to: `${tmp}/${name}` }); cache.set(absolute, name); files.push({ path: `${tmp}/${name}`, name });
          (target === ImagesPath ? images : target === XmlsPath ? xmls : datas).push(name);
        }
        (value as Record<string, unknown>)[key] = `${target}/${name}`;
      } else await this._packAssets(raw, folder, tmp, files, datas, images, xmls, cache);
    }
  }

  private async _export(draft: ContainerDraft, outputPath: string, jobId: string | null): Promise<number> {
    const timelineNodes = draft.nodes.filter((node) => node.kind === 'timeline' && node.item); if (!timelineNodes.length) throw new Error('No hay nada para exportar');
    const tmp = await invoke<string>('make_temp_dir', { prefix: 'contenedor' }); this._progress.set({ name: draft.name, done: 0, total: timelineNodes.length, progress: 0 });
    const elements: Record<string, unknown>[] = draft.nodes.filter((node) => node.kind === 'folder').map((node) => ({ _id: node.id, type: DatabaseType.Container, parentId: node.parentId, name: node.name, order: node.order, color: '#087968', notes: '', tags: [], expanded: true }));
    const videos: string[] = [], datas: string[] = [], images: string[] = [], xmls: string[] = [], files: { path: string; name: string }[] = [], assets = new Map<string, string>();
    try {
      for (const [index, node] of timelineNodes.entries()) {
        const { source, timeline } = node.item!, sourceMedia = source.timeline.medias[0], media = sourceMedia?.video;
        const isVideo = sourceMedia?.type === MediaType.Video;
        const staticFrom = timeline.start + timeline.startOffset, staticTo = timeline.end - timeline.endOffset;
        const range = isVideo ? trimRange(timeline) : staticTo > staticFrom ? { from: staticFrom, to: staticTo, fileFrom: 0, fileTo: staticTo - staticFrom } : null;
        if (!range) throw new Error(`«${timeline.name}» no tiene un intervalo exportable`);
        const id = generateObjectId(); this._currentId = id; if (jobId) this._updateJobItem(jobId, node.id, { status: 'running' });
        let videoName = '', output = '';
        let probe: MediaProbe = { hasVideo: false, hasAudio: false, width: timeline.width, height: timeline.height, rotation: 0, fps: timeline.fps || 25, durationMs: range.to - range.from, videoBitrate: 0, audioBitrate: 0, videoFirstPts: 0 };
        if (isVideo) {
          if (!media?.filePath) throw new Error(`«${source.timeline.name}» no tiene vídeo`);
          const inputPath = getAbsolutePath(source.workspace, media); videoName = containerVideoName(inputPath, id); output = `${tmp}/${videoName}`;
          const result = await this._processes.run(id, () => invoke('trim_video_start', { id, input: inputPath, output, fromMs: range.fileFrom, toMs: range.fileTo }), (event) => {
            this._progress.update((p) => p ? { ...p, progress: event.progress } : p); if (jobId) this._updateJob(jobId, { progress: (index + event.progress) / timelineNodes.length });
          });
          if (result.status === 'canceled') throw new Error('Exportación cancelada'); if (result.status !== 'finished') throw new Error(result.message ?? `No se pudo recortar «${timeline.name}»`);
          probe = await invoke<MediaProbe>('probe_media', { path: output }); videos.push(videoName); files.push({ path: output, name: videoName });
        }
        const element = buildContainerElement(timeline, node.order, range, videoName, probe, this._editor.items(source), this._coding(source.timeline._id, timeline._id, range.from, range.to, source.workspace.id));
        element.parentId = node.parentId;
        if (!isVideo && element.medias[0]) element.medias[0].video.filePath = media?.filePath ?? '';
        await this._packAssets(element.medias, source.workspace.folderPath, tmp, files, datas, images, xmls, assets);
        await this._packAssets(element.annotations, source.workspace.folderPath, tmp, files, datas, images, xmls, assets);
        await this._packAssets(element.codingItemsByType, source.workspace.folderPath, tmp, files, datas, images, xmls, assets);
        elements.push(element as unknown as Record<string, unknown>);
        if (jobId) this._updateJobItem(jobId, node.id, { status: 'finished' }); this._progress.update((p) => p ? { ...p, done: index + 1, progress: 0 } : p);
      }
      const manifest: ContainerManifest = { version: await getVersion().catch(() => '0.1.0'), userId: '', userEmail: '', elements, videos, datas, images, xmls };
      await invoke('write_container_file', { output: outputPath, json: JSON.stringify(manifest), files, cleanupDir: tmp });
      this._notifications.addNotification({ type: NotificationType.Info, title: 'Contenedor exportado', description: [outputPath] }); return timelineNodes.length;
    } catch (error) {
      if (jobId) {
        const running = this._jobs().find((job) => job.id === jobId)?.items.find((item) => item.status === 'running');
        if (running) this._updateJobItem(jobId, running.id, { status: String(error).toLowerCase().includes('cancel') ? 'canceled' : 'error', message: String(error) });
      }
      await invoke('remove_path', { path: tmp }).catch(() => undefined);
      if (!String(error).toLowerCase().includes('cancel')) this._notifications.addNotification({ type: NotificationType.Error, title: 'No se pudo exportar el contenedor', description: [String(error)] }); throw error;
    } finally { this._currentId = null; this._progress.set(null); }
  }
  private _updateJob(id: string, changes: Partial<ContainerExportJob>): void { this._jobs.update((jobs) => jobs.map((job) => job.id === id ? { ...job, ...changes } : job)); }
  private _updateJobItem(jobId: string, itemId: string, changes: Partial<ContainerJobItem>): void {
    this._jobs.update((jobs) => jobs.map((job) => job.id !== jobId ? job : { ...job, items: job.items.map((item) => item.id === itemId ? { ...item, ...changes } : item) }));
    this._saveHistory();
  }
  private _saveHistory(): void { this._storage.exportHistory.updateContainerProcesses(this._jobs().slice(0, 50)); }
}
