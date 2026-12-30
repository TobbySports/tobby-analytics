import { IconComponent } from '../../shared/ui/icon.component';
import { Component, computed, inject, output } from '@angular/core';
import type { EditEvent } from '../../core/components/controls';
import { CanvasService } from '../../core/services/canvas.service';
import { getAt, setAt, type SettingsControl } from '../../core/services/rendering/element-settings/element-settings.model';
import { readControl, writeControl } from '../../core/services/rendering/element-settings/element-settings';
import { fontFamilyOptions } from '../../core/services/rendering/text/system-fonts';
import type { ClipDescriptionSettings } from '../../core/services/local-storage/settings-local-storages';
import { SettingsControlComponent } from './element-settings/settings-control.component';

interface Group {
  id: keyof ClipDescriptionSettings | 'transform';
  label: string;
  /** El grupo tiene casilla (su `id` es la opción `{ checked }`). */
  checkbox: boolean;
  controls: SettingsControl[];
}

const fontSize = (id: string): SettingsControl => ({ id, label: 'Tamaño de Fuente', type: 'Slider', values: { unit: 'NoUnit', min: 0.001, max: 1, step: 0.001, decimals: 3 } });
const font = (id: string): SettingsControl => ({ id, label: 'Familia de Fuente', type: 'Dropdown', values: { options: [] } });
const color = (id: string): SettingsControl => ({ id, label: 'Color', type: 'Color', values: { color: '#ffffff' } });

/** Como la referencia (clip-description-settings-layout): transformación, título, notas, etiquetas y fondo. */
const Groups: readonly Group[] = [
  {
    id: 'transform', label: 'Transformación', checkbox: false, controls: [
      { id: 'groupPosition', label: 'Posición', type: 'Positional', values: { x: { unit: 'NoUnit', min: 0, max: 1, step: 0.01, decimals: 2 }, y: { unit: 'NoUnit', min: 0, max: 1, step: 0.01, decimals: 2 } } },
      { id: 'width', label: 'Ancho', type: 'Slider', values: { unit: 'NoUnit', min: 0.001, max: 1, step: 0.001, decimals: 3 } },
    ],
  },
  { id: 'hasTitle', label: 'Título', checkbox: true, controls: [color('titleColor'), font('titleFont'), fontSize('titleSize')] },
  { id: 'hasNotes', label: 'Notas', checkbox: true, controls: [color('notesColor'), font('notesFont'), fontSize('notesSize')] },
  { id: 'hasTags', label: 'Etiquetas', checkbox: true, controls: [color('tagsColor'), font('tagsFont'), fontSize('tagsSize')] },
  { id: 'hasBackground', label: 'Fondo', checkbox: true, controls: [color('backgroundColor')] },
];

/**
 * Ventana «Ajustes de Descripción de Clip», como la referencia: cada cambio se
 * ve en el video mientras se ajusta y se guarda al soltar (con deshacer).
 * Mientras está abierta, el video muestra la descripción para poder verla.
 */
@Component({
  selector: 'app-clip-description-settings',
  imports: [SettingsControlComponent, IconComponent],
  template: `
    <div class="tb-dialog" role="dialog" aria-modal="false" aria-labelledby="clip-description-title" (keydown.escape)="closed.emit()">
      <header>
        <h2 id="clip-description-title">Descripción del clip</h2>
        <button type="button" tbButton="icon" aria-label="Cerrar" title="Cerrar" (click)="closed.emit()"><tb-icon name="close"/></button>
      </header>
      @if (settings(); as s) {
        <div class="content groups">
          @for (group of groups; track group.id) {
            <section class="group" [attr.aria-label]="group.label">
              <header>
                @if (group.checkbox) {
                  <input type="checkbox" [attr.aria-label]="group.label" [checked]="isChecked(group)" (change)="toggle(group, $any($event.target).checked)">
                }
                <span>{{ group.label }}</span>
              </header>
              @for (control of group.controls; track control.id) {
                <app-settings-control [def]="control" [values]="valuesOf(control)" [value]="valueOf(control)" [disabled]="group.checkbox && !isChecked(group)"
                  (edit)="onEdit(control, $event)" />
              }
            </section>
          }
        </div>
      } @else {
        <div class="content"><p>Abre un proyecto para cambiar estos ajustes.</p></div>
      }
      <footer><button type="button" tbButton="primary" (click)="closed.emit()">Listo</button></footer>
    </div>
  `,
  styles: `
    :host { position: absolute; z-index: 30; top: .5rem; right: .5rem; width: min(26rem, calc(100% - 1rem)); max-height: calc(100% - 1rem); display: flex; }
    .tb-dialog { width: 100%; max-width: none; max-height: none; }
    .groups { display: flex; flex-direction: column; gap: 6px; }
    .group { border: 1px solid var(--edge, #cbd8d4); border-radius: var(--radius, .35rem); padding: 4px 8px 8px; }
    .group > header { display: flex; align-items: center; gap: 6px; font-weight: 600; padding: 3px 0; }
  `,
})
export class ClipDescriptionSettingsComponent {
  private readonly _canvas = inject(CanvasService);
  readonly closed = output<void>();
  protected readonly groups = Groups;
  protected readonly settings = computed(() => this._canvas.clipDescriptionSettings());
  private readonly _fonts = computed(() => fontFamilyOptions());

  protected isChecked(group: Group): boolean {
    return !!(this.settings()?.[group.id as keyof ClipDescriptionSettings] as { checked?: boolean } | undefined)?.checked;
  }

  protected valuesOf(control: SettingsControl): unknown {
    return control.type === 'Dropdown' ? { ...control.values, options: this._fonts() } : control.values;
  }

  protected valueOf(control: SettingsControl): unknown {
    return readControl(control, getAt(this.settings(), control.id));
  }

  protected toggle(group: Group, checked: boolean): void {
    const next = this._next(group.id, { checked });
    if (next) this._canvas.updateClipDescription(next);
  }

  protected onEdit(control: SettingsControl, event: EditEvent<unknown>): void {
    if (event.phase === 'start') return;
    if (event.phase === 'cancel') {
      this._canvas.previewClipDescription(null);
      return;
    }
    const next = this._next(control.id, writeControl(control, getAt(this._saved(), control.id), event.value));
    if (!next) return;
    if (event.phase === 'preview') this._canvas.previewClipDescription(next);
    else this._canvas.updateClipDescription(next);
  }

  /** Lo guardado (sin la vista previa): de ahí sale la forma de cada valor. */
  private _saved(): ClipDescriptionSettings | null {
    this._canvas.previewClipDescription(null);
    return this._canvas.clipDescriptionSettings();
  }

  private _next(path: string, value: unknown): ClipDescriptionSettings | null {
    const saved = this._saved();
    if (!saved) return null;
    const next = structuredClone(saved);
    setAt(next as unknown as Record<string, unknown>, path, value);
    return next;
  }
}
