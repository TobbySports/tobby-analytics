import { NgTemplateOutlet } from '@angular/common';
import { Component, Directive, ElementRef, TemplateRef, computed, contentChildren, effect, inject, input, signal, viewChild } from '@angular/core';
import { FlexibleLayoutService } from '../../core/services/flexible-layout.service';
import { StudioComponent } from './studio.component';

/** Un panel: `<ng-template appLayoutPanel="id" panelTitle="Título">…</ng-template>`. */
@Directive({ selector: 'ng-template[appLayoutPanel]' })
export class LayoutPanelDirective {
  readonly id = input.required<string>({ alias: 'appLayoutPanel' });
  readonly panelTitle = input.required<string>();
  readonly template = inject(TemplateRef);
}

/** Dónde se suelta un panel que se arrastra. */
interface DropTarget {
  column: number;
  index: number;
  newColumn: boolean;
}

const PanelMime = 'application/x-tobby-panel';

/**
 * Paneles acoplables propios: columnas con separadores que se arrastran,
 * paneles plegables que se mueven arrastrando su título (o con los botones
 * de flecha, accesibles por teclado) y un botón para volver a la
 * disposición inicial.
 */
@Component({
  selector: 'app-flexible-layout',
  imports: [NgTemplateOutlet, StudioComponent],
  template: `
    @if (layout.studio.enabled()) {
      <app-studio [templates]="templates()" />
    } @else {
    <div class="bar">
      <button (click)="layout.studio.enabled.set(true)">Volver al estudio</button>
      <span class="layout-actions">
        <label>Disposición
          <select #preset (change)="applyPreset(preset.value); preset.value = ''" aria-label="Elegir disposición de paneles">
            <option value="">Personalizada</option>
            @for (item of layout.presets; track $index) {
              <option [value]="$index">{{ $index + 1 }}. {{ item.name }}</option>
            }
          </select>
        </label>
        <button (click)="layout.closeFocused()" [disabled]="!layout.focusedPanelId()">Cerrar seleccionado</button>
        <button (click)="layout.reset()">Restablecer paneles</button>
      </span>
    </div>
    <div #grid class="grid" [style.grid-template-columns]="gridColumns()">
      @for (column of layout.layout().columns; track $index; let c = $index; let last = $last) {
        <div class="column" (dragover)="allowDrop($event, { column: c, index: column.panels.length, newColumn: false })" (drop)="drop($event)">
          @if (dragging()) {
            <div class="new-column" (dragover)="allowDrop($event, { column: c, index: 0, newColumn: true }, true)" (drop)="drop($event)">Nueva columna aquí</div>
          }
          @for (panel of column.panels; track panel.id; let i = $index) {
            <section class="panel" [attr.data-panel-id]="panel.id" [class.collapsed]="panel.collapsed" [class.focused]="layout.focusedPanelId() === panel.id" [class.drop-before]="isDropBefore(c, i)" [attr.aria-label]="layout.title(panel.id)" tabindex="-1" (focusin)="layout.focus(panel.id)" (pointerdown)="layout.focus(panel.id)"
              (dragover)="allowDrop($event, { column: c, index: i, newColumn: false }, true)" (drop)="drop($event)">
              <header draggable="true" (dragstart)="dragStart($event, panel.id)" (dragend)="dragEnd()">
                <button class="toggle" [attr.aria-expanded]="!panel.collapsed" (click)="layout.toggle(panel.id)">{{ panel.collapsed ? '▸' : '▾' }} {{ layout.title(panel.id) }}</button>
                <span class="moves">
                  <button [attr.aria-label]="'Mover ' + layout.title(panel.id) + ' arriba'" (click)="layout.nudge(panel.id, 'up')">↑</button>
                  <button [attr.aria-label]="'Mover ' + layout.title(panel.id) + ' abajo'" (click)="layout.nudge(panel.id, 'down')">↓</button>
                  <button [attr.aria-label]="'Mover ' + layout.title(panel.id) + ' a la izquierda'" (click)="layout.nudge(panel.id, 'left')">←</button>
                  <button [attr.aria-label]="'Mover ' + layout.title(panel.id) + ' a la derecha'" (click)="layout.nudge(panel.id, 'right')">→</button>
                </span>
              </header>
              @if (!panel.collapsed) {
                @if (templates().get(panel.id); as template) {
                  <div class="content"><ng-container [ngTemplateOutlet]="template" /></div>
                }
              }
            </section>
          }
          @if (dragging()) {
            <div class="end-drop" [class.drop-before]="isDropBefore(c, column.panels.length)">Soltar al final</div>
          }
        </div>
        @if (!last) {
          <div class="splitter" role="separator" aria-orientation="vertical" [attr.aria-label]="'Ancho de la columna ' + (c + 1)" tabindex="0"
            (pointerdown)="startResize($event, c)" (keydown.arrowleft)="keyResize(c, -0.02)" (keydown.arrowright)="keyResize(c, 0.02)"></div>
        }
      }
    </div>
    }
  `,
  styles: `
    :host { display: block; }
    .bar { display: flex; justify-content: space-between; align-items: center; gap: .5rem; font-size: .85rem; opacity: .9; flex-wrap: wrap; }
    .layout-actions { display: flex; align-items: center; gap: .35rem; flex-wrap: wrap; }
    .layout-actions label { display: flex; align-items: center; gap: .25rem; }
    .grid { display: grid; gap: 0; align-items: start; }
    .column { display: flex; flex-direction: column; gap: .6rem; min-width: 0; padding: 0 .3rem; }
    .panel { border: 1px solid #cbd4d7; border-radius: .4rem; background: #fff; min-width: 0; }
    .panel.focused { border-color: #2a8c7b; box-shadow: 0 0 0 1px #2a8c7b; }
    .panel.drop-before, .end-drop.drop-before { box-shadow: 0 -3px 0 #2a8c7b; }
    header { display: flex; align-items: center; justify-content: space-between; gap: .3rem; padding: .15rem .3rem; background: #eef4f3; border-bottom: 1px solid #cbd4d7; border-radius: .4rem .4rem 0 0; cursor: grab; }
    .collapsed header { border-bottom: none; border-radius: .4rem; }
    .toggle { background: none; border: none; font-weight: 650; text-align: left; flex: 1; padding: .3rem; }
    .moves button { padding: .1rem .35rem; margin: 0 .05rem; }
    .content { padding: .4rem; overflow: auto; }
    .splitter { align-self: stretch; cursor: col-resize; background: transparent; border-left: 2px dotted #cbd4d7; margin: 0 2px; min-height: 4rem; }
    .splitter:focus-visible, .splitter:hover { border-left-color: #2a8c7b; }
    .new-column, .end-drop { border: 2px dashed #9cc3bb; border-radius: .4rem; padding: .4rem; text-align: center; font-size: .85rem; color: #2a6b60; }
  `,
})
export class FlexibleLayoutComponent {
  protected readonly layout = inject(FlexibleLayoutService);
  private readonly _panels = contentChildren(LayoutPanelDirective);
  private readonly _grid = viewChild<ElementRef<HTMLElement>>('grid');
  protected readonly dragging = signal<string | null>(null);
  private readonly _dropTarget = signal<DropTarget | null>(null);

  protected readonly templates = computed(() => new Map(this._panels().map((p) => [p.id(), p.template])));
  protected readonly gridColumns = computed(() =>
    this.layout
      .layout()
      .columns.map((c) => `minmax(0, ${c.width.toFixed(4)}fr)`)
      .join(' 8px '),
  );

  constructor() {
    effect(() => this.layout.setPanels(this._panels().map((p) => ({ id: p.id(), title: p.panelTitle() }))));
  }

  protected isDropBefore(column: number, index: number): boolean {
    const target = this._dropTarget();
    return !!target && !target.newColumn && target.column === column && target.index === index;
  }

  protected dragStart(event: DragEvent, id: string): void {
    event.dataTransfer?.setData(PanelMime, id);
    event.dataTransfer?.setData('text/plain', id);
    if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move';
    // Se muestra la ayuda de soltar después de empezar (si no, el navegador cancela el arrastre).
    setTimeout(() => this.dragging.set(id));
  }

  protected dragEnd(): void {
    this.dragging.set(null);
    this._dropTarget.set(null);
  }

  protected allowDrop(event: DragEvent, target: DropTarget, stop = false): void {
    if (!this.dragging()) return;
    event.preventDefault();
    if (stop) event.stopPropagation();
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
    this._dropTarget.set(target);
  }

  protected drop(event: DragEvent): void {
    const id = this.dragging();
    const target = this._dropTarget();
    event.preventDefault();
    event.stopPropagation();
    this.dragEnd();
    if (id && target) this.layout.move(id, target.column, target.index, target.newColumn);
  }

  /** Arrastrar el separador cambia el ancho de las dos columnas vecinas. */
  protected startResize(event: PointerEvent, index: number): void {
    const grid = this._grid()?.nativeElement;
    if (!grid) return;
    event.preventDefault();
    const splitter = event.target as HTMLElement;
    splitter.setPointerCapture?.(event.pointerId);
    let lastX = event.clientX;
    const width = grid.getBoundingClientRect().width || 1;
    const move = (e: PointerEvent) => {
      this.layout.resize(index, (e.clientX - lastX) / width);
      lastX = e.clientX;
    };
    const up = () => {
      splitter.removeEventListener('pointermove', move);
      splitter.removeEventListener('pointerup', up);
      splitter.removeEventListener('pointercancel', up);
      this.layout.commitResize();
    };
    splitter.addEventListener('pointermove', move);
    splitter.addEventListener('pointerup', up);
    splitter.addEventListener('pointercancel', up);
  }

  protected keyResize(index: number, delta: number): void {
    this.layout.resize(index, delta);
    this.layout.commitResize();
  }

  protected applyPreset(value: string): void {
    const index = Number(value);
    if (value !== '' && Number.isInteger(index)) this.layout.applyPreset(index);
  }
}
