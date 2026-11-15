import type { RenamePopupData } from '../../core/components/blocking-popup/blocking-popup.component';
import { ComponentPopupType } from '../../core/models/blocking-popup/blocking-popup.model';
import type { BlockingPopupService } from '../../core/services/blocking-popup.service';
import type { CodingService } from '../../core/services/coding/coding.service';
import { ContainerActionType } from '../../core/services/coding/models/container-action.model';
import type { StatusBarService } from '../../core/services/status-bar.service';
import { ContextMenuSeparator, type ContextMenuElement } from '../../core/services/context-menu.service';

/** Atajos de «guardar como clip» de la secuencia de codificación (los de Metrica). */
export const SaveAsClipShortcutLabels = { current: 'Mayús+C', last: 'Alt+Mayús+C', new: 'Ctrl+Mayús+C' } as const;

/** Las tres opciones del menú de eventos: carpeta actual, última carpeta y lista nueva. */
export function saveAsClipMenuItems(coding: CodingService, count: number): ContextMenuElement[] {
  const many = count > 1;
  return [
    { id: 'save-clip-focused-container', label: many ? `Guardar ${count} clips en la carpeta actual` : 'Guardar como clip en la carpeta actual', shortcutLabel: SaveAsClipShortcutLabels.current },
    { id: 'save-clip-last-container', label: many ? `Guardar ${count} clips en la última carpeta` : 'Guardar como clip en la última carpeta', shortcutLabel: SaveAsClipShortcutLabels.last, disabled: !coding.getLastUsedContainerId() },
    { id: 'create-playlist-focused-container', label: 'Crear lista en la carpeta actual…', shortcutLabel: SaveAsClipShortcutLabels.new },
    { id: ContextMenuSeparator, label: '' },
  ];
}

/** Id de menú → destino; `null` si no es una de las opciones de clip. */
export function containerActionOfMenuId(id: string): ContainerActionType | null {
  switch (id) {
    case 'save-clip-focused-container': return ContainerActionType.Current;
    case 'save-clip-last-container': return ContainerActionType.Last;
    case 'create-playlist-focused-container': return ContainerActionType.New;
    default: return null;
  }
}

/**
 * Guarda esos eventos como clips en el organizador. Para la lista nueva pide
 * el nombre (propone el del código si todos son del mismo). Devuelve cuántos creó.
 */
export async function saveEventsAsClips(coding: CodingService, popups: BlockingPopupService, action: ContainerActionType, ids: readonly string[] = coding.selectedEventIds()): Promise<number> {
  if (!ids.length) return 0;
  if (action !== ContainerActionType.New) return coding.saveSelectedItemsIntoOrganizer(action, ids);
  const data: RenamePopupData = { title: 'Crear lista', name: coding.suggestedContainerName(ids) };
  const result = await popups.showComponentPopup<string>(ComponentPopupType.Rename, data);
  if (result.actionType !== 'ok' || !result.returnData?.trim()) return 0;
  return coding.saveSelectedItemsIntoOrganizer(action, ids, result.returnData);
}

/** Mensaje pasajero en la barra de estado. */
export function flashStatus(statusBar: StatusBarService, text: string, ms = 4000): void {
  statusBar.setMessage('coding-clips', text);
  setTimeout(() => statusBar.unsetMessage('coding-clips'), ms);
}
