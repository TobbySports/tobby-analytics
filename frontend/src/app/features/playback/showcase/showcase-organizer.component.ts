import { Component, input, output, signal } from '@angular/core';
import type { ShowcaseListItem } from '../../../core/services/showcase-window/showcase-window.model';

@Component({
  selector: 'app-showcase-organizer',
  template: `
    <div class="organizer" [class.collapsed]="collapsed()" [class.right]="side() === 'right'">
      @if (!collapsed()) {
        <div class="list" role="list" aria-label="Clips de la presentación">
          <!-- Como la referencia: los clips se apilan desde abajo. -->
          <span class="spacer" aria-hidden="true"></span>
          @if (hasParent()) {
            <button type="button" class="item folder" role="listitem" title="Subir a la carpeta anterior" (click)="up.emit()">
              <span class="thumb folder-thumb" aria-hidden="true">
                <svg viewBox="0 0 24 24"><path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/></svg>
              </span>
              <span class="name">Subir</span>
            </button>
          }
          @for (item of items(); track item.id) {
            @if (item.kind === 'folder') {
              <button type="button" class="item folder" role="listitem" [title]="item.name" (click)="enterFolder.emit(item.id)">
                <span class="thumb folder-thumb" aria-hidden="true">
                  <svg viewBox="0 0 24 24"><path d="M3 6.5A1.5 1.5 0 0 1 4.5 5H9l2 2.5h8.5A1.5 1.5 0 0 1 21 9v8.5a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 17.5z"/></svg>
                </span>
                <span class="name">{{ item.name }}</span>
              </button>
            } @else {
              <button type="button" class="item" role="listitem" [class.active]="item.id === activeId()" [class.coding]="item.coding" [title]="item.name" (click)="openTimeline.emit(item.id)">
                @if (item.thumbnail) { <img class="thumb" [src]="item.thumbnail" alt=""> } @else { <span class="thumb" aria-hidden="true"></span> }
                @if (item.coding) {
                  <svg class="kind coding-kind" viewBox="0 0 24 24" aria-hidden="true"><rect x="2" y="5" width="20" height="14" rx="1.5"/><path d="M2 10h20M2 14h20"/></svg>
                } @else {
                  <svg class="kind" viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="7" width="12" height="10" rx="1.5"/><path d="m15 11 6-3v8l-6-3z"/></svg>
                }
                <span class="name">{{ item.name }}</span>
              </button>
            }
          }
        </div>
      }
      <button type="button" class="toggle" [attr.aria-label]="collapsed() ? 'Mostrar clips' : 'Ocultar clips'" [attr.aria-expanded]="!collapsed()" (click)="collapsed.set(!collapsed())">
        <svg viewBox="0 0 24 24" aria-hidden="true" [class.flip]="(side() === 'right') !== collapsed()"><path d="M15 5 8 12l7 7"/></svg>
      </button>
    </div>
  `,
  styles: `
    :host { display: contents; }
    .organizer { position: relative; display: flex; align-items: center; height: 100%; }
    .organizer.right { flex-direction: row-reverse; }
    /* Columna transparente con borde fino, como la del Showcase de la referencia. */
    .list { display: flex; flex-direction: column; gap: .6rem; width: var(--showcase-organizer-width, 9rem); height: 100%; overflow-y: auto; scrollbar-width: none;
      padding: .6rem; box-sizing: border-box; background: rgb(12 18 33 / .35); border: 1px solid rgb(255 255 255 / .35); border-radius: .4rem; }
    .spacer { flex: 1 0 0; }
    .item { position: relative; flex: none; display: block; width: 100%; padding: 0; background: #0c1221; border: 3px solid transparent; border-radius: .25rem; color: #fff; cursor: pointer; overflow: hidden; }
    .item.active { border-color: #22d3ee; }
    .thumb { display: grid; place-items: center; width: 100%; aspect-ratio: 16 / 9; object-fit: cover; background: #1e2d50; }
    .folder-thumb svg { width: 2rem; height: 2rem; fill: none; stroke: #fff; stroke-width: 1.6; stroke-linecap: round; stroke-linejoin: round; }
    .kind { position: absolute; top: .3rem; right: .3rem; width: 1.1rem; height: 1.1rem; fill: #fff; filter: drop-shadow(0 0 2px #000); }
    /* El nombre va sobre la miniatura, abajo. */
    .name { position: absolute; left: 0; right: 0; bottom: 0; padding: .15rem .35rem; font-size: .7rem; text-align: left; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
      background: linear-gradient(to top, rgb(0 0 0 / .75), transparent); }
    .coding .name { background: #9c27b0; }
    .coding-kind { width: 1.4rem; fill: #9c27b0; stroke: #e9b5ff; stroke-width: 1; }
    .toggle { flex: none; display: grid; place-items: center; width: 2.4rem; height: 3.2rem; margin: 0 .5rem; padding: 0; background: rgb(12 18 33 / .25); border: 2px solid #fff; border-radius: .35rem; cursor: pointer; }
    .toggle svg { width: 1.8rem; height: 1.8rem; fill: none; stroke: #fff; stroke-width: 2.6; stroke-linecap: round; stroke-linejoin: round; }
    .toggle svg.flip { transform: scaleX(-1); }
  `,
})
export class ShowcaseOrganizerComponent {
  readonly items = input<readonly ShowcaseListItem[]>([]);
  readonly hasParent = input(false);
  /** Clip abierto en la presentación (se resalta). */
  readonly activeId = input<string | null>(null);
  readonly side = input<'left' | 'right'>('left');
  readonly openTimeline = output<string>();
  readonly enterFolder = output<string>();
  readonly up = output<void>();
  protected readonly collapsed = signal(false);
}
