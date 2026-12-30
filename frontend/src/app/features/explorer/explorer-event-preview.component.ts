import { IconComponent } from '../../shared/ui/icon.component';
import { Component, computed, inject, ViewEncapsulation } from '@angular/core';
import { PlaybackPanelComponent } from '../playback/playback-panel.component';
import { buildRowFromEvent } from './core/explorer-results';
import { ExplorerService } from './core/explorer.service';
import { ExplorerPreviewService } from './explorer-preview.service';
import { formatShortClock } from './explorer-format';

/**
 * «Vista previa del evento» (como la referencia): panel a la derecha con el
 * vídeo del evento y sus dibujos, anterior/siguiente por los resultados, y la
 * ficha del evento (casilla de selección, código, secuencia, proyecto, marca
 * de tiempo, duración, etiquetas y notas).
 */
@Component({
  selector: 'app-explorer-event-preview',
  imports: [PlaybackPanelComponent, IconComponent],
  template: `
    @if (preview.activeEventId() && row(); as r) {
      <aside class="preview-panel" aria-label="Vista previa del evento">
        <button type="button" class="collapse-tab" aria-label="Contraer" title="Contraer" (click)="preview.close()">›</button>
        <header class="preview-head">
          <h3>Vista previa del evento</h3>
          <span class="grow"></span>
          <button type="button" class="icon" aria-label="Evento anterior" title="Evento anterior" [disabled]="!preview.canPrevious()" (click)="preview.previous()">⏮</button>
          <button type="button" class="icon" aria-label="Evento siguiente" title="Evento siguiente" [disabled]="!preview.canNext()" (click)="preview.next()">⏭</button>
          <button type="button" class="icon" aria-label="Cerrar la vista previa" title="Cerrar" (click)="preview.close()"><tb-icon name="close"/></button>
        </header>
        <div class="preview-player">
          @if (preview.playbackId(); as id) { <app-playback-panel [playbackId]="id" [preview]="true" /> }
        </div>
        <div class="preview-info">
          <label class="preview-title">
            <input type="checkbox" [checked]="selected()" [title]="'Añade o quita este evento de la selección'" (change)="explorer.results.toggleSelection(r._id)">
            <span class="code-dot" [style.background]="r.codeColor"></span>
            <strong>{{ r.codeName }}</strong>
          </label>
          <div><span class="caps">Secuencia de codificación</span><p>{{ r.codingSequenceName }}</p></div>
          <div><span class="caps">Proyecto</span><p>{{ r.workspaceName }}</p></div>
          <div><span class="caps">Marca de tiempo</span><p class="mono">{{ clock(r.eventTime) }}</p></div>
          <div><span class="caps">Duración</span><p class="mono">{{ clock(r.duration) }}</p></div>
          @if (r.tags.length) {
            <div class="wide"><span class="caps">Etiquetas</span><p>@for (tag of r.tags; track $index) { <span class="tag">{{ tag }}</span> }</p></div>
          }
          @if (r.notes) {
            <div class="wide"><span class="caps">Notas</span><p class="notes">{{ r.notes }}</p></div>
          }
        </div>
      </aside>
    }
  `,
  styleUrl: './explorer-preview.css',
  encapsulation: ViewEncapsulation.None,
})
export class ExplorerEventPreviewComponent {
  protected readonly explorer = inject(ExplorerService);
  protected readonly preview = inject(ExplorerPreviewService);
  protected readonly clock = formatShortClock;
  protected readonly row = computed(() => {
    const event = this.preview.event();
    const data = this.explorer.data();
    return event && data ? buildRowFromEvent(event, data, this.explorer.workspaceNames()) : null;
  });
  protected readonly selected = computed(() => this.explorer.results.selection().has(this.preview.activeEventId() ?? ''));
}
