import { inject, InjectionToken } from '@angular/core';
import type { Observable } from 'rxjs';
import type { ComponentType } from '../../models/flexible-layout/component-type.model';
import type { TimelineMedia } from '../../models/database/media.model';
import type { TimelineDocument } from '../database/timeline-database';
import type { WorkspaceInfo } from '../../utils/workspace.utils';
import { OrganizerAnnotationBridgeService } from './organizer-annotation-bridge.service';

// El organizer coordina datos que pertenecen a otras partes de la app
// (anotaciones, codificacion, reproduccion, paneles). Esas partes se
// conectan implementando estas interfaces; sin ellas el organizer funciona
// igual con carpetas y timelines, sin tocar lo demas.

/** Un timeline abierto en un reproductor, con su workspace. */
export interface WorkspaceTimeline {
  workspace: WorkspaceInfo;
  timeline: TimelineDocument;
}

/** Que anotacion inicial lleva un timeline nuevo. */
export type TimelineAnnotationKind = 'video' | 'image' | 'slide' | 'tactical-board';

/** Lo implementa el servicio de anotaciones (Fase 6). */
export interface OrganizerAnnotationBridge {
  /** Anotacion base de un timeline nuevo (el video, la imagen, el slide...). */
  createTimelineAnnotation(timeline: TimelineDocument, media: TimelineMedia, kind: TimelineAnnotationKind): unknown;
  addItems(annotations: unknown[], undoRedoId: string | null): void;
  removeGroupKeysData(workspaceId: string, timelineIds: string[], undoRedoId: string | null): unknown[];
  copyGroupKeysData(fromWorkspaceId: string, fromTimelineIds: string[], toWorkspaceId: string, toTimelineIds: string[], undoRedoId: string | null): Promise<unknown>;
  getItemsByTimelineId(timelineId: string): readonly any[];
  /** Los dibujos de esa secuencia pasan a otro medio (su video cambió). */
  changeMedia?(workspaceId: string, timelineId: string, mediaId: string, undoRedoId: string | null): void;
  /** Ajusta el fin de las anotaciones de video de un media cuya duracion cambio. */
  updateVideoAnnotationsLength(workspaceId: string, mediaId: string, length: number, saveInDatabase: boolean, undoRedoId: string | null): void;
}

/** Lo implementa el servicio de elementos de codificacion (Fase 3b). */
export interface OrganizerCodingBridge {
  removeGroupKeysData(workspaceId: string, timelineIds: string[], undoRedoId: string | null): unknown;
  addGroupKeysData(itemsByType: unknown, undoRedoId: string | null): void;
  copyGroupKeysData(fromWorkspaceId: string, fromTimelineIds: string[], toWorkspaceId: string, toTimelineIds: string[], undoRedoId: string | null): Promise<unknown> | unknown;
}

export enum PlaybackKind {
  Annotation = 'annotation',
  Coding = 'coding',
  Showcase = 'showcase',
  Capture = 'capture',
}

/** Lo implementa el servicio de reproduccion (Fase 4). */
export interface OrganizerPlaybackBridge {
  /** Id del reproductor enfocado de ese tipo (lo crea si hace falta). */
  getPlaybackId(kind: PlaybackKind): string;
  /** Tipo del reproductor enfocado ahora. */
  getFocusedKind(): PlaybackKind;
  /** Timeline abierto en el reproductor enfocado (para navegar al siguiente/anterior). */
  getFocusedWorkspaceTimeline(kind: PlaybackKind): WorkspaceTimeline | null;
  /** Le pasa al reproductor el observable con el timeline que tiene que mostrar. */
  setWorkspaceTimeline(playbackId: string, workspaceTimeline$: Observable<WorkspaceTimeline | null>): Promise<void>;
  /** Abre un timeline en un reproductor nuevo (no el enfocado). */
  createPlayback(kind: PlaybackKind, workspaceTimeline$: Observable<WorkspaceTimeline | null>): Promise<void>;
  /** Si esta ventana es la de presentacion (showcase). */
  isShowcaseWindow(): boolean;
}

/** Lo implementa el layout de paneles (Fase 6). */
export interface OrganizerLayoutBridge {
  isWindowOpen(componentType: ComponentType): boolean;
  focusTimelineComponent(componentType: ComponentType): void;
  focusOrganizerSearch(): void;
}

/** Como la referencia, el organizador crea, copia y quita los dibujos de sus secuencias (organizer-annotation-bridge.service). */
export const ORGANIZER_ANNOTATION_BRIDGE = new InjectionToken<OrganizerAnnotationBridge | null>('ORGANIZER_ANNOTATION_BRIDGE', { providedIn: 'root', factory: () => inject(OrganizerAnnotationBridgeService) });
export const ORGANIZER_CODING_BRIDGE = new InjectionToken<OrganizerCodingBridge | null>('ORGANIZER_CODING_BRIDGE', { providedIn: 'root', factory: () => null });
export const ORGANIZER_PLAYBACK_BRIDGE = new InjectionToken<OrganizerPlaybackBridge | null>('ORGANIZER_PLAYBACK_BRIDGE', { providedIn: 'root', factory: () => null });
export const ORGANIZER_LAYOUT_BRIDGE = new InjectionToken<OrganizerLayoutBridge | null>('ORGANIZER_LAYOUT_BRIDGE', { providedIn: 'root', factory: () => null });
