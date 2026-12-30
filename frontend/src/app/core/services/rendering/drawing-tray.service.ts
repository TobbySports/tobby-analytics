import { Injectable, computed, effect, inject, signal, untracked } from '@angular/core';
import type { IconName } from '../../../shared/ui/icons';
import type { AnnotationDocument } from '../database/annotation-database';
import { VisualizationService, toolName } from '../visualization.service';
import { AnnotationEditorService, DrawingTool } from './annotation-editor.service';
import { CanvasGesture, DrawingSessionService } from './drawing-session.service';
import { quickColors, quickPieces, recolor, type QuickChange, type QuickColor } from './element-settings/quick-settings';
import { AutomatedTrackingDataService } from '../automated-tracking-data.service';
import { teamColorEdits, withChosenColors } from './element-settings/team-color';
import { groupMemberChanges, trackListChanges } from './element-settings/track-list';

/** Herramienta suelta (`tool|arrow`) o visualización del catálogo (`builtin|ring-1`). */
export type VariantId = string;
export type BrushName = 'pen' | 'marker';
export type FamilyId = 'arrow' | 'ring' | 'polygon' | 'text';

export interface DrawingFamily {
  id: FamilyId;
  name: string;
  /** Las primeras van en el desplegable; las que siguen a `|`, debajo de «Del catálogo». */
  variants: readonly VariantId[];
}

const catalog = (...ids: string[]) => ids.map((id) => `builtin|${id}`);
/** Separa lo que más se usa del resto de la familia. */
export const CatalogBreak = '|';

/** Los botones con variantes de la barra, en su orden. */
export const DrawingFamilies: readonly DrawingFamily[] = [
  { id: 'arrow', name: 'Flechas y líneas', variants: ['tool|arrow', 'tool|line', 'tool|freehand', ...catalog('link', 'distance', 'trace', 'future-trail'), CatalogBreak, ...catalog('arrow-1', 'arrow-2', 'arrow-3', 'arrow-4', 'speed')] },
  {
    id: 'ring',
    name: 'Anillos',
    variants: [
      ...catalog('simple-ring', 'simple-ring-dashed', 'simple-halo', 'radar', 'simple-link-ring', 'simple-link-ring-dashed', 'simple-id-ring'),
      CatalogBreak,
      ...catalog('ring-1', 'ring-2', 'ring-3', 'ring-4', 'ring-5', 'ring-6', 'ring-7', 'ring-8', 'link-ring-1', 'link-ring-2', 'id-ring-1', 'id-ring-2', 'segments', 'spotlight-1', 'spotlight-2', 'spotlight-3', 'spotlight-4'),
    ],
  },
  { id: 'polygon', name: 'Formas y zonas', variants: ['tool|polygon', 'tool|circle', 'tool|rectangle', 'tool|shape3d', ...catalog('zone-14', 'thirds', 'channels'), CatalogBreak, ...catalog('half-spaces', 'team-size-area', 'team-size-lines', 'offside', 'circle-radar')] },
  { id: 'text', name: 'Textos', variants: ['tool|text', ...catalog('id-1', 'id-2', 'title-1', 'timer-1', 'scoreboard'), 'tool|image', CatalogBreak, ...catalog('text-3d', 'id-3', 'id-4', 'title-2', 'timer-2', 'side-text-1', 'side-text-2')] },
];

/** Las que se ponen solas en su sitio de la cancha: no hay que elegir un punto. */
const FixedPlace = new Set(catalog('zone-14', 'thirds', 'channels', 'half-spaces', 'team-size-area', 'team-size-lines', 'offside', 'scoreboard', 'title-1', 'title-2', 'timer-1', 'timer-2', 'side-text-1', 'side-text-2'));

const VariantIcons: Readonly<Record<string, IconName>> = {
  'builtin|simple-ring': 'ring', 'builtin|simple-ring-dashed': 'ring', 'builtin|simple-halo': 'halo', 'builtin|radar': 'radar',
  'builtin|simple-link-ring': 'linkRing', 'builtin|simple-link-ring-dashed': 'linkRing', 'builtin|link-ring-1': 'linkRing', 'builtin|link-ring-2': 'linkRing',
  'builtin|simple-id-ring': 'idRing', 'builtin|id-ring-1': 'idRing', 'builtin|id-ring-2': 'idRing',
  'builtin|link': 'line', 'builtin|distance': 'ruler', 'builtin|trace': 'freehand', 'builtin|circle-radar': 'circle',
};

/** Cómo sale el trazo de cada lápiz (2 % del alto del vídeo × `widthMultiplier`). */
const Brushes: Readonly<Record<BrushName, { width: number; opacity: number }>> = {
  pen: { width: 0.3, opacity: 1 },
  marker: { width: 2, opacity: 0.42 },
};

/** Duración inicial de un dibujo hecho a mano (como `AnnotationEditorService.create`). */
const DrawnDurationMs = 5000;

export const DefaultColors: readonly string[] = ['#ffe60a', '#ffffff', '#ee7b61', '#5beda6'];
export const MaxColors = 6;
const Keys = { colors: 'tobby.drawing.colors.v1', last: 'tobby.drawing.variants.v1' };

function read<T>(key: string, valid: (value: unknown) => value is T, fallback: T): T {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(key) ?? 'null');
    if (valid(saved)) return saved;
  } catch { /* Sin almacenamiento, lo elegido dura la sesión. */ }
  return fallback;
}

function write(key: string, value: unknown): void {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* Sesión local. */ }
}

const isColorList = (value: unknown): value is string[] => Array.isArray(value) && value.length > 0 && value.length <= MaxColors && value.every((v) => /^#[0-9a-f]{6}$/i.test(v));
const isLast = (value: unknown): value is Partial<Record<FamilyId, VariantId>> =>
  !!value && typeof value === 'object' && Object.entries(value).every(([family, id]) => DrawingFamilies.some((f) => f.id === family && f.variants.includes(id as string) && id !== CatalogBreak));

/** El color principal; en una figura suelta, también el relleno o el borde que lo comparte. */
function mainColors(pieces: readonly AnnotationDocument[]): QuickColor[] {
  const [main, ...others] = quickColors(pieces);
  return main ? [main, ...others.filter((v) => pieces.length === 1 && v.color === main.color)] : [];
}

/** Escribe esos cambios en dibujos que todavía no se han guardado. */
function applyChanges(documents: readonly AnnotationDocument[], changes: readonly QuickChange[]): void {
  for (const { id, path, value } of changes) {
    const item = documents.find((doc) => doc._id === id);
    if (item?.options) (item.options as Record<string, unknown>)[path] = value;
  }
}

/**
 * La barra flotante: qué lápiz, color y variante están listos para el próximo dibujo.
 * El color sólo vale para lo que se empieza desde la barra; lo que sale del catálogo
 * conserva los suyos.
 */
@Injectable({ providedIn: 'root' })
export class DrawingTrayService {
  private readonly _session = inject(DrawingSessionService);
  private readonly _editor = inject(AnnotationEditorService);
  private readonly _visualizations = inject(VisualizationService);
  private readonly _tracking = inject(AutomatedTrackingDataService);

  readonly colors = signal<readonly string[]>(read(Keys.colors, isColorList, [...DefaultColors]));
  /** Color del próximo dibujo; `null` = los propios de cada visualización. */
  readonly color = signal<string | null>(this.colors()[0]);
  /** El usuario eligió ese color; si no, es solo el que viene encendido y no quita el del equipo. */
  private readonly _picked = signal(false);
  /** Última variante usada de cada botón. */
  readonly last = signal<Partial<Record<FamilyId, VariantId>>>(read(Keys.last, isLast, {}));
  readonly brush = signal<BrushName | null>(null);
  /** Variante lista para dibujar o colocar. */
  readonly armed = signal<VariantId | null>(null);

  /** Botón encendido: un gesto, un lápiz o una familia. */
  readonly active = computed<CanvasGesture | BrushName | FamilyId | null>(() => {
    const armed = this.armed();
    if (armed) return this.brush() ?? DrawingFamilies.find((family) => family.variants.includes(armed))?.id ?? null;
    const gesture = this._session.gesture();
    if (gesture) return gesture;
    const tool = this._session.tool();
    return tool ? DrawingFamilies.find((family) => family.variants.includes(`tool|${tool}`))?.id ?? null : null;
  });

  constructor() {
    // Soltar la herramienta desde otro sitio (Escape, elegir un dibujo, el catálogo) también suelta la barra.
    effect(() => {
      const busy = !!this._session.tool() || this._session.gesture() === 'place';
      untracked(() => {
        if (!busy) this._release();
      });
    });
  }

  private _release(): void {
    this.armed.set(null);
    this.brush.set(null);
  }

  variantOf(family: DrawingFamily): VariantId {
    return this.last()[family.id] ?? family.variants[0];
  }

  name(id: VariantId): string {
    return id.startsWith('tool|') ? toolName(id.slice(5) as DrawingTool) : this._visualizations.find(id)?.name ?? '';
  }

  icon(id: VariantId, family: FamilyId): IconName {
    if (id.startsWith('tool|')) return id.slice(5) as DrawingTool;
    return VariantIcons[id] ?? family;
  }

  /** Por qué no se puede usar ahora (`null` = sí se puede). */
  reason(id: VariantId): string | null {
    return id.startsWith('tool|') ? null : this._visualizations.unavailableReason(id, this._session.target(), this._session.currentTime());
  }

  /** Deja lista esa variante. Devuelve la visualización si hay que insertarla ya, sin elegir dónde. */
  start(id: VariantId): string | null {
    this.remember(id);
    if (id.startsWith('tool|')) {
      this._session.setTool(id.slice(5) as DrawingTool);
    } else {
      const tool = this._visualizations.drawingToolFor(id);
      if (tool) this._session.startPresetDrawing(id, tool);
      else if (FixedPlace.has(id)) {
        this._session.setTool(null);
        return id;
      } else this._session.setGesture('place');
    }
    this.brush.set(null);
    this.armed.set(id);
    return null;
  }

  /** Es la que sale la próxima vez que se toque su botón. */
  remember(id: VariantId): void {
    const family = DrawingFamilies.find((v) => v.variants.includes(id));
    if (!family) return;
    this.last.update((last) => ({ ...last, [family.id]: id }));
    write(Keys.last, this.last());
  }

  startBrush(brush: BrushName): void {
    this._session.setTool('freehand');
    this.brush.set(brush);
    this.armed.set('tool|freehand');
  }

  /** Vuelve a seleccionar y mover. */
  stop(): void {
    this._session.setGesture(null);
    this._release();
  }

  // -- Color ----------------------------------------------------------------------

  /** Color de lo elegido en el vídeo; `null` si no hay nada elegido que se pueda pintar. */
  private readonly _selectionColor = computed(() => {
    const items = this._session.items();
    for (const item of this._session.selectedItems()) {
      const main = quickColors(quickPieces(items, item))[0];
      if (main) return main.color.toLowerCase();
    }
    return null;
  });
  /** El círculo encendido: el color de lo elegido o, sin nada elegido, el del próximo dibujo. */
  readonly shownColor = computed(() => this._selectionColor() ?? this.color());

  /** Pinta lo elegido en el vídeo (un paso de deshacer) y deja el color listo para lo próximo. */
  pickColor(color: string): void {
    this._paintSelection(color, true);
    this.color.set(color);
    this._picked.set(true);
  }

  /** Cada visualización del catálogo conserva los suyos hasta volver a tocar un color. */
  useOwnColors(): void {
    this.color.set(null);
  }

  /**
   * Cambia el tono de un color de la barra. Mientras se mueve el selector (`done` = false) sólo se
   * enseña; si era el de lo elegido en el vídeo, el dibujo lo acompaña.
   */
  tuneColor(index: number, to: string, done: boolean): void {
    const next = to.toLowerCase();
    const from = this.colors()[index];
    if (!from) return;
    const painting = this._tuning ?? this._selectionColor() === from;
    this._tuning = done ? null : painting;
    if (this.color() === from) {
      this.color.set(next);
      this._picked.set(true);
    }
    this.colors.update((colors) => colors.map((color, i) => (i === index ? next : color)));
    if (painting) this._paintSelection(next, done);
    if (done) write(Keys.colors, this.colors());
  }
  /** Al empezar a mover el selector, si el dibujo elegido llevaba ese color. */
  private _tuning: boolean | null = null;

  addColor(color: string): void {
    const next = color.toLowerCase();
    if (!this.colors().includes(next) && this.colors().length < MaxColors) this._setColors([...this.colors(), next]);
    this.pickColor(next);
  }

  removeColor(color: string): void {
    if (this.colors().length < 2) return;
    this._setColors(this.colors().filter((v) => v !== color));
    if (this.color() === color) this.color.set(this.colors()[0]);
  }

  resetColors(): void {
    this._setColors([...DefaultColors]);
    this.color.set(DefaultColors[0]);
    this._picked.set(false);
  }

  private _setColors(colors: readonly string[]): void {
    this.colors.set(colors);
    write(Keys.colors, colors);
  }

  /** El color principal de los dibujos elegidos (los bloqueados no se tocan). */
  private _paintSelection(color: string, save: boolean): void {
    const target = this._session.target();
    this._session.previewItems([]);
    if (!target) return;
    const items = this._session.items();
    const changes = this._session.selectedItems().filter((item) => !item.options?.['isLocked']?.checked).flatMap((item) =>
      mainColors(quickPieces(items, item)).flatMap((main) => recolor(items, main, color)));
    const documents = changes.length ? this._editor.buildChanges(target, withChosenColors(items, changes)) : [];
    if (!documents.length) return;
    if (save) this._editor.save(target, documents);
    else this._session.previewItems(documents);
  }

  // -- Lo que se está por dibujar ---------------------------------------------------

  /** Color con que saldrán: `null` si conservan los suyos (los del equipo, mientras no se elija otro). */
  colorFor(documents: readonly AnnotationDocument[]): string | null {
    const ofTeam = documents.some((item) => item.options?.['teamColor']?.fields?.length);
    return ofTeam && !this._picked() ? null : this.color();
  }

  /** Viste los dibujos nuevos, antes de guardarlos, con el color y el trazo de la barra. */
  dress(documents: readonly AnnotationDocument[]): void {
    if (!documents.length) return;
    const brush = this.brush();
    if (brush) {
      const { width, opacity } = Brushes[brush];
      for (const item of documents) {
        item.name = brush === 'pen' ? 'Lápiz' : 'Resaltador';
        Object.assign(item.options!, { hasArrow: { checked: false }, widthMultiplier: { value: width }, edgeOpacity: { value: 0 }, hasShine: { checked: false } });
      }
      const color = this.color() ?? DefaultColors[0];
      this._tint(documents, color, opacity * 100);
    } else if (this.colorFor(documents)) {
      this._tint(documents, this.colorFor(documents)!);
      // Lo eligió el usuario: no cambia al elegir jugador.
      for (const item of documents) delete item.options!['teamColor'];
    }
    for (const item of documents) item.originalOptions = structuredClone(item.options);
  }

  /** Los deja siguiendo a ese jugador, en sus pies (los que saben seguir a alguien). */
  follow(documents: readonly AnnotationDocument[], trackId: string): void {
    for (const root of documents.filter((item) => !item.parentId && item.options?.['isTracking'])) {
      applyChanges(documents, [
        ...trackListChanges(root, [trackId]).map((change) => ({ id: root._id, ...change })),
        ...[...groupMemberChanges(documents, root, [trackId]), ...teamColorEdits(documents, root, this._tracking.teamColors(root.mediaId, [trackId]))].flatMap(({ id, changes }) => changes.map((change) => ({ id, ...change }))),
      ]);
    }
  }

  /** Lo puesto con la barra dura lo mismo que lo dibujado a mano. */
  lengthen(documents: readonly AnnotationDocument[]): void {
    const end = Math.max(...documents.map((item) => item.endTime));
    for (const item of documents) {
      if (item.endTime !== end) continue;
      item.endTime = Math.max(end, item.startTime + DrawnDurationMs);
      // Las transiciones leen la copia de las opciones: sin esto, la de salida lo borraba al primer segundo.
      if (item.options && 'endTime' in item.options) item.options['endTime'] = item.endTime;
    }
  }

  /** Los mismos colores que tendrá, para las miniaturas del desplegable. */
  tint(documents: readonly AnnotationDocument[], color: string): void {
    this._tint(documents, color);
  }

  private _tint(documents: readonly AnnotationDocument[], color: string, opacity: number | null = null): void {
    applyChanges(documents, mainColors(documents).flatMap((main) => recolor(documents, main, color, opacity)));
  }
}
