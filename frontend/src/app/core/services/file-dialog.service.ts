import { Injectable, inject } from '@angular/core';
import { open, save } from '@tauri-apps/plugin-dialog';
import { LanguageService } from './language.service';

export interface FileDialogFilter {
  /** Clave de traduccion o texto. */
  name: string;
  extensions: readonly string[];
}

/**
 * Dialogos del sistema para abrir/guardar archivos y carpetas (Metrica:
 * `window.os.invoke.showOpenDialog`...). Los titulos se traducen.
 */
@Injectable({ providedIn: 'root' })
export class FileDialogService {
  private readonly _languageService = inject(LanguageService);

  /** Un archivo (o carpeta con `directory`); `null` si se cancela. */
  async showOpenDialog(title: string, filters: FileDialogFilter[] = [], directory = false): Promise<string | null> {
    const result = await open({ title: this._t(title), multiple: false, directory, filters: this._filters(filters) });
    return typeof result === 'string' ? result : null;
  }

  /** Varios archivos; `[]` si se cancela. */
  async showOpenDialogMultiple(title: string, filters: FileDialogFilter[] = []): Promise<string[]> {
    const result = await open({ title: this._t(title), multiple: true, filters: this._filters(filters) });
    return Array.isArray(result) ? result : result ? [result] : [];
  }

  /** Ruta para guardar; `null` si se cancela. */
  async showSaveDialog(title: string, filters: FileDialogFilter[] = [], defaultPath?: string): Promise<string | null> {
    return (await save({ title: this._t(title), filters: this._filters(filters), defaultPath: defaultPath ? this._t(defaultPath) : undefined })) ?? null;
  }

  private _t(key: string): string {
    return this._languageService.translate(key);
  }

  private _filters(filters: FileDialogFilter[]): { name: string; extensions: string[] }[] {
    return filters.map((v) => ({ name: this._t(v.name), extensions: [...v.extensions] }));
  }
}
