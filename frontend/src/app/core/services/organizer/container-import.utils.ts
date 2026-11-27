import { ContainerExtension, ImagesPath, VideosPath } from '../../constants/app.constants';
import { MediaType } from '../../models/database/media.model';
import { DatabaseType } from '../../models/database/database-type.model';
import type { AnnotationDocument } from '../database/annotation-database';
import type { ContainerDocument } from '../database/container-database';
import type { TimelineDocument } from '../database/timeline-database';

/** Extensión que se puede importar: el contenedor de Tobby. */
export const ContainerImportExtension = ContainerExtension;

/** Lo que trae `container.json` (solo lo que usa la importación). */
export interface ContainerManifestLike {
  version?: string;
  elements?: Record<string, any>[];
}

export interface ContainerImportOptions {
  workspaceId: string;
  /** Carpeta nueva que agrupa todo lo importado. */
  parentContainerId: string;
  /** Archivos de datos que entraron con otro nombre (nombre original → ruta nueva). */
  renamedDatas: Record<string, string>;
  /** Id nuevo (sin prefijo). */
  newId: () => string;
  now?: number;
}

export interface ContainerImport {
  containers: Partial<ContainerDocument>[];
  timelines: TimelineDocument[];
  /** Dibujos por id de secuencia nueva (vacío si el contenedor no traía los de esa secuencia). */
  annotations: AnnotationDocument[];
  /** Secuencias que no traían dibujos: hay que crearles el dibujo base del vídeo. */
  timelinesWithoutAnnotations: string[];
  /** Codificación portable, ya con ids y referencias del proyecto destino. */
  codingItemsByType: Partial<Record<DatabaseType, Record<string, any>[]>>;
}

const baseName = (path: string): string => path.slice(Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\')) + 1);

/** Campos que solo existen en el archivo exportado. */
const ExportOnlyKeys = ['currentElementProgress', 'annotations', 'codingItemsByType', 'containerName'];
/** Datos de un medio que viven en archivos aparte. */
const MediaDataKeys = ['tracking', 'calibration', 'calibrationStatus'];

function timelinePrefix(element: Record<string, any>): string {
  const type = element['medias']?.[0]?.type;
  if (type === MediaType.Slide) return 'slide';
  if (type === MediaType.TacticalBoard) return 'tactical-board';
  return 'video';
}

/**
 * Convierte el contenido de un contenedor en carpetas, secuencias y dibujos nuevos para este
 * proyecto, como la importación de la referencia: todo recibe ids nuevos, las relaciones se
 * conservan, lo que no tenía carpeta dentro del contenedor cuelga de la carpeta nueva, y los
 * vídeos e imágenes apuntan a las carpetas del proyecto.
 */
export function buildContainerImport(manifest: ContainerManifestLike, options: ContainerImportOptions): ContainerImport {
  const now = options.now ?? Date.now();
  const elements = [...(manifest.elements ?? [])].sort((a, b) => (Number(a['order']) || 0) - (Number(b['order']) || 0));
  const isContainer = (element: Record<string, any>) => element['type'] === 'container';
  const elementIds = new Map<string, string>();
  for (const element of elements) {
    elementIds.set(String(element['_id']), isContainer(element) ? `imported-container|${options.newId()}` : `${timelinePrefix(element)}|${options.newId()}`);
  }
  const parentOf = (element: Record<string, any>) => elementIds.get(String(element['parentId'])) ?? options.parentContainerId;

  const containers: Partial<ContainerDocument>[] = [];
  const timelines: TimelineDocument[] = [];
  const annotations: AnnotationDocument[] = [];
  const timelinesWithoutAnnotations: string[] = [];
  const codingSource = new Map<string, Record<string, any>>();

  for (const element of elements) {
    const id = elementIds.get(String(element['_id']))!;
    if (isContainer(element)) {
      containers.push({
        _id: id, parentId: parentOf(element), name: String(element['name'] ?? ''), color: element['color'], notes: element['notes'] ?? '',
        tags: element['tags'] ?? [], expanded: !!element['expanded'], dateCreation: now, dateUpdate: now,
      });
      continue;
    }
    const timeline = structuredClone(element) as Record<string, any>;
    for (const key of ExportOnlyKeys) delete timeline[key];
    delete timeline['order'];
    timeline['_id'] = id;
    timeline['workspaceId'] = options.workspaceId;
    timeline['parentId'] = parentOf(element);
    timeline['dateUpdate'] = now;
    const mediaIds = new Map<string, string>();
    for (const media of (timeline['medias'] ?? []) as Record<string, any>[]) {
      const mediaId = options.newId();
      if (media['id'] !== undefined) mediaIds.set(String(media['id']), mediaId);
      media['id'] = mediaId;
      media['timelineId'] = id;
      media['workspaceId'] = options.workspaceId;
      const video = media['video'] as Record<string, any> | undefined;
      if (video?.['filePath']) {
        const name = baseName(String(video['filePath']));
        if (media['type'] === MediaType.Video) video['filePath'] = `${VideosPath}/${name}`;
        else if (media['type'] === MediaType.Slide || media['type'] === MediaType.TacticalBoard) video['filePath'] = `${ImagesPath}/${name}`;
        video['dateUpdate'] = now;
      }
      for (const key of MediaDataKeys) {
        const data = media[key] as Record<string, any> | undefined;
        if (!data?.['filePath']) continue;
        const renamed = options.renamedDatas[baseName(String(data['filePath']))];
        if (renamed) data['filePath'] = renamed;
      }
    }
    timelines.push(timeline as unknown as TimelineDocument);

    for (const [type, values] of Object.entries((element['codingItemsByType'] ?? {}) as Record<string, unknown>)) {
      if (!Array.isArray(values)) continue;
      for (const value of values) {
        if (!value || typeof value !== 'object') continue;
        const source = structuredClone(value) as Record<string, any>;
        source['type'] = source['type'] ?? type;
        const key = `${type}:${String(source['_id'] ?? options.newId())}`;
        const existing = codingSource.get(key);
        if (existing && Array.isArray(existing['timelineIds'])) existing['timelineIds'] = Array.from(new Set([...existing['timelineIds'], id]));
        else { if (Array.isArray(source['timelineIds'])) source['timelineIds'] = [id]; if ('timelineId' in source) source['timelineId'] = id; codingSource.set(key, source); }
      }
    }

    const source = (element['annotations'] ?? []) as Record<string, any>[];
    if (!source.length) {
      timelinesWithoutAnnotations.push(id);
      continue;
    }
    const annotationIds = new Map<string, string>();
    for (const annotation of source) annotationIds.set(String(annotation['_id']), options.newId());
    for (const annotation of source) {
      const copy = structuredClone(annotation);
      copy['_id'] = annotationIds.get(String(annotation['_id']))!;
      copy['parentId'] = annotation['parentId'] ? annotationIds.get(String(annotation['parentId'])) ?? null : null;
      copy['timelineId'] = id;
      copy['mediaId'] = annotation['mediaId'] ? mediaIds.get(String(annotation['mediaId'])) ?? (timeline['medias']?.[0]?.id ?? null) : null;
      if (copy['options'] && 'timelineId' in copy['options']) copy['options']['timelineId'] = id;
      copy['dateUpdate'] = now;
      annotations.push(copy as unknown as AnnotationDocument);
    }
  }
  const codingId = new Map<string, string>();
  for (const source of codingSource.values()) codingId.set(String(source['_id']), `${source['type']}|${options.newId()}`);
  const remap = (value: any): any => {
    if (typeof value === 'string') return codingId.get(value) ?? value;
    if (Array.isArray(value)) return value.map(remap);
    if (value && typeof value === 'object') for (const key of Object.keys(value)) value[key] = remap(value[key]);
    return value;
  };
  const codingItemsByType: Partial<Record<DatabaseType, Record<string, any>[]>> = {};
  for (const source of codingSource.values()) {
    const copy = remap(structuredClone(source));
    copy['_id'] = codingId.get(String(source['_id']))!; copy['workspaceId'] = options.workspaceId; copy['dateUpdate'] = now;
    const type = copy['type'] as DatabaseType;
    (codingItemsByType[type] ??= []).push(copy);
  }
  return { containers, timelines, annotations, timelinesWithoutAnnotations, codingItemsByType };
}
