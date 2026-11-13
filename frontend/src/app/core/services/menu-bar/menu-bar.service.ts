import { Injectable } from '@angular/core';
import { isTauri } from '@tauri-apps/api/core';
import { Menu } from '@tauri-apps/api/menu';

/** Acciones de Tobby; el menú no conoce ni modifica el proyecto directamente. */
export interface MenuBarActions {
  newWorkspace(): void;
  openWorkspace(): void;
  addVideo(): void;
  undo(): void;
  redo(): void;
  showNews(): void;
}

/** Menú nativo de la ventana principal. */
@Injectable({ providedIn: 'root' })
export class MenuBarService {
  private _menu: Menu | null = null;

  async setup(actions: MenuBarActions): Promise<void> {
    if (!isTauri() || this._menu) return;
    const menu = await Menu.new({
      items: [
        {
          text: 'Archivo',
          items: [
            { id: 'tobby-new-workspace', text: 'Crear proyecto', accelerator: 'CmdOrCtrl+N', action: actions.newWorkspace },
            { id: 'tobby-open-workspace', text: 'Abrir proyecto', accelerator: 'CmdOrCtrl+O', action: actions.openWorkspace },
            { id: 'tobby-add-video', text: 'Añadir vídeo', action: actions.addVideo },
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
          ],
        },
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
