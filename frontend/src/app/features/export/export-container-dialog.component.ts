import { Component, inject, signal } from '@angular/core';
import { ContainerExtension, ExportContainerService, type ContainerDraftNode } from '../../core/services/export/export-container.service';
import { FileDialogService } from '../../core/services/file-dialog.service';

/** Preparación y cola propias de los paquetes portables de Tobby. */
@Component({
  selector: 'app-export-container-dialog',
  template: `
    @if (exports.draft(); as draft) {
      <div class="backdrop" role="presentation">
        <section class="dialog" role="dialog" aria-modal="true" aria-labelledby="container-title">
          <header><div><small>Paquete portátil de Tobby</small><h2 id="container-title">Preparar contenedor</h2></div><button type="button" title="Cerrar" (click)="exports.closeDraft()">×</button></header>
          <p>Revisa el contenido, corrige avisos y organiza las secuencias antes de exportar.</p>
          <div class="toolbar"><button type="button" (click)="exports.addDraftFolder()">＋ Carpeta</button><span>{{ timelineCount(draft.nodes) }} secuencia(s)</span></div>
          <div class="nodes" role="tree" aria-label="Contenido del contenedor">
            @for (node of draft.nodes; track node.id; let i = $index) {
              <div class="node" [class.folder]="node.kind === 'folder'" [class.bad]="node.validation === 'missing'" role="treeitem">
                <span class="kind" aria-hidden="true">{{ node.kind === 'folder' ? '▰' : '▶' }}</span>
                <input class="node-name" [value]="node.name" [attr.aria-label]="'Nombre de ' + node.name" (change)="exports.renameDraftNode(node.id, $any($event.target).value)">
                @if (node.kind === 'timeline') {
                  <span class="state" [attr.data-state]="node.validation" [title]="node.message || ''">{{ state(node) }}</span>
                }
                <label>Dentro de
                  <select [value]="node.parentId ?? ''" (change)="setParent(node.id, $any($event.target).value)">
                    <option value="">Raíz</option>
                    @for (folder of folders(draft.nodes, node.id); track folder.id) { <option [value]="folder.id">{{ folder.name }}</option> }
                  </select>
                </label>
                <button type="button" title="Subir" [disabled]="i === 0" (click)="move(i, -1)">↑</button>
                <button type="button" title="Bajar" [disabled]="i === draft.nodes.length - 1" (click)="move(i, 1)">↓</button>
                <button type="button" class="danger" title="Quitar" (click)="remove(node.id)">Quitar</button>
              </div>
            }
          </div>
          <div class="destination"><span [title]="outputPath()">{{ outputPath() || 'Elige dónde guardar el contenedor' }}</span><button type="button" (click)="choose(draft.name)">Elegir…</button></div>
          @if (error()) { <p class="error" role="alert">{{ error() }}</p> }
          <footer><button type="button" (click)="exports.closeDraft()">Cancelar</button><button type="button" class="primary" [disabled]="!canExport(draft.nodes) || !outputPath()" (click)="enqueue()">Añadir a la cola</button></footer>
        </section>
      </div>
    }
    @if (exports.jobs().length) {
      <details class="history">
        <summary>Contenedores · {{ activeCount() }} activo(s)</summary>
        <ol>
          @for (job of exports.jobs(); track job.id) {
            <li [attr.data-status]="job.status"><div><strong>{{ job.name }}</strong><small>{{ label(job.status) }} · {{ job.items.length }} elemento(s)</small>
              <ul class="item-statuses">@for (item of job.items; track item.id) { <li [attr.data-status]="item.status"><span>{{ item.name }}</span><small [title]="item.message || ''">{{ label(item.status) }}</small></li> }</ul>
            </div>
              @if (job.status === 'running') { <progress max="1" [value]="job.progress"></progress><button type="button" (click)="exports.cancel()">Cancelar</button> }
              @if (job.message) { <span class="error">{{ job.message }}</span> }
              @if (job.status !== 'running' && job.status !== 'pending') { <button type="button" (click)="exports.removeJob(job.id)">Quitar</button> }
            </li>
          }
        </ol>
      </details>
    }
  `,
  styles: `
    .backdrop { position: fixed; inset: 0; z-index: 900; display: grid; place-items: center; padding: 1rem; background: #071b18b8; backdrop-filter: blur(4px); }
    .dialog { width: min(70rem, 96vw); max-height: 92vh; overflow: auto; padding: 1.25rem; border: 1px solid #8bbdb3; border-radius: .8rem; background: #f7fbfa; color: #183d36; box-shadow: 0 1rem 4rem #0008; }
    header, footer, .toolbar, .destination, .node { display: flex; align-items: center; gap: .5rem; }
    header { justify-content: space-between; } header h2 { margin: .1rem 0; } header small { color: #087968; text-transform: uppercase; letter-spacing: .1em; }
    .toolbar { justify-content: space-between; margin: 1rem 0 .5rem; }
    .nodes { display: grid; gap: .35rem; max-height: 48vh; overflow: auto; }
    .node { padding: .45rem; border: 1px solid #d3e1de; border-radius: .4rem; background: white; }
    .node.folder { background: #eaf5f2; } .node.bad { border-color: #e88d84; background: #fff5f3; }
    .kind { color: #087968; } .node-name { min-width: 8rem; flex: 1; } .node label { display: flex; align-items: center; gap: .2rem; font-size: .78rem; }
    .state { min-width: 6rem; color: #54716b; font-size: .78rem; } .state[data-state='missing'] { color: #b42318; } .state[data-state='conversion'] { color: #9a6700; }
    .danger { color: #9f2018; } .destination { margin-top: 1rem; padding: .55rem; border: 1px solid #d3e1de; border-radius: .4rem; } .destination span { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    footer { justify-content: flex-end; margin-top: 1rem; } .primary { background: #087968; color: white; border-color: #087968; } .error { color: #b42318; white-space: pre-wrap; }
    .history { position: fixed; right: 1rem; bottom: 1.5rem; z-index: 700; width: min(30rem, calc(100vw - 2rem)); max-height: 45vh; overflow: auto; padding: .55rem .7rem; border: 1px solid #8bbdb3; border-radius: .5rem; background: #f7fbfa; box-shadow: 0 .5rem 2rem #0003; }
    .history summary { cursor: pointer; font-weight: 700; color: #075e51; } .history ol { display: grid; gap: .35rem; padding: 0; list-style: none; }
    .history > ol > li { display: flex; align-items: center; gap: .5rem; padding: .4rem; border-top: 1px solid #d3e1de; } .history li > div { display: flex; min-width: 0; flex: 1; flex-direction: column; } .history small { color: #607670; } progress { width: 7rem; }
    .item-statuses { margin: .3rem 0 0; padding: 0; list-style: none; } .item-statuses li { display: flex; justify-content: space-between; gap: 1rem; font-size: .76rem; } .item-statuses li[data-status='error'] small { color: #b42318; }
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
