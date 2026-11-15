import { Injectable, computed, inject } from '@angular/core';

import { createCodingCode } from '../../factories/coding/coding-code.factory';
import { createCodingTag } from '../../factories/coding/coding-tag.factory';
import { createCodingStatic, createCodingLink } from '../../factories/coding/coding-simple.factory';
import type { CodingItem } from './coding-elements.service';
import { parseShortcut } from '../../libs/shortcuts';
import { DatabaseType } from '../../models/database/database-type.model';

import type {
  CodingCodeDocument,
  CodingTagDocument,
  CodingStaticDocument,
} from '../database/coding-databases';

import { CodingService } from './coding.service';

import { CodingElementsService } from './coding-elements.service';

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

export interface PadAppearance {
  name: string;
  color: string;
  textColor: string;
  shortcut: string;
  showCounter: boolean;
  shape: string;
  imagePath: string;
}

export function clampPadBounds(bounds: PadBounds): PadBounds {
  if (![bounds.x, bounds.y, bounds.width, bounds.height].every(Number.isFinite))
    throw new Error('La posición y el tamaño deben ser finitos');

  const width = Math.min(1, Math.max(0.08, bounds.width));

  const height = Math.min(1, Math.max(0.07, bounds.height));

  return { x: Math.max(0, Math.min(1 - width, bounds.x)), y: Math.max(0, bounds.y), width, height };
}

@Injectable({ providedIn: 'root' })
export class CodingPadService {
  readonly coding = inject(CodingService);

  private readonly elements = inject(CodingElementsService);

  readonly items = computed<PadView[]>(() => {
    const counts = new Map<string, number>();

    for (const event of this.coding.events()) {
      counts.set(event.codeId, (counts.get(event.codeId) ?? 0) + 1);

      for (const tag of new Set(event.tagIds)) counts.set(tag, (counts.get(tag) ?? 0) + 1);
    }

    return [...this.coding.codes(), ...this.coding.tags(), ...this.coding.captions()].map(
      (item, index) => {
        const saved = item.options?.['padBounds'] as PadBounds | undefined;

        const fallback = {
          x: (index % 4) * 0.25 + 0.015,
          y: Math.floor(index / 4) * 0.18 + 0.025,
          width: 0.22,
          height: 0.14,
        };

        return {
          item,
          bounds:
            saved && [saved.x, saved.y, saved.width, saved.height].every(Number.isFinite)
              ? clampPadBounds(saved)
              : fallback,
          count: counts.get(item._id) ?? 0,
        };
      },
    );
  });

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

    this.elements.save(ref.workspaceId, items);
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
    const fixed = this.items().flatMap((view) => {
      const stored = view.item.options?.['padBounds'] as PadBounds | undefined;
      if (stored && [stored.x, stored.y, stored.width, stored.height].every(Number.isFinite))
        return [];
      return [{ ...view.item, options: { ...view.item.options, padBounds: { ...view.bounds } } }];
    });
    this.elements.save(ref.workspaceId, [...fixed, ...copies]);
    return [...mapping.values()];
  }

  linkSelection(ids: readonly string[], include: boolean): void {
    const selected = this.selectedViews(ids);
    const code = selected.find((view) => view.item.type === DatabaseType.CodingCode);
    const tag = selected.find((view) => view.item.type === DatabaseType.CodingTag);
    if (selected.length !== 2 || !code || !tag)
      throw new Error('Selecciona un código y una etiqueta para vincularlos');
    this.coding.linkTag(code.item._id, tag.item._id, include);
  }

  private selectedViews(ids: readonly string[]): PadView[] {
    const selected = new Set(ids);
    const views = this.items().filter((view) => selected.has(view.item._id));
    if (!views.length) throw new Error('Selecciona al menos un elemento del panel');
    return views;
  }

  arrange(): void {
    this.saveBounds(
      new Map(
        this.items().map((view, i) => [
          view.item._id,
          {
            x: (i % 4) * 0.25 + 0.015,
            y: Math.floor(i / 4) * 0.18 + 0.025,
            width: 0.22,
            height: 0.14,
          },
        ]),
      ),
    );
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

    if (!item || !value.name.trim()) throw new Error('Escribe un nombre para el elemento');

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
    const item = this.items().find((view) => view.item._id === id)?.item;

    if (!item) return;

    if (item.type === DatabaseType.CodingTag) this.coding.pressTag(id);

    if (item.type === DatabaseType.CodingCode) {
      if (this.coding.recordingEvent()?.codeId === id) this.coding.finishRecording(time);
      else if (!interval) this.coding.record(id, time);
      else this.coding.startRecording(id, time);
    }
  }
}
