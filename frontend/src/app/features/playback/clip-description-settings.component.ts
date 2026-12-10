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
  imports: [SettingsControlComponent],
  template: `
    <div class="dialog" role="dialog" aria-modal="false" aria-labelledby="clip-description-title" (keydown.escape)="closed.emit()">
      <header>
        <h2 id="clip-description-title">Ajustes de Descripción de Clip</h2>
        <button type="button" class="close" aria-label="Cerrar" (click)="closed.emit()">✕</button>
      </header>
      @if (settings(); as s) {
        <div class="groups">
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
        <p>Abre un proyecto para cambiar estos ajustes.</p>
      }
      <footer><button type="button" class="primary" (click)="closed.emit()">Aceptar</button></footer>
    </div>
  `,
  styles: `
    :host { position: absolute; z-index: 30; top: .5rem; right: .5rem; width: min(26rem, calc(100% - 1rem)); max-height: calc(100% - 1rem); display: flex; }
    .dialog { display: flex; flex-direction: column; width: 100%; background: #fff; border: 1px solid #acc7c0; border-radius: .4rem; box-shadow: 0 6px 24px #0004; overflow: hidden; }
    .dialog > header { display: flex; align-items: center; justify-content: space-between; padding: .4rem .6rem; background: #e3efec; }
    h2 { margin: 0; font-size: 1rem; }
    .close { border: none; background: none; }
    .groups { overflow: auto; padding: .4rem; display: flex; flex-direction: column; gap: .4rem; }
    .group { border: 1px solid #cbd8d4; border-radius: .35rem; padding: .2rem .5rem .4rem; }
    .group > header { display: flex; align-items: center; gap: .35rem; font-weight: 600; padding: .15rem 0; }
    footer { display: flex; justify-content: flex-end; padding: .4rem .6rem; border-top: 1px solid #cbd8d4; }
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
