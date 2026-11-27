import { Injectable } from '@angular/core';
import { isTauri } from '@tauri-apps/api/core';
import { CheckMenuItem, Menu, Submenu } from '@tauri-apps/api/menu';
import { LayoutPosition } from '../../models/showcase.model';

/** Acciones de Tobby; el menú no conoce ni modifica el proyecto directamente. */
export interface MenuBarActions {
  newWorkspace(): void;
  newWorkspaceInNewTab(): void;
  openWorkspace(): void;
  openWorkspaceInNewTab(): void;
  closeWorkspace(): void;
  closeTab(): void;
  addVideo(): void;
  addCodingSequence(): void;
  importCodingEvents(): void;
  backupPreferences(): void;
  restorePreferences(): void;
  undo(): void;
  redo(): void;
  /** Operación de edición para el panel que conserva el foco o el puntero. */
  edit(command: 'cut' | 'copy' | 'paste' | 'duplicate' | 'selectAll' | 'delete'): void;
  showNews(): void;
  /** «Explorador › Abrir Explorador» (como el menú Explorer de la referencia). */
  openExplorer(): void;
  openShowcase(): void;
  getShowcaseLayout(): LayoutPosition;
  setShowcaseLayout(value: LayoutPosition): void;
  getShowcaseTouch(): boolean;
  setShowcaseTouch(value: boolean): void;
  getShowcaseAutoAdvance(): boolean;
  setShowcaseAutoAdvance(value: boolean): void;
  getShowcaseAutoPlayPauses(): boolean;
  setShowcaseAutoPlayPauses(value: boolean): void;
  getShowcasePlayerTracks(): boolean;
  setShowcasePlayerTracks(value: boolean): void;
  getShowcaseAutoClear(): boolean;
  setShowcaseAutoClear(value: boolean): void;
}

/** Menú nativo de la ventana principal. */
@Injectable({ providedIn: 'root' })
export class MenuBarService {
  private _menu: Menu | null = null;

  async setup(actions: MenuBarActions): Promise<void> {
    if (!isTauri() || this._menu) return;
    const positions = [
      [LayoutPosition.Left, 'Izquierda'], [LayoutPosition.Right, 'Derecha'],
      [LayoutPosition.Both, 'Ambos'], [LayoutPosition.Hidden, 'Ninguno'],
    ] as const;
    const positionItems: CheckMenuItem[] = [];
    const syncPositions = async (selected: LayoutPosition) => Promise.all(positionItems.map((item, index) => item.setChecked(positions[index][0] === selected)));
    for (const [value, text] of positions) {
      positionItems.push(await CheckMenuItem.new({
        id: `tobby-showcase-controls-${value}`, text, checked: actions.getShowcaseLayout() === value,
        action: () => { actions.setShowcaseLayout(value); void syncPositions(value); },
      }));
    }
    const toggle = async (id: string, text: string, get: () => boolean, set: (value: boolean) => void) => {
      let item!: CheckMenuItem;
      item = await CheckMenuItem.new({ id, text, checked: get(), action: () => { const value = !get(); set(value); void item.setChecked(value); } });
      return item;
    };
    const controls = await Submenu.new({ text: 'Visualizar Controles', items: positionItems });
    const touch = await toggle('tobby-showcase-touch', 'Modo Táctil', actions.getShowcaseTouch, actions.setShowcaseTouch);
    const advance = await toggle('tobby-showcase-advance', 'Auto-avanzar al Siguiente Elemento', actions.getShowcaseAutoAdvance, actions.setShowcaseAutoAdvance);
    const pauses = await toggle('tobby-showcase-pauses', 'Reanudar Después de Pausas', actions.getShowcaseAutoPlayPauses, actions.setShowcaseAutoPlayPauses);
    const tracks = await toggle('tobby-showcase-tracks', 'Mostrar Tracks de Jugadores', actions.getShowcasePlayerTracks, actions.setShowcasePlayerTracks);
    const clear = await toggle('tobby-showcase-clear', 'Borrar Visualizaciones al Reproducir', actions.getShowcaseAutoClear, actions.setShowcaseAutoClear);
    const menu = await Menu.new({
      items: [
        {
          text: 'Archivo',
          items: [
            { id: 'tobby-new-workspace', text: 'Crear proyecto', accelerator: 'CmdOrCtrl+N', action: actions.newWorkspace },
            { id: 'tobby-new-workspace-tab', text: 'Crear proyecto en pestaña nueva', accelerator: 'CmdOrCtrl+Shift+N', action: actions.newWorkspaceInNewTab },
            { id: 'tobby-open-workspace', text: 'Abrir proyecto', accelerator: 'CmdOrCtrl+O', action: actions.openWorkspace },
            { id: 'tobby-open-workspace-tab', text: 'Abrir proyecto en pestaña nueva', accelerator: 'CmdOrCtrl+Shift+O', action: actions.openWorkspaceInNewTab },
            { item: 'Separator' },
            { id: 'tobby-add-video', text: 'Añadir vídeo', action: actions.addVideo },
            { id: 'tobby-add-coding-sequence', text: 'Nueva secuencia de codificación', action: actions.addCodingSequence },
            { id: 'tobby-import-coding-events', text: 'Importar eventos de codificación…', action: actions.importCodingEvents },
            { item: 'Separator' },
            { id: 'tobby-backup-preferences', text: 'Exportar preferencias…', action: actions.backupPreferences },
            { id: 'tobby-restore-preferences', text: 'Importar preferencias…', action: actions.restorePreferences },
            { item: 'Separator' },
            { id: 'tobby-close-workspace', text: 'Cerrar proyecto activo', action: actions.closeWorkspace },
            { id: 'tobby-close-tab', text: 'Cerrar pestaña', accelerator: 'CmdOrCtrl+W', action: actions.closeTab },
            { item: 'Separator' },
            { item: 'CloseWindow', text: 'Cerrar ventana' },
          ],
        },
        {
          text: 'Edición',
          items: [
            // Ctrl+Z/Ctrl+Shift+Z ya pertenecen al detector de atajos de Tobby.
            { id: 'tobby-undo', text: 'Deshacer', action: actions.undo },
            { id: 'tobby-redo', text: 'Rehacer', action: actions.redo },
            { item: 'Separator' },
            { id: 'tobby-cut', text: 'Cortar', accelerator: 'CmdOrCtrl+X', action: () => actions.edit('cut') },
            { id: 'tobby-copy', text: 'Copiar', accelerator: 'CmdOrCtrl+C', action: () => actions.edit('copy') },
            { id: 'tobby-paste', text: 'Pegar', accelerator: 'CmdOrCtrl+V', action: () => actions.edit('paste') },
            { id: 'tobby-duplicate', text: 'Duplicar', accelerator: 'CmdOrCtrl+D', action: () => actions.edit('duplicate') },
            { id: 'tobby-delete', text: 'Eliminar', action: () => actions.edit('delete') },
            { item: 'Separator' },
            { id: 'tobby-select-all', text: 'Seleccionar todo', accelerator: 'CmdOrCtrl+A', action: () => actions.edit('selectAll') },
          ],
        },
        { text: 'Explorador', items: [{ id: 'tobby-explorer', text: 'Abrir Explorador', accelerator: 'CmdOrCtrl+Alt+E', action: actions.openExplorer }] },
        { text: 'Showcase', items: [
          { id: 'tobby-showcase-open', text: 'Abrir Panel de Showcase', accelerator: 'CmdOrCtrl+P', action: actions.openShowcase },
          { item: 'Separator' }, controls, touch, advance, pauses, tracks, clear,
        ] },
        { text: 'Ayuda', items: [{ id: 'tobby-news', text: 'Novedades', action: actions.showNews }] },
      ],
    });
    try {
      await menu.setAsWindowMenu();
      this._menu = menu;
    } catch (error) {
      await menu.close();
      throw error;
    }
  }

  async tearDown(): Promise<void> {
    const menu = this._menu;
    this._menu = null;
    await menu?.close();
  }
}
