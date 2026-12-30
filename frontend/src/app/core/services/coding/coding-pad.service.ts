import { Injectable, computed, inject, signal } from '@angular/core';
import { detachFromTimeline } from './coding.service';

import { createCodingCode } from '../../factories/coding/coding-code.factory';
import { createCodingTag } from '../../factories/coding/coding-tag.factory';
import { createCodingStatic, createCodingLink } from '../../factories/coding/coding-simple.factory';
import type { CodingItem } from './coding-elements.service';
import { parseShortcut } from '../../libs/shortcuts';
import { CodingTagInsertionMode } from '../../models/database/coding-tag.model';
import { DatabaseType } from '../../models/database/database-type.model';
import { CodingLinkType } from '../../models/rendering/coding-pad-link-options.model';

import type {
  CodingCodeDocument,
  CodingTagDocument,
  CodingStaticDocument,
} from '../database/coding-databases';

import { CodingService } from './coding.service';

import { CodingElementsService } from './coding-elements.service';
import { LiveCaptureService } from '../capture/live-capture.service';

export interface PadBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

export type PadItem = CodingCodeDocument | CodingTagDocument | CodingStaticDocument;

export interface PadView {
  item: PadItem;
  bounds: PadBounds;
  count: number;
}

export type PadAlignment = 'left' | 'center' | 'right' | 'top' | 'middle' | 'bottom';
export type PadLinkType = CodingLinkType.Absolute | CodingLinkType.Activation | CodingLinkType.Deactivation;
export type PadLinksVisibility = 'front' | 'back' | 'hidden';
export type PadStaticPreset = 'text' | 'heading' | 'divider' | 'field' | 'field-filled' | 'half-field' | 'goal' | 'shirt';

export interface PadAppearance {
  name: string;
  color: string;
  textColor: string;
  shortcut: string;
  showCounter: boolean;
  shape: string;
  imagePath: string;
}

export interface CodingPadTemplate {
  name: string;
  description: string;
  codes: readonly string[];
  tags: readonly string[];
}

interface SavedPadTemplate {
  name: string;
  items: { type: DatabaseType.CodingCode | DatabaseType.CodingTag | DatabaseType.CodingStatic; name: string; options: Record<string, any> }[];
  links: { source: number; destination: number; type: PadLinkType }[];
}

const SavedTemplatesKey = 'tobby.coding-pad.templates.v1';

export const CodingPadTemplates: readonly CodingPadTemplate[] = [
  { name: 'Partido básico', description: 'Acciones esenciales y equipo.', codes: ['Gol', 'Tiro', 'Pase clave', 'Recuperación', 'Pérdida', 'Falta'], tags: ['Local', 'Visitante'] },
  { name: 'Análisis táctico', description: 'Fases y comportamientos colectivos.', codes: ['Ataque posicional', 'Presión alta', 'Transición ofensiva', 'Transición defensiva', 'Balón parado', 'Ocasión'], tags: ['Éxito', 'Neutral', 'Error'] },
  { name: 'Rendimiento individual', description: 'Acciones técnicas de un jugador.', codes: ['Pase', 'Duelo', 'Conducción', 'Finalización', 'Intercepción', 'Desmarque'], tags: ['Positivo', 'Negativo', 'Pie derecho', 'Pie izquierdo'] },
];

export function clampPadBounds(bounds: PadBounds): PadBounds {
  if (![bounds.x, bounds.y, bounds.width, bounds.height].every(Number.isFinite))
    throw new Error('La posición y el tamaño deben ser finitos');

  const width = Math.min(1, Math.max(0.08, bounds.width));

  const height = Math.min(1, Math.max(0.07, bounds.height));

  return { x: Math.max(0, Math.min(1 - width, bounds.x)), y: Math.max(0, bounds.y), width, height };
}

/** Alto del tablero al que equivale 1 en las posiciones, en píxeles. */
export const PadUnit = 400;
/** Hueco sobre las etiquetas para su rótulo. */
const TagsGap = 0.085;
const CodeSize = { width: 0.475, height: 0.14 };
const TagSize = { width: 0.31, height: 0.07 };
/** Colores de los códigos nuevos: distintos entre sí y con el nombre legible en blanco. */
const CodeColors = ['#7d5492', '#2c5cbc', '#9c5a1c', '#28795a', '#a03c49', '#4b5568'];

function storedBounds(item: PadItem): PadBounds | null {
  const saved = item.options?.['padBounds'] as PadBounds | undefined;
  return saved && [saved.x, saved.y, saved.width, saved.height].every(Number.isFinite) ? clampPadBounds(saved) : null;
}

function overlaps(a: PadBounds, b: PadBounds): boolean {
  const slack = 0.004;
  return a.x + a.width > b.x + slack && b.x + b.width > a.x + slack && a.y + a.height > b.y + slack && b.y + b.height > a.y + slack;
}

/** Primer hueco libre del tablero, de arriba abajo. */
function freeSlot(taken: readonly PadBounds[], tag: boolean): PadBounds {
  const size = tag ? TagSize : CodeSize;
  const columns = tag ? [0.02, 0.345, 0.67] : [0.015, 0.51];
  const bottom = Math.max(0, ...taken.map((b) => b.y + b.height));
  for (let y = 0.025; y < bottom; y += 0.0275)
    for (const x of columns) {
      const slot = { x, y, ...size };
      if (!taken.some((other) => overlaps(slot, { ...other, y: other.y - 0.02, height: other.height + 0.04 }))) return slot;
    }
  return { x: columns[0], y: taken.length ? bottom + 0.025 : 0.025, ...size };
}

/** Disposición automática: los códigos en dos columnas, las etiquetas debajo y al final los textos. */
function autoLayout(items: readonly PadItem[]): PadBounds[] {
  const codes = items.filter((item) => item.type === DatabaseType.CodingCode).length;
  const tags = items.filter((item) => item.type === DatabaseType.CodingTag).length;
  const tagsTop = codes ? 0.165 * Math.ceil(codes / 2) + TagsGap : 0.08;
  const textsTop = tags ? tagsTop + 0.09 * Math.ceil(tags / 3) + 0.03 : 0.025 + 0.165 * Math.ceil(codes / 2);
  let code = 0, tag = 0, text = 0;
  return items.map((item) => {
    if (item.type === DatabaseType.CodingCode) { const i = code++; return { x: 0.015 + (i % 2) * 0.495, y: 0.025 + Math.floor(i / 2) * 0.165, ...CodeSize }; }
    if (item.type === DatabaseType.CodingTag) { const i = tag++; return { x: 0.02 + (i % 3) * 0.325, y: tagsTop + Math.floor(i / 3) * 0.09, ...TagSize }; }
    return { x: 0.015, y: textsTop + text++ * 0.12, width: 0.97, height: 0.1 };
  });
}

@Injectable({ providedIn: 'root' })
export class CodingPadService {
  readonly coding = inject(CodingService);
  /**
   * Modo del pad, como «Grabar / Editar» de la referencia: grabando, los botones
   * (y sus atajos) crean eventos; editando, se mueven y se configuran. Lo
   * comparten el pad y la línea de tiempo de codificación.
   */
  readonly editing = signal(false);
  /** Permite dejar el panel visible como referencia sin registrar eventos por accidente. */
  readonly enabled = signal(true);
  readonly templates = CodingPadTemplates;
  readonly savedTemplates = signal<readonly SavedPadTemplate[]>(this.readSavedTemplates());
  private readonly clipboard = signal<SavedPadTemplate | null>(null);
  readonly canPaste = computed(() => !!this.clipboard()?.items.length);

  private readonly elements = inject(CodingElementsService);
  /** En pausa de captura no se marca nada (como Metrica: el modo de codificación se apaga). */
  private readonly live = inject(LiveCaptureService);

  private readSavedTemplates(): SavedPadTemplate[] {
    try {
      const value = globalThis.localStorage?.getItem(SavedTemplatesKey);
      const parsed = value ? JSON.parse(value) : [];
      return Array.isArray(parsed) ? parsed.filter((item) => item && typeof item.name === 'string' && Array.isArray(item.items)) : [];
    } catch { return []; }
  }

  private persistSavedTemplates(templates: readonly SavedPadTemplate[]): void {
    try { globalThis.localStorage?.setItem(SavedTemplatesKey, JSON.stringify(templates)); } catch { /* almacenamiento no disponible */ }
    this.savedTemplates.set(templates);
  }

  readonly items = computed<PadView[]>(() => {
    const counts = new Map<string, number>();

    for (const event of this.coding.events()) {
      counts.set(event.codeId, (counts.get(event.codeId) ?? 0) + 1);

      for (const tag of new Set(event.tagIds)) counts.set(tag, (counts.get(tag) ?? 0) + 1);
    }

    const items: PadItem[] = [...this.coding.codes(), ...this.coding.tags(), ...this.coding.captions()];
    const stored = items.map(storedBounds);
    const taken = stored.filter((bounds) => bounds !== null);
    // Nadie ha colocado nada: dos columnas. Si el panel ya tiene una disposición, se respeta, y lo que
    // no tiene sitio propio conserva el automático de siempre salvo que tape a otro.
    const automatic = taken.length ? null : autoLayout(items);
    return items.map((item, index) => {
      let bounds = stored[index] ?? automatic?.[index];
      if (!bounds) {
        bounds = { x: (index % 4) * 0.25 + 0.015, y: Math.floor(index / 4) * 0.18 + 0.025, width: 0.22, height: 0.14 };
        if (taken.some((other) => overlaps(bounds!, other))) bounds = freeSlot(taken, item.type === DatabaseType.CodingTag);
        taken.push(bounds);
      }
      return { item, bounds, count: counts.get(item._id) ?? 0 };
    });
  });

  /** Los elementos sin sitio propio, con el que se les ve ahora: así no se mueven al colocar otro. */
  private pinned(except: ReadonlySet<string> = new Set()): PadItem[] {
    return this.items()
      .filter((view) => !except.has(view.item._id) && !storedBounds(view.item))
      .map((view) => ({ ...view.item, options: { ...view.item.options, padBounds: { ...view.bounds } } }) as PadItem);
  }

  /** Guarda un código o una etiqueta nuevos; en un panel ya colocado, en el primer hueco libre. */
  private place(item: PadItem): string {
    const views = this.items();
    if (views.some((view) => storedBounds(view.item)))
      item.options = { ...item.options, padBounds: freeSlot(views.map((view) => view.bounds), item.type === DatabaseType.CodingTag) } as PadItem['options'];
    this.elements.save(this.ref().workspaceId, [item]);
    return item._id;
  }

  /** Guarda un texto, dibujo o imagen nuevos debajo de lo que ya hay. */
  private placeStatic(item: PadItem, size: PadBounds): string {
    const views = this.items();
    const y = views.length ? Math.max(...views.map((view) => view.bounds.y + view.bounds.height)) + 0.03 : size.y;
    item.options = { ...item.options, padBounds: { ...size, y } } as PadItem['options'];
    this.elements.save(this.ref().workspaceId, [...this.pinned(), item]);
    return item._id;
  }

  readonly links = computed(() => {
    const views = new Map(this.items().map((view) => [view.item._id, view]));

    return this.coding.links().flatMap((link) => {
      const from = views.get(link.options?.['sourceId']?.selected);

      const to = views.get(link.options?.['destinationId']?.selected);

      return from && to
        ? [{ item: link, from, to, exclude: link.options?.['type']?.selected === 'deactivation' }]
        : [];
    });
  });

  flush(): Promise<void> {
    return this.elements.workspace(this.ref().workspaceId).flush();
  }

  panelSettings(): { background: string; zoom: number; linksVisibility: PadLinksVisibility } {
    const ref = this.ref();
    const timeline = this.elements.workspace(ref.workspaceId).getById(DatabaseType.Timeline, ref._id);
    return {
      background: timeline?.codingPadBackgroundColor || '#edf3f1',
      zoom: Math.min(2, Math.max(.5, timeline?.codingPadZoom ?? 1)),
      linksVisibility: timeline?.codingPadLinksVisibility ?? 'back',
    };
  }

  sourceName(): string {
    const ref = this.ref();
    return this.elements.workspace(ref.workspaceId).getById(DatabaseType.Timeline, ref._id)?.name || ref._id;
  }

  savePanelSettings(background: string, zoom: number, linksVisibility: PadLinksVisibility = 'back'): void {
    const ref = this.ref();
    if (!/^#[0-9a-f]{6}$/i.test(background) || !Number.isFinite(zoom) || !['front', 'back', 'hidden'].includes(linksVisibility)) throw new Error('Ajustes del panel inválidos');
    const workspace = this.elements.workspace(ref.workspaceId);
    const timeline = workspace.getById(DatabaseType.Timeline, ref._id);
    if (!timeline) throw new Error('Selecciona una secuencia abierta');
    const safeZoom = Math.min(2, Math.max(.5, zoom));
    if (timeline.codingPadBackgroundColor === background && (timeline.codingPadZoom ?? 1) === safeZoom && (timeline.codingPadLinksVisibility ?? 'back') === linksVisibility) return;
    workspace.updateMany(DatabaseType.Timeline, [ref._id], [{ codingPadBackgroundColor: background, codingPadZoom: safeZoom, codingPadLinksVisibility: linksVisibility, dateUpdate: Date.now() }]);
  }

  private ref() {
    const ref = this.coding.timeline();

    if (!ref || !this.elements.workspace(ref.workspaceId).getById(DatabaseType.Timeline, ref._id))
      throw new Error('Selecciona una secuencia abierta');

    return ref;
  }

  saveBounds(changes: ReadonlyMap<string, PadBounds>): void {
    const ref = this.ref();

    const items = this.items()
      .filter((view) => changes.has(view.item._id))
      .flatMap((view) => {
        const bounds = clampPadBounds(changes.get(view.item._id)!);
        const previous = view.item.options?.['padBounds'] as PadBounds | undefined;
        if (
          previous &&
          bounds.x === previous.x &&
          bounds.y === previous.y &&
          bounds.width === previous.width &&
          bounds.height === previous.height
        )
          return [];
        return [
          {
            ...view.item,
            dateUpdate: Date.now(),
            options: { ...view.item.options, padBounds: bounds },
          },
        ];
      });

    if (items.length) this.elements.save(ref.workspaceId, [...this.pinned(new Set(changes.keys())), ...items]);
  }

  /** Desplaza el conjunto como una unidad y conserva la distancia entre elementos. */
  translate(ids: readonly string[], dx: number, dy: number): void {
    if (![dx, dy].every(Number.isFinite)) throw new Error('Desplazamiento inválido');
    const selected = this.selectedViews(ids);
    const left = Math.min(...selected.map((view) => view.bounds.x));
    const right = Math.max(...selected.map((view) => view.bounds.x + view.bounds.width));
    const top = Math.min(...selected.map((view) => view.bounds.y));
    const x = Math.min(1 - right, Math.max(-left, dx));
    const y = Math.max(-top, dy);
    if (x === 0 && y === 0) return;
    this.saveBounds(
      new Map(
        selected.map((view) => [
          view.item._id,
          { ...view.bounds, x: view.bounds.x + x, y: view.bounds.y + y },
        ]),
      ),
    );
  }

  align(ids: readonly string[], alignment: PadAlignment): void {
    const selected = this.selectedViews(ids);
    if (selected.length < 2) return;
    const left = Math.min(...selected.map((view) => view.bounds.x));
    const right = Math.max(...selected.map((view) => view.bounds.x + view.bounds.width));
    const top = Math.min(...selected.map((view) => view.bounds.y));
    const bottom = Math.max(...selected.map((view) => view.bounds.y + view.bounds.height));
    this.saveBounds(
      new Map(
        selected.map((view) => {
          const bounds = { ...view.bounds };
          switch (alignment) {
            case 'left':
              bounds.x = left;
              break;
            case 'center':
              bounds.x = (left + right - bounds.width) / 2;
              break;
            case 'right':
              bounds.x = right - bounds.width;
              break;
            case 'top':
              bounds.y = top;
              break;
            case 'middle':
              bounds.y = (top + bottom - bounds.height) / 2;
              break;
            case 'bottom':
              bounds.y = bottom - bounds.height;
              break;
          }
          return [view.item._id, bounds];
        }),
      ),
    );
  }

  duplicate(ids: readonly string[]): string[] {
    const ref = this.ref();
    const selected = this.selectedViews(ids);
    const mapping = new Map<string, string>();
    const right = Math.max(...selected.map((view) => view.bounds.x + view.bounds.width));
    const left = Math.min(...selected.map((view) => view.bounds.x));
    const dx = right <= 0.975 ? 0.025 : left >= 0.025 ? -0.025 : 0;
    let codeOrder = Math.max(-1, ...this.coding.codes().map((code) => code.order)) + 1;
    let tagOrder = Math.max(-1, ...this.coding.tags().map((tag) => tag.order)) + 1;
    const copies: CodingItem[] = selected.map(({ item, bounds }) => {
      const options = structuredClone(item.options ?? {});
      options['padBounds'] = { ...bounds, x: bounds.x + dx, y: bounds.y + 0.04 };
      options['name'] = { text: item.name + ' (copia)' };
      options['shortcut'] = { text: '' };
      options['showShortcut'] = { checked: false };
      options['parentDataId'] = null;
      // El botón duplicado es una entidad nueva, independiente de su importación original.
      const payload = {
        ...structuredClone(item),
        name: item.name + ' (copia)',
        importId: null,
        options,
        dateCreation: Date.now(),
        dateUpdate: Date.now(),
      };
      let copy: PadItem;
      if (item.type === DatabaseType.CodingCode) {
        copy = createCodingCode({ ...payload, order: codeOrder, originalOrder: codeOrder++ }, ref);
      } else if (item.type === DatabaseType.CodingTag) {
        copy = createCodingTag({ ...payload, order: tagOrder++ }, ref);
      } else {
        copy = createCodingStatic(payload, ref);
      }
      mapping.set(item._id, copy._id);
      return copy;
    });
    for (const link of this.coding.links()) {
      const source = mapping.get(link.options?.['sourceId']?.selected);
      const destination = mapping.get(link.options?.['destinationId']?.selected);
      if (source && destination)
        copies.push(
          createCodingLink(
            {
              name: link.name + ' (copia)',
              options: {
                ...structuredClone(link.options),
                sourceId: { selected: source },
                destinationId: { selected: destination },
              },
            },
            ref,
          ),
        );
    }
    // Fija las posiciones automáticas antes de insertar nuevos elementos en la cuadrícula.
    this.elements.save(ref.workspaceId, [...this.pinned(), ...copies]);
    return [...mapping.values()];
  }

  linkSelection(ids: readonly string[], requestedType: PadLinkType | boolean): void {
    // El booleano mantiene compatibilidad con proyectos y llamadas anteriores.
    const type = typeof requestedType === 'boolean'
      ? (requestedType ? CodingLinkType.Activation : CodingLinkType.Deactivation)
      : requestedType;
    const selected = this.selectedViews(ids);
    const code = selected.find((view) => view.item.type === DatabaseType.CodingCode);
    const tag = selected.find((view) => view.item.type === DatabaseType.CodingTag);
    if (selected.length !== 2) throw new Error('Selecciona exactamente dos elementos para vincularlos');
    if (type !== CodingLinkType.Absolute) {
      if (!code || !tag) throw new Error('Los vínculos de activación requieren un código y una etiqueta');
      this.coding.linkTag(code.item._id, tag.item._id, type === CodingLinkType.Activation);
      return;
    }
    const ref = this.ref();
    const [source, destination] = selected;
    const existing = this.coding.links().find((link) =>
      link.options?.['sourceId']?.selected === source.item._id &&
      link.options?.['destinationId']?.selected === destination.item._id,
    );
    const options = {
      ...(existing?.options ?? {}),
      sourceId: { selected: source.item._id },
      destinationId: { selected: destination.item._id },
      type: { selected: CodingLinkType.Absolute },
    };
    const link = existing
      ? { ...existing, name: `${source.item.name} → ${destination.item.name}`, options }
      : createCodingLink({ name: `${source.item.name} → ${destination.item.name}`, options }, ref);
    this.elements.save(ref.workspaceId, [link]);
  }

  addCode(name: string): string {
    const ref = this.ref();
    if (!name.trim()) throw new Error('Escribe el nombre del código');
    const order = Math.max(-1, ...this.coding.codes().map((item) => item.order)) + 1;
    return this.place(createCodingCode({ name: name.trim(), order, originalOrder: order,
      options: { color: { color: CodeColors[order % CodeColors.length] }, showCounter: { checked: true } } }, ref));
  }

  addTag(name: string): string {
    const ref = this.ref();
    if (!name.trim()) throw new Error('Escribe el nombre de la etiqueta');
    const order = Math.max(-1, ...this.coding.tags().map((item) => item.order)) + 1;
    return this.place(createCodingTag({ name: name.trim(), order,
      // Se elige antes de marcar y va en el próximo evento.
      options: { color: { color: '#23272f' }, titleColor: { color: '#f1f4f8' }, insertionType: { selected: CodingTagInsertionMode.BeforeCode } } }, ref));
  }

  addStatic(preset: PadStaticPreset, text = ''): string {
    const ref = this.ref();
    const values = {
      text: { name: text.trim() || 'Texto', color: '#191c22', titleColor: '#f1f4f8', bounds: { x: .05, y: .05, width: .28, height: .1 }, shapeType: undefined },
      heading: { name: text.trim() || 'Encabezado', color: '#23272f', titleColor: '#ffffff', bounds: { x: .05, y: .05, width: .9, height: .11 }, shapeType: undefined },
      divider: { name: '', color: '#4b5568', titleColor: '#4b5568', bounds: { x: .05, y: .05, width: .9, height: .025 }, shapeType: undefined },
      field: { name: '', color: '#edf3f1', titleColor: '#168d7a', bounds: { x: .05, y: .05, width: .88, height: .7 }, shapeType: 'field' as const },
      'field-filled': { name: '', color: '#3a7d44', titleColor: '#ffffff', bounds: { x: .05, y: .05, width: .88, height: .7 }, shapeType: 'field-filled' as const },
      'half-field': { name: '', color: '#edf3f1', titleColor: '#168d7a', bounds: { x: .05, y: .05, width: .88, height: .4 }, shapeType: 'half-field' as const },
      goal: { name: '', color: '#edf3f1', titleColor: '#168d7a', bounds: { x: .3, y: .05, width: .4, height: .15 }, shapeType: 'goal' as const },
      shirt: { name: '', color: '#2e4580', titleColor: '#ffffff', bounds: { x: .05, y: .05, width: .18, height: .2 }, shapeType: 'shirt' as const },
    }[preset];
    const shapeOptions = values.shapeType ? { shapeType: { selected: values.shapeType } } : {};
    const item = createCodingStatic({ name: values.name, options: {
      color: { color: values.color }, titleColor: { color: values.titleColor },
      ...shapeOptions,
    } }, ref);
    return this.placeStatic(item, values.bounds);
  }

  saveTemplate(name: string): void {
    const views = this.items();
    if (!name.trim()) throw new Error('Escribe un nombre para la plantilla');
    if (!views.length) throw new Error('No hay elementos para guardar');
    const indexes = new Map(views.map((view, index) => [view.item._id, index]));
    const template: SavedPadTemplate = {
      name: name.trim(),
      items: views.map(({ item }) => ({ type: item.type as SavedPadTemplate['items'][number]['type'], name: item.name, options: structuredClone(item.options ?? {}) })),
      links: this.coding.links().flatMap((link) => {
        const source = indexes.get(link.options?.['sourceId']?.selected);
        const destination = indexes.get(link.options?.['destinationId']?.selected);
        return source === undefined || destination === undefined ? [] : [{ source, destination, type: link.options?.['type']?.selected as PadLinkType }];
      }),
    };
    const templates = [...this.savedTemplates()];
    const existing = templates.findIndex((item) => item.name.toLocaleLowerCase() === template.name.toLocaleLowerCase());
    if (existing >= 0) templates[existing] = template;
    else templates.push(template);
    this.persistSavedTemplates(templates);
  }

  applySavedTemplate(index: number): void {
    const template = this.savedTemplates()[index];
    if (!template) throw new Error('Plantilla guardada desconocida');
    if (this.items().length) throw new Error('La plantilla solo se puede aplicar a un panel vacío');
    const ref = this.ref();
    let codeOrder = 0, tagOrder = 0;
    const items = template.items.map((saved) => {
      const payload = { name: saved.name, options: structuredClone(saved.options) };
      if (saved.type === DatabaseType.CodingCode) return createCodingCode({ ...payload, order: codeOrder, originalOrder: codeOrder++ }, ref);
      if (saved.type === DatabaseType.CodingTag) return createCodingTag({ ...payload, order: tagOrder++ }, ref);
      return createCodingStatic(payload, ref);
    });
    const links = template.links.flatMap((saved) => {
      const source = items[saved.source], destination = items[saved.destination];
      return source && destination ? [createCodingLink({ name: `${source.name} → ${destination.name}`, options: {
        sourceId: { selected: source._id }, destinationId: { selected: destination._id }, type: { selected: saved.type },
      } }, ref)] : [];
    });
    this.elements.save(ref.workspaceId, [...items, ...links]);
  }

  deleteSavedTemplate(index: number): void {
    if (!this.savedTemplates()[index]) return;
    this.persistSavedTemplates(this.savedTemplates().filter((_, current) => current !== index));
  }

  convert(id: string, target: DatabaseType.CodingCode | DatabaseType.CodingTag | DatabaseType.CodingStatic): string {
    const ref = this.ref();
    const source = this.items().find((view) => view.item._id === id)?.item;
    if (!source) throw new Error('Elemento desconocido');
    if (source.type === target) return source._id;
    const payload = { name: source.name, options: structuredClone(source.options ?? {}) };
    // El número sale del más alto + 1 (como «Agregar código»): con `length`, tras borrar un
    // código el nuevo repetía el «#n» de otro.
    const codeOrder = Math.max(-1, ...this.coding.codes().map((item) => item.order)) + 1;
    const tagOrder = Math.max(-1, ...this.coding.tags().map((item) => item.order)) + 1;
    const created = target === DatabaseType.CodingCode
      ? createCodingCode({ ...payload, order: codeOrder, originalOrder: codeOrder }, ref)
      : target === DatabaseType.CodingTag
        ? createCodingTag({ ...payload, order: tagOrder }, ref)
        : createCodingStatic(payload, ref);
    const relatedLinks = this.coding.links().filter((link) =>
      link.options?.['sourceId']?.selected === id || link.options?.['destinationId']?.selected === id,
    );
    // Si el elemento también está en otras secuencias, ahí sigue: aquí solo se le quita esta.
    const detached = detachFromTimeline([source, ...relatedLinks] as (CodingItem & { timelineIds: string[] })[], ref._id);
    const removed: CodingItem[] = detached.removed;
    const updatedEvents = source.type === DatabaseType.CodingTag
      ? this.coding.events().flatMap((event) => event.tagIds.includes(id)
        ? [{ ...event, tagIds: event.tagIds.filter((tag) => tag !== id), dateUpdate: Date.now() }]
        : [])
      : [];
    if (source.type === DatabaseType.CodingCode) removed.push(...this.coding.events().filter((event) => event.codeId === id));
    this.elements.save(ref.workspaceId, [created, ...detached.updated, ...updatedEvents], removed);
    return created._id;
  }

  /** Elimina la selección y sus referencias como una sola operación reversible. */
  remove(ids: readonly string[]): void {
    const ref = this.ref();
    const wanted = new Set(ids);
    const chosen: CodingItem[] = this.items().filter(({ item }) => wanted.has(item._id)).map(({ item }) => item);
    const removedCodes = new Set(chosen.filter((item) => item.type === DatabaseType.CodingCode).map((item) => item._id));
    const removedTags = new Set(chosen.filter((item) => item.type === DatabaseType.CodingTag).map((item) => item._id));
    chosen.push(...this.coding.links().filter((link) => wanted.has(link._id) || wanted.has(link.options?.['sourceId']?.selected) || wanted.has(link.options?.['destinationId']?.selected)));
    // Un código o etiqueta compartido con otras secuencias sigue en ellas: aquí solo se le quita
    // esta secuencia. Los eventos son siempre de esta secuencia.
    const unique = [...new Map(chosen.map((item) => [item._id, item])).values()] as (CodingItem & { timelineIds: string[] })[];
    const detached = detachFromTimeline(unique, ref._id);
    const removed: CodingItem[] = [...detached.removed];
    const updatedEvents = this.coding.events().flatMap((event) => {
      if (removedCodes.has(event.codeId)) { removed.push(event); return []; }
      const tagIds = event.tagIds.filter((id) => !removedTags.has(id));
      return tagIds.length === event.tagIds.length ? [] : [{ ...event, tagIds, dateUpdate: Date.now() }];
    });
    this.elements.save(ref.workspaceId, [...detached.updated, ...updatedEvents], removed);
  }

  copy(ids: readonly string[]): number {
    const views = this.selectedViews(ids);
    const indexes = new Map(views.map((view, index) => [view.item._id, index]));
    this.clipboard.set({
      name: 'Portapapeles',
      items: views.map(({ item }) => ({ type: item.type as SavedPadTemplate['items'][number]['type'], name: item.name, options: structuredClone(item.options ?? {}) })),
      links: this.coding.links().flatMap((link) => {
        const source = indexes.get(link.options?.['sourceId']?.selected);
        const destination = indexes.get(link.options?.['destinationId']?.selected);
        return source === undefined || destination === undefined ? [] : [{ source, destination, type: link.options?.['type']?.selected as PadLinkType }];
      }),
    });
    return views.length;
  }

  paste(): string[] {
    const clipboard = this.clipboard();
    if (!clipboard?.items.length) throw new Error('No hay elementos copiados del panel');
    const ref = this.ref();
    let codeOrder = Math.max(-1, ...this.coding.codes().map((item) => item.order)) + 1;
    let tagOrder = Math.max(-1, ...this.coding.tags().map((item) => item.order)) + 1;
    const items = clipboard.items.map((saved) => {
      const options = structuredClone(saved.options);
      if (options['padBounds']) options['padBounds'] = {
        ...options['padBounds'], x: Math.min(.92, Number(options['padBounds'].x ?? 0) + .025), y: Number(options['padBounds'].y ?? 0) + .04,
      };
      options['shortcut'] = { text: '' };
      options['showShortcut'] = { checked: false };
      const payload = { name: `${saved.name} (copia)`, options };
      if (saved.type === DatabaseType.CodingCode) return createCodingCode({ ...payload, order: codeOrder, originalOrder: codeOrder++ }, ref);
      if (saved.type === DatabaseType.CodingTag) return createCodingTag({ ...payload, order: tagOrder++ }, ref);
      return createCodingStatic(payload, ref);
    });
    const links = clipboard.links.flatMap((saved) => {
      const source = items[saved.source], destination = items[saved.destination];
      return source && destination ? [createCodingLink({ name: `${source.name} → ${destination.name}`, options: {
        sourceId: { selected: source._id }, destinationId: { selected: destination._id }, type: { selected: saved.type },
      } }, ref)] : [];
    });
    this.elements.save(ref.workspaceId, [...items, ...links]);
    return items.map((item) => item._id);
  }

  private selectedViews(ids: readonly string[]): PadView[] {
    const selected = new Set(ids);
    const views = this.items().filter((view) => selected.has(view.item._id));
    if (!views.length) throw new Error('Selecciona al menos un elemento del panel');
    return views;
  }

  /** Coloca todo como un panel nuevo: códigos en dos columnas y etiquetas debajo. */
  arrange(): void {
    const views = this.items();
    const layout = autoLayout(views.map((view) => view.item));
    this.saveBounds(new Map(views.map((view, i) => [view.item._id, layout[i]])));
  }

  /** Crea un panel inicial completo en una secuencia vacía, como un solo paso de deshacer. */
  applyTemplate(index: number): void {
    const template = CodingPadTemplates[index];
    if (!template) throw new Error('Plantilla de codificación desconocida');
    if (this.items().length) throw new Error('La plantilla solo se puede aplicar a un panel vacío');
    const ref = this.ref();
    const now = Date.now();
    const header = createCodingStatic({
      name: template.name,
      options: { color: { color: '#23272f' }, titleColor: { color: '#ffffff' }, padBounds: { x: .015, y: .025, width: .97, height: .08 } },
      dateCreation: now,
      dateUpdate: now,
    }, ref);
    const tagsTop = .13 + Math.ceil(template.codes.length / 2) * .165 + TagsGap - .025;
    const codeItems = template.codes.map((name, order) => createCodingCode({
      name,
      order,
      originalOrder: order,
      options: {
        color: { color: CodeColors[order % CodeColors.length] },
        showCounter: { checked: true },
        padBounds: { x: .015 + (order % 2) * .495, y: .13 + Math.floor(order / 2) * .165, ...CodeSize },
      },
      dateCreation: now,
      dateUpdate: now,
    }, ref));
    const tagItems = template.tags.map((name, order) => createCodingTag({
      name,
      order,
      options: {
        color: { color: '#23272f' },
        titleColor: { color: '#f1f4f8' },
        insertionType: { selected: CodingTagInsertionMode.BeforeCode },
        padBounds: { x: .02 + (order % 3) * .325, y: tagsTop + Math.floor(order / 3) * .09, ...TagSize },
      },
      dateCreation: now,
      dateUpdate: now,
    }, ref));
    this.elements.save(ref.workspaceId, [header, ...codeItems, ...tagItems]);
  }

  addImage(path: string): string {
    if (!path.trim()) throw new Error('Selecciona una imagen');
    const ref = this.ref();
    const name = path.replaceAll('\\', '/').split('/').pop() || 'Imagen';
    const item = createCodingStatic({
      name,
      options: {
        image: { path },
        color: { color: '#ffffff' },
      },
    }, ref);
    return this.placeStatic(item, { x: .05, y: .05, width: .3, height: .25 });
  }

  appearance(id: string): PadAppearance {
    const item = this.items().find((view) => view.item._id === id)?.item;

    if (!item) throw new Error('Elemento desconocido');

    const o = item.options;

    return {
      name: item.name,
      color: o?.['color']?.color ?? '#2e4580',
      textColor: o?.['titleColor']?.color ?? '#ffffff',
      shortcut: o?.['shortcut']?.text ?? '',
      showCounter: o?.['showCounter']?.checked ?? false,
      shape: o?.['shapeType']?.selected ?? 'rectangle',
      imagePath: o?.['image']?.path ?? '',
    };
  }

  saveAppearance(id: string, value: PadAppearance): void {
    const ref = this.ref();

    const item = this.items().find((view) => view.item._id === id)?.item;

    // Los separadores y dibujos del campo no llevan nombre.
    if (!item || (!value.name.trim() && item.type !== DatabaseType.CodingStatic)) throw new Error('Escribe un nombre para el elemento');

    const shortcut = value.shortcut.trim();
    if (shortcut) {
      const parts = shortcut.split('+');
      const key = parts.pop()!;
      if (parts.some((part) => !['CmdOrCtrl', 'Ctrl', 'Alt', 'Shift'].includes(part)) ||
        !/^(?:[A-Z0-9]|F(?:[1-9]|1[0-2])|Space|Left|Right|Up|Down|Enter|Tab)$/.test(key)) {
        throw new Error('Atajo inválido: pulsa las teclas en el campo de atajo');
      }
      const normalized = JSON.stringify(parseShortcut(shortcut));
      if (['Space', 'CmdOrCtrl+Z', 'CmdOrCtrl+Shift+Z', 'CmdOrCtrl+D', 'CmdOrCtrl+C', 'CmdOrCtrl+V', 'Delete', 'Left', 'Right']
        .some((reserved) => JSON.stringify(parseShortcut(reserved)) === normalized)) {
        throw new Error('Ese atajo está reservado para reproducir o editar');
      }
    }

    if (
      shortcut &&
      this.items().some(
        (view) =>
          view.item._id !== id &&
          view.item.options?.['shortcut']?.text &&
          JSON.stringify(parseShortcut(view.item.options['shortcut'].text)) ===
            JSON.stringify(parseShortcut(shortcut)),
      )
    )
      throw new Error('Ese atajo ya está asignado en este panel');

    this.elements.save(ref.workspaceId, [
      {
        ...item,
        name: value.name.trim(),
        dateUpdate: Date.now(),
        options: {
          ...item.options,
          name: { text: value.name.trim() },
          color: { color: value.color },
          titleColor: { color: value.textColor },

          image: { path: value.imagePath },
          shortcut: { text: shortcut },
          showShortcut: { checked: !!shortcut },
          showCounter: { checked: value.showCounter },
          shapeType: { selected: value.shape },
        },
      },
    ]);
  }

  activate(id: string, time: number, interval = false): void {
    if (!this.enabled() || this.live.state() === 'paused') return;
    const item = this.items().find((view) => view.item._id === id)?.item;

    if (!item) return;

    if (item.type === DatabaseType.CodingTag) {
      // Pulsarla otra vez la quita del próximo evento.
      if (this.coding.pendingTagIds().has(id)) this.coding.releaseTag(id);
      else this.coding.pressTag(id);
    }

    if (item.type === DatabaseType.CodingCode) {
      if (this.coding.recordingEvent()?.codeId === id) this.coding.finishRecording(time);
      else if (!interval) this.coding.record(id, time);
      else this.coding.startRecording(id, time);
    }
  }
}
