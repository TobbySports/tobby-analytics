import { linksPlayers } from './element-settings/track-list';
import { Injectable, computed, effect, inject, signal, untracked } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { BehaviorSubject, map, of, Subject, switchMap } from 'rxjs';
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
import { TimelineTracksService } from '../timeline-tracks.service';
import type { OrganizerElement } from '../../utils/organizer/organizer-item.utils';

/** Lo que se hace con el puntero sobre el vídeo y no es dibujar: rodear, borrar, señalar o elegir dónde va una visualización. */
export type CanvasGesture = 'lasso' | 'eraser' | 'laser' | 'place';

const NoPreview: ReadonlyMap<string, AnnotationDocument> = new Map();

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
  private readonly _tracks = inject(TimelineTracksService);
  private readonly _chromaRevision = signal(0);
  private _controller: PlaybackCanvasController | null = null;
  private readonly _player = new BehaviorSubject<Playback | null>(null);
  private readonly _revealDrawing = new Subject<string>();
  readonly revealDrawing$ = this._revealDrawing.asObservable();
  readonly frameTime = toSignal(this._player.pipe(switchMap(player =>
    player ? player.timeCodeState$.pipe(map(() => player.time)) : of(0)
  )), { initialValue: 0 });

  readonly target = signal<WorkspaceTimeline | null>(null);
  readonly selection = signal<readonly string[]>([]);
  readonly playerPickId = signal<string | null>(null);
  /** Elegidos desde la barra: un clic fuera de los recuadros no crea a nadie. */
  readonly playerPickBoxesOnly = signal(false);
  readonly tool = signal<DrawingTool | null>(null);
  /**
   * Visualización de dibujo elegida en el catálogo (flechas, polígono, mano
   * alzada): la herramienta activa dibuja con su estilo, como la referencia.
   */
  readonly presetDrawing = signal<string | null>(null);
  /** Gesto activo de la barra flotante (`null` = seleccionar y mover, o la herramienta de dibujo). */
  readonly gesture = signal<CanvasGesture | null>(null);
  /** Vértices del polígono en curso (0 = no se está dibujando uno). */
  readonly polygonPoints = signal(0);
  /** Se está esperando un clic sobre el video para tomar un color. */
  readonly pickingColor = signal(false);
  /** Hay lienzo (WebGL) donde dibujar. */
  readonly canvasReady = signal(false);
  /** Dibujos que se están editando, mostrados sin guardar (vista previa de los controles). */
  private readonly _preview = signal<ReadonlyMap<string, AnnotationDocument>>(NoPreview);
  /** Colores del chroma key en vista previa, por secuencia (`proyecto|secuencia`). */
  private readonly _chromaPreview = signal<{ key: string; colors: readonly ChromaKeyColor[] } | null>(null);
  readonly items = computed<readonly AnnotationDocument[]>(() => {
    const target = this.target();
    const items = target ? this._editor.items(target) : [];
    const preview = this._preview();
    const [first] = preview.values();
    // La vista previa solo vale para la secuencia de esos dibujos.
    return first && target && first.timelineId === target.timeline._id && first.workspaceId === target.workspace.id ? items.map((item) => preview.get(item._id) ?? item) : items;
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
    this.previewItems(document ? [document] : []);
  }

  /** Lo mismo con varios a la vez: las piezas de una visualización que cambian juntas. */
  previewItems(documents: readonly AnnotationDocument[]): void {
    this._preview.set(documents.length ? new Map(documents.map((document) => [document._id, structuredClone(document)])) : NoPreview);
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

  /** Deshacer o rehacer deja elegido lo que devolvió, y nunca algo que ya no está. */
  private readonly _followHistory = effect(() => {
    const travelled = this._editor.travelled();
    if (travelled) untracked(() => this._selectAfterHistory(travelled));
  });

  private _selectAfterHistory({ workspaceId, ids, revived }: { workspaceId: string; ids: readonly string[]; revived: boolean }): void {
    if (this.target()?.workspace.id !== workspaceId) return;
    const items = new Map(this.items().map((item) => [item._id, item]));
    const selection = this.selection();
    const alive = selection.filter((id) => items.has(id));
    if (!revived && alive.length === selection.length) return;
    const changed = new Set(ids.filter((id) => items.has(id)));
    // De un grupo que volvió, el grupo; no cada una de sus piezas.
    const roots = [...changed].filter((id) => !changed.has(items.get(id)!.parentId ?? ''));
    const next = roots.length ? roots : alive;
    // Sin `select`: deshacer no suelta la herramienta con la que se está dibujando.
    this._controller?.input.setSelection(next);
    this.selection.set(next);
  }

  /** El reproductor avisa su lienzo (o que ya no lo tiene). */
  attach(controller: PlaybackCanvasController | null, playback: Playback | null): void {
    this._controller = controller;
    this._player.next(playback);
    this.canvasReady.set(!!controller);
    if (!controller) {
      this.playerPickId.set(null);
      this.selection.set([]);
      this.tool.set(null);
      this.gesture.set(null);
      this.polygonPoints.set(0);
    }
  }

  get controller(): PlaybackCanvasController | null {
    return this._controller;
  }

  /** Tiempo actual del reproductor (ms). */
  currentTime(): number {
    return this._player.value?.time ?? 0;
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

  /** Recién puesto en el vídeo, lo que une a varios jugadores pasa directo a elegirlos. */
  pickLinked(ids: readonly string[]): void {
    const items = this.items();
    const root = ids.length === 1 ? items.find(item => item._id === ids[0]) : null;
    if (linksPlayers(items, root)) this.togglePlayerPick(ids[0], true);
  }

  togglePlayerPick(id: string, boxesOnly = false): void {
    const cancel = this.playerPickId() === id;
    this.setTool(null);
    if (cancel) return;
    const item = this.items().find(item => item._id === id);
    if (!item) return;
    const time = this.currentTime();
    if (time < item.startTime || time > item.endTime) this.seekTo(item);
    else this._player.value?.pause(false);
    this.playerPickBoxesOnly.set(boxesOnly);
    this.playerPickId.set(id);
  }

  setTool(tool: DrawingTool | null): void {
    this.playerPickId.set(null);
    this._controller?.setDrawingTool(tool);
    this.tool.set(tool);
    this.presetDrawing.set(null);
    this.gesture.set(null);
  }

  /** Suelta la herramienta de dibujo y pasa a ese gesto (`null` = seleccionar y mover). */
  setGesture(gesture: CanvasGesture | null): void {
    this.setTool(null);
    this.gesture.set(gesture);
  }

  /** Activa la herramienta para dibujar con el estilo de una visualización del catálogo. */
  startPresetDrawing(presetId: string, tool: DrawingTool): void {
    this.setTool(tool);
    this.presetDrawing.set(presetId);
  }

  /** Lleva el reproductor al inicio del dibujo (para verlo y editarlo). */
  seekTo(item: AnnotationDocument): void {
    this._player.value?.pause(false);
    this._player.value?.seekTime(item.startTime);
    this._revealDrawing.next(item._id);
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
    if (!target || !this.selection().length) return;
    if (this._tracks.isLocked('drawing')) throw new Error('Los dibujos están bloqueados: quítales el candado en la línea de tiempo');
    this._editor.remove(target, this.selection());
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
    const groups = this.selectedItems().filter((item) => item.innerType === VideoComponentType.Group).map((item) => item._id);
    if (!target || !groups.length) return;
    const others = this.selection().filter((id) => !groups.includes(id));
    this.select([...new Set([...others, ...this._editor.ungroup(target, groups)])]);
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
