import { IconComponent } from '../../shared/ui/icon.component';
import { Component, input, output } from '@angular/core';
import type { WorkspaceInfo } from '../../core/utils/workspace.utils';
import { relativeDay } from '../explorer/explorer-format';

/** Pantalla propia de Tobby para entrar a un proyecto sin pasar por el Explorador. */
@Component({
  selector: 'app-startup',
  imports: [IconComponent],
  template: `
    <section class="startup" aria-labelledby="startup-title">
      <div class="intro">
        <svg class="mark" viewBox="0 0 74 98" aria-hidden="true"><use href="#tobby-mark" /></svg>
        <p class="eyebrow">Tobby Analytics</p>
        <h2 id="startup-title">Empieza tu próximo análisis</h2>
        <p class="lead">Crea un espacio de trabajo o continúa exactamente donde lo dejaste.</p>
        <div class="primary-actions">
          <button type="button" class="primary" tbButton="primary" [disabled]="busy()" (click)="createWorkspace.emit()"><tb-icon name="add" />Crear proyecto</button>
          <button type="button" tbButton="quiet" [disabled]="busy()" (click)="openWorkspace.emit()"><tb-icon name="project" />Abrir proyecto…</button>
        </div>
      </div>

      <section class="recent-section" aria-labelledby="recent-title">
        <div class="recent-heading">
          <div>
            <p class="eyebrow">Tu trabajo</p>
            <h3 id="recent-title">Proyectos recientes</h3>
          </div>
          @if (recents().length) { <span>{{ recents().length }} guardado{{ recents().length === 1 ? '' : 's' }}</span> }
        </div>
        <div class="recent-list" role="list">
          @for (workspace of recents(); track workspace.id) {
            <article class="recent" role="listitem">
              <button type="button" class="recent-open" [disabled]="busy()" [title]="workspace.path" (click)="openRecent.emit(workspace.path)">
                <span class="folder" aria-hidden="true"><tb-icon name="project" /></span>
                <span class="recent-copy">
                  <strong>{{ workspace.name }}</strong>
                  <small>{{ location(workspace) }}</small>
                </span>
                <span class="when">{{ day(workspace.lastOpened) }}</span>
              </button>
              <button type="button" class="forget" [disabled]="busy()" [attr.aria-label]="'Quitar ' + workspace.name + ' de recientes'" title="Quitar de recientes" (click)="forgetRecent.emit(workspace.id)">×</button>
            </article>
          } @empty {
            <div class="empty">
              <span aria-hidden="true">◫</span>
              <strong>Aún no hay proyectos recientes</strong>
              <p>Los proyectos que abras aparecerán aquí para continuar con un clic.</p>
            </div>
          }
        </div>
      </section>
    </section>
  `,
  styles: `
    :host { display: block; }
    .startup { min-height: min(42rem, calc(100vh - 9rem)); display: grid; grid-template-columns: minmax(18rem, .8fr) minmax(24rem, 1.2fr); overflow: hidden; margin-top: 1rem; border: 1px solid var(--edge, #c8d8d4); border-radius: 1rem; background: var(--surface, #f6faf9); box-shadow: 0 1rem 3rem #164c4412; }
    .intro { display: flex; flex-direction: column; justify-content: center; padding: clamp(2rem, 6vw, 5rem); color: #ecfffa; background: radial-gradient(circle at 15% 15%, #20a48e 0, #087968 34%, #073e38 100%); }
    .mark { width: 3.4rem; height: 4.5rem; margin-bottom: 1.6rem; fill: var(--mint, #d5fff4); }
    .eyebrow { margin: 0 0 .45rem; color: inherit; font-size: .76rem; font-weight: 750; letter-spacing: .14em; text-transform: uppercase; opacity: .75; }
    h2 { max-width: 28rem; margin: 0; font-size: clamp(2rem, 4vw, 3.5rem); line-height: 1.02; letter-spacing: -.045em; }
    .lead { max-width: 30rem; margin: 1.25rem 0 2rem; color: #d3eee8; font-size: 1.05rem; line-height: 1.55; }
    .primary-actions { display: flex; flex-wrap: wrap; gap: .6rem; }
    .primary-actions button { min-width: 9.5rem; margin: 0; border-color: #b8e9df; background: transparent; color: #fff; }
    .primary-actions .primary { border-color: var(--mint, #fff); background: var(--mint, #fff); color: var(--on-mint, #075e51); font-weight: 700; }
    .recent-section { min-width: 0; padding: clamp(1.5rem, 4vw, 3.5rem); }
    .recent-heading { display: flex; align-items: end; justify-content: space-between; gap: 1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--edge, #d6e2df); }
    .recent-heading .eyebrow { color: var(--mint, #0b7767); }
    h3 { margin: 0; color: var(--ink, #173c36); font-size: 1.45rem; }
    .recent-heading > span { color: var(--muted, #637a75); font-size: .85rem; }
    .recent-list { display: grid; gap: .5rem; max-height: 31rem; padding-top: .75rem; overflow: auto; }
    .recent { display: grid; grid-template-columns: 1fr auto; border: 1px solid transparent; border-radius: .65rem; background: var(--raised, #fff); transition: border-color .15s, transform .15s, box-shadow .15s; }
    .recent:hover { border-color: var(--mint, #98c9bf); transform: translateY(-1px); box-shadow: 0 .35rem 1rem #164c4414; }
    .recent-open { display: grid; grid-template-columns: auto minmax(0, 1fr) auto; align-items: center; gap: .8rem; min-width: 0; margin: 0; padding: .8rem .9rem; border: 0; background: transparent; text-align: left; }
    .folder { display: grid; place-items: center; width: 2.15rem; height: 2.15rem; border-radius: .55rem; background: var(--selected, #ddf2ed); color: var(--mint, #087968); }
    .recent-copy { display: flex; min-width: 0; flex-direction: column; gap: .15rem; }
    .recent-copy strong, .recent-copy small { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .recent-copy strong { color: var(--ink, #173c36); }
    .recent-copy small, .when { color: var(--muted, #6b7e7a); font-size: .78rem; }
    .forget { align-self: center; margin: 0 .55rem 0 0; padding: .25rem .45rem; border-color: transparent; background: transparent; color: var(--muted, #71847f); font-size: 1.25rem; }
    .forget:hover { color: var(--danger, #b42318); background: var(--hover, #fff0ee); }
    .empty { display: grid; min-height: 16rem; place-items: center; align-content: center; padding: 2rem; color: var(--muted, #637a75); text-align: center; }
    .empty > span { font-size: 2.4rem; color: #6fb4a7; }
    .empty strong { margin-top: .6rem; color: var(--ink, #294c45); }
    .empty p { max-width: 25rem; margin: .4rem 0; }
    @media (max-width: 760px) {
      .startup { grid-template-columns: 1fr; }
      .intro { padding: 2rem; }
      .recent-section { padding: 1.5rem; }
      .when { display: none; }
    }
  `,
})
export class StartupComponent {
  readonly recents = input.required<readonly WorkspaceInfo[]>();
  readonly busy = input(false);
  readonly createWorkspace = output<void>();
  readonly openWorkspace = output<void>();
  readonly openRecent = output<string>();
  readonly forgetRecent = output<string>();
  protected readonly day = relativeDay;

  protected location(workspace: WorkspaceInfo): string {
    return workspace.folderPath || workspace.path;
  }
}
