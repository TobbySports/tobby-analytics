import { Injectable, computed, inject } from '@angular/core';
import { NotificationType } from '../../core/components/notifications-center/notification-center.model';
import { DatabaseType } from '../../core/models/database/database-type.model';
import type { ContextMenuElement } from '../../core/services/context-menu.service';
import type { CodingCodeDocument } from '../../core/services/database/coding-databases';
import type { TimelineDocument } from '../../core/services/database/timeline-database';
import { ExportContainerService } from '../../core/services/export/export-container.service';
import { ExportVideoService } from '../../core/services/export/export-video.service';
import type { ExportItem } from '../../core/services/export/export-video.utils';
import { FlexibleLayoutService } from '../../core/services/flexible-layout.service';
import { NotificationsCenterService } from '../../core/services/notifications-center.service';
import { OrganizerService, type Cutout } from '../../core/services/organizer/organizer.service';
import { getUndoRedoId } from '../../core/utils/undo-redo.utils';
import type { ExplorerAggregateData, ExplorerEvent } from './core/explorer-data';
import { ExplorerService } from './core/explorer.service';
import { ExplorerDialogsService } from './explorer-dialogs.service';


/** Color del recorte: el del evento si se cambió a mano; si no, el del código (como la referencia). */
function cutoutColor(event: ExplorerEvent, code: CodingCodeDocument): string {
  const eventColor = event.options?.color?.color ?? '';
  const codeEventColor = String(code.options?.['eventColor']?.color ?? '');
  return eventColor && eventColor !== codeEventColor ? eventColor : String(code.options?.['color']?.color ?? '');
}

/** Recortes por secuencia de origen, cada uno «Código - n» en el orden elegido (como `buildCutouts`). */
export function buildCutouts(selectedEventIds: Iterable<string>, data: ExplorerAggregateData): Map<string, Cutout[]> {
  const byTimeline = new Map<string, Cutout[]>();
  let order = 1;
  for (const id of selectedEventIds) {
    const event = data.events.get(id);
    const code = event ? data.codes.get(event.codeId) : undefined;
    if (!event || !code) continue;
    const cutout: Cutout = {
      name: `${code.name} - ${order++}`,
      startTime: event.startTime,
      endTime: event.endTime,
      notes: event.options?.notes?.text ?? '',
      tags: event.tagIds.map((tagId) => data.tags.get(tagId)?.name).filter((name): name is string => !!name),
      color: cutoutColor(event, code),
    };
    byTimeline.set(event.timelineId, [...(byTimeline.get(event.timelineId) ?? []), cutout]);
  }
  for (const cutouts of byTimeline.values()) cutouts.sort((a, b) => a.startTime - b.startTime);
  return byTimeline;
}

/** Si todos los eventos son del mismo código, ese nombre (nombre por defecto de la lista). */
function sharedCodeName(events: readonly ExplorerEvent[], data: ExplorerAggregateData): string | null {
  const names = new Set(events.map((event) => data.codes.get(event.codeId)?.name).filter(Boolean));
  return names.size === 1 ? [...names][0]! : null;
}

/**
 * Lo que se hace con los eventos elegidos del Explorador (como ExportHandler
 * de la referencia): exportarlos como vídeo o contenedor y crear una lista de
 * reproducción (o guardar los clips) en el proyecto abierto en el organizador.
 */
@Injectable({ providedIn: 'root' })
export class ExplorerExportService {
  private readonly _explorer = inject(ExplorerService);
  private readonly _organizer = inject(OrganizerService);
  private readonly _video = inject(ExportVideoService);
  private readonly _containers = inject(ExportContainerService);
  private readonly _ask = inject(ExplorerDialogsService);
  private readonly _layout = inject(FlexibleLayoutService);
  private readonly _notifications = inject(NotificationsCenterService);
  /** Última carpeta donde se guardaron clips, por proyecto («Guardar clips en la última carpeta»). */
  private readonly _lastContainer = new Map<string, string | null>();

  readonly canExport = computed(() => this._explorer.results.selection().size > 0);

  /** Eventos elegidos, en el orden de los resultados (los de otras consultas, al final). */
  private _selectedEvents(): ExplorerEvent[] {
    const data = this._explorer.data();
    if (!data) return [];
    const selection = this._explorer.results.selection();
    const ordered = this._explorer.results.orderedEventIds().filter((id) => selection.has(id));
    const rest = [...selection].filter((id) => !ordered.includes(id));
    return [...ordered, ...rest].map((id) => data.events.get(id)).filter((event): event is ExplorerEvent => !!event);
  }

  /** Un tramo por evento, con su secuencia y proyecto de origen. */
  private _perEventItems(): { title: string; items: { source: { workspace: ReturnType<ExplorerService['loadedWorkspaces']>[number]['db']['workspace']; timeline: TimelineDocument }; timeline: TimelineDocument }[] } | null {
    const data = this._explorer.data();
    const events = this._selectedEvents();
    if (!data || !events.length) return null;
    const workspaces = new Map(this._explorer.loadedWorkspaces().map((w) => [w.id, w.db.workspace]));
    const items = events.flatMap((event, index) => {
      const timeline = data.timelines.get(event.timelineId);
      const workspace = timeline ? workspaces.get(timeline.workspaceId) : undefined;
      const code = data.codes.get(event.codeId);
      if (!timeline || !workspace) return [];
      const cut: TimelineDocument = {
        ...timeline,
        _id: `${timeline._id}#explorador-${index + 1}`,
        name: `${code?.name ?? 'Evento'} - ${index + 1}`,
        notes: event.options?.notes?.text ?? '',
        tags: event.tagIds.map((id) => data.tags.get(id)?.name).filter((name): name is string => !!name),
        startOffset: Math.max(0, event.startTime - timeline.start),
        endOffset: Math.max(0, timeline.end - event.endTime),
      };
      return [{ source: { workspace, timeline }, timeline: cut }];
    });
    return { title: this._exportName(events, data), items };
  }

  /** Nombre del archivo: la secuencia si es una sola, el código si es uno solo, si no «Exportación del Explorador». */
  private _exportName(events: readonly ExplorerEvent[], data: ExplorerAggregateData): string {
    const timelines = new Set(events.map((event) => event.timelineId));
    if (timelines.size === 1) return data.timelines.get([...timelines][0])?.name ?? 'Exportación del Explorador';
    return sharedCodeName(events, data) ?? 'Exportación del Explorador';
  }

  /** «Exportar Vídeo»: los tramos van al panel Exportar (como la ventana de ajustes de la referencia). */
  exportVideo(): void {
    const built = this._perEventItems();
    if (!built?.items.length) return;
    const items: ExportItem[] = built.items.map(({ source, timeline }) => ({ workspace: source.workspace, timeline, sourceTimelineId: source.timeline._id }));
    this._video.requestedEventItems.set({ title: built.title, items });
    this._explorer.minimized.set(true);
    this._layout.reveal('export');
  }

  /** «Exportar Contenedor»: un `.tobbycontainer` con un vídeo recortado por evento. */
  exportContainer(): void {
    const built = this._perEventItems();
    if (!built?.items.length) return;
    this._containers.prepareItems(built.items, built.title);
  }

  /** Proyecto abierto en el organizador (adonde van las listas y los clips). */
  private _targetWorkspaceId(): string | null {
    const id = this._organizer.focusedWorkspaceId;
    if (!id) this._notifications.notify('workspaceRequired', NotificationType.Warning);
    return id;
  }

  /** «Crear Lista de Reproducción»: carpeta nueva dentro de la abierta en el organizador, con un clip por evento. */
  async createPlaylist(parentId?: string | null): Promise<string | null> {
    const workspaceId = this._targetWorkspaceId();
    const data = this._explorer.data();
    if (!workspaceId || !data) return null;
    const events = this._selectedEvents();
    const cutouts = buildCutouts(events.map((e) => e._id), data);
    if (!cutouts.size) return null;
    const name = await this._ask.askName('Crear Lista de Reproducción', sharedCodeName(events, data) ?? '');
    if (!name) return null;
    const undoRedoId = getUndoRedoId('explorer-create-playlist');
    const parent = parentId === undefined ? this._organizer.getDestinationContainerIdByWorkspaceId(workspaceId, null, true) : parentId;
    const [container] = this._organizer.addContainers(workspaceId, [{ parentId: parent, name }], undoRedoId, true);
    await this._saveCutouts(cutouts, data, workspaceId, container._id, undoRedoId);
    this._notifications.addNotification({ type: NotificationType.Info, title: 'Lista de reproducción creada', description: ['1 lista de reproducción creada correctamente.'] });
    return container._id;
  }

  /** Guardar los clips en una carpeta (sin crear lista). */
  async saveClipsInto(containerId: string | null): Promise<void> {
    const workspaceId = this._targetWorkspaceId();
    const data = this._explorer.data();
    if (!workspaceId || !data) return;
    const cutouts = buildCutouts(this._selectedEvents().map((e) => e._id), data);
    if (!cutouts.size) return;
    await this._saveCutouts(cutouts, data, workspaceId, containerId, getUndoRedoId('explorer-save-clips'));
    const count = this._explorer.results.selection().size;
    this._notifications.addNotification({ type: NotificationType.Info, title: 'Clips guardados', description: [`${count} clip(s) guardado(s) correctamente.`] });
  }

  private async _saveCutouts(cutouts: Map<string, Cutout[]>, data: ExplorerAggregateData, workspaceId: string, containerId: string | null, undoRedoId: string): Promise<void> {
    for (const [timelineId, list] of cutouts) {
      const timeline = data.timelines.get(timelineId);
      if (timeline) await this._organizer.saveCutoutsIntoContainerId(timeline, list, containerId, workspaceId, undoRedoId);
    }
    this._lastContainer.set(workspaceId, containerId);
  }

  /** Menú ▾ de «Crear Lista de Reproducción», como la referencia. */
  playlistMenu(): ContextMenuElement[] {
    const workspaceId = this._organizer.focusedWorkspaceId;
    const containers = workspaceId
      ? this._organizer.getElementsByWorkspaceId(workspaceId).filter((e) => e.type === DatabaseType.Container).map((c) => ({ id: c._id, label: c.name }))
      : [];
    const last = workspaceId ? this._lastContainer.get(workspaceId) : undefined;
    return [
      { id: 'playlist-in', label: 'Crear lista de reproducción en', disabled: !workspaceId, children: [{ id: 'playlist-in:', label: '(raíz del proyecto)' }, ...containers.map((c) => ({ id: `playlist-in:${c.id}`, label: c.label }))] },
      { id: 'clips-in', label: 'Guardar clips en', disabled: !workspaceId, children: [{ id: 'clips-in:', label: '(raíz del proyecto)' }, ...containers.map((c) => ({ id: `clips-in:${c.id}`, label: c.label }))] },
      { id: 'clips-last', label: 'Guardar clips en la última carpeta usada', disabled: last === undefined },
      { id: 'clips-focused', label: 'Guardar clips en la carpeta abierta', disabled: !workspaceId },
    ];
  }

  async playlistAction(id: string): Promise<void> {
    const [kind, target] = id.split(':');
    const workspaceId = this._organizer.focusedWorkspaceId;
    if (kind === 'playlist-in') await this.createPlaylist(target || null);
    else if (kind === 'clips-in') await this.saveClipsInto(target || null);
    else if (kind === 'clips-last' && workspaceId) await this.saveClipsInto(this._lastContainer.get(workspaceId) ?? null);
    else if (kind === 'clips-focused' && workspaceId) await this.saveClipsInto(this._organizer.getDestinationContainerIdByWorkspaceId(workspaceId, null, true));
  }
}
