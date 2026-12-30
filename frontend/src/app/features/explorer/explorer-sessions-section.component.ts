import { IconComponent } from '../../shared/ui/icon.component';
import { Component, inject } from '@angular/core';
import { ContextMenuService } from '../../core/services/context-menu.service';
import { ExplorerService } from './core/explorer.service';
import { ExplorerFlowsService } from './explorer-flows.service';
import { relativeDay } from './explorer-format';

/** Lista de sesiones (como la referencia): nueva, restaurar, y con clic derecho guardar, renombrar o eliminar. */
@Component({
  selector: 'app-explorer-sessions-section',
  imports: [IconComponent],
  template: `
    <h3 class="caps">Sesiones</h3>
    <button type="button" class="new-session" title="Inicia una nueva sesión con una selección y consulta vacías." (click)="flows.newSession()"><tb-icon name="add"/>Sesión nueva</button>
    <div class="sessions" role="list" aria-label="Sesiones">
      @for (session of explorer.sessions(); track session.id) {
        @let current = session.id === explorer.currentSessionId();
        <button type="button" class="session" role="listitem" [class.current]="current" title="Restaurar sesión"
            (click)="flows.loadSession(session.id)" (contextmenu)="openMenu($event, session.id)">
          <strong>{{ session.name }}</strong>
          <small>
            @if (current) { Sesión actual @if (explorer.isDirty()) { · <em>Cambios sin guardar</em> } }
            @else { Última apertura: {{ day(session.lastOpened) }} }
          </small>
        </button>
      } @empty {
        <p class="empty">No hay sesiones guardadas</p>
      }
    </div>
  `,
})
export class ExplorerSessionsSectionComponent {
  protected readonly explorer = inject(ExplorerService);
  protected readonly flows = inject(ExplorerFlowsService);
  private readonly _menu = inject(ContextMenuService);
  protected readonly day = relativeDay;

  protected openMenu(event: MouseEvent, sessionId: string): void {
    event.preventDefault();
    const current = sessionId === this.explorer.currentSessionId();
    this._menu.open(event.clientX, event.clientY, { id: 'explorer-session', label: 'Sesión', children: [
      { id: 'save', label: 'Guardar', disabled: !current || !this.explorer.isDirty() },
      { id: 'rename', label: 'Renombrar' },
      { id: 'delete', label: 'Eliminar', color: '#b42318' },
    ] }, (id) => {
      if (id === 'save') this.explorer.saveSession();
      else if (id === 'rename') void this.flows.renameSession(sessionId);
      else if (id === 'delete') this.flows.removeSession(sessionId);
    });
  }
}
