import { MessageComponent } from '../../../shared/ui/message.component';
import { Component, computed, inject, input } from '@angular/core';
import { CodingService } from '../../../core/services/coding/coding.service';
import type { CodingCodeDocument } from '../../../core/services/database/coding-databases';
import { formatSequenceTime } from '../../../core/utils/time.utils';

/** Tipo de guardado de un código, como la referencia: con tiempo antes/después o de inicio a fin. */
export type CodeSavingType = 'instant' | 'recording';

/** Valor de una opción de código (las opciones se guardan como `{ checked }`, `{ value }`, `{ color }`, `{ text }`). */
function option(code: CodingCodeDocument, key: string): any {
  return ((code.options ?? {}) as Record<string, any>)[key] ?? {};
}

/** Tipo de guardado según las opciones (la referencia lo deduce de `hasPostTime`). */
export function codeSavingType(code: CodingCodeDocument): CodeSavingType {
  return option(code, 'hasPostTime').checked === false ? 'recording' : 'instant';
}

/** Texto de un atajo a partir de la tecla pulsada (como el panel de codificación); `null` si no sirve. */
export function shortcutFromKey(event: Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey'>): string | null {
  if (['Control', 'Shift', 'Alt', 'Meta', 'Escape'].includes(event.key)) return null;
  const aliases: Record<string, string> = { ' ': 'Space', ArrowLeft: 'Left', ArrowRight: 'Right', ArrowUp: 'Up', ArrowDown: 'Down' };
  const key = aliases[event.key] ?? (event.key.length === 1 ? event.key.toUpperCase() : event.key);
  if (!/^(?:[A-Z0-9]|F(?:[1-9]|1[0-2])|Space|Left|Right|Up|Down|Enter|Tab)$/.test(key)) return null;
  return [event.ctrlKey || event.metaKey ? 'CmdOrCtrl' : '', event.altKey ? 'Alt' : '', event.shiftKey ? 'Shift' : '', key].filter(Boolean).join('+');
}

/**
 * «Ajustes de Código» y «Guardado de Código» de la referencia, en Configuración de Elementos
 * cuando se elige un código en la secuencia: información, título, colores, atajo, tipo de
 * guardado y tiempo antes/después.
 */
@Component({
  selector: 'app-code-settings',
  imports: [MessageComponent],
  template: `
    @if (code(); as c) {
      <section class="code-settings" aria-label="Ajustes de código">
        <h3>Ajustes de Código</h3>
        <p class="info">Información de Código <span>{{ eventCount() }} Eventos | {{ totalLabel() }}</span></p>
        <label>Título
          <input type="text" [value]="c.name" (change)="rename($any($event.target).value)" (keydown.enter)="$any($event.target).blur()">
        </label>
        <label>Color
          <input type="color" [value]="color('color')" (change)="setColor('color', $any($event.target).value)">
        </label>
        <label>Color de Eventos
          <input type="color" [value]="color('eventColor')" (change)="setColor('eventColor', $any($event.target).value)">
        </label>
        <label>Atajo de Código
          <input type="text" readonly placeholder="Atajo" [value]="shortcut()" (keydown)="captureShortcut($event)"
                 title="Pulsa las teclas · Retroceso para borrar">
        </label>
        <tb-message [text]="shortcutError()"/>

        <h3>Guardado de Código</h3>
        <label>Tipo
          <select [value]="savingType()" (change)="setSavingType($any($event.target).value)">
            <option value="instant">Guardado Instantáneo</option>
            <option value="recording">Grabación</option>
          </select>
        </label>
        <label>Tiempo antes
          <input type="range" min="0" max="60" step="1" [value]="preSeconds()" (change)="setSeconds('preTime', +$any($event.target).value)">
          <span class="value">{{ preSeconds() }} s</span>
        </label>
        <label [class.disabled]="savingType() === 'recording'">Tiempo después
          <input type="range" min="0" max="60" step="1" [value]="postSeconds()" [disabled]="savingType() === 'recording'"
                 (change)="setSeconds('postTime', +$any($event.target).value)">
          <span class="value">{{ postSeconds() }} s</span>
        </label>

        <h3>Celular</h3>
        <label class="check">
          <input type="checkbox" [checked]="streamable()" (change)="setStreamable($any($event.target).checked)">
          Compartir código con el celular
        </label>
        <p class="hint">Durante una captura con la sala local abierta, el celular ve este código y sus eventos, y puede codificar con él.</p>

        @if (_coding.tagGroups().length) {
          <h3>Etiquetas de secuencia</h3>
          <p class="hint">Grupos de etiquetas disponibles al grabar con este código.</p>
          @for (group of _coding.tagGroups(); track group._id) {
            <label class="check">
              <input type="checkbox" [checked]="hasTagGroup(group._id)" (change)="toggleTagGroup(group._id, $any($event.target).checked)">
              {{ group.name }}
            </label>
          }
        }
      </section>
    }
  `,
  styles: `
    .code-settings { display: grid; gap: .45rem; padding: .3rem 0; }
    h3 { margin: .4rem 0 0; font-size: .95rem; }
    label { display: grid; grid-template-columns: 9rem 1fr auto; align-items: center; gap: .5rem; }
    label.disabled { opacity: .55; }
    .info { margin: 0; display: flex; justify-content: space-between; gap: .5rem; }
    .info span, .value { opacity: .8; }
    label.check { display: flex; gap: .5rem; }
    .hint { margin: 0; font-size: .85rem; opacity: .75; }
  `,
})
export class CodeSettingsComponent {
  readonly codeId = input.required<string>();
  protected readonly _coding = inject(CodingService);

  protected readonly code = computed(() => this._coding.codes().find((item) => item._id === this.codeId()) ?? null);
  private readonly _events = computed(() => this._coding.events().filter((event) => event.codeId === this.codeId()));
  protected readonly eventCount = computed(() => this._events().length);
  protected readonly totalLabel = computed(() => formatSequenceTime(this._events().reduce((sum, event) => sum + (event.endTime - event.startTime), 0), 0));
  protected readonly savingType = computed(() => { const code = this.code(); return code ? codeSavingType(code) : 'instant'; });
  protected readonly preSeconds = computed(() => { const code = this.code(); return code ? Math.round((Number(option(code, 'preTime').value) || 0) / 1000) : 0; });
  protected readonly postSeconds = computed(() => { const code = this.code(); return code ? Math.round((Number(option(code, 'postTime').value) || 0) / 1000) : 0; });
  /** «Compartir código con Nexus Mobile» de la referencia. */
  protected readonly streamable = computed(() => { const code = this.code(); return code ? option(code, 'isStreamable').checked === true : false; });
  protected readonly shortcut = computed(() => { const code = this.code(); return code ? String(option(code, 'shortcut').text ?? '') : ''; });
  /** Otro código de la secuencia ya usa ese atajo (como «Atajo ya en uso» de la referencia). */
  protected readonly shortcutError = computed(() => {
    const text = this.shortcut();
    if (!text) return '';
    const other = this._coding.codes().find((item) => item._id !== this.codeId() && String(option(item, 'shortcut').text ?? '') === text);
    return other ? `Atajo ya en uso por «${other.name}»` : '';
  });

  protected color(key: 'color' | 'eventColor'): string {
    const code = this.code();
    return code ? String(option(code, key).color ?? '#2e4580') : '#2e4580';
  }

  protected rename(name: string): void {
    this._coding.renameCode(this.codeId(), name);
  }

  protected setColor(key: 'color' | 'eventColor', color: string): void {
    const code = this.code();
    if (code) this._coding.updateCodeOptions(code._id, { [key]: { ...option(code, key), color } });
  }

  protected captureShortcut(event: KeyboardEvent): void {
    event.preventDefault();
    event.stopPropagation();
    const code = this.code();
    if (!code) return;
    const text = event.key === 'Backspace' || event.key === 'Delete' ? '' : shortcutFromKey(event);
    if (text === null) return;
    this._coding.updateCodeOptions(code._id, { shortcut: { ...option(code, 'shortcut'), text } });
  }

  protected setStreamable(checked: boolean): void {
    const code = this.code();
    if (code) this._coding.updateCodeOptions(code._id, { isStreamable: { ...option(code, 'isStreamable'), checked } });
  }

  protected setSavingType(type: CodeSavingType): void {
    const code = this.code();
    if (code) this._coding.updateCodeOptions(code._id, { hasPostTime: { ...option(code, 'hasPostTime'), checked: type === 'instant' } });
  }

  protected hasTagGroup(groupId: string): boolean {
    const code = this.code();
    return !!code && (code.tagGroupIds ?? []).includes(groupId);
  }

  protected toggleTagGroup(groupId: string, include: boolean): void {
    const code = this.code();
    if (!code) return;
    const current = code.tagGroupIds ?? [];
    const next = include ? [...new Set([...current, groupId])] : current.filter(id => id !== groupId);
    this._coding.setCodeTagGroups(code._id, next);
  }

  protected setSeconds(key: 'preTime' | 'postTime', seconds: number): void {
    const code = this.code();
    if (!code || !Number.isFinite(seconds)) return;
    const flag = key === 'preTime' ? 'hasPreTime' : 'hasPostTime';
    const patch: Record<string, unknown> = { [key]: { ...option(code, key), value: Math.max(0, Math.min(60, seconds)) * 1000 } };
    // El tiempo antes siempre cuenta en la referencia; el después depende del tipo de guardado.
    if (key === 'preTime') patch[flag] = { ...option(code, flag), checked: true };
    this._coding.updateCodeOptions(code._id, patch);
  }
}
