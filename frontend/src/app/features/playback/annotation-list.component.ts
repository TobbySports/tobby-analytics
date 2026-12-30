import { MessageComponent } from '../../shared/ui/message.component';
import { Component, computed, inject, signal } from '@angular/core';
import { VideoComponentType } from '../../core/models/rendering/video-component-type.model';
import type { AnnotationDocument } from '../../core/services/database/annotation-database';
import { AnnotationEditorService } from '../../core/services/rendering/annotation-editor.service';
import { DrawingSessionService } from '../../core/services/rendering/drawing-session.service';
import { formatSequenceTime } from '../../core/utils/time.utils';
import { IconComponent } from '../../shared/ui/icon.component';
import { ActionPopupType, ComponentPopupType } from '../../core/models/blocking-popup/blocking-popup.model';
import { BlockingPopupService } from '../../core/services/blocking-popup.service';
import { ContextMenuSeparator, ContextMenuService, type ContextMenuElement } from '../../core/services/context-menu.service';
import type { RenamePopupData } from '../../core/components/blocking-popup/blocking-popup.component';

/** Una fila del árbol: el dibujo, su profundidad y si tiene hijos. */
export interface AnnotationRow {
  item: AnnotationDocument;
  depth: number;
  hasChildren: boolean;
}

/**
 * Árbol de dibujos de la secuencia, con los de más arriba (los que se ven
 * encima) primero. Los grupos se pliegan. Desde acá se elige, se renombra
 * (doble clic), se oculta, se bloquea, se cambia el orden y se va al
 * momento en que aparece cada dibujo.
 */
export function buildAnnotationRows(items: readonly AnnotationDocument[], collapsed: ReadonlySet<string>): AnnotationRow[] {
  const ids = new Set(items.map((item) => item._id));
  const children = new Map<string | null, AnnotationDocument[]>();
  for (const item of items) {
    const parent = item.parentId && ids.has(item.parentId) ? item.parentId : null;
    children.set(parent, [...(children.get(parent) ?? []), item]);
  }
  const rows: AnnotationRow[] = [];
  const visit = (parent: string | null, depth: number) => {
    for (const item of [...(children.get(parent) ?? [])].sort((a, b) => b.order - a.order || a.startTime - b.startTime)) {
      const hasChildren = (children.get(item._id) ?? []).length > 0;
      rows.push({ item, depth, hasChildren });
      if (hasChildren && !collapsed.has(item._id) && depth < 32) visit(item._id, depth + 1);
    }
  };
  visit(null, 0);
  return rows;
}

@Component({
  selector: 'app-annotation-list',
  imports: [IconComponent, MessageComponent],
  template: `
    <section aria-label="Lista de dibujos">
      @if (!rows().length) {
        <p>No hay dibujos en esta secuencia.</p>
      }
      <ul role="tree" aria-label="Dibujos de la secuencia">
        @for (row of rows(); track row.item._id) {
          <li role="treeitem" (contextmenu)="openMenu($event, row.item)" [title]="describe(row.item)" [attr.aria-selected]="isSelected(row.item._id)" [attr.aria-expanded]="row.hasChildren ? !collapsed().has(row.item._id) : null"
            [class.selected]="isSelected(row.item._id)" [class.hidden-item]="row.item.options?.['isVisible']?.checked === false" [style.padding-left.rem]="row.depth * 1.1 + 0.25">
            @if (row.hasChildren) {
              <button class="icon twist" [class.folded]="collapsed().has(row.item._id)" [attr.aria-label]="collapsed().has(row.item._id) ? 'Desplegar' : 'Plegar'" (click)="toggleCollapsed(row.item._id)"><tb-icon name="down" /></button>
            }
            @if (editing() === row.item._id) {
              <input class="name" aria-label="Nombre del dibujo" [value]="row.item.name" (keydown.enter)="rename(row.item, $any($event.target).value)" (keydown.escape)="editing.set(null)" (blur)="rename(row.item, $any($event.target).value)" autofocus>
            } @else {
              <button class="name" (click)="select(row.item, $event)" (dblclick)="editing.set(row.item._id)" [title]="describe(row.item) + ' · doble clic: renombrar'">
                {{ row.item.name || 'Sin nombre' }} <small>{{ typeName(row.item) }} · {{ formatTime(row.item.startTime) }}–{{ formatTime(row.item.endTime) }}</small>
              </button>
            }
            @let visible = row.item.options?.['isVisible']?.checked !== false;
            @let locked = !!row.item.options?.['isLocked']?.checked;
            <button class="icon more" [attr.aria-label]="'Ir a ' + row.item.name" title="Ir al momento" (click)="session.seekTo(row.item)"><tb-icon name="clock" /></button>
            <button class="icon more" [attr.aria-label]="'Subir ' + row.item.name" title="Encima" (click)="run(() => editor.moveOrder(session.target()!, row.item._id, 'up'))"><tb-icon name="up" /></button>
            <button class="icon more" [attr.aria-label]="'Bajar ' + row.item.name" title="Debajo" (click)="run(() => editor.moveOrder(session.target()!, row.item._id, 'down'))"><tb-icon class="flip" name="up" /></button>
            <button class="icon" [class.more]="!locked" [attr.aria-pressed]="locked" [attr.aria-label]="'Bloqueado: ' + row.item.name" [title]="locked ? 'Desbloquear' : 'Bloquear'"
              (click)="run(() => editor.setLocked(session.target()!, row.item._id, !locked))"><tb-icon [name]="locked ? 'lock' : 'unlock'" /></button>
            <button class="icon" [attr.aria-pressed]="visible" [attr.aria-label]="'Visible: ' + row.item.name" [title]="visible ? 'Ocultar' : 'Mostrar'"
              (click)="run(() => editor.setVisible(session.target()!, row.item._id, !visible))"><tb-icon [name]="visible ? 'eye' : 'hidden'" /></button>
          </li>
        }
      </ul>
      <tb-message [text]="error()" [closable]="true" (closed)="error.set('')"/>
    </section>
  `,
  styles: `
    section { padding: .25rem; }
    ul { list-style: none; margin: 0; padding: 0; }
    li { display: flex; align-items: center; min-height: 2.1rem; border-bottom: 1px solid var(--edge, #e3e9e9); }
    li.selected { background: var(--selected, #dcefeb); box-shadow: inset 3px 0 var(--mint, #2f7d6d); }
    li.hidden-item .name { opacity: .5; }
    .name { flex: 1; text-align: left; background: none; border: none; padding: .3rem; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    input.name { border: 1px solid var(--edge, #acc7c0); background: var(--base, #fff); }
    small { opacity: .7; margin-left: .3rem; }
    .icon { --icon: 1.05rem; display: grid; place-items: center; flex: none; width: 1.75rem; height: 1.75rem; padding: 0; margin: 0; background: none; border: 0; border-radius: .35rem; color: inherit; }
    .icon:hover { background: var(--hover, #dcefeb); }
    .folded { rotate: -90deg; }
    .flip { rotate: 180deg; }
    /* Con ratón, las acciones de cada fila salen al pasar por ella; lo oculto o bloqueado se ve siempre. */
    @media (hover: hover) { li:not(:hover, :focus-within) .more { display: none; } }
  `,
})
export class AnnotationListComponent {
  protected readonly formatTime = (ms: number) => formatSequenceTime(ms, 2);
  protected readonly editor = inject(AnnotationEditorService);
  protected readonly session = inject(DrawingSessionService);
  protected readonly collapsed = signal<ReadonlySet<string>>(new Set());
  protected readonly editing = signal<string | null>(null);
  protected readonly error = signal('');
  protected readonly rows = computed(() => buildAnnotationRows(this.session.items(), this.collapsed()));
  private readonly _menu = inject(ContextMenuService);
  private readonly _popups = inject(BlockingPopupService);

  /** Clic derecho: elige el dibujo (si no estaba) y abre sus acciones. */
  protected openMenu(event: MouseEvent, item: AnnotationDocument): void {
    event.preventDefault();
    if (!this.isSelected(item._id)) this.session.select([item._id]);
    const many = this.session.selection().length > 1;
    const visible = item.options?.['isVisible']?.checked !== false;
    const locked = !!item.options?.['isLocked']?.checked;
    const menu: ContextMenuElement = {
      id: 'annotation',
      label: item.name || 'Dibujo',
      children: [
        { id: 'seek', label: 'Ir al momento', icon: '⏱' },
        { id: 'rename', label: 'Renombrar…', disabled: many, shortcutLabel: 'Doble clic' },
        { id: ContextMenuSeparator, label: '' },
        { id: 'visible', label: 'Visible', checked: visible },
        { id: 'locked', label: 'Bloqueado', checked: locked },
        { id: 'order', label: 'Orden', children: [{ id: 'up', label: 'Encima', icon: '↑' }, { id: 'down', label: 'Debajo', icon: '↓' }] },
        // Líneas, polígonos y mano alzada: agregar un punto en el último tramo o quitar el último.
        ...(!many && PointTypes.includes(item.innerType) ? [{ id: 'points', label: 'Puntos', children: [
          { id: 'point-add', label: 'Agregar punto' },
          { id: 'point-remove', label: 'Quitar el último punto', disabled: pointCount(item) <= (item.innerType === VideoComponentType.Polygon ? 3 : 2) },
        ] }] : []),
        { id: ContextMenuSeparator, label: '' },
        // Las mismas teclas que atiende el lienzo.
        { id: 'duplicate', label: 'Duplicar', shortcutLabel: 'Ctrl+D' },
        { id: 'copy', label: 'Copiar', shortcutLabel: 'Ctrl+C' },
        { id: ContextMenuSeparator, label: '' },
        { id: 'delete', label: many ? `Eliminar ${this.session.selection().length} dibujos` : 'Eliminar', color: '#b42318', shortcutLabel: 'Supr' },
      ],
    };
    this._menu.open(event.clientX, event.clientY, menu, (id) => void this._onMenu(id, item, visible, locked));
  }

  private async _onMenu(id: string, item: AnnotationDocument, visible: boolean, locked: boolean): Promise<void> {
    const target = this.session.target();
    if (!target) return;
    switch (id) {
      case 'seek':
        this.session.seekTo(item);
        return;
      case 'rename': {
        const data: RenamePopupData = { title: 'Renombrar dibujo', name: item.name };
        const result = await this._popups.showComponentPopup<string>(ComponentPopupType.Rename, data);
        if (result.actionType === 'ok' && result.returnData?.trim()) this.run(() => this.editor.rename(target, item._id, result.returnData!));
        return;
      }
      case 'visible':
        this.run(() => this.editor.setVisible(target, item._id, !visible));
        return;
      case 'locked':
        this.run(() => this.editor.setLocked(target, item._id, !locked));
        return;
      case 'up':
      case 'down':
        this.run(() => this.editor.moveOrder(target, item._id, id));
        return;
      case 'point-add':
        this.run(() => this.editor.editPoint(target, item._id, Math.max(0, pointCount(item) - 2), 'insert'));
        return;
      case 'point-remove':
        this.run(() => this.editor.editPoint(target, item._id, pointCount(item) - 1, 'remove'));
        return;
      case 'duplicate':
        this.run(() => this.session.duplicate());
        return;
      case 'copy':
        this.run(() => void this.session.copy());
        return;
      case 'delete': {
        const result = await this._popups.showActionPopup(ActionPopupType.ConfirmDeleteElement);
        if (result.actionType === 'ok') this.run(() => this.session.remove());
        return;
      }
    }
  }

  /** Texto emergente de la fila: qué es, cuándo se ve y qué más se puede hacer. */
  protected describe(item: AnnotationDocument): string {
    return `${item.name || 'Sin nombre'} · ${this.typeName(item)} · ${this.formatTime(item.startTime)}–${this.formatTime(item.endTime)} · clic derecho: acciones`;
  }

  protected isSelected(id: string): boolean {
    return this.session.selection().includes(id);
  }

  /** Clic elige; con Ctrl/Shift suma o quita de la selección. */
  protected select(item: AnnotationDocument, event: MouseEvent): void {
    const current = this.session.selection();
    if (event.ctrlKey || event.metaKey || event.shiftKey) {
      this.session.select(current.includes(item._id) ? current.filter((id) => id !== item._id) : [...current, item._id]);
    } else {
      this.session.select([item._id]);
    }
  }

  protected toggleCollapsed(id: string): void {
    const next = new Set(this.collapsed());
    if (!next.delete(id)) next.add(id);
    this.collapsed.set(next);
  }

  protected rename(item: AnnotationDocument, name: string): void {
    if (this.editing() !== item._id) return;
    this.editing.set(null);
    const target = this.session.target();
    if (target && name.trim() && name.trim() !== item.name) this.run(() => this.editor.rename(target, item._id, name));
  }

  protected typeName(item: AnnotationDocument): string {
    return TypeNames[item.innerType] ?? item.innerType;
  }

  protected run(action: () => void): void {
    try {
      action();
      this.error.set('');
    } catch (error) {
      this.error.set(error instanceof Error ? error.message : String(error));
    }
  }
}

const TypeNames: Partial<Record<VideoComponentType, string>> = {
  [VideoComponentType.Group]: 'grupo',
  [VideoComponentType.Circle]: 'círculo',
  [VideoComponentType.ShapePlanar]: 'forma',
  [VideoComponentType.Line]: 'línea',
  [VideoComponentType.Polygon]: 'polígono',
  [VideoComponentType.Freehand]: 'mano alzada',
  [VideoComponentType.Text]: 'texto',
  [VideoComponentType.Sprite]: 'imagen',
  [VideoComponentType.Ring]: 'anillo',
  [VideoComponentType.Halo]: 'halo',
  [VideoComponentType.Radar]: 'radar',
  [VideoComponentType.Shape3d]: 'forma 3D',
  [VideoComponentType.Magnifier]: 'lupa',
  [VideoComponentType.Dragger]: 'arrastrador',
  [VideoComponentType.Trace]: 'rastro',
  [VideoComponentType.FutureTrail]: 'trayecto futuro',
  [VideoComponentType.FieldRadar]: 'radar',
  [VideoComponentType.TeamSize]: 'tamaño de equipo',
  [VideoComponentType.Offside]: 'fuera de juego',
  [VideoComponentType.Surface]: 'superficie',
  [VideoComponentType.ChromaKey]: 'croma',
};

/** Tipos con puntos que se pueden agregar o quitar. */
const PointTypes: readonly VideoComponentType[] = [VideoComponentType.Line, VideoComponentType.Polygon, VideoComponentType.Freehand];
const pointCount = (item: AnnotationDocument) => (item.options?.['points'] as unknown[] | undefined)?.length ?? 0;
