import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { IconComponent } from '../../../shared/ui/icon.component';
import type { TimelineWorkspaceTab } from './timeline.component';

/** Cabecera de la línea de tiempo: imán, dividir, vistas, avisos de lo que está en marcha y zoom. */
@Component({
  selector: 'tb-timeline-toolbar',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [IconComponent],
  template: `
    @if (views().length) {
      <div class="tools">
        <button type="button" class="tool" aria-label="Imán" [class.on]="magnet()" [attr.aria-pressed]="magnet()"
          [title]="magnet() ? 'Imán activado: al arrastrar, los bordes se pegan a la aguja y a las otras barras' : 'Imán desactivado: clic para que los bordes se peguen a la aguja y a las otras barras'"
          (click)="magnetToggle.emit()"><tb-icon name="magnet"/></button>
        <button type="button" class="tool" aria-label="Dividir en la aguja" [disabled]="!canSplit()"
          [title]="canSplit() ? 'Dividir lo elegido en la aguja' : 'Dividir: elige un dibujo o un evento y pon la aguja encima'"
          (click)="split.emit()"><tb-icon name="split"/></button>
      </div>
      <div class="views" role="tablist" aria-label="Vista de la línea de tiempo">
        @for (view of views(); track view.id) {
          <button type="button" role="tab" [attr.aria-selected]="active() === view.id" [title]="view.hint ?? view.label"
            (keydown)="onTabKey($event)" (click)="open.emit(view.id)">{{ view.label }}</button>
        }
      </div>
      @if (drawings()) {
        <div class="jump" role="group" aria-label="Ir de un dibujo a otro">
          <button type="button" class="tool" aria-label="Dibujo anterior" [disabled]="!before()" [title]="before() ? 'Dibujo anterior: ' + before() : 'No hay dibujos antes de la aguja'" (click)="jump.emit(-1)"><tb-icon name="prev"/></button>
          <span>{{ drawings() }}<b> {{ drawings() === 1 ? 'dibujo' : 'dibujos' }}</b></span>
          <button type="button" class="tool" aria-label="Dibujo siguiente" [disabled]="!after()" [title]="after() ? 'Dibujo siguiente: ' + after() : 'No hay dibujos después de la aguja'" (click)="jump.emit(1)"><tb-icon name="next"/></button>
        </div>
      }
    } @else { <strong>{{ label() }}</strong> }
    <div class="chips">
      @for (chip of chips(); track chip.id) {
        <button type="button" [class.error]="chip.error" [title]="chip.hint ?? chip.label" (click)="chipMenu.emit({ id: chip.id, event: $event })">
          <span class="chip-name">{{ chip.label }}</span> {{ chip.badge }}</button>
      }
    </div>
    <button type="button" class="tool" aria-label="Alejar" title="Alejar (−)" (click)="zoomOut.emit()"><tb-icon name="minus"/></button>
    <input type="range" min="0" max="100" step="any" aria-label="Zoom de la línea de tiempo" title="Zoom"
      [value]="zoom()" [style.--done.%]="zoom()" (input)="zoomTo.emit(+$any($event.target).value)" (dblclick)="zoomReset.emit()">
    <button type="button" class="tool" aria-label="Acercar" title="Acercar (+)" (click)="zoomIn.emit()"><tb-icon name="add"/></button>
    <button type="button" class="tool" aria-label="Más opciones de la línea de tiempo" title="Más opciones" aria-haspopup="menu" (click)="menu.emit($event)"><tb-icon name="dots"/></button>
  `,
  styles: `
    :host { display:flex; align-items:center; gap:2px; flex:none; min-width:0; height:calc(var(--control,30px) + 3px); padding-right:6px; box-sizing:border-box; border-bottom:1px solid var(--edge,#343a44) }
    button { margin:0; border:0; background:none; color:inherit; font:inherit; cursor:pointer }
    strong { padding:0 10px; font-size:var(--label,12px); font-weight:600 }
    .tools, .views, .chips { display:flex; align-items:center; gap:2px }
    .tools { align-self:stretch; padding:0 6px; border-left:1px solid var(--edge,#343a44) }
    .tool { display:grid; place-items:center; flex:none; width:28px; height:26px; padding:0; border-radius:var(--radius,6px); --icon:16px }
    .tool:hover:enabled, .views button:hover { background:var(--hover,#303640) }
    .tool.on { color:var(--mint,#63edb0) }
    .tool:disabled { opacity:.4; cursor:default }
    .views { padding:2px; border-radius:var(--radius,6px); background:var(--raised,#23272f) }
    .views button { padding:2px 10px; border-radius:4px; color:var(--muted,#adb6c5); font-size:var(--caption,11px); line-height:18px }
    .views button[aria-selected=true] { background:var(--hover,#303640); color:var(--ink,#fff); font-weight:600 }
    .jump { display:flex; align-items:center; flex:none; margin-left:8px; color:var(--muted,#adb6c5); font-size:var(--caption,11px); font-variant-numeric:tabular-nums }
    .jump b { font-weight:400 }
    .chips { flex:1; min-width:0; gap:6px; padding:0 10px; overflow:hidden }
    .chips button { min-width:0; overflow:hidden; padding:2px 9px; border-radius:20px; background:var(--selected,#21463e); color:var(--mint,#63edb0); font-size:var(--caption,11px); white-space:nowrap; text-overflow:ellipsis; font-variant-numeric:tabular-nums }
    .chips .error { background:#47262a; color:var(--danger,#ff8989) }
    .chip-name { color:var(--ink,#fff) }
    input { width:clamp(70px, 10vw, 132px); min-width:40px; height:18px; margin:0 4px; background:none; appearance:none; cursor:pointer }
    input::-webkit-slider-runnable-track { height:4px; border-radius:4px; background:linear-gradient(to right, var(--mint,#63edb0) var(--done), #4a515e 0) }
    input::-webkit-slider-thumb { appearance:none; width:12px; height:12px; margin-top:-4px; border-radius:50%; background:var(--mint,#63edb0) }
    :is(button, input):focus-visible { outline:2px solid var(--focus,#89f8ca); outline-offset:-1px }
    @container timeline (max-width: 700px) { .chip-name, .jump b { display:none } }
  `,
})
export class TimelineToolbarComponent {
  /** Vistas que se pueden elegir; sin ellas (la grabación en vivo), solo el nombre y el zoom. */
  readonly views = input<readonly { id: string; label: string; hint?: string }[]>([]);
  readonly active = input('');
  readonly label = input('');
  readonly magnet = input(false);
  readonly canSplit = input(false);
  /** Lo que está en marcha o falló: grabación, exportaciones, calibración y jugadores. */
  readonly chips = input<readonly TimelineWorkspaceTab[]>([]);
  /** Acercamiento, de 0 (todo el vídeo) a 100. */
  readonly zoom = input(0);
  /** Cuántos dibujos hay y cuáles quedan antes y después de la aguja. */
  readonly drawings = input(0);
  readonly before = input('');
  readonly after = input('');
  readonly jump = output<1 | -1>();
  readonly open = output<string>();
  readonly magnetToggle = output<void>();
  readonly split = output<void>();
  readonly chipMenu = output<{ id: string; event: MouseEvent }>();
  readonly zoomIn = output<void>();
  readonly zoomOut = output<void>();
  readonly zoomTo = output<number>();
  readonly zoomReset = output<void>();
  readonly menu = output<MouseEvent>();

  protected onTabKey(event: KeyboardEvent): void {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    const tabs = [...((event.currentTarget as HTMLElement).closest('[role="tablist"]')?.querySelectorAll<HTMLElement>('[role="tab"]') ?? [])];
    const current = tabs.indexOf(event.currentTarget as HTMLElement);
    if (current < 0) return;
    event.preventDefault();
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1 : (current + (event.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length;
    tabs[next].focus();
    tabs[next].click();
  }
}
