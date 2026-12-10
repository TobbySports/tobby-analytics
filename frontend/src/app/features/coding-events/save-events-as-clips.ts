import type { RenamePopupData } from '../../core/components/blocking-popup/blocking-popup.component';
import { ComponentPopupType } from '../../core/models/blocking-popup/blocking-popup.model';
import type { BlockingPopupService } from '../../core/services/blocking-popup.service';
import type { CodingService } from '../../core/services/coding/coding.service';
import { ContainerActionType } from '../../core/services/coding/models/container-action.model';
import type { StatusBarService } from '../../core/services/status-bar.service';
import { ContextMenuSeparator, type ContextMenuElement } from '../../core/services/context-menu.service';

/** Atajos de «guardar como clip» de la secuencia de codificación (los de Metrica). */
export const SaveAsClipShortcutLabels = { current: 'Mayús+C', last: 'Alt+Mayús+C', new: 'Ctrl+Mayús+C' } as const;

/** Destino de «guardar como clip»: una de las acciones fijas, o una carpeta elegida del árbol (`null`: la raíz). */
export type ClipMenuTarget = ContainerActionType | { saveInto: string | null } | { createUnder: string | null };

const SaveIntoPrefix = 'save-into:';
const CreateUnderPrefix = 'create-under:';
const RootKey = 'root';

/**
 * Submenú con el árbol de carpetas del proyecto, como el de la referencia:
 * primero la raíz; una carpeta sin subcarpetas se elige directo; una con
 * subcarpetas se despliega y su primera opción es «Usar esta carpeta».
 */
function containerTreeMenu(id: string, label: string, prefix: string, containers: readonly { _id: string; name: string; parentId: string | null; order: number }[]): ContextMenuElement {
  const ids = new Set(containers.map((container) => container._id));
  const childrenOf = new Map<string | null, typeof containers[number][]>();
  for (const container of containers) {
    const parent = container.parentId && ids.has(container.parentId) ? container.parentId : null;
    const list = childrenOf.get(parent);
    if (list) list.push(container); else childrenOf.set(parent, [container]);
  }
  for (const list of childrenOf.values()) list.sort((x, y) => x.order - y.order || x.name.localeCompare(y.name, 'es', { numeric: true, sensitivity: 'base' }));
  const nodes = (parentId: string | null, depth: number): ContextMenuElement[] => (childrenOf.get(parentId) ?? []).map((container) => {
    const children = depth < 32 ? nodes(container._id, depth + 1) : [];
    if (!children.length) return { id: prefix + container._id, label: container.name };
    // La rama no es un destino: solo despliega.
    return { id: `${id}-branch:${container._id}`, label: container.name, children: [{ id: prefix + container._id, label: 'Usar esta carpeta' }, ...children] };
  });
  return { id, label, children: [{ id: prefix + RootKey, label: 'Raíz del proyecto' }, ...nodes(null, 0)] };
}

/** Opciones del menú de eventos: carpeta actual, carpeta a elegir, última carpeta, y lista nueva en la actual o en una a elegir. */
export function saveAsClipMenuItems(coding: CodingService, count: number): ContextMenuElement[] {
  const many = count > 1;
  const containers = coding.containersForMenu();
  return [
    { id: 'save-clip-focused-container', label: many ? `Guardar ${count} clips en la carpeta actual` : 'Guardar clip en la carpeta actual', shortcutLabel: SaveAsClipShortcutLabels.current },
    containerTreeMenu('save-into-root', many ? `Guardar ${count} clips en carpeta` : 'Guardar clip en carpeta', SaveIntoPrefix, containers),
    { id: 'save-clip-last-container', label: many ? `Guardar ${count} clips en la última carpeta usada` : 'Guardar clip en la última carpeta usada', shortcutLabel: SaveAsClipShortcutLabels.last, disabled: !coding.getLastUsedContainerId() },
    { id: 'create-playlist-focused-container', label: 'Crear lista de reproducción en la carpeta actual…', shortcutLabel: SaveAsClipShortcutLabels.new },
    containerTreeMenu('create-under-root', 'Crear lista de reproducción en carpeta', CreateUnderPrefix, containers),
    { id: ContextMenuSeparator, label: '' },
  ];
}

/** Id de menú → destino; `null` si no es una de las opciones de clip. */
export function containerActionOfMenuId(id: string): ClipMenuTarget | null {
  const containerOf = (prefix: string) => { const key = id.slice(prefix.length); return key === RootKey ? null : key; };
  if (id.startsWith(SaveIntoPrefix)) return { saveInto: containerOf(SaveIntoPrefix) };
  if (id.startsWith(CreateUnderPrefix)) return { createUnder: containerOf(CreateUnderPrefix) };
  switch (id) {
    case 'save-clip-focused-container': return ContainerActionType.Current;
    case 'save-clip-last-container': return ContainerActionType.Last;
    case 'create-playlist-focused-container': return ContainerActionType.New;
    default: return null;
  }
}

/**
 * Guarda esos eventos como clips en el organizador. Para una lista nueva pide
 * el nombre (propone el del código si todos son del mismo). Devuelve cuántos creó.
 */
export async function saveEventsAsClips(coding: CodingService, popups: BlockingPopupService, target: ClipMenuTarget, ids: readonly string[] = coding.selectedEventIds()): Promise<number> {
  if (!ids.length) return 0;
  if (typeof target === 'object' && 'saveInto' in target) return coding.exportEventTimelines(ids, target.saveInto);
  if (target !== ContainerActionType.New && typeof target !== 'object') return coding.saveSelectedItemsIntoOrganizer(target, ids);
  const data: RenamePopupData = { title: 'Crear lista de reproducción', name: coding.suggestedContainerName(ids) };
  const result = await popups.showComponentPopup<string>(ComponentPopupType.Rename, data);
  if (result.actionType !== 'ok' || !result.returnData?.trim()) return 0;
  if (typeof target === 'object') return coding.saveEventsIntoNewContainer(ids, target.createUnder, result.returnData);
  return coding.saveSelectedItemsIntoOrganizer(target, ids, result.returnData);
}

/** Mensaje pasajero en la barra de estado. */
export function flashStatus(statusBar: StatusBarService, text: string, ms = 4000): void {
  statusBar.setMessage('coding-clips', text);
  setTimeout(() => statusBar.unsetMessage('coding-clips'), ms);
}
