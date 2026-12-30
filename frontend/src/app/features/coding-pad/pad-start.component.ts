import { ChangeDetectionStrategy, Component, inject, input, output } from '@angular/core';
import { CodingPadService } from '../../core/services/coding/coding-pad.service';
import { IconComponent } from '../../shared/ui/icon.component';

/** Panel sin botones: con qué empezar. */
@Component({
  selector: 'app-pad-start',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [IconComponent],
  template: `
    <div class="intro">
      <b>Prepara tus botones</b>
      <span>{{ disabled() ? 'Abre una secuencia o un clip para empezar a codificar.' : 'Empieza con una plantilla y cámbiala después.' }}</span>
    </div>
    @for (item of pad.templates; track item.name) {
      <button type="button" class="card" [disabled]="disabled()" (click)="template.emit($index)">
        <b>{{ item.name }}</b><span>{{ item.codes.slice(0, 4).join(', ') }}…</span>
      </button>
    }
    @for (item of pad.savedTemplates(); track item.name) {
      <button type="button" class="card" [disabled]="disabled()" (click)="saved.emit($index)">
        <b>{{ item.name }}</b><span>Tu plantilla · {{ item.items.length }} elemento{{ item.items.length === 1 ? '' : 's' }}</span>
      </button>
    }
    <span class="or">o</span>
    <button type="button" class="main" [disabled]="disabled()" (click)="create.emit()"><tb-icon name="add" />Crear mi primer botón</button>
    @if (pad.canPaste()) { <button type="button" class="box" [disabled]="disabled()" (click)="pasteCopied.emit()">Pegar los botones copiados</button> }
    <button type="button" class="box" [disabled]="disabled()" (click)="importEvents.emit()">Importar XML o CSV</button>
  `,
})
export class PadStartComponent {
  protected readonly pad = inject(CodingPadService);
  readonly disabled = input(false);
  readonly template = output<number>();
  readonly saved = output<number>();
  readonly create = output<void>();
  readonly pasteCopied = output<void>();
  readonly importEvents = output<void>();
}
