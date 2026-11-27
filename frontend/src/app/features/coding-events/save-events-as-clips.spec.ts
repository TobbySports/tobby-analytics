import { describe, expect, it, vi } from 'vitest';
import type { BlockingPopupService } from '../../core/services/blocking-popup.service';
import type { CodingService } from '../../core/services/coding/coding.service';
import { ContainerActionType } from '../../core/services/coding/models/container-action.model';
import type { ContextMenuElement } from '../../core/services/context-menu.service';
import { containerActionOfMenuId, saveAsClipMenuItems, saveEventsAsClips } from './save-events-as-clips';

const containers = [
  { _id: 'container|b', name: 'Zona 10', parentId: null, order: 1 },
  { _id: 'container|a', name: 'Goles', parentId: null, order: 0 },
  { _id: 'container|a2', name: 'Jornada 2', parentId: 'container|a', order: 0 },
  { _id: 'container|a10', name: 'Jornada 10', parentId: 'container|a', order: 0 },
];

function fakeCoding(last: string | null = null) {
  return {
    containersForMenu: () => containers,
    getLastUsedContainerId: () => last,
    suggestedContainerName: () => 'Tiro',
    selectedEventIds: () => ['e1'],
    exportEventTimelines: vi.fn(async () => 2),
    saveSelectedItemsIntoOrganizer: vi.fn(async () => 2),
    saveEventsIntoNewContainer: vi.fn(async () => 2),
  };
}
const popup = (name: string | null) => ({ showComponentPopup: vi.fn(async () => (name === null ? { actionType: 'cancel' } : { actionType: 'ok', returnData: name })) }) as unknown as BlockingPopupService;
const asCoding = (fake: ReturnType<typeof fakeCoding>) => fake as unknown as CodingService;
const labels = (items: ContextMenuElement[] | undefined) => (items ?? []).map((item) => item.label);

describe('Guardar eventos como clips: carpeta a elegir (como Metrica)', () => {
  it('ofrece las cinco opciones con el árbol de carpetas: raíz primero, por orden y nombre natural', () => {
    const items = saveAsClipMenuItems(asCoding(fakeCoding()), 2);
    expect(items.slice(0, 5).map((item) => item.id)).toEqual(['save-clip-focused-container', 'save-into-root', 'save-clip-last-container', 'create-playlist-focused-container', 'create-under-root']);
    const tree = items[1].children!;
    expect(labels(tree)).toEqual(['Raíz del proyecto', 'Goles', 'Zona 10']);
    // «Goles» tiene subcarpetas: se despliega, su primera opción la elige, y «Jornada 2» va antes que «Jornada 10».
    expect(labels(tree[1].children)).toEqual(['Usar esta carpeta', 'Jornada 2', 'Jornada 10']);
    expect(containerActionOfMenuId(tree[1].id)).toBeNull();
    expect(containerActionOfMenuId(tree[1].children![0].id)).toEqual({ saveInto: 'container|a' });
    expect(containerActionOfMenuId(tree[2].id)).toEqual({ saveInto: 'container|b' });
    expect(containerActionOfMenuId(tree[0].id)).toEqual({ saveInto: null });
    expect(containerActionOfMenuId(items[4].children![0].id)).toEqual({ createUnder: null });
    // Sin última carpeta, esa opción queda deshabilitada.
    expect(items[2].disabled).toBe(true);
    expect(saveAsClipMenuItems(asCoding(fakeCoding('container|a')), 1)[2].disabled).toBe(false);
  });

  it('las opciones fijas siguen yendo a su destino', () => {
    expect(containerActionOfMenuId('save-clip-focused-container')).toBe(ContainerActionType.Current);
    expect(containerActionOfMenuId('save-clip-last-container')).toBe(ContainerActionType.Last);
    expect(containerActionOfMenuId('create-playlist-focused-container')).toBe(ContainerActionType.New);
    expect(containerActionOfMenuId('delete')).toBeNull();
  });

  it('guardar en una carpeta elegida no pide nombre; la raíz es `null`', async () => {
    const coding = fakeCoding();
    const popups = popup('x');
    expect(await saveEventsAsClips(asCoding(coding), popups, { saveInto: 'container|a2' }, ['e1', 'e2'])).toBe(2);
    expect(coding.exportEventTimelines).toHaveBeenCalledWith(['e1', 'e2'], 'container|a2');
    await saveEventsAsClips(asCoding(coding), popups, { saveInto: null }, ['e1']);
    expect(coding.exportEventTimelines).toHaveBeenLastCalledWith(['e1'], null);
    expect((popups as unknown as { showComponentPopup: ReturnType<typeof vi.fn> }).showComponentPopup).not.toHaveBeenCalled();
  });

  it('crear lista en una carpeta elegida pide el nombre (propone el del código) y no hace nada si se cancela', async () => {
    const coding = fakeCoding();
    const popups = popup('Tiros');
    expect(await saveEventsAsClips(asCoding(coding), popups, { createUnder: 'container|b' }, ['e1'])).toBe(2);
    expect((popups as unknown as { showComponentPopup: ReturnType<typeof vi.fn> }).showComponentPopup.mock.calls[0][1]).toMatchObject({ name: 'Tiro' });
    expect(coding.saveEventsIntoNewContainer).toHaveBeenCalledWith(['e1'], 'container|b', 'Tiros');
    expect(await saveEventsAsClips(asCoding(coding), popup(null), { createUnder: null }, ['e1'])).toBe(0);
    expect(coding.saveEventsIntoNewContainer).toHaveBeenCalledTimes(1);
    // Sin eventos no se hace nada.
    expect(await saveEventsAsClips(asCoding(coding), popups, { saveInto: null }, [])).toBe(0);
  });
});
