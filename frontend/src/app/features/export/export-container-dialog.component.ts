import { IconComponent } from '../../shared/ui/icon.component';
import { MessageComponent } from '../../shared/ui/message.component';
import { Component, inject, signal } from '@angular/core';
import { ContainerExtension, ExportContainerService, type ContainerDraftNode } from '../../core/services/export/export-container.service';
import { FileDialogService } from '../../core/services/file-dialog.service';

/** Preparación y cola propias de los paquetes portables de Tobby. */
@Component({
  selector: 'app-export-container-dialog',
  imports: [MessageComponent, IconComponent],
  template: `
    @if (exports.draft(); as draft) {
      <div class="backdrop studio-shell" role="presentation" (keydown.escape)="$event.stopPropagation(); exports.closeDraft()">
        <section #dialog class="tb-dialog" tabindex="-1" role="dialog" aria-modal="true" aria-labelledby="container-title">
          <header><h2 id="container-title">Preparar contenedor</h2><button type="button" tbButton="icon" aria-label="Cerrar" title="Cerrar" (click)="exports.closeDraft()"><tb-icon name="close"/></button></header>
          <div class="content">
          <p>Revisa el contenido, corrige avisos y organiza las secuencias antes de exportar.</p>
          <div class="toolbar"><button type="button" tbButton="outline" (click)="exports.addDraftFolder()"><tb-icon name="add"/>Carpeta</button><span>{{ timelineCount(draft.nodes) }} secuencia(s)</span></div>
          <div class="nodes" role="tree" aria-label="Contenido del contenedor">
            @for (node of draft.nodes; track node.id; let i = $index) {
              <div class="node" [class.folder]="node.kind === 'folder'" [class.bad]="node.validation === 'missing'" role="treeitem">
                <span class="kind" aria-hidden="true"><tb-icon [name]="node.kind === 'folder' ? 'folder' : 'film'"/></span>
                <input tbField class="node-name" [value]="node.name" [attr.aria-label]="'Nombre de ' + node.name" (change)="exports.renameDraftNode(node.id, $any($event.target).value)">
                @if (node.kind === 'timeline') {
                  <span class="state" [attr.data-state]="node.validation" [title]="node.message || ''">{{ state(node) }}</span>
                }
                <label>Dentro de
                  <select tbField [value]="node.parentId ?? ''" (change)="setParent(node.id, $any($event.target).value)">
                    <option value="">Raíz</option>
                    @for (folder of folders(draft.nodes, node.id); track folder.id) { <option [value]="folder.id" [selected]="folder.id === (node.parentId ?? '')">{{ folder.name }}</option> }
                  </select>
                </label>
                <button type="button" tbButton="icon" title="Subir" aria-label="Subir" [disabled]="i === 0" (click)="move(i, -1)"><tb-icon name="up"/></button>
                <button type="button" tbButton="icon" title="Bajar" aria-label="Bajar" [disabled]="i === draft.nodes.length - 1" (click)="move(i, 1)"><tb-icon name="down"/></button>
                <button type="button" tbButton="icon" class="danger" title="Quitar del contenedor" [attr.aria-label]="'Quitar ' + node.name" (click)="remove(node.id)"><tb-icon name="trash"/></button>
              </div>
            }
          </div>
          <div class="destination"><span [title]="outputPath()">{{ outputPath() || 'Elige dónde guardar el contenedor' }}</span><button type="button" tbButton="outline" (click)="choose(draft.name)">Elegir…</button></div>
          <tb-message [text]="error()"/>
          </div>
          <footer><button type="button" tbButton="outline" (click)="exports.closeDraft()">Cancelar</button><button type="button" class="primary" tbButton="primary" [disabled]="!canExport(draft.nodes) || !outputPath()" (click)="enqueue()">Añadir a la cola</button></footer>
        </section>
      </div>
    }
    @if (exports.jobs().length) {
      <details class="history studio-shell">
        <summary>Contenedores · {{ activeCount() }} activo(s)</summary>
        <ol>
          @for (job of exports.jobs(); track job.id) {
            <li [attr.data-status]="job.status"><div><strong>{{ job.name }}</strong><small>{{ label(job.status) }} · {{ job.items.length }} elemento(s)</small>
              <ul class="item-statuses">@for (item of job.items; track item.id) { <li [attr.data-status]="item.status"><span>{{ item.name }}</span><small [title]="item.message || ''">{{ label(item.status) }}</small></li> }</ul>
            </div>
              @if (job.status === 'running') { <progress max="1" [value]="job.progress"></progress><button type="button" tbButton="outline" (click)="exports.cancel()">Cancelar</button> }
              @if (job.message) { <tb-message [kind]="job.status === 'error' ? 'error' : 'info'" [text]="job.message"/> }
              @if (job.status !== 'running' && job.status !== 'pending') { <button type="button" tbButton="quiet" (click)="exports.removeJob(job.id)">Quitar</button> }
            </li>
          }
        </ol>
      </details>
    }
  `,
  styles: `
    .backdrop { position: fixed; inset: 0; z-index: 900; display: grid; place-items: center; padding: 1rem; background: #0d1a2088; }
    .tb-dialog { width: min(60rem, 100%); outline: none; }
    .toolbar, .destination, .node { display: flex; align-items: center; gap: 8px; }
    .toolbar { justify-content: space-between; margin: 12px 0 8px; color: var(--muted); }
    .nodes { display: grid; gap: 6px; }
    .node { padding: 6px 8px; border: 1px solid var(--edge); border-radius: var(--radius); background: var(--surface); }
    .node.folder { background: var(--raised); }
    .node.bad { border-color: var(--danger); }
    .kind { color: var(--mint); }
    .node-name { min-width: 8rem; flex: 1; }
    .node label { display: flex; align-items: center; gap: 6px; font-size: var(--label); color: var(--muted); }
    .state { min-width: 6rem; font-size: var(--label); color: var(--muted); }
    .state[data-state='missing'] { color: var(--danger); }
    .state[data-state='conversion'] { color: #e5a63a; }
    .danger { color: var(--danger); }
    .destination { margin-top: 12px; padding: 8px; border: 1px solid var(--edge); border-radius: var(--radius); }
    .destination span { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .history { position: fixed; right: 12px; bottom: 12px; z-index: 700; box-sizing: border-box; width: min(30rem, calc(100vw - 24px)); max-height: 45vh; overflow: auto; padding: 8px 12px;
      border: 1px solid #4a515d; border-radius: var(--radius-panel); background: #1b1f26; color: var(--ink); box-shadow: 0 12px 32px #0009; font: 400 var(--label)/1.45 var(--font-ui); accent-color: var(--mint); }
    .history summary { cursor: pointer; font-weight: 600; }
    .history ol { display: grid; margin: 6px 0 0; padding: 0; list-style: none; }
    .history > ol > li { display: flex; align-items: center; gap: 8px; padding: 6px 0; border-top: 1px solid var(--edge); }
    .history li > div { display: flex; min-width: 0; flex: 1; flex-direction: column; }
    .history small { color: var(--muted); }
    progress { width: 7rem; }
    .item-statuses { margin: 4px 0 0; padding: 0; list-style: none; }
    .item-statuses li { display: flex; justify-content: space-between; gap: 12px; font-size: var(--caption); }
    .item-statuses li[data-status='error'] small { color: var(--danger); }
    @media (max-width: 760px) { .node { flex-wrap: wrap; } .node-name { flex-basis: 70%; } .node label { flex-basis: 100%; } }
  `,
})
export class ExportContainerDialogComponent {
  protected readonly exports = inject(ExportContainerService);
  private readonly dialogs = inject(FileDialogService);
  protected readonly outputPath = signal('');
  protected readonly error = signal('');
  protected timelineCount(nodes: readonly ContainerDraftNode[]): number { return nodes.filter((node) => node.kind === 'timeline').length; }
  protected folders(nodes: readonly ContainerDraftNode[], exclude: string): ContainerDraftNode[] {
    const forbidden = new Set([exclude]); let changed = true;
    while (changed) { changed = false; for (const node of nodes) if (node.parentId && forbidden.has(node.parentId) && !forbidden.has(node.id)) { forbidden.add(node.id); changed = true; } }
    return nodes.filter((node) => node.kind === 'folder' && !forbidden.has(node.id));
  }
  protected state(node: ContainerDraftNode): string { return ({ checking: 'Comprobando…', ready: 'Listo', conversion: 'Conversión', missing: 'No disponible' } as const)[node.validation ?? 'ready']; }
  protected canExport(nodes: readonly ContainerDraftNode[]): boolean { const timelines = nodes.filter((node) => node.kind === 'timeline'); return !!timelines.length && timelines.every((node) => node.validation === 'ready' || node.validation === 'conversion'); }
  protected move(index: number, delta: number): void { const draft = this.exports.draft(); if (!draft) return; const nodes = [...draft.nodes], to = Math.min(nodes.length - 1, Math.max(0, index + delta)); if (index !== to) nodes.splice(to, 0, nodes.splice(index, 1)[0]); this.exports.updateDraftNodes(nodes); }
  protected setParent(id: string, parentId: string): void { const draft = this.exports.draft(); if (draft) this.exports.updateDraftNodes(draft.nodes.map((node) => node.id === id ? { ...node, parentId: parentId || null } : node)); }
  protected remove(id: string): void { const draft = this.exports.draft(); if (!draft) return; const removed = new Set([id]); let changed = true; while (changed) { changed = false; for (const node of draft.nodes) if (node.parentId && removed.has(node.parentId) && !removed.has(node.id)) { removed.add(node.id); changed = true; } } this.exports.updateDraftNodes(draft.nodes.filter((node) => !removed.has(node.id))); }
  protected async choose(name: string): Promise<void> { const path = await this.dialogs.showSaveDialog('Guardar contenedor de Tobby', [{ name: 'Contenedor de Tobby', extensions: [ContainerExtension] }], `${name}.${ContainerExtension}`); if (path) this.outputPath.set(await this.exports.uniqueOutputPath(path)); }
  protected async enqueue(): Promise<void> { this.error.set(''); try { await this.exports.enqueueDraft(this.outputPath()); this.outputPath.set(''); } catch (error) { this.error.set(error instanceof Error ? error.message : String(error)); } }
  protected activeCount(): number { return this.exports.jobs().filter((job) => job.status === 'running' || job.status === 'pending').length; }
  protected label(status: string): string { return ({ pending: 'En cola', running: 'Exportando', finished: 'Terminado', error: 'Error', canceled: 'Cancelado' } as Record<string, string>)[status] ?? status; }
}
