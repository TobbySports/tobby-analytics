import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import { IconComponent } from '../../../shared/ui/icon.component';
import type { IconName } from '../../../shared/ui/icons';
import { timelineShortcutLabel, type TimelineLaneToolId, type TimelineLaneTools } from './timeline.component';

/** Botones de la columna de códigos, como los de Metrica: pad, filtro, códigos vacíos y elemento nuevo. */
@Component({
  selector: 'tb-lane-tools',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [IconComponent],
  template: `
    <span role="group" aria-label="Modo del pad">
      <button type="button" class="record" [class.on]="tools().recording" [attr.aria-pressed]="tools().recording" aria-label="Grabar"
        title="Grabar: los botones y atajos del pad crean eventos" (click)="run.emit({ id: 'record', event: $event })"><tb-icon name="record"/></button>
      <button type="button" [class.on]="!tools().recording" [attr.aria-pressed]="!tools().recording" aria-label="Editar"
        title="Editar: mover y configurar los botones del pad" (click)="run.emit({ id: 'edit', event: $event })"><tb-icon name="edit"/></button>
    </span>
    @for (button of buttons(); track button.id) {
      <button type="button" [class.on]="button.on" [attr.aria-pressed]="button.on" [attr.aria-label]="button.label" [title]="button.label"
        (click)="run.emit({ id: button.id, event: $event })"><tb-icon [name]="button.icon"/></button>
    }
  `,
  styles: `
    :host { display:flex; flex:1; align-items:center; gap:3px }
    span { display:flex; margin-right:auto; border-radius:5px; background:var(--raised) }
    button { display:grid; place-items:center; width:25px; height:22px; margin:0; padding:0; border:0; border-radius:5px; background:none; color:var(--muted); cursor:pointer; --icon:14px }
    button:hover { background:var(--hover) }
    button:focus-visible { outline:2px solid var(--focus); outline-offset:-2px }
    .on { background:var(--selected); color:var(--mint) }
    .record.on { background:#5a2024; color:#ff9a9a }
  `,
})
export class TimelineLaneToolsComponent {
  readonly tools = input.required<TimelineLaneTools>();
  readonly run = output<{ id: TimelineLaneToolId; event: MouseEvent }>();

  protected readonly buttons = computed<{ id: TimelineLaneToolId; icon: IconName; label: string; on: boolean | null }[]>(() => {
    const { pad, filter, hideEmpty } = this.tools();
    return [
      { id: 'pad', icon: 'coding', label: `${pad ? 'Ocultar' : 'Mostrar'} el pad de códigos y etiquetas (T)`, on: pad },
      { id: 'filter', icon: 'filter', label: 'Filtrar códigos y etiquetas (I)', on: filter },
      { id: 'empty', icon: hideEmpty ? 'hidden' : 'eye', label: `${hideEmpty ? 'Mostrar' : 'Ocultar'} los códigos sin eventos (${timelineShortcutLabel('toggleEmptyCodes')})`, on: hideEmpty },
      { id: 'add', icon: 'add', label: 'Agregar código, evento, vídeo o importar', on: null },
    ];
  });
}
