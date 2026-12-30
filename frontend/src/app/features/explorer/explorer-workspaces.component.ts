import { IconComponent } from '../../shared/ui/icon.component';
import { Component, computed, inject, output, signal, ViewEncapsulation } from '@angular/core';
import { ExplorerImportService } from './explorer-import.service';
import { LocalStorageService } from '../../core/services/local-storage/local-storage.service';
import { ExplorerService, ExplorerView } from './core/explorer.service';
import { ExplorerSessionsSectionComponent } from './explorer-sessions-section.component';
import { formatClock, relativeDay } from './explorer-format';

/**
 * «Seleccionar proyectos», la primera pantalla del Explorador (como la
 * referencia): soltar o elegir proyectos, ver los cargados con sus
 * secuencias de codificación (y elegir cuáles entran), los recientes y las
 * sesiones.
 */
@Component({
  selector: 'app-explorer-workspaces',
  imports: [ExplorerSessionsSectionComponent, IconComponent],
  template: `
    <header class="head">
      <h2>Seleccionar proyectos</h2>
      <p>Elige de qué proyectos y secuencias quieres buscar eventos.</p>
    </header>
    <div class="body">
      <section class="main">
        <div class="drop" [class.over]="dragOver()" (dragover)="onDragOver($event)" (dragleave)="dragOver.set(false)" (drop)="onDrop($event)">
          <span class="glyph"><tb-icon name="folderOpen"/></span>
          <strong>Arrastra aquí archivos o carpetas</strong>
          <span>Arrastra y suelta proyectos, vídeos/XMLs o contenedores de Tobby.</span>
          <span class="details">Compatible: carpetas de proyectos, pares de Vídeo + XML, lotes de XML, contenedores de Tobby y secuencias de codificación existentes.</span>
          <button type="button" class="primary" (click)="choose()">Elegir archivos o carpetas</button>
        </div>

        <div class="loaded-head">
          <h3>Proyectos cargados</h3>
          <span class="muted">{{ countLabel(explorer.loadedWorkspaces().length, 'proyecto', 'proyectos') }} • {{ countLabel(totalSequences(), 'secuencia', 'secuencias') }}</span>
          <button type="button" class="link" (click)="explorer.selectAllTimelines()">Seleccionar todo</button>
          <span class="dot">•</span>
          <button type="button" class="link" (click)="explorer.deselectAllTimelines()">Quitar la selección</button>
        </div>
        <div class="loaded" role="list" aria-label="Proyectos cargados">
          @for (name of explorer.opening(); track name) {
            <div class="workspace opening" role="listitem"><span class="tb-spinner" aria-hidden="true"></span> Abriendo {{ name }}</div>
          }
          @for (ws of explorer.loadedWorkspaces(); track ws.id) {
            @let timelines = explorer.codingTimelines(ws.id);
            @let selected = explorer.selectedIn(ws.id);
            <div class="workspace" role="listitem">
              <div class="workspace-row">
                <button type="button" class="chevron" [attr.aria-expanded]="explorer.isExpanded(ws.id)" [attr.aria-label]="(explorer.isExpanded(ws.id) ? 'Contraer ' : 'Expandir ') + ws.name" (click)="explorer.toggleExpanded(ws.id)">{{ explorer.isExpanded(ws.id) ? '▾' : '▸' }}</button>
                <span class="folder"><tb-icon name="folder"/></span>
                @let isExplorer = ws.id === explorer.explorerWorkspaceId();
                <span class="name" [title]="ws.path">{{ isExplorer ? 'Explorador' : ws.name }}</span>
                <span class="muted">{{ countLabel(timelines.length, 'secuencia', 'secuencias') }} • {{ clock(explorer.totalDuration(timelines)) }} Total</span>
                <button type="button" class="link" (click)="explorer.selectAllWorkspaceTimelines(ws.id)">Seleccionar todo</button>
                <span class="dot">•</span>
                <button type="button" class="link" (click)="explorer.deselectAllWorkspaceTimelines(ws.id)">Quitar la selección</button>
                @if (isExplorer) {
                  <!-- Como la referencia: en el proyecto del Explorador se pueden borrar las secuencias importadas. -->
                  <span class="dot">•</span>
                  <button type="button" class="link danger" [disabled]="!selected.size" (click)="importer.removeSelected(ws.id)">Eliminar seleccionados</button>
                } @else {
                  <button type="button" class="icon" [attr.aria-label]="'Quitar ' + ws.name + ' del Explorador'" title="Quitar del Explorador" (click)="explorer.closeWorkspace(ws.id)"><tb-icon name="close"/></button>
                }
              </div>
              @if (explorer.isExpanded(ws.id)) {
                @for (t of timelines; track t._id) {
                  <label class="sequence">
                    <input type="checkbox" [checked]="selected.has(t._id)" (change)="explorer.toggleTimeline(ws.id, t._id)">
                    <span class="seq-name">{{ t.name }}</span>
                    <span class="muted">{{ clock(explorer.totalDuration([t])) }}</span>
                  </label>
                } @empty {
                  <p class="empty">Sin secuencias de codificación</p>
                }
              }
            </div>
          }
        </div>
      </section>

      <aside class="side">
        <h3 class="caps">Proyectos recientes</h3>
        <div class="recents">
          @for (recent of recents(); track recent.id) {
            @let loaded = isLoaded(recent.path);
            <button type="button" class="recent" [class.is-loaded]="loaded" [disabled]="loaded" title="Cargar proyecto" (click)="explorer.openWorkspace(recent.path)">
              <span class="folder"><tb-icon name="folder"/></span>
              <span><strong>{{ recent.name }}</strong><small>Último uso: {{ day(recent.lastOpened) }}</small></span>
            </button>
          } @empty {
            <p class="empty">No hay proyectos recientes</p>
          }
        </div>
        <app-explorer-sessions-section />
      </aside>
    </div>
    <footer class="foot">
      <button type="button" class="ghost" (click)="cancelled.emit()">Cancelar</button>
      <button type="button" class="primary" [disabled]="!explorer.canSearch()" (click)="explorer.setView(view.Search)">Continuar a los eventos</button>
    </footer>
  `,
  styleUrl: './explorer-workspaces.css',
  encapsulation: ViewEncapsulation.None,
})
export class ExplorerWorkspacesComponent {
  protected readonly explorer = inject(ExplorerService);
  protected readonly importer = inject(ExplorerImportService);
  private readonly _storage = inject(LocalStorageService);
  readonly cancelled = output<void>();
  protected readonly view = ExplorerView;
  protected readonly dragOver = signal(false);
  protected readonly clock = formatClock;
  protected readonly day = relativeDay;

  protected readonly totalSequences = computed(() => this.explorer.loadedWorkspaces().reduce((sum, ws) => sum + this.explorer.codingTimelines(ws.id).length, 0));
  protected readonly recents = computed(() => (this.explorer.loadedWorkspaces(), this._storage.workspaces?.getRecentWorkspaces() ?? []).slice(0, 8));

  protected countLabel(count: number, one: string, many: string): string {
    return `${count} ${count === 1 ? one : many}`;
  }

  protected isLoaded(path: string): boolean {
    return this.explorer.loadedWorkspaces().some((ws) => ws.path === path);
  }

  protected choose(): Promise<void> {
    return this.importer.choose();
  }

  protected onDragOver(event: DragEvent): void {
    event.preventDefault();
    this.dragOver.set(true);
  }

  /** Soltar dentro de la ventana (la ventana de la app avisa las rutas por su cuenta: ver ExplorerComponent). */
  protected onDrop(event: DragEvent): void {
    event.preventDefault();
    this.dragOver.set(false);
  }
}
