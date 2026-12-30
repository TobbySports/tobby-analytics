import { IconComponent } from '../../shared/ui/icon.component';
import { Component, effect, ElementRef, inject, viewChild, ViewEncapsulation } from '@angular/core';
import { ExplorerService, ExplorerView } from './core/explorer.service';
import { ExplorerDialogsService } from './explorer-dialogs.service';
import { ExplorerFlowsService } from './explorer-flows.service';
import { ExplorerSearchComponent } from './explorer-search.component';
import { ExplorerWorkspacesComponent } from './explorer-workspaces.component';

/**
 * El Explorador de Tobby, a pantalla completa sobre la app (como Nexus
 * Explorer de la referencia): barra con minimizar y cerrar, sus dos pantallas
 * y las ventanitas de sesiones.
 */
@Component({
  selector: 'app-explorer',
  imports: [ExplorerWorkspacesComponent, ExplorerSearchComponent, IconComponent],
  template: `
    @if (explorer.isOpen() && !explorer.minimized()) {
      <div class="explorer studio-shell" role="dialog" aria-label="Explorador">
        <div class="titlebar">
          <span class="badge"><tb-icon name="search"/></span>
          <span class="title">Explorador</span>
          <span class="grow"></span>
          <button type="button" class="icon" aria-label="Minimizar el Explorador" title="Minimizar" (click)="explorer.minimized.set(true)"><tb-icon name="minus"/></button>
          <button type="button" class="icon" aria-label="Cerrar el Explorador" title="Cerrar" (click)="flows.requestClose()"><tb-icon name="close"/></button>
        </div>
        <div class="content">
          @if (explorer.view() === view.WorkspaceSelection) {
            <app-explorer-workspaces (cancelled)="flows.requestClose()" />
          } @else {
            <app-explorer-search />
          }
        </div>

        @if (dialogs.current(); as dialog) {
          <div class="modal-backdrop">
            <!-- Escape hace lo mismo que «Cancelar». -->
            <form #modal class="modal" role="dialog" aria-modal="true" (submit)="$event.preventDefault()" (keydown.escape)="$event.stopPropagation(); cancelDialog(modal)">
              @switch (dialog.kind) {
                @case ('create-session') {
                  <h3>Crear una sesión</h3>
                  <label>Nombre de la sesión <input #name type="text" [value]="dialog.name" (input)="0" (keydown.enter)="createSession(name.value, copy.checked)"></label>
                  <label class="check"><input #copy type="checkbox"> Copiar la configuración de la sesión actual</label>
                  <p class="hint">Incluye los proyectos seleccionados, las secuencias de codificación, los criterios de búsqueda, los filtros y las selecciones actuales.</p>
                  <div class="buttons">
                    <button type="button" class="ghost" (click)="dialog.resolve(null); dialogs.done()">Cancelar</button>
                    <button type="button" class="primary" [disabled]="!name.value.trim()" (click)="createSession(name.value, copy.checked)">Crear</button>
                  </div>
                }
                @case ('rename-session') {
                  <h3>Renombrar la sesión</h3>
                  <input #rename type="text" aria-label="Nombre" [value]="dialog.name" (keydown.enter)="dialog.resolve(rename.value.trim() || null); dialogs.done()">
                  <div class="buttons">
                    <button type="button" class="ghost" (click)="dialog.resolve(null); dialogs.done()">Cancelar</button>
                    <button type="button" class="primary" (click)="dialog.resolve(rename.value.trim() || null); dialogs.done()">Renombrar</button>
                  </div>
                }
                @case ('name') {
                  <h3>{{ dialog.title }}</h3>
                  <input #named type="text" aria-label="Nombre" [value]="dialog.name" (keydown.enter)="dialog.resolve(named.value.trim() || null); dialogs.done()">
                  <div class="buttons">
                    <button type="button" class="ghost" (click)="dialog.resolve(null); dialogs.done()">Cancelar</button>
                    <button type="button" class="primary" (click)="dialog.resolve(named.value.trim() || null); dialogs.done()">Aceptar</button>
                  </div>
                }
                @case ('save-session') {
                  <h3>Cambios de sesión sin guardar</h3>
                  <p>Tienes cambios sin guardar en la sesión actual. ¿Quieres guardarlos antes de continuar?</p>
                  <div class="buttons">
                    <button type="button" class="ghost" (click)="dialog.resolve('cancel'); dialogs.done()">Cancelar</button>
                    <button type="button" class="ghost" (click)="dialog.resolve('discard'); dialogs.done()">Descartar</button>
                    <button type="button" class="primary" (click)="dialog.resolve('save'); dialogs.done()">Guardar</button>
                  </div>
                }
                @case ('confirm-close') {
                  <h3>¿Cerrar el Explorador?</h3>
                  <p>¿Estás seguro de que quieres cerrar el Explorador? Se perderá cualquier selección no guardada.</p>
                  <label class="check"><input #again type="checkbox"> No volver a mostrar</label>
                  <div class="buttons">
                    <button type="button" class="ghost" (click)="dialog.resolve({ close: false, dontShowAgain: false }); dialogs.done()">Cancelar</button>
                    <button type="button" class="primary" (click)="dialog.resolve({ close: true, dontShowAgain: again.checked }); dialogs.done()">Cerrar</button>
                  </div>
                }
              }
            </form>
          </div>
        }
      </div>
    }
  `,
  styleUrl: './explorer.css',
  encapsulation: ViewEncapsulation.None,
})
export class ExplorerComponent {
  protected readonly explorer = inject(ExplorerService);
  protected readonly dialogs = inject(ExplorerDialogsService);
  protected readonly flows = inject(ExplorerFlowsService);
  protected readonly view = ExplorerView;
  private readonly modal = viewChild<ElementRef<HTMLFormElement>>('modal');

  constructor() {
    // Al abrirse una ventana, el teclado va a su campo o a su botón principal.
    effect(() => {
      const modal = this.modal()?.nativeElement;
      if (this.dialogs.current() && modal) setTimeout(() => modal.querySelector<HTMLElement>('input[type=text], .primary')?.focus());
    });
  }

  /** Sin nombre no se crea, ni con el botón ni con Intro. */
  protected createSession(name: string, copySettings: boolean): void {
    const dialog = this.dialogs.current();
    if (dialog?.kind !== 'create-session' || !name.trim()) return;
    dialog.resolve({ name: name.trim(), copySettings });
    this.dialogs.done();
  }

  protected cancelDialog(modal: HTMLFormElement): void {
    modal.querySelector<HTMLButtonElement>('.buttons .ghost')?.click();
  }
}
