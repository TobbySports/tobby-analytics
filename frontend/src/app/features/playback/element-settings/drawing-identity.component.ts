import { Component, computed, inject, input, output } from '@angular/core';
import type { RenamePopupData } from '../../../core/components/blocking-popup/blocking-popup.component';
import { ComponentPopupType } from '../../../core/models/blocking-popup/blocking-popup.model';
import { BlockingPopupService } from '../../../core/services/blocking-popup.service';
import { ContextMenuSeparator, ContextMenuService } from '../../../core/services/context-menu.service';
import type { AnnotationDocument } from '../../../core/services/database/annotation-database';
import { AnnotationEditorService } from '../../../core/services/rendering/annotation-editor.service';
import { DrawingSessionService } from '../../../core/services/rendering/drawing-session.service';
import { settingsHierarchy } from '../../../core/services/rendering/element-settings/element-settings';
import { quickColors, quickPieces, quickSymbol } from '../../../core/services/rendering/element-settings/quick-settings';
import { VisualizationService } from '../../../core/services/visualization.service';
import { IconComponent } from '../../../shared/ui/icon.component';
import type { IconName } from '../../../shared/ui/icons';
import { drawingIcon } from '../../../shared/ui/drawing-icon';

/** Qué dibujo se está editando: su figura y color, el nombre, la estrella y las acciones que valen para todo él. */
@Component({
  selector: 'tb-drawing-identity',
  imports: [IconComponent],
  template: `
    @if (item(); as doc) {
      @if (symbol() === 'linkRing') {
        <svg class="link-mark" aria-hidden="true" viewBox="0 0 64 20" fill="none" [style.color]="tint()" stroke="currentColor" stroke-width="1.8">
          <ellipse cx="11" cy="10" rx="9.5" ry="4.2"/><path d="M20.5 10h23"/><ellipse cx="53" cy="10" rx="9.5" ry="4.2"/>
        </svg>
      } @else {
        <tb-icon class="mark" [name]="symbol()" [style.color]="tint()"/>
      }
      <span class="name">
        @if (whole(); as whole) { <button type="button" class="whole" title="Elegir la visualización completa" (click)="select(whole._id)">‹ {{ whole.name || 'Grupo' }}</button> }
        <strong [title]="doc.name || 'Sin nombre'">{{ doc.name || 'Sin nombre' }}</strong>
      </span>
      @if (preset(); as preset) {
        <button type="button" class="star" [class.on]="favorite()" [attr.aria-pressed]="favorite()" [title]="favorite() ? 'Quitar de favoritas' : 'Marcar como favorita'"
          [attr.aria-label]="(favorite() ? 'Quitar de favoritas: ' : 'Marcar como favorita: ') + preset.name" (click)="toggleFavorite(preset.id)"><tb-icon name="star"/></button>
      }
      @if (hidden()) { <button type="button" aria-label="Mostrar dibujo" title="Está oculto: clic para mostrarlo" (click)="setVisible(true)"><tb-icon name="hidden"/></button> }
      @if (locked()) { <button type="button" aria-label="Desbloquear en el vídeo" title="Está bloqueado: clic para desbloquearlo" (click)="setLocked(false)"><tb-icon name="lock"/></button> }
      <button type="button" class="menu" aria-label="Más acciones" title="Más acciones" aria-haspopup="menu" (click)="openMenu($event)"><tb-icon name="dots"/></button>
    }
  `,
  styles: `
    :host { display:flex; align-items:center; gap:3px; flex:none; padding:9px 7px 8px 13px }
    .mark { --icon:26px; margin-right:7px }
    .link-mark { width:clamp(34px, 17cqi, 64px); flex:none; margin-right:6px }
    @container inspector (max-height: 440px) {
      :host { padding-block:4px }
      .mark { --icon:21px; margin-right:4px }
    }
    @container inspector (max-width: 300px) {
      .link-mark { width:33px; margin-right:2px }
      strong { font-size:var(--body,14px) }
    }
    .name { flex:1; min-width:0; display:grid; justify-items:start }
    strong, .whole { max-width:100%; overflow:hidden; white-space:nowrap; text-overflow:ellipsis }
    strong { font-size:var(--heading,15px); font-weight:600; line-height:1.3 }
    button:not(.whole) { display:grid; place-items:center; flex:none; width:27px; height:27px; padding:0; margin:0; border:0; border-radius:var(--radius); background:none; color:var(--muted); cursor:pointer }
    button:not(.whole):hover { background:var(--hover); color:var(--ink) }
    .whole { padding:0; margin:0; border:0; background:none; color:var(--mint); font-size:var(--caption); cursor:pointer }
    .whole:hover { text-decoration:underline }
    .menu tb-icon { transform:rotate(90deg) }
    .star.on { color:var(--favorite) }
    .star.on ::ng-deep svg { fill:currentColor }
  `,
})
export class DrawingIdentityComponent {
  private readonly _session = inject(DrawingSessionService);
  private readonly _editor = inject(AnnotationEditorService);
  private readonly _visualizations = inject(VisualizationService);
  private readonly _menu = inject(ContextMenuService);
  private readonly _popups = inject(BlockingPopupService);

  readonly itemId = input.required<string>();
  readonly findProperty = output<void>();
  readonly failed = output<string>();

  protected readonly item = computed(() => this._session.items().find((v) => v._id === this.itemId()) ?? null);
  protected readonly hidden = computed(() => this.item()?.options?.['isVisible']?.checked === false);
  protected readonly locked = computed(() => !!this.item()?.options?.['isLocked']?.checked);
  protected readonly symbol = computed<IconName>(() => {
    const item = this.item();
    const symbol = item ? quickSymbol(this._session.items(), item) : 'layers';
    return drawingIcon(symbol);
  });
  /** El color que la identifica en el vídeo. */
  protected readonly tint = computed(() => {
    const item = this.item();
    return (item && quickColors(quickPieces(this._session.items(), item))[0]?.color) ?? 'var(--mint)';
  });

  /** Una pieza elegida en el vídeo: la visualización de la que forma parte. */
  protected readonly whole = computed(() => {
    const items = this._session.items();
    let whole: AnnotationDocument | undefined;
    for (let current = this.item(), depth = 0; current?.parentId && depth < 32; depth++) {
      current = items.find((v) => v._id === current!.parentId) ?? null;
      if (current) whole = current;
    }
    return whole;
  });

  protected select(id: string): void {
    this._session.select([id]);
  }

  /** La visualización de la que salió, para marcarla como favorita. */
  protected readonly preset = computed(() => {
    const id = this._visualizations.rootPresetId(this._session.items(), this.itemId());
    return id ? this._visualizations.find(id) : null;
  });
  protected readonly favorite = computed(() => this._visualizations.favoriteIds().has(this.preset()?.id ?? ''));

  private _try(action: () => void): void {
    try {
      action();
      this.failed.emit('');
    } catch (error) {
      this.failed.emit(error instanceof Error ? error.message : String(error));
    }
  }

  protected toggleFavorite(id: string): void {
    this._try(() => this._visualizations.toggleFavorite(id));
  }

  protected setVisible(visible: boolean): void {
    const target = this._session.target();
    if (target) this._try(() => this._editor.setVisible(target, this.itemId(), visible));
  }

  protected setLocked(locked: boolean): void {
    const target = this._session.target();
    if (target) this._try(() => this._editor.setLocked(target, this.itemId(), locked));
  }

  /** Guarda la visualización entera, con todas sus piezas. */
  async savePreset(): Promise<void> {
    const item = this.item();
    if (!item) return;
    const name = await this._ask({ title: 'Guardar como preajuste', action: 'Guardar', name: item.name || 'Visualización' });
    if (name) this._try(() => void this._visualizations.savePreset(name, settingsHierarchy(this._session.items(), item)));
  }

  private async _rename(): Promise<void> {
    const target = this._session.target();
    const item = this.item();
    if (!target || !item) return;
    const name = await this._ask({ title: 'Cambiar nombre', name: item.name });
    if (name) this._try(() => this._editor.rename(target, item._id, name));
  }

  private async _ask(data: RenamePopupData): Promise<string> {
    const result = await this._popups.showComponentPopup<string>(ComponentPopupType.Rename, data);
    return result.actionType === 'ok' ? result.returnData?.trim() ?? '' : '';
  }

  protected openMenu(event: MouseEvent): void {
    const rect = (event.currentTarget as HTMLElement).getBoundingClientRect();
    const separator = { id: ContextMenuSeparator, label: '' };
    this._menu.open(rect.right, rect.bottom, { id: 'menu', label: 'Menú', children: [
      { id: 'search', label: 'Buscar propiedad…' },
      separator,
      { id: 'visible', label: this.hidden() ? 'Mostrar' : 'Ocultar' },
      { id: 'lock', label: this.locked() ? 'Desbloquear en el vídeo' : 'Bloquear en el vídeo' },
      separator,
      { id: 'rename', label: 'Cambiar nombre…' },
      { id: 'duplicate', label: 'Duplicar' },
      { id: 'preset', label: 'Guardar como preajuste…' },
      separator,
      { id: 'remove', label: 'Eliminar' },
    ] }, (id) => {
      if (id === 'search') this.findProperty.emit();
      else if (id === 'visible') this.setVisible(this.hidden());
      else if (id === 'lock') this.setLocked(!this.locked());
      else if (id === 'rename') void this._rename();
      else if (id === 'duplicate') this._try(() => this._session.duplicate());
      else if (id === 'preset') void this.savePreset();
      else if (id === 'remove') this._try(() => this._session.remove());
    });
  }
}
