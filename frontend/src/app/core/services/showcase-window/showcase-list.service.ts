import { Injectable, inject } from '@angular/core';
import { toObservable } from '@angular/core/rxjs-interop';
import { combineLatest, map, Observable, of, switchMap } from 'rxjs';
import { TimelineType } from '../../models/database/timeline.model';
import type { TimelineDocument } from '../database/timeline-database';
import { TimelineThumbnailService } from '../export/timeline-thumbnail.service';
import type { WorkspaceTimeline } from '../organizer/organizer-bridges';
import { PlaybackKind } from '../organizer/organizer-bridges';
import { OrganizerService } from '../organizer/organizer.service';
import { getAncestors } from '../../utils/organizer/organizer-derived-element.utils';
import { isContainerElement, isDisabled, isTimelineElement, isVisible, type OrganizerElement } from '../../utils/organizer/organizer-item.utils';
import { EmptyShowcaseList, type ShowcaseListItem, type ShowcaseListState } from './showcase-window.model';

/** Lo que muestra la lista: el contenido de la carpeta abierta, carpetas primero como en el organizador. */
export function showcaseFolderItems(elements: readonly OrganizerElement[], folderId: string | null): OrganizerElement[] {
  return elements
    .filter((element) => (element.parentId ?? null) === folderId && isVisible(element) && !isDisabled(element) && (isContainerElement(element) || isTimelineElement(element)))
    .sort((a, b) => a.order - b.order);
}

/**
 * Lista de clips del Showcase (como el organizador del Showcase de la referencia):
 * la carpeta abierta del proyecto con sus miniaturas. Abrir un clip lo pone en el
 * reproductor de la presentación; las carpetas se recorren como en el organizador.
 * Vive en la ventana principal (tiene el proyecto); la ventana del Showcase la
 * recibe ya armada.
 */
@Injectable({ providedIn: 'root' })
export class ShowcaseListService {
  private readonly _organizer = inject(OrganizerService);
  private readonly _thumbnails = inject(TimelineThumbnailService);
  private readonly _thumbnailUrls$ = toObservable(this._thumbnails.urls);

  /** La lista de la carpeta abierta del proyecto de la secuencia en presentación. */
  list$(target$: Observable<WorkspaceTimeline | null>): Observable<ShowcaseListState> {
    return target$.pipe(
      map((target) => target?.workspace ?? null),
      switchMap((workspace) => {
        const observables = workspace ? this._organizer.getWorkspaceObservablesByWorkspaceId(workspace.id) : null;
        if (!workspace || !observables) return of(EmptyShowcaseList);
        // Los elementos renderizados cambian con cada cambio del organizador; la lista sale de todos los del proyecto.
        return combineLatest([observables.renderedElements$, observables.focusedContainer$, this._thumbnailUrls$]).pipe(
          map(([, folder]) => {
            const items = showcaseFolderItems(this._organizer.getElementsByWorkspaceId(workspace.id), folder.id).map((element): ShowcaseListItem => {
              const timeline = isTimelineElement(element) ? (element as TimelineDocument) : null;
              return {
                id: element._id,
                name: element.name,
                kind: timeline ? 'timeline' : 'folder',
                coding: timeline?.timelineType === TimelineType.Coding,
                thumbnail: timeline ? this._thumbnails.get(workspace, timeline) : null,
              };
            });
            return { items, hasParent: folder.hasParent };
          }),
        );
      }),
    );
  }

  /** Abre ese clip en el reproductor de la presentación (en su mismo tipo de reproductor). */
  async open(target: WorkspaceTimeline, id: string, kind: PlaybackKind): Promise<void> {
    const element = this._organizer.getElementsByWorkspaceId(target.workspace.id).find((item) => item._id === id);
    if (!element || !isTimelineElement(element)) return;
    const timelineType = kind === PlaybackKind.Coding ? TimelineType.Coding : TimelineType.Video;
    await this._organizer.setTimeline(element, target.workspace, { timelineType, focusTimelineComponent: false });
  }

  /** Entrar en una carpeta (la abre también en el organizador, como la referencia). */
  enter(workspaceId: string, id: string): void {
    const elements = this._organizer.getElementsByWorkspaceId(workspaceId);
    const container = elements.find((item) => item._id === id);
    if (!container || !isContainerElement(container)) return;
    const path = getAncestors(container._id, elements).map((v) => v.name).join('/');
    this._organizer.setWorkspaceFocusedContainer(workspaceId, container._id, `/${path}`, true);
  }

  /** Subir a la carpeta anterior. */
  up(workspaceId: string): void {
    const exited = this._organizer.getWorkspaceObservablesByWorkspaceId(workspaceId)?.getFocusedContainer().id;
    if (!exited) return;
    const elements = this._organizer.getElementsByWorkspaceId(workspaceId);
    const ancestors = getAncestors(exited, elements);
    const parent = ancestors[ancestors.length - 1];
    if (!parent) return;
    const names = ancestors.slice(0, -1).map((v) => v.name);
    this._organizer.setWorkspaceFocusedContainer(workspaceId, parent.parentId ?? null, `/${names.join('/')}`, names.length > 0);
  }
}
