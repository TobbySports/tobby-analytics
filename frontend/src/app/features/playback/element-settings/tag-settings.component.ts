import { MessageComponent } from '../../../shared/ui/message.component';
import { Component, computed, inject, input } from '@angular/core';
import { CodingService } from '../../../core/services/coding/coding.service';
import { BlockingPopupService } from '../../../core/services/blocking-popup.service';
import { CodingTagInsertionMode } from '../../../core/models/database/coding-tag.model';
import { shortcutFromKey } from './code-settings.component';

/**
 * «Ajustes de Etiqueta» de la referencia (coding-tag-layout): nombre, grupo,
 * tipo de inserción, atajo y «siempre activa». Aparece en el inspector cuando
 * hay una etiqueta elegida en el pad de codificación.
 */
@Component({
  selector: 'app-tag-settings',
  imports: [MessageComponent],
  template: `
    @if (tag(); as t) {
      <section class="tag-settings" aria-label="Ajustes de etiqueta">
        <h3>Ajustes de Etiqueta</h3>
        <label>Nombre
          <input type="text" [value]="t.name" (change)="rename($any($event.target).value)" (keydown.enter)="$any($event.target).blur()">
        </label>
        <label>Color
          <input type="color" [value]="color()" (change)="_coding.updateTagOptions(tagId(), { color: { color: $any($event.target).value } })">
        </label>
        <label>Grupo
          <select [value]="t.groupId ?? ''" (change)="setGroup($any($event.target).value)">
            <option value="">Sin grupo</option>
            @for (g of _coding.tagGroups(); track g._id) {
              <option [value]="g._id" [selected]="g._id === (t.groupId ?? '')">{{ g.name }}</option>
            }
            <option value="__new__">Nuevo grupo…</option>
          </select>
        </label>
        <label>Inserción
          <select [value]="insertionType()" (change)="_coding.updateTagOptions(tagId(), { insertionType: { selected: $any($event.target).value } })">
            <option [value]="before" [selected]="before === insertionType()">Antes del código</option>
            <option [value]="after" [selected]="after === insertionType()">Después del código</option>
            <option [value]="always" [selected]="always === insertionType()">Siempre activa</option>
          </select>
        </label>
        <label>Atajo
          <input type="text" readonly placeholder="Atajo" [value]="shortcut()" (keydown)="captureShortcut($event)"
                 title="Pulsa las teclas · Retroceso para borrar">
        </label>
        <tb-message [text]="shortcutError()"/>
      </section>
    }
  `,
  styles: `
    .tag-settings { display: grid; gap: .45rem; padding: .3rem 0; }
    h3 { margin: .4rem 0 0; font-size: .95rem; }
    label { display: grid; grid-template-columns: 9rem 1fr; align-items: center; gap: .5rem; }
  `,
})
export class TagSettingsComponent {
  readonly tagId = input.required<string>();
  protected readonly _coding = inject(CodingService);
  private readonly _popups = inject(BlockingPopupService);

  protected readonly before = CodingTagInsertionMode.BeforeCode;
  protected readonly after = CodingTagInsertionMode.AfterCode;
  protected readonly always = CodingTagInsertionMode.Always;

  protected readonly tag = computed(() => this._coding.tags().find(t => t._id === this.tagId()) ?? null);

  protected readonly color = computed(() => {
    const tag = this.tag();
    return tag ? String((tag.options as Record<string, any>)?.['color']?.color ?? '#fbde57') : '#fbde57';
  });

  protected readonly insertionType = computed(() => {
    const tag = this.tag();
    return tag ? String((tag.options as Record<string, any>)?.['insertionType']?.selected ?? CodingTagInsertionMode.BeforeCode) : CodingTagInsertionMode.BeforeCode;
  });

  protected readonly shortcut = computed(() => {
    const tag = this.tag();
    return tag ? String((tag.options as Record<string, any>)?.['shortcut']?.text ?? '') : '';
  });

  protected readonly shortcutError = computed(() => {
    const text = this.shortcut();
    if (!text) return '';
    const other = this._coding.tags().find(t => t._id !== this.tagId() && String((t.options as Record<string, any>)?.['shortcut']?.text ?? '') === text);
    return other ? `Atajo ya en uso por «${other.name}»` : '';
  });

  protected rename(name: string): void {
    this._coding.renameTag(this.tagId(), name);
  }

  protected async setGroup(value: string): Promise<void> {
    if (value === '__new__') {
      const name = await this._popups.askText('Nuevo grupo de etiquetas', 'Nuevo grupo', { action: 'Crear' });
      if (!name) return;
      const groupId = this._coding.addTagGroup(name);
      this._coding.setTagGroup(this.tagId(), groupId);
    } else {
      this._coding.setTagGroup(this.tagId(), value);
    }
  }

  protected captureShortcut(event: KeyboardEvent): void {
    event.preventDefault();
    event.stopPropagation();
    const tag = this.tag();
    if (!tag) return;
    const text = event.key === 'Backspace' || event.key === 'Delete' ? '' : shortcutFromKey(event);
    if (text === null) return;
    const opts = (tag.options as Record<string, any>) ?? {};
    this._coding.updateTagOptions(tag._id, { shortcut: { ...opts['shortcut'], text } });
  }
}
