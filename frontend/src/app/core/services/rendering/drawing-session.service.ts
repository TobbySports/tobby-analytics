import { Injectable, computed, inject, signal } from '@angular/core';
import { VideoComponentType } from '../../models/rendering/video-component-type.model';
import type { AnnotationDocument } from '../database/annotation-database';
import type { WorkspaceTimeline } from '../organizer/organizer-bridges';
import type { Playback } from '../playback/playback.class';
import { AnnotationEditorService, DrawingTool } from './annotation-editor.service';
import type { PlaybackCanvasController } from './playback-canvas.controller';
import type { ChromaKeyColor } from './effects/chroma-key.renderer';
import { DatabaseType } from '../../models/database/database-type.model';
import { DatabaseService } from '../database/database-service/database.service';
import { UndoRedoService } from '../undo-redo.service';
import { OrganizerService } from '../organizer/organizer.service';
import type { OrganizerElement } from '../../utils/organizer/organizer-item.utils';

/**
 * Estado compartido de la edición de dibujos de la secuencia abierta: lo
 * usan el reproductor (lienzo y herramientas), la lista de dibujos, el
 * inspector y los presets, aunque estén en paneles distintos.
 */
@Injectable({ providedIn: 'root' })
export class DrawingSessionService {
  private readonly _editor = inject(AnnotationEditorService);
  private readonly _databases = inject(DatabaseService);
  private readonly _history = inject(UndoRedoService);
  private readonly _organizer = inject(OrganizerService);
  private readonly _chromaRevision = signal(0);
  private _controller: PlaybackCanvasController | null = null;
  private _playback: Playback | null = null;

  readonly target = signal<WorkspaceTimeline | null>(null);
  readonly selection = signal<readonly string[]>([]);
  readonly tool = signal<DrawingTool | null>(null);
  /**
   * Visualización de dibujo elegida en el catálogo (flechas, polígono, mano
   * alzada): la herramienta activa dibuja con su estilo, como la referencia.
   */
  readonly presetDrawing = signal<string | null>(null);
  /** Vértices del polígono en curso (0 = no se está dibujando uno). */
  readonly polygonPoints = signal(0);
  /** Se está esperando un clic sobre el video para tomar un color. */
  readonly pickingColor = signal(false);
  /** Hay lienzo (WebGL) donde dibujar. */
  readonly canvasReady = signal(false);
  /** Dibujo que se está editando, mostrado sin guardar (vista previa de los controles). */
  private readonly _preview = signal<AnnotationDocument | null>(null);
  /** Colores del chroma key en vista previa, por secuencia (`proyecto|secuencia`). */
  private readonly _chromaPreview = signal<{ key: string; colors: readonly ChromaKeyColor[] } | null>(null);
  readonly items = computed<readonly AnnotationDocument[]>(() => {
    const target = this.target();
    const items = target ? this._editor.items(target) : [];
    const preview = this._preview();
    // La vista previa solo vale para la secuencia de ese dibujo.
    return preview && target && preview.timelineId === target.timeline._id && preview.workspaceId === target.workspace.id ? items.map((item) => (item._id === preview._id ? preview : item)) : items;
  });
  readonly selectedItems = computed(() => {
    const ids = new Set(this.selection());
    return this.items().filter((item) => ids.has(item._id));
  });

  /** Colores que recorta el chroma key en el video de la secuencia. */
  readonly chromaColors = computed<readonly ChromaKeyColor[]>(() => {
    const preview = this._chromaPreview();
    const current = this.target();
    if (preview && current && preview.key === `${current.workspace.id}|${current.timeline._id}`) return preview.colors;
    this._chromaRevision();
    const target = this.target();
    const timeline = target ? this._databases.get(target.workspace.id)?.getById(DatabaseType.Timeline, target.timeline._id) : null;
    return ((timeline?.medias[0]?.chromaKey?.colors.values ?? []) as ChromaKeyColor[]).slice();
  });

  /** Muestra ese dibujo en lugar del guardado (`null` = volver al guardado). */
  previewItem(document: AnnotationDocument | null): void {
    this._preview.set(document ? structuredClone(document) : null);
  }

  /** Muestra esos colores de chroma key sin guardarlos (`null` = los guardados). */
  previewChromaColors(colors: readonly ChromaKeyColor[] | null): void {
    const target = this.target();
    this._chromaPreview.set(colors && target ? { key: `${target.workspace.id}|${target.timeline._id}`, colors: colors.map((c) => ({ ...c })) } : null);
  }

  /** Guarda los colores del chroma key en el timeline (un paso de deshacer). */
  setChromaColors(colors: readonly ChromaKeyColor[]): void {
    this._chromaPreview.set(null);
    const target = this.target();
    const db = target ? this._databases.get(target.workspace.id) : null;
    const timeline = target && db ? db.getById(DatabaseType.Timeline, target.timeline._id) : null;
    if (!target || !db || !timeline?.medias[0]) throw new Error('La secuencia no tiene video');
    const before = structuredClone(timeline);
    const after = structuredClone(timeline);
    after.medias[0].chromaKey = { ...after.medias[0].chromaKey, colors: { values: [...colors] } };
    const apply = (document: typeof timeline) => {
      // Por el organizador (si tiene el proyecto cargado), para que su copia de la secuencia no quede vieja.
      const element = this._organizer.getElementsByWorkspaceId(target.workspace.id).find((e) => e._id === document._id);
      if (element) this._organizer.updateElements([element], [{ medias: structuredClone(document.medias) } as Partial<OrganizerElement>], true, null);
      else this._databases.get(target.workspace.id)?.applyChanges([{ dbType: DatabaseType.Timeline, id: document._id, document: structuredClone(document) }]);
      this._chromaRevision.update((v) => v + 1);
    };
    apply(after);
    this._history.add({ groupId: null, undo: () => apply(before), redo: () => apply(after) });
  }

  /** El reproductor avisa su lienzo (o que ya no lo tiene). */
  attach(controller: PlaybackCanvasController | null, playback: Playback | null): void {
    this._controller = controller;
    this._playback = playback;
    this.canvasReady.set(!!controller);
    if (!controller) {
      this.selection.set([]);
      this.tool.set(null);
      this.polygonPoints.set(0);
    }
  }

  get controller(): PlaybackCanvasController | null {
    return this._controller;
  }

  /** Tiempo actual del reproductor (ms). */
  currentTime(): number {
    return this._playback?.time ?? 0;
  }

  /** Proporción del lienzo (los dibujos nuevos se centran con ella). */
  aspect(): number {
    return this._controller?.engine.getAspectRatio() ?? 16 / 9;
  }

  select(ids: readonly string[]): void {
    this.setTool(null);
    this._controller?.input.setSelection(ids);
    this.selection.set(ids);
  }

  setTool(tool: DrawingTool | null): void {
    this._controller?.setDrawingTool(tool);
    this.tool.set(tool);
    this.presetDrawing.set(null);
  }

  /** Activa la herramienta para dibujar con el estilo de una visualización del catálogo. */
  startPresetDrawing(presetId: string, tool: DrawingTool): void {
    this.setTool(tool);
    this.presetDrawing.set(presetId);
  }

  /** Lleva el reproductor al inicio del dibujo (para verlo y editarlo). */
  seekTo(item: AnnotationDocument): void {
    this._playback?.pause(false);
    this._playback?.seekTime(item.startTime);
  }

  /** El próximo clic sobre el video devuelve el color que más se repite ahí (RGB 0..1). */
  async pickVideoColor(): Promise<[number, number, number] | null> {
    const controller = this._controller;
    if (!controller) return null;
    this.setTool(null);
    this.pickingColor.set(true);
    try {
      return await controller.pickVideoColor();
    } finally {
      this.pickingColor.set(false);
    }
  }

  cancelColorPick(): void {
    this._controller?.cancelColorPick();
  }

  // -- Acciones sobre la selección ------------------------------------------------

  remove(): void {
    const target = this.target();
    if (target && this.selection().length) this._editor.remove(target, this.selection());
  }

  duplicate(): void {
    const target = this.target();
    if (target && this.selection().length) this.select(this._editor.duplicate(target, this.selection()));
  }

  copy(): number {
    const target = this.target();
    return target ? this._editor.copy(target, this.selection()) : 0;
  }

  paste(): void {
    const target = this.target();
    if (target) this.select(this._editor.paste(target, this.currentTime()));
  }

  group(): void {
    const target = this.target();
    if (target) this.select([this._editor.group(target, this.selection())]);
  }

  ungroup(): void {
    const target = this.target();
    const group = this.selectedItems().find((item) => item.innerType === VideoComponentType.Group);
    if (target && group) this.select(this._editor.ungroup(target, group._id));
  }

  /** Hay un dibujo elegido que puede ser padre de los otros elegidos (como la referencia). */
  canGroupParental(parentId: string): boolean {
    const selected = this.selection();
    return !!parentId && selected.includes(parentId) && selected.length >= 2;
  }

  groupParental(parentId: string): void {
    const target = this.target();
    if (target) this._editor.groupParental(target, parentId, this.selection());
  }

  canGroup(): boolean {
    return this.selectedItems().filter((item) => !item.parentId).length >= 2;
  }

  canUngroup(): boolean {
    return this.selectedItems().some((item) => item.innerType === VideoComponentType.Group);
  }
}
