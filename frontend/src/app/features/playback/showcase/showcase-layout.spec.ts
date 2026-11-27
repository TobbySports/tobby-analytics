import { describe, expect, it } from 'vitest';
import { LayoutPosition } from '../../../core/models/showcase.model';
import type { AnnotationDocument } from '../../../core/services/database/annotation-database';
import type { OrganizerElement } from '../../../core/utils/organizer/organizer-item.utils';
import { lockedForShowcase, showcaseSidesFor } from '../playback-panel.component';
import { showcaseSpeedIndex, ShowcaseSpeeds } from './showcase-controls.component';
import { showcaseFolderItems } from '../../../core/services/showcase-window/showcase-list.service';

describe('Showcase: paneles, velocidades y lista de clips (como la referencia)', () => {
  it('«Visualizar Controles»: izquierda, derecha, ambos lados o ninguno', () => {
    expect(showcaseSidesFor(LayoutPosition.Left)).toEqual(['left']);
    expect(showcaseSidesFor(LayoutPosition.Right)).toEqual(['right']);
    expect(showcaseSidesFor(LayoutPosition.Both)).toEqual(['left', 'right']);
    expect(showcaseSidesFor(LayoutPosition.Hidden)).toEqual([]);
  });

  it('las velocidades son las reducidas de la referencia (0,25× a 2×) y se elige la más cercana', () => {
    expect([...ShowcaseSpeeds]).toEqual([0.25, 0.5, 0.75, 1, 1.25, 1.5, 2]);
    expect(showcaseSpeedIndex(1)).toBe(3);
    expect(showcaseSpeedIndex(4)).toBe(6);
    expect(showcaseSpeedIndex(0.3)).toBe(0);
  });

  it('los dibujos del proyecto se ven bloqueados en el Showcase, sin cambiar el original', () => {
    const original = { _id: 'a', options: { color: { color: '#fff' } } } as unknown as AnnotationDocument;
    const locked = lockedForShowcase(original);
    expect(locked.options?.['isLocked']).toEqual({ checked: true });
    expect(original.options?.['isLocked']).toBeUndefined();
  });

  it('la lista muestra la carpeta abierta: carpetas y clips visibles, en el orden del organizador', () => {
    const el = (id: string, type: string, parentId: string | null, order: number, extra: Record<string, unknown> = {}) =>
      ({ _id: id, type, parentId, order, name: id, visible: true, ...extra }) as unknown as OrganizerElement;
    const elements = [
      el('clip-2', 'timeline', null, 2, { medias: [] }),
      el('carpeta', 'container', null, 0),
      el('clip-1', 'timeline', null, 1, { medias: [] }),
      el('dentro', 'timeline', 'carpeta', 0, { medias: [] }),
      el('oculto', 'timeline', null, 3, { medias: [], visible: false }),
    ];
    expect(showcaseFolderItems(elements, null).map((item) => item._id)).toEqual(['carpeta', 'clip-1', 'clip-2']);
    expect(showcaseFolderItems(elements, 'carpeta').map((item) => item._id)).toEqual(['dentro']);
  });
});
