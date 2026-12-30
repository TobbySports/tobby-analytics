import { Component, ElementRef, effect, viewChild, input, output, signal } from '@angular/core';
import type { ShowcaseListItem } from '../../../core/services/showcase-window/showcase-window.model';

@Component({
  selector: 'app-showcase-organizer',
  template: `
    <div class="organizer" [class.collapsed]="collapsed()" [class.right]="side() === 'right'">
      @if (!collapsed()) {
        <div class="library">
          <header>Clips <span>{{ items().length }}</span></header>
          <div #list class="list" role="group" aria-label="Clips de la presentación">
          @if (hasParent()) {
            <button type="button" class="item folder" title="Subir a la carpeta anterior" (click)="up.emit()">
              <span class="thumb folder-thumb" aria-hidden="true">
                <svg viewBox="0 0 24 24"><path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/></svg>
              </span>
              <span class="name">Subir</span>
            </button>
          }
          @for (item of items(); track item.id) {
            @if (item.kind === 'folder') {
              <button type="button" class="item folder" [title]="item.name" (click)="enterFolder.emit(item.id)">
                <span class="thumb folder-thumb" aria-hidden="true">
                  <svg viewBox="0 0 24 24"><path d="M3 6.5A1.5 1.5 0 0 1 4.5 5H9l2 2.5h8.5A1.5 1.5 0 0 1 21 9v8.5a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 17.5z"/></svg>
                </span>
                <span class="name">{{ item.name }}</span>
              </button>
            } @else {
              <button type="button" class="item" [class.active]="item.id === activeId()" [attr.aria-current]="item.id === activeId() ? 'true' : null" [class.coding]="item.coding" [title]="item.name" (click)="openTimeline.emit(item.id)">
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
        </div>
      }
      <button type="button" class="toggle" [attr.aria-label]="collapsed() ? 'Mostrar clips' : 'Ocultar clips'" [attr.aria-expanded]="!collapsed()" (click)="collapsed.set(!collapsed())">
        <svg viewBox="0 0 24 24" aria-hidden="true" [class.flip]="(side() === 'right') !== collapsed()"><path d="M15 5 8 12l7 7"/></svg>
      </button>
    </div>
  `,
  styleUrl: './showcase-organizer.component.css',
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
  private readonly list = viewChild<ElementRef<HTMLElement>>('list');
  constructor() {
    effect(onCleanup => {
      const list = this.list()?.nativeElement;
      if (!list) return;
      const active = this.activeId();
      const frame = requestAnimationFrame(() => {
        const selected = list.querySelector<HTMLElement>('.active');
        if (active && selected) selected.scrollIntoView({ block: 'nearest' });
        else list.scrollTop = 0;
      });
      onCleanup(() => cancelAnimationFrame(frame));
    });
  }
  protected readonly collapsed = signal(false);
}
