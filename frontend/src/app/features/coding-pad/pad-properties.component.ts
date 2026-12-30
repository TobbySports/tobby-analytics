import { ChangeDetectionStrategy, Component, computed, inject, input, output } from '@angular/core';
import { DatabaseType } from '../../core/models/database/database-type.model';
import { CodingPadService, type PadAppearance, type PadView } from '../../core/services/coding/coding-pad.service';
import { ContextMenuService } from '../../core/services/context-menu.service';
import { IconComponent } from '../../shared/ui/icon.component';

const Shapes = [
  ['rectangle', 'Rectángulo'], ['circle', 'Círculo'], ['triangle', 'Triángulo'], ['hexagon', 'Hexágono'], ['field', 'Campo (bordes)'],
  ['field-filled', 'Campo (relleno)'], ['half-field', 'Medio campo'], ['goal', 'Portería'], ['shirt', 'Camiseta'],
] as const;

const Insertions = [['before-code', 'Al próximo evento'], ['after-code', 'Al último evento'], ['always', 'A los dos']] as const;

/** `CmdOrCtrl+Shift+K` → `Ctrl+Mayús+K`. */
export function keyLabel(shortcut: string): string {
  const names: Record<string, string> = { CmdOrCtrl: 'Ctrl', Shift: 'Mayús', Space: 'Espacio', Left: '←', Right: '→', Up: '↑', Down: '↓', Enter: 'Intro' };
  return shortcut.split('+').map((part) => names[part] ?? part).join('+');
}

/** Teclas pulsadas → atajo guardado; `''` para borrarlo y `null` si no vale. */
export function shortcutFromKey(event: KeyboardEvent): string | null {
  if (event.key === 'Backspace' || event.key === 'Delete') return '';
  const aliases: Record<string, string> = { ' ': 'Space', ArrowLeft: 'Left', ArrowRight: 'Right', ArrowUp: 'Up', ArrowDown: 'Down' };
  const key = aliases[event.key] ?? (event.key.length === 1 ? event.key.toUpperCase() : event.key);
  if (!/^(?:[A-Z0-9]|F(?:[1-9]|1[0-2])|Space|Left|Right|Up|Down|Enter)$/.test(key)) return null;
  return [event.ctrlKey || event.metaKey ? 'CmdOrCtrl' : '', event.altKey ? 'Alt' : '', event.shiftKey ? 'Shift' : '', key].filter(Boolean).join('+');
}

/** Ajustes del botón elegido: cada cambio se guarda al momento y se puede deshacer. */
@Component({
  selector: 'app-pad-properties',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [IconComponent],
  template: `
    @if (several() > 1) { <p class="hint">Ajustes de «{{ view().item.name || 'sin nombre' }}», el primero de los {{ several() }} elegidos.</p> }
    @let look = appearance();
    <label class="row"><span>Nombre</span><input type="text" [value]="look.name" [disabled]="disabled()" (change)="rename($any($event.target))" (keydown.enter)="$any($event.target).blur()"></label>
    <div class="row"><span>Color</span><span class="color">
      <input type="color" aria-label="Color del botón" [value]="look.color" [disabled]="disabled()" (change)="save({ color: $any($event.target).value })">
      <input type="text" class="hex" aria-label="Color del botón en hexadecimal" spellcheck="false" [value]="look.color.toUpperCase()" [disabled]="disabled()" (change)="hex($any($event.target), 'color')" (keydown.enter)="$any($event.target).blur()">
    </span></div>
    <div class="row"><span>Texto</span><span class="color">
      <input type="color" aria-label="Color del texto" [value]="look.textColor" [disabled]="disabled()" (change)="save({ textColor: $any($event.target).value })">
      <input type="text" class="hex" aria-label="Color del texto en hexadecimal" spellcheck="false" [value]="look.textColor.toUpperCase()" [disabled]="disabled()" (change)="hex($any($event.target), 'textColor')" (keydown.enter)="$any($event.target).blur()">
    </span></div>
    <label class="row"><span>Forma</span><select [disabled]="disabled()" (change)="save({ shape: $any($event.target).value })">
      @for (shape of shapes; track shape[0]) { <option [value]="shape[0]" [selected]="shape[0] === look.shape">{{ shape[1] }}</option> }
    </select></label>
    @if (view().item.type !== staticType) {
      <label class="row"><span>Atajo</span><input type="text" readonly placeholder="Pulsa una tecla" title="Pulsa la tecla o combinación; Retroceso la borra"
        [value]="keyLabel(look.shortcut)" [disabled]="disabled()" (keydown)="shortcut($event)"></label>
      <label class="row"><span>Contador</span><input type="checkbox" [checked]="look.showCounter" [disabled]="disabled()" (change)="save({ showCounter: $any($event.target).checked })"></label>
    }
    @if (view().item.type === tagType) {
      <label class="row"><span>Se añade</span><select [disabled]="disabled()" (change)="setInsertion($any($event.target).value)">
        @for (mode of insertions; track mode[0]) { <option [value]="mode[0]" [selected]="mode[0] === view().item.options?.['insertionType']?.selected">{{ mode[1] }}</option> }
      </select></label>
    }
    @if (look.imagePath) {
      <div class="row"><span>Imagen</span><span class="file"><span [title]="look.imagePath">{{ fileName(look.imagePath) }}</span>
        <button type="button" class="ico" title="Quitar imagen" aria-label="Quitar imagen" [disabled]="disabled()" (click)="save({ imagePath: '' })"><tb-icon name="close" /></button></span></div>
    }
    @if (view().item.type === codeType) {
      <div class="row"><span>Orden</span><span class="step">
        <button type="button" class="ico" title="Antes en la secuencia" aria-label="Antes en la secuencia" [disabled]="disabled() || position() === 0" (click)="move(-1)"><tb-icon name="frameBack" /></button>
        <output>{{ position() + 1 }} de {{ pad.coding.codes().length }}</output>
        <button type="button" class="ico" title="Después en la secuencia" aria-label="Después en la secuencia" [disabled]="disabled() || position() === pad.coding.codes().length - 1" (click)="move(1)"><tb-icon name="frameForward" /></button>
      </span></div>
    }
    @if (links().length || candidates().length) {
      <div class="links">
        <header><span>{{ view().item.type === codeType ? 'Etiquetas automáticas' : 'Vínculos' }}</span>
          @if (candidates().length) { <button type="button" class="link" aria-haspopup="menu" [disabled]="disabled()" (click)="openLinks($event)">+ Vincular</button> }
        </header>
        @for (link of links(); track link.id) {
          <p><span [class.out]="link.kind === 'Quita'">{{ link.kind }}</span> {{ link.name }}
            <button type="button" class="ico" [title]="'Quitar el vínculo con ' + link.name" [attr.aria-label]="'Quitar el vínculo con ' + link.name" [disabled]="disabled()" (click)="unlink(link.id)"><tb-icon name="close" /></button></p>
        }
      </div>
    }
  `,
})
export class PadPropertiesComponent {
  protected readonly pad = inject(CodingPadService);
  private readonly _menu = inject(ContextMenuService);
  readonly view = input.required<PadView>();
  /** Cuántos hay elegidos. */
  readonly several = input(1);
  readonly disabled = input(false);
  /** Por qué no se pudo guardar; vacío al guardar bien. */
  readonly failed = output<string>();

  protected readonly shapes = Shapes;
  protected readonly keyLabel = keyLabel;
  protected readonly codeType = DatabaseType.CodingCode;
  protected readonly insertions = Insertions;
  protected readonly tagType = DatabaseType.CodingTag;
  protected readonly staticType = DatabaseType.CodingStatic;
  protected readonly appearance = computed(() => { this.view(); return this.pad.appearance(this.view().item._id); });
  protected readonly position = computed(() => this.pad.coding.codes().findIndex((code) => code._id === this.view().item._id));
  protected readonly links = computed(() => {
    const id = this.view().item._id;
    return this.pad.links().filter((link) => link.from.item._id === id || link.to.item._id === id).map((link) => {
      const type = link.item.options?.['type']?.selected;
      const other = link.from.item._id === id ? link.to.item : link.from.item;
      return { id: link.item._id, name: other.name || 'sin nombre', kind: type === 'deactivation' ? 'Quita' : type === 'activation' ? 'Añade' : 'Unido a' };
    });
  });
  /** Etiquetas (o códigos, si se eligió una etiqueta) con las que se puede vincular. */
  protected readonly candidates = computed(() => {
    const type = this.view().item.type;
    return type === DatabaseType.CodingCode ? this.pad.coding.tags() : type === DatabaseType.CodingTag ? this.pad.coding.codes() : [];
  });

  protected save(patch: Partial<PadAppearance>): boolean {
    return this._try(() => this.pad.saveAppearance(this.view().item._id, { ...this.appearance(), ...patch }));
  }

  protected rename(input: HTMLInputElement): void {
    // Los separadores y dibujos no tienen nombre: solo se guarda lo escrito.
    if (input.value.trim() === this.appearance().name || !this.save({ name: input.value })) input.value = this.appearance().name;
  }

  protected hex(input: HTMLInputElement, key: 'color' | 'textColor'): void {
    const value = '#' + input.value.trim().replace(/^#/, '').toLowerCase();
    if (/^#[0-9a-f]{6}$/.test(value)) this.save({ [key]: value });
    input.value = this.appearance()[key].toUpperCase();
  }

  protected shortcut(event: KeyboardEvent): void {
    if (event.key === 'Tab') return;
    event.preventDefault();
    event.stopPropagation();
    if (event.key === 'Escape') { (event.target as HTMLElement).blur(); return; }
    const value = shortcutFromKey(event);
    if (value !== null) this.save({ shortcut: value });
  }

  protected setInsertion(mode: string): void {
    this._try(() => this.pad.coding.updateTagOptions(this.view().item._id, { insertionType: { selected: mode } }));
  }

  protected move(offset: -1 | 1): void {
    this._try(() => this.pad.coding.moveCode(this.view().item._id, offset));
  }

  protected unlink(id: string): void {
    this._try(() => this.pad.coding.removePadItem(id));
  }

  protected openLinks(event: MouseEvent): void {
    const own = this.view().item;
    const isCode = own.type === DatabaseType.CodingCode;
    const { left, bottom } = (event.currentTarget as HTMLElement).getBoundingClientRect();
    this._menu.open(left, bottom + 4, { id: 'pad-links', label: '', children: this.candidates().map((item) => ({
      id: `branch:${item._id}`, label: item.name, children: [
        { id: `in:${item._id}`, label: isCode ? 'Añadirla al marcar este código' : 'Añadir esta etiqueta al marcarlo' },
        { id: `out:${item._id}`, label: isCode ? 'Quitarla al marcar este código' : 'Quitar esta etiqueta al marcarlo' },
      ],
    })) }, (id) => {
      const other = id.slice(id.indexOf(':') + 1);
      this._try(() => this.pad.coding.linkTag(isCode ? own._id : other, isCode ? other : own._id, id.startsWith('in:')));
    });
  }

  protected fileName(path: string): string {
    return path.split(/[\\/]/).pop() ?? path;
  }

  private _try(action: () => void): boolean {
    try {
      action();
      this.failed.emit('');
      void this.pad.flush().catch((error) => this.failed.emit(String(error)));
      return true;
    } catch (error) {
      this.failed.emit(error instanceof Error ? error.message : String(error));
      return false;
    }
  }
}
