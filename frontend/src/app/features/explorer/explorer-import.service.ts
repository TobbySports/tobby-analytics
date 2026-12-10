import { Injectable, inject } from '@angular/core';
import { invoke } from '@tauri-apps/api/core';
import { NotificationType } from '../../core/components/notifications-center/notification-center.model';
import { ContainerExtension, VideoExtensions, WorkspaceExtension, XmlExtension } from '../../core/constants/app.constants';
import { DatabaseType } from '../../core/models/database/database-type.model';
import { TimelineType } from '../../core/models/database/timeline.model';
import { CodingElementsService } from '../../core/services/coding/coding-elements.service';
import { importCodingFile } from '../../core/services/coding/coding-import';
import { CodingImportActionType } from '../../core/services/coding/models/import-action.model';
import type { TimelineDocument } from '../../core/services/database/timeline-database';
import { FileDialogService } from '../../core/services/file-dialog.service';
import { NotificationsCenterService } from '../../core/services/notifications-center.service';
import { OrganizerService } from '../../core/services/organizer/organizer.service';
import { ExplorerService } from './core/explorer.service';


export enum DroppedFileErrorReason {
  NoMatchingVideo = 'no-matching-video',
  NoMatchingXml = 'no-matching-xml',
  UnsupportedExtension = 'unsupported-extension',
}

export interface ClassifiedDrop {
  pairs: { xml: string; video: string }[];
  workspaces: string[];
  containers: string[];
  folders: string[];
  errors: { path: string; reason: DroppedFileErrorReason }[];
}

function parse(path: string): { dir: string; name: string; ext: string } {
  const normalized = path.replace(/\\/g, '/');
  const slash = normalized.lastIndexOf('/');
  const base = normalized.slice(slash + 1);
  const dot = base.lastIndexOf('.');
  return { dir: normalized.slice(0, Math.max(0, slash)), name: dot > 0 ? base.slice(0, dot) : base, ext: dot > 0 ? base.slice(dot + 1).toLowerCase() : '' };
}

const videoExtensions = new Set(VideoExtensions.map((e) => e.toLowerCase()));

/**
 * Clasifica lo soltado o elegido, como la referencia (classifyDroppedFiles):
 * proyectos, contenedores y pares vídeo + XML (por nombre, o buscando al lado
 * en el disco el que falta). Sin extensión se toma como carpeta de proyecto.
 */
export async function classifyDroppedFiles(paths: readonly string[], exists: (path: string) => Promise<boolean>): Promise<ClassifiedDrop> {
  const result: ClassifiedDrop = { pairs: [], workspaces: [], containers: [], folders: [], errors: [] };
  const xmls: string[] = [];
  const videos: string[] = [];
  for (const path of paths) {
    const { ext } = parse(path);
    if (ext === WorkspaceExtension) result.workspaces.push(path);
    else if (ext === ContainerExtension) result.containers.push(path);
    else if (ext === XmlExtension) xmls.push(path);
    else if (videoExtensions.has(ext)) videos.push(path);
    else if (!ext) result.folders.push(path);
    else result.errors.push({ path, reason: DroppedFileErrorReason.UnsupportedExtension });
  }
  // Un XML y un vídeo sueltos van juntos aunque se llamen distinto.
  if (xmls.length === 1 && videos.length === 1) {
    result.pairs.push({ xml: xmls[0], video: videos[0] });
    return result;
  }
  const same = (a: string, b: string) => { const pa = parse(a), pb = parse(b); return pa.dir === pb.dir && pa.name.toLowerCase() === pb.name.toLowerCase(); };
  const sibling = async (path: string, extensions: readonly string[]) => {
    const { dir, name } = parse(path);
    for (const ext of extensions) {
      const candidate = `${dir}/${name}.${ext}`;
      if (await exists(candidate)) return candidate;
    }
    return null;
  };
  const usedVideos = new Set<string>();
  for (const xml of xmls) {
    const match = videos.find((v) => !usedVideos.has(v) && same(xml, v)) ?? null;
    if (match) {
      usedVideos.add(match);
      result.pairs.push({ xml, video: match });
      continue;
    }
    const video = await sibling(xml, VideoExtensions);
    if (video) result.pairs.push({ xml, video });
    else result.errors.push({ path: xml, reason: DroppedFileErrorReason.NoMatchingVideo });
  }
  for (const video of videos) {
    if (usedVideos.has(video)) continue;
    const xml = await sibling(video, [XmlExtension]);
    if (xml) result.pairs.push({ xml, video });
    else result.errors.push({ path: video, reason: DroppedFileErrorReason.NoMatchingXml });
  }
  return result;
}

/**
 * Lo que se suelta en el Explorador (como ImportHandler y la pantalla de
 * selección de la referencia): los proyectos se cargan; los pares vídeo + XML
 * y los contenedores se importan al proyecto propio del Explorador, que se
 * crea la primera vez en la carpeta de datos de la app.
 */
@Injectable({ providedIn: 'root' })
export class ExplorerImportService {
  private readonly _explorer = inject(ExplorerService);
  private readonly _organizer = inject(OrganizerService);
  private readonly _coding = inject(CodingElementsService);
  private readonly _notifications = inject(NotificationsCenterService);
  private readonly _dialogs = inject(FileDialogService);

  private readonly _exists = (path: string) => invoke<boolean>('path_exists', { path }).catch(() => false);

  /** «Elegir Archivos o Carpetas»: proyectos, contenedores, vídeos y XML. */
  async choose(): Promise<void> {
    const paths = await this._dialogs.showOpenDialogMultiple('Seleccionar proyectos, vídeos, XML o contenedores', [
      { name: 'Todos los compatibles', extensions: [WorkspaceExtension, ContainerExtension, XmlExtension, ...VideoExtensions] },
      { name: 'Proyectos', extensions: [WorkspaceExtension] },
      { name: 'Contenedores', extensions: [ContainerExtension] },
      { name: 'Vídeos', extensions: [...VideoExtensions] },
      { name: 'XML', extensions: [XmlExtension] },
    ]);
    if (paths.length) await this.handle(paths);
  }

  /** Carga o importa lo soltado y avisa el resumen (como la referencia). */
  async handle(paths: readonly string[]): Promise<void> {
    const { pairs, workspaces, containers, folders, errors } = await classifyDroppedFiles(paths, this._exists);
    for (const path of workspaces) await this._explorer.openWorkspace(path);
    if (folders.length) await this._explorer.openPaths(folders);
    let added = 0;
    let failed = 0;
    if (pairs.length || containers.length) {
      const workspaceId = await this._explorerWorkspaceId();
      if (!workspaceId) {
        failed = pairs.length + containers.length;
      } else {
        const before = new Set(this._explorer.codingTimelines(workspaceId).map((t) => t._id));
        for (const { xml, video } of pairs) (await this._importPair(workspaceId, xml, video)) ? added++ : failed++;
        // Un contenedor suma todas las secuencias que trae.
        for (const path of containers) {
          const count = await this._importContainer(workspaceId, path);
          if (count > 0) added += count;
          else failed++;
        }
        this._explorer.refresh();
        // Lo importado entra en la búsqueda.
        for (const timeline of this._explorer.codingTimelines(workspaceId)) if (!before.has(timeline._id)) this._explorer.selectTimeline(workspaceId, timeline._id);
      }
    }
    const missingPair = errors.filter((e) => e.reason !== DroppedFileErrorReason.UnsupportedExtension).length;
    const unsupported = errors.length - missingPair;
    if (added || failed || missingPair || unsupported) {
      this._notifications.addNotification({
        type: NotificationType.Info,
        title: 'Importación finalizada',
        description: [`${added} secuencias de codificación añadidas, ${failed} fallaron en la importación, ${missingPair} archivos sin par correspondiente, ${unsupported} archivos no compatibles.`],
      });
    }
  }

  /** «Eliminar Seleccionados» del proyecto del Explorador: borra esas secuencias importadas. */
  removeSelected(workspaceId: string): void {
    const ids = this._explorer.selectedIn(workspaceId);
    const elements = this._organizer.getElementsByWorkspaceId(workspaceId).filter((e) => ids.has(e._id));
    if (!elements.length) return;
    this._organizer.removeElements(elements, null, true);
    for (const id of ids) this._explorer.deselectTimeline(workspaceId, id);
    this._explorer.refresh();
  }

  private async _importPair(workspaceId: string, xml: string, video: string): Promise<boolean> {
    try {
      const [timeline] = await this._organizer.addTimelinesFromVideoPaths(workspaceId, { timelineType: TimelineType.Coding } as Partial<TimelineDocument>, [video], null, false);
      if (!timeline) return false;
      await importCodingFile(this._coding, { _id: timeline._id, workspaceId }, xml, CodingImportActionType.Unique, true);
      return true;
    } catch (error) {
      console.error(error);
      return false;
    }
  }

  /** Devuelve cuántas secuencias entraron (el resumen del Explorador sustituye al aviso del organizador). */
  private async _importContainer(workspaceId: string, path: string): Promise<number> {
    try {
      return await this._organizer.importContainer(workspaceId, null, path, false);
    } catch (error) {
      console.error(error);
      return 0;
    }
  }

  /** El proyecto del Explorador: se busca (o se crea) y queda cargado en el Explorador y en el organizador. */
  private async _explorerWorkspaceId(): Promise<string | null> {
    let file = await this._explorer.explorerWorkspaceFile();
    if (!file) {
      const created = await this._organizer.createWorkspace(await this._explorer.explorerWorkspaceFolder(), 'Explorador');
      if (!created) return null;
      file = created.workspacePath;
    }
    // El organizador lo abre sin mostrarlo, para poder agregarle secuencias.
    await this._organizer.openWorkspace(file, false);
    const loaded = await this._explorer.openWorkspace(file, false);
    if (loaded) this._explorer.markExplorerWorkspace(loaded.id);
    return loaded?.id ?? null;
  }

  /** Para las pruebas: cuántas secuencias tiene el proyecto. */
  timelineCount(workspaceId: string): number {
    return this._organizer.getElementsByWorkspaceId(workspaceId).filter((e) => e.type === DatabaseType.Timeline).length;
  }
}
