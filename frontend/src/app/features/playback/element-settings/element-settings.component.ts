import { Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import type { EditEvent, SelectOption } from '../../../core/components/controls';
import { SelectFieldComponent } from '../../../core/components/controls';
import { AnnotationType } from '../../../core/models/rendering/annotation-type.model';
import { VideoComponentType } from '../../../core/models/rendering/video-component-type.model';
import { CanvasService } from '../../../core/services/canvas.service';
import { ContextMenuSeparator, ContextMenuService, type ContextMenuElement } from '../../../core/services/context-menu.service';
import type { AnnotationDocument } from '../../../core/services/database/annotation-database';
import { FileDialogService } from '../../../core/services/file-dialog.service';
import { FlexibleLayoutService } from '../../../core/services/flexible-layout.service';
import type { RendererAnimation } from '../../../core/services/rendering/animations/renderer-animation-engine';
import { AnnotationEditorService } from '../../../core/services/rendering/annotation-editor.service';
import { DrawingSessionService } from '../../../core/services/rendering/drawing-session.service';
import { AutomatedTrackingDataService } from '../../../core/services/automated-tracking-data.service';
import { buildSettingsTabs, readControl, settingsHierarchy, writeControl, type BuiltControl, type BuiltGroup, type BuiltTab } from '../../../core/services/rendering/element-settings/element-settings';
import { getAt, type SettingsControl, type SettingsMenuItem, type SettingsTabType } from '../../../core/services/rendering/element-settings/element-settings.model';
import { fillMenu, menuClick, type SettingsAction, type SettingsContext } from '../../../core/services/rendering/element-settings/element-settings.rules';
import { textVariableDefaults, textVariableGroups, updateTextVariable, type TextVariableGroup } from '../../../core/services/rendering/element-settings/text-variable-settings';
import { newTransition, readTransitionRaw, transitionChoices, transitionControls, transitionKindOfList, transitionName, writeTransitionRaw } from '../../../core/services/rendering/element-settings/transition-settings';
import { loadSystemFonts } from '../../../core/services/rendering/text/system-fonts';
import { applyChosenImage, defaultItemOptions, imageDimensions, VisualizationService } from '../../../core/services/visualization.service';
import { SettingsControlComponent } from './settings-control.component';

/** Un cambio en curso (para previsualizar y guardar una sola vez). */
interface PendingEdit {
  dataId: string;
  key: string;
}

/**
 * Panel «Configuración de Elemento», como la referencia: pestañas ★
 * (favoritos), Todo, Editar, Componentes, Tracking y Efectos; cada sección
 * con su encabezado (color, check, ayuda, botón y menú) y sus controles; cada
 * control con estrella de favorito y menú contextual (Reiniciar, favoritos y
 * lo propio del control). Los cambios se ven mientras se ajustan y se guardan
 * al soltar, en un solo paso de deshacer.
 */
import { CodeSettingsComponent } from './code-settings.component';
import { TagSettingsComponent } from './tag-settings.component';
import { CodingService } from '../../../core/services/coding/coding.service';

@Component({
  selector: 'app-element-settings',
  imports: [SettingsControlComponent, SelectFieldComponent, CodeSettingsComponent, TagSettingsComponent],
  template: `
    @if (session.selection().length > 1) {
      <p class="empty">Múltiples elementos seleccionados</p>
    } @else if (!item() && selectedTagId(); as tagId) {
      <app-tag-settings [tagId]="tagId" />
    } @else if (!item() && selectedCodeId(); as codeId) {
      <app-code-settings [codeId]="codeId" />
    } @else if (!item()) {
      <p class="empty">No hay elemento seleccionado</p>
    } @else if (!tabs().length) {
      <p class="empty">Este elemento no tiene ajustes.</p>
    } @else {
      <div class="tabs" role="tablist" aria-label="Pestañas de configuración">
        @for (tab of tabs(); track tab.type) {
          <button type="button" role="tab" [class.active]="tab.type === activeTab()?.type" [attr.aria-selected]="tab.type === activeTab()?.type"
            [attr.aria-label]="tab.type === 'Favorites' ? 'Favoritos' : null" (click)="selectTab(tab.type)">{{ tab.type === 'Favorites' ? '★' : tab.label }}</button>
        }
      </div>
      <div class="groups" role="tabpanel">
        @for (group of visibleGroups(); track group.key) {
          <section class="group" [class.disabled]="group.disabled" [attr.aria-label]="group.label">
            @if (!group.def.hideHeader) {
              <header [style.background]="group.backgroundColor ?? null" [class.colored]="!!group.backgroundColor" [style.color]="group.def.textColor ?? null"
                (contextmenu)="openGroupMenu($event, group)">
                <button type="button" class="collapse" [attr.aria-expanded]="!isCollapsed(group)" [attr.aria-label]="(isCollapsed(group) ? 'Mostrar ' : 'Ocultar ') + group.label"
                  (click)="toggleCollapsed(group)">{{ isCollapsed(group) ? '▸' : '▾' }}</button>
                @if (group.def.id === 'group-type') { <span class="icon" aria-hidden="true">{{ groupIcon(group) }}</span> }
                @if (group.checked !== undefined) {
                  <input type="checkbox" [attr.aria-label]="group.label" [checked]="group.checked" [disabled]="group.disabled" (change)="toggleGroup(group, $any($event.target).checked)">
                }
                <span class="title">{{ group.label }}@if (group.componentName) { <small> ({{ group.componentName }})</small> }</span>
                @if (group.def.button) {
                  <button type="button" class="action" [disabled]="buttonDisabled(group)" [title]="buttonTitle(group)" (click)="onGroupButton(group)">Ajustes...</button>
                }
                @if (!group.def.hideMenu) {
                  <button type="button" class="menu" aria-label="Menú de la sección" (click)="openGroupMenu($event, group)">⋮</button>
                }
              </header>
            }
            @if (hint(group); as h) {
              <p class="hint">
                @for (part of h; track $index) {
                  @if (part.action) { <button type="button" class="link" (click)="part.action()">{{ part.text }}</button> } @else { <span>{{ part.text }}</span> }
                }
              </p>
            }
            @if (!isCollapsed(group)) {
              <div class="controls">
                @for (control of group.controls; track control.key) {
                  @if (!control.hidden) {
                    @switch (control.def.type) {
                      @case ('List') {
                        @if (transitionKind(control); as kind) {
                          <div class="list" (contextmenu)="openControlMenu($event, control)">
                            @for (animation of listValues(control); track animation.id; let i = $index) {
                              <div class="item" [attr.aria-label]="transitionName(animation.id)">
                                <header class="item-header" (contextmenu)="openItemMenu($event, control, i)">
                                  <span class="title">{{ transitionName(animation.id) }}</span>
                                  <button type="button" class="menu" aria-label="Menú de la transición" (click)="openItemMenu($event, control, i)">⋮</button>
                                </header>
                                @for (sub of transitionControls(animation); track sub.id) {
                                  <app-settings-control [def]="sub" [values]="sub.values" [value]="readControlValue(sub, readTransitionRaw(animation, sub.id))"
                                    [disabled]="control.disabled" (edit)="onTransitionEdit(control, i, sub, $event)" (menu)="openItemMenu($event, control, i)" />
                                }
                              </div>
                            }
                            <app-select-field class="add" [ariaLabel]="control.def.label" [value]="''" [options]="addOptions(control)" [disabled]="control.disabled"
                              (edit)="$event.phase === 'end' && addTransition(control, $event.value)" />
                          </div>
                        } @else if (control.def.id === 'trackIds') {
                          <!-- Jugadores a los que sigue el dibujo (del tracking de clip completo o por tramo). -->
                          <div class="list" (contextmenu)="openControlMenu($event, control)">
                            @for (trackId of trackValues(control); track $index; let i = $index) {
                              <div class="item track" (contextmenu)="openItemMenu($event, control, i)">
                                <app-select-field [ariaLabel]="'Anclar a'" [value]="trackId" [options]="playerOptions(trackId)" [disabled]="control.disabled"
                                  (edit)="$event.phase === 'end' && setTrack(control, i, $any($event.value))" />
                                <button type="button" class="menu" aria-label="Menú del jugador" (click)="openItemMenu($event, control, i)">⋮</button>
                              </div>
                            }
                            <app-select-field class="add" [ariaLabel]="control.def.label" [value]="''" [options]="addPlayerOptions(control)" [disabled]="control.disabled"
                              (edit)="$event.phase === 'end' && addTrack(control, $any($event.value))" />
                          </div>
                        } @else {
                          <div class="list">
                            <app-select-field class="add" [ariaLabel]="control.def.label" [value]="''" [options]="[{ value: '', label: control.def.label }]" [disabled]="true" />
                          </div>
                        }
                      }
                      @case ('Custom') {
                        @for (variable of variableGroups(control); track variable.id) {
                          @if (!onlyFavorites() || hasFavoriteVariable(control, variable)) {
                            <div class="item">
                              <header class="item-header" (contextmenu)="openVariableMenu($event, control, variable)">
                                <span class="title">{{ variable.label }}</span>
                                <button type="button" class="menu" aria-label="Menú de la variable" (click)="openVariableMenu($event, control, variable)">⋮</button>
                              </header>
                              @for (sub of variable.controls; track sub.id) {
                                @if (!onlyFavorites() || isFavoriteId(control.dataId, sub.id)) {
                                  <app-settings-control [def]="sub" [values]="sub.values" [value]="variable.values[sub.id]" [disabled]="control.disabled"
                                    [favorite]="isFavoriteId(control.dataId, sub.id)" (favoriteChange)="toggleVariableFavorite(control, sub.id)"
                                    (edit)="onVariableEdit(control, variable, sub, $event)" (menu)="openVariableMenu($event, control, variable, sub)" />
                                }
                              }
                            </div>
                          }
                        }
                      }
                      @default {
                        <app-settings-control [def]="control.def" [values]="control.values" [value]="valueOf(control)" [disabled]="control.disabled"
                          [favorite]="control.favorite" (favoriteChange)="toggleFavorite(control)" (edit)="onEdit(control, $event)"
                          (menu)="openControlMenu($event, control)" (choose)="choosePath(control)" />
                      }
                    }
                  }
                }
              </div>
            }
          </section>
        } @empty {
          @if (activeTab()?.type === 'Favorites') {
            <p class="empty">Marca con ☆ los ajustes que más uses para tenerlos aquí.</p>
          }
        }
      </div>
    }
    @if (error()) { <p role="alert" class="error">{{ error() }}</p> }
  `,
  styles: `
    :host { display: block; font-size: .9rem; }
    .empty { margin: .6rem .4rem; opacity: .75; }
    .tabs { display: flex; flex-wrap: wrap; gap: .15rem; border-bottom: 1px solid #acc7c0; padding: 0 .2rem; }
    .tabs button { border: none; border-bottom: 2px solid transparent; border-radius: 0; background: none; padding: .35rem .55rem; color: #3b4a52; }
    .tabs button.active { border-bottom-color: #16806f; color: #0e5c50; font-weight: 600; }
    .groups { display: flex; flex-direction: column; gap: .45rem; padding: .45rem .2rem; }
    .group { border: 1px solid #cbd8d4; border-radius: .35rem; overflow: hidden; background: #fff; }
    .group > header { display: flex; align-items: center; gap: .35rem; padding: .25rem .4rem; background: #e3efec; color: #12302b; font-weight: 600; }
    .group > header.colored { color: #fff; }
    .group > header .title { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .group > header small { font-weight: 400; opacity: .85; }
    .group.disabled > header { opacity: .6; }
    .collapse, .menu { border: none; background: none; color: inherit; padding: 0 .25rem; }
    .icon { font-size: .95rem; }
    .action { font-size: .8rem; padding: .1rem .45rem; }
    .hint { margin: 0; padding: .25rem .6rem; font-size: .78rem; font-style: italic; opacity: .85; }
    .link { border: none; background: none; padding: 0; text-decoration: underline; font-style: italic; font-size: inherit; color: #0e5c50; }
    .controls { display: flex; flex-direction: column; gap: .2rem; padding: .35rem .5rem .45rem; }
    .list { display: flex; flex-direction: column; gap: .35rem; }
    .item { border: 1px solid #d8e2df; border-radius: .3rem; padding: .2rem .4rem .35rem; background: #f6faf9; display: flex; flex-direction: column; gap: .15rem; }
    .item-header { display: flex; align-items: center; font-weight: 600; font-size: .85rem; }
    .item-header .title { flex: 1; }
    .add { align-self: flex-start; }
    .error { color: #b42318; margin: .4rem; }
  `,
})
export class ElementSettingsComponent {
  protected readonly session = inject(DrawingSessionService);
  private readonly _playerTracking = inject(AutomatedTrackingDataService);
  private readonly _mediaId = computed(() => this.session.target()?.timeline.medias[0]?.id ?? null);
  private readonly _coding = inject(CodingService);
  /** Sin dibujo elegido, un código elegido en la secuencia muestra sus ajustes (como la referencia). */
  protected readonly selectedCodeId = computed(() => {
    const ids = this._coding.selectedCodeIds();
    return ids.length === 1 && this._coding.codes().some((code) => code._id === ids[0]) ? ids[0] : null;
  });
  /** Sin dibujo elegido y sin código elegido, una etiqueta elegida en el pad muestra sus ajustes. */
  protected readonly selectedTagId = computed(() => {
    if (this.selectedCodeId()) return null;
    const ids = this._coding.selectedTagIds();
    return ids.length === 1 && this._coding.tags().some((tag) => tag._id === ids[0]) ? ids[0] : null;
  });
  private readonly _editor = inject(AnnotationEditorService);
  private readonly _visualizations = inject(VisualizationService);
  private readonly _menu = inject(ContextMenuService);
  private readonly _dialogs = inject(FileDialogService);
  private readonly _layout = inject(FlexibleLayoutService);
  private readonly _canvas = inject(CanvasService);

  /** Dibujo fijo (para pruebas); sin él, el seleccionado. */
  readonly itemId = input<string | null>(null);
  /** Panel de la disposición donde está (para ponerle el título con el nombre, como la referencia). */
  readonly layoutPanelId = input<string | null>(null);

  protected readonly error = signal('');
  /** Se vuelve a armar cuando llegan las fuentes del sistema. */
  private readonly _fonts = signal(0);
  private readonly _tab = signal<SettingsTabType>('Favorites');
  private readonly _collapsed = signal<ReadonlySet<string>>(new Set());
  private _pending: PendingEdit | null = null;

  protected readonly item = computed(() => {
    const ids = this.itemId() ? [this.itemId()!] : this.session.selection();
    return ids.length === 1 ? (this.session.items().find((v) => v._id === ids[0] && !!v.options) ?? null) : null;
  });

  private readonly _env = computed(() => ({
    ...this._visualizations.sceneContext(this.session.target(), this.session.currentTime()),
    // Con tracking de jugadores del video, los dibujos se pueden anclar a ellos.
    hasTracking: !!this._playerTracking.result(this._mediaId()),
    hasBall: false,
    aspect: this.session.aspect(),
    surfaces: this.session.target()?.timeline.medias[0]?.surfaces ?? [],
    favorites: (item: AnnotationDocument) => this._visualizations.favoritesOf(this.session.items(), item),
  }));

  protected readonly tabs = computed<BuiltTab[]>(() => {
    const item = this.item();
    this._fonts();
    if (!item) return [];
    try {
      return buildSettingsTabs(item, this.session.items(), this._env());
    } catch (error) {
      console.error(error);
      return [];
    }
  });

  protected readonly activeTab = computed(() => {
    const tabs = this.tabs();
    return tabs.find((tab) => tab.type === this._tab()) ?? tabs[0] ?? null;
  });
  protected readonly onlyFavorites = computed(() => this.activeTab()?.type === 'Favorites');
  protected readonly visibleGroups = computed(() => (this.activeTab()?.groups ?? []).filter((group) => !group.hidden));

  protected readonly transitionName = transitionName;
  protected readonly transitionControls = transitionControls;
  protected readonly readTransitionRaw = readTransitionRaw;

  constructor() {
    // Como la referencia: al seleccionar después de no tener nada, se abre ★.
    let previous: string | null = null;
    effect(() => {
      const id = this.item()?._id ?? null;
      untracked(() => {
        if (id && !previous) this._tab.set('Favorites');
        previous = id;
        this.error.set('');
      });
    });
    // Título del panel: «Configuración de Elemento: <nombre>» con uno seleccionado.
    effect((onCleanup) => {
      const panel = this.layoutPanelId();
      if (!panel) return;
      const item = this.item();
      const title = item ? `Configuración de Elemento: ${item.name || 'Sin nombre'}` : 'Configuración de Elementos';
      untracked(() => this._layout.setTitle(panel, title));
      onCleanup(() => untracked(() => this._layout.setTitle(panel, null)));
    });
    // Las familias de fuente salen del sistema: se buscan cuando hay un texto.
    effect(() => {
      const item = this.item();
      if (!item) return;
      const hasText = settingsHierarchy(this.session.items(), item).some((v) => v.innerType === VideoComponentType.Text);
      if (hasText) void loadSystemFonts().then(() => this._fonts.update((v) => v + 1));
    });
  }

  protected selectTab(type: SettingsTabType): void {
    this._tab.set(type);
  }

  protected isCollapsed(group: BuiltGroup): boolean {
    return this._collapsed().has(group.key);
  }

  protected toggleCollapsed(group: BuiltGroup): void {
    const next = new Set(this._collapsed());
    if (next.has(group.key)) next.delete(group.key);
    else next.add(group.key);
    this._collapsed.set(next);
  }

  protected groupIcon(group: BuiltGroup): string {
    // Íconos propios: grupo enlazado, estándar o parental.
    const item = this._item(group.dataId);
    if (item?.innerType === VideoComponentType.Group) return item.type === AnnotationType.Group ? '▤' : '⛓';
    return '⧉';
  }

  // -- Lectura ----------------------------------------------------------------------

  private _item(id: string): AnnotationDocument | null {
    return this.session.items().find((v) => v._id === id) ?? null;
  }

  /** El dibujo guardado (sin la vista previa): de ahí sale la forma de lo que se escribe. */
  private _saved(id: string): AnnotationDocument | null {
    const target = this.session.target();
    return target ? (this._editor.items(target).find((v) => v._id === id) ?? null) : null;
  }

  private _context(id: string): SettingsContext | null {
    const item = this._item(id);
    return item ? { ...this._env(), item, items: this.session.items() } : null;
  }

  protected valueOf(control: BuiltControl): unknown {
    return readControl(control.def, getAt(this._item(control.dataId)?.options, control.path));
  }

  protected readControlValue(def: SettingsControl, raw: unknown): unknown {
    return readControl(def, raw);
  }

  protected listValues(control: BuiltControl): RendererAnimation[] {
    return (readControl(control.def, getAt(this._item(control.dataId)?.options, control.path)) as RendererAnimation[]) ?? [];
  }

  protected transitionKind(control: BuiltControl) {
    return transitionKindOfList(control.def.id);
  }

  // -- Jugadores («Tracking de Jugadores») ----------------------------------------------

  protected trackValues(control: BuiltControl): string[] {
    return [...((getAt(this._item(control.dataId)?.options, control.path)?.values as string[] | undefined) ?? [])];
  }

  /** Jugadores del tracking; el que ya no existe (se borró o se unió) queda marcado. */
  protected playerOptions(current: string): SelectOption[] {
    const players = this._playerTracking.players(this._mediaId()).map((p) => ({ value: String(p.id), label: p.label }));
    return players.some((p) => p.value === current) ? players : [{ value: current, label: `Jugador ${current} (ya no está)` }, ...players];
  }

  protected addPlayerOptions(control: BuiltControl): SelectOption[] {
    const values = this.trackValues(control);
    const used = new Set(values);
    const players = this._playerTracking.players(this._mediaId());
    if (!players.length) return [{ value: '', label: 'Sin tracking de jugadores: procesa el clip o un tramo' }];
    // Un polígono puede volver a su primer jugador para cerrarse (como la referencia).
    return [{ value: '', label: control.def.label }, ...players.map((p) => ({ value: String(p.id), label: p.label, disabled: used.has(String(p.id)) && !(String(p.id) === values[0] && values.length > 2) }))];
  }

  protected addTrack(control: BuiltControl, trackId: string): void {
    if (!trackId) return;
    this._setTracks(control.dataId, [...this.trackValues(control), trackId]);
  }

  protected setTrack(control: BuiltControl, index: number, trackId: string): void {
    const values = this.trackValues(control);
    if (!trackId || values[index] === trackId) return;
    values[index] = trackId;
    this._setTracks(control.dataId, values);
  }

  private _setTracks(dataId: string, values: string[]): void {
    const target = this.session.target();
    if (!target) return;
    try {
      this._editor.setTrackIds(target, dataId, values);
      this.error.set('');
    } catch (error) {
      this.error.set(error instanceof Error ? error.message : String(error));
    }
  }

  protected addOptions(control: BuiltControl): SelectOption[] {
    const kind = transitionKindOfList(control.def.id);
    const item = this._item(control.dataId);
    if (!kind || !item) return [];
    const used = new Set(this.listValues(control).map((v) => v.id));
    return [
      { value: '', label: control.def.label },
      ...transitionChoices(item, kind).map((choice) => ({ value: choice.id, label: transitionName(choice.id), disabled: used.has(choice.id) })),
    ];
  }

  protected variableGroups(control: BuiltControl): TextVariableGroup[] {
    return textVariableGroups(String(getAt(this._item(control.dataId)?.options, 'text')?.text ?? ''));
  }

  protected isFavoriteId(dataId: string, id: string): boolean {
    const item = this._item(dataId);
    return !!item && this._visualizations.favoritesOf(this.session.items(), item).includes(id);
  }

  protected hasFavoriteVariable(control: BuiltControl, variable: TextVariableGroup): boolean {
    return variable.controls.some((sub) => this.isFavoriteId(control.dataId, sub.id));
  }

  // -- Edición -------------------------------------------------------------------------

  /** Protocolo de los controles: vista previa sin guardar y un guardado al final. */
  private _apply(dataId: string, key: string, phase: EditEvent<unknown>['phase'], changes: () => { path: string; value: unknown }[]): void {
    const target = this.session.target();
    if (!target) return;
    if (phase === 'start') {
      this._pending = { dataId, key };
      return;
    }
    if (phase === 'cancel') {
      this._pending = null;
      this.session.previewItem(null);
      return;
    }
    try {
      if (phase === 'preview') {
        this._pending ??= { dataId, key };
        const next = this._editor.buildOptions(target, dataId, changes());
        this.session.previewItem(next.find((v) => v._id === dataId) ?? null);
      } else {
        this._pending = null;
        this.session.previewItem(null);
        this._editor.updateOptions(target, dataId, changes());
      }
      this.error.set('');
    } catch (error) {
      this.session.previewItem(null);
      this.error.set(error instanceof Error ? error.message : String(error));
    }
  }

  protected onEdit(control: BuiltControl, event: EditEvent<unknown>): void {
    this._apply(control.dataId, control.key, event.phase, () => [{ path: control.path, value: writeControl(control.def, getAt(this._saved(control.dataId)?.options, control.path), event.value) }]);
  }

  protected toggleGroup(group: BuiltGroup, checked: boolean): void {
    this._apply(group.dataId, group.key, 'end', () => [{ path: group.def.id, value: { ...(getAt(this._saved(group.dataId)?.options, group.def.id) ?? {}), checked } }]);
  }

  private _listChange(control: BuiltControl, values: RendererAnimation[]) {
    return [{ path: control.path, value: { ...(getAt(this._saved(control.dataId)?.options, control.path) ?? {}), values } }];
  }

  protected onTransitionEdit(control: BuiltControl, index: number, sub: SettingsControl, event: EditEvent<unknown>): void {
    this._apply(control.dataId, `${control.key}|${index}|${sub.id}`, event.phase, () => {
      const list = [...(readControl(control.def, getAt(this._saved(control.dataId)?.options, control.path)) as RendererAnimation[])];
      const animation = list[index];
      list[index] = writeTransitionRaw(animation, sub.id, writeControl(sub, readTransitionRaw(animation, sub.id), event.value));
      return this._listChange(control, list);
    });
  }

  protected addTransition(control: BuiltControl, id: string): void {
    const kind = transitionKindOfList(control.def.id);
    const item = this._item(control.dataId);
    const choice = kind && item ? transitionChoices(item, kind).find((v) => v.id === id) : null;
    if (!choice) return;
    this._apply(control.dataId, control.key, 'end', () => [...this._listChange(control, [...this.listValues(control), newTransition(choice)])]);
  }

  protected onVariableEdit(control: BuiltControl, variable: TextVariableGroup, sub: SettingsControl, event: EditEvent<unknown>): void {
    this._apply(control.dataId, `${control.key}|${sub.id}`, event.phase, () => {
      const raw = getAt(this._saved(control.dataId)?.options, 'text') ?? {};
      const text = updateTextVariable(String(raw.text ?? ''), variable, { ...variable.values, [sub.id]: event.value }, this._units());
      return [{ path: 'text', value: { ...raw, text } }];
    });
  }

  private _units() {
    return { speedUnit: this._canvas.speedUnit(), distanceUnit: this._canvas.distanceUnit() };
  }

  /** Elegir un archivo: la imagen de la forma ajusta su tamaño a la proporción (como la referencia). */
  protected async choosePath(control: BuiltControl): Promise<void> {
    const path = await this._dialogs.showOpenDialog('Elegir imagen', [{ name: 'Imágenes', extensions: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'apng', 'bmp', 'svg'] }]);
    if (!path) return;
    const saved = this._saved(control.dataId);
    if (!saved?.options) return;
    if (control.path === 'image') {
      const options = structuredClone(saved.options);
      applyChosenImage(options, { path, ...(await imageDimensions(path)) });
      this._apply(control.dataId, control.key, 'end', () => ['image', 'imageSize', 'size'].map((key) => ({ path: key, value: options[key] })));
    } else {
      this._apply(control.dataId, control.key, 'end', () => [{ path: control.path, value: writeControl(control.def, getAt(saved.options, control.path), path) }]);
    }
  }

  // -- Favoritos --------------------------------------------------------------------------

  /** Como la referencia: los ★ se guardan en el dibujo y, si salió de una visualización, en ella (para todas sus copias). */
  private _setFavorites(dataId: string, change: (favorites: string[]) => string[]): void {
    const target = this.session.target();
    const item = this._saved(dataId);
    if (!target || !item) return;
    try {
      const items = this._editor.items(target);
      const next = [...new Set(change([...this._visualizations.favoritesOf(items, item)]))];
      const presetId = item.presetAnnotationId ? this._visualizations.rootPresetId(items, item._id) : null;
      if (presetId) this._visualizations.updatePresetFavorites(presetId, item.presetAnnotationId!, next);
      this._editor.setFavorites(target, dataId, next);
    } catch (error) {
      this.error.set(error instanceof Error ? error.message : String(error));
    }
  }

  protected toggleFavorite(control: BuiltControl): void {
    this._setFavorites(control.dataId, (favorites) => (control.favorite ? favorites.filter((id) => id !== control.def.id && id !== control.path) : [...favorites, control.def.id]));
  }

  /** Como la referencia: el primer favorito de una variable marca también la sección; el último la desmarca. */
  protected toggleVariableFavorite(control: BuiltControl, id: string): void {
    this._setFavorites(control.dataId, (favorites) => {
      const on = favorites.includes(id);
      let next = on ? favorites.filter((v) => v !== id) : [...favorites, id];
      const variableIds = new Set(this.variableGroups(control).flatMap((g) => g.controls.map((c) => c.id)));
      const any = next.some((v) => variableIds.has(v));
      next = next.filter((v) => v !== control.def.id);
      if (any) next.push(control.def.id);
      return next;
    });
  }

  // -- Menús ------------------------------------------------------------------------------

  private _open(event: MouseEvent, items: SettingsMenuItem[], handle: (id: string) => void): void {
    event.preventDefault();
    event.stopPropagation();
    const toElement = (item: SettingsMenuItem, i: number): ContextMenuElement =>
      item.separator ? { id: ContextMenuSeparator, label: '' } : { id: item.id ?? `item-${i}`, label: item.label ?? '', checked: item.checked, children: item.children?.filter((c) => !c.hide).map((child, index) => toElement(child, index)) };
    const visible = items.filter((item) => !item.hide);
    // Sin separadores sueltos al principio, al final ni repetidos.
    const clean = visible.filter((item, i) => !item.separator || (i > 0 && i < visible.length - 1 && !visible[i - 1].separator));
    if (!clean.length) return;
    this._menu.open(event.clientX, event.clientY, { id: 'menu', label: 'Menú', children: clean.map((item, index) => toElement(item, index)) }, (id) => handle(id));
  }

  /** Menú común + favoritos + el del control (si el suyo no empieza con separador, lo reemplaza), como la referencia. */
  private _menuFor(def: { menu?: SettingsMenuItem[]; fillMenu?: { rule: string } }, favorite: boolean | null, isGroup: boolean, ctx: SettingsContext, disabled: boolean): SettingsMenuItem[] {
    const own = def.menu ?? [];
    const common: SettingsMenuItem[] = [{ id: 'reset', label: 'Reiniciar' }];
    const favorites: SettingsMenuItem[] = favorite === null ? [] : [
      { separator: true },
      { id: 'add-to-favorites', label: 'Añadir a Favoritos', hide: isGroup ? false : favorite },
      { id: 'remove-from-favorites', label: 'Eliminar de Favoritos', hide: isGroup ? false : !favorite },
    ];
    let menu = own.length && !own[0].separator ? structuredClone(own) : [...common, ...favorites, ...structuredClone(own)];
    menu = fillMenu(def.fillMenu?.rule, menu, ctx, { disabled });
    return menu;
  }

  protected openControlMenu(event: MouseEvent, control: BuiltControl): void {
    const ctx = this._context(control.dataId);
    if (!ctx || control.def.hideMenu) return;
    this._open(event, this._menuFor(control.def, control.favorite, false, ctx, control.disabled), (id) => {
      const current = getAt(this._saved(control.dataId)?.options, control.path);
      if (this._run(menuClick(control.def.onClickMenu?.rule, id, ctx, current), control.dataId)) return;
      if (id === 'reset') this._reset(control.dataId, [control.path]);
      else if (id === 'add-to-favorites') this._setFavorites(control.dataId, (f) => [...f, control.def.id]);
      else if (id === 'remove-from-favorites') this._setFavorites(control.dataId, (f) => f.filter((v) => v !== control.def.id && v !== control.path));
    });
  }

  protected openItemMenu(event: MouseEvent, control: BuiltControl, index: number): void {
    const ctx = this._context(control.dataId);
    if (!ctx) return;
    this._open(event, structuredClone(control.def.menu ?? []), (id) => {
      const action = menuClick(control.def.onClickMenu?.rule, id, ctx, null, index);
      if (control.def.id === 'trackIds') {
        const values = this.trackValues(control);
        if (action?.kind === 'remove-item') {
          this._setTracks(control.dataId, values.filter((_, i) => i !== action.index));
        } else if (id === 'rename-track') {
          const target = this.session.target();
          const trackId = Number(values[index]);
          const current = this._playerTracking.playerName(this._mediaId(), trackId) ?? '';
          const name = target ? window.prompt(`Nombre o dorsal del jugador ${trackId}:`, current) : null;
          if (target && name !== null) void this._playerTracking.rename(target, trackId, name).catch((error) => this.error.set(String(error)));
        }
        return;
      }
      if (action?.kind === 'remove-item') {
        this._apply(control.dataId, control.key, 'end', () => this._listChange(control, this.listValues(control).filter((_, i) => i !== action.index)));
      }
    });
  }

  protected openGroupMenu(event: MouseEvent, group: BuiltGroup): void {
    const ctx = this._context(group.dataId);
    if (!ctx || group.def.hideMenu) return;
    this._open(event, this._menuFor(group.def, false, true, ctx, group.disabled), (id) => {
      if (this._run(menuClick(group.def.onClickMenu?.rule, id, ctx, null), group.dataId)) return;
      const ids = group.controls.map((c) => c.def.id);
      if (id === 'reset') this._reset(group.dataId, [...group.controls.map((c) => c.path), group.def.id]);
      else if (id === 'add-to-favorites') this._setFavorites(group.dataId, (f) => [...new Set([...f, ...ids])]);
      else if (id === 'remove-from-favorites') this._setFavorites(group.dataId, (f) => f.filter((v) => !ids.includes(v)));
    });
  }

  protected openVariableMenu(event: MouseEvent, control: BuiltControl, variable: TextVariableGroup, sub?: SettingsControl): void {
    const ids = sub ? [sub.id] : variable.controls.map((c) => c.id);
    const favorite = ids.every((id) => this.isFavoriteId(control.dataId, id));
    this._open(event, [
      { id: 'reset', label: 'Reiniciar' },
      { separator: true },
      { id: 'add-to-favorites', label: 'Añadir a Favoritos', hide: !!sub && favorite },
      { id: 'remove-from-favorites', label: 'Eliminar de Favoritos', hide: !!sub && !favorite },
    ], (id) => {
      if (id === 'reset') {
        const defaults = textVariableDefaults(variable);
        const values = sub ? { ...variable.values, [sub.id]: defaults[sub.id] } : defaults;
        this._apply(control.dataId, control.key, 'end', () => {
          const raw = getAt(this._saved(control.dataId)?.options, 'text') ?? {};
          return [{ path: 'text', value: { ...raw, text: updateTextVariable(String(raw.text ?? ''), variable, values, this._units()) } }];
        });
      } else if (id === 'add-to-favorites') {
        this._setFavorites(control.dataId, (f) => [...new Set([...f, ...ids, control.def.id])]);
      } else if (id === 'remove-from-favorites') {
        this._setFavorites(control.dataId, (f) => {
          const next = f.filter((v) => !ids.includes(v));
          const variableIds = new Set(this.variableGroups(control).flatMap((g) => g.controls.map((c) => c.id)));
          return next.some((v) => variableIds.has(v)) ? next : next.filter((v) => v !== control.def.id);
        });
      }
    });
  }

  /** Aplica lo que pidió una regla de menú; `true` si la atendió. */
  private _run(action: SettingsAction | null, dataId: string): boolean {
    if (!action) return false;
    const target = this.session.target();
    if (!target) return true;
    try {
      if (action.kind === 'set') this._editor.updateOptions(target, dataId, [{ path: action.path, value: action.value }]);
      else if (action.kind === 'convert-group') this._convertGroup(dataId, action.to);
      this.error.set('');
    } catch (error) {
      this.error.set(error instanceof Error ? error.message : String(error));
    }
    return true;
  }

  private _convertGroup(id: string, to: AnnotationType): void {
    const target = this.session.target();
    if (!target) return;
    const selected = this.session.selection();
    const next = this._editor.convertGroup(target, id, to as AnnotationType.Group | AnnotationType.Video);
    // Sigue seleccionado lo mismo (el grupo nuevo si era el grupo).
    this.session.select(selected.map((v) => (v === id ? next : v)));
  }

  /** «Reiniciar», como la referencia: vuelve a los valores con que se creó. */
  private _reset(dataId: string, paths: readonly string[]): void {
    const saved = this._saved(dataId);
    if (!saved) return;
    const original = saved.originalOptions ?? defaultItemOptions(saved.innerType);
    if (!original) return;
    const changes = paths.flatMap((path) => {
      const value = getAt(original, path);
      return value === undefined ? [] : [{ path, value: structuredClone(value) }];
    });
    if (changes.length) this._apply(dataId, `${dataId}|reset`, 'end', () => changes);
  }

  // -- Encabezados -------------------------------------------------------------------------

  protected buttonDisabled(group: BuiltGroup): boolean {
    // El croma se configura en las opciones del lienzo; el tracking todavía no está.
    return group.def.button !== 'ChromaKeyButtonComponent' || group.disabled;
  }

  protected buttonTitle(group: BuiltGroup): string {
    return group.def.button === 'ChromaKeyButtonComponent' ? 'Colores del césped que se recortan' : 'Disponible cuando esté el tracking';
  }

  protected onGroupButton(group: BuiltGroup): void {
    if (group.def.button === 'ChromaKeyButtonComponent') this._layout.reveal('canvas-options');
  }

  /** Ayuda bajo el encabezado, como la referencia (con enlaces a la acción). */
  protected hint(group: BuiltGroup): { text: string; action?: () => void }[] | null {
    const selected = this.item();
    const hint = group.def.hint;
    if (!selected || !hint) return null;
    const items = this.session.items();
    const parent = selected.parentId ? items.find((v) => v._id === selected.parentId) ?? null : null;
    if (hint === 'StandardGroupHintComponent') {
      if (selected.type !== AnnotationType.Group) return null;
      const parts: { text: string; action?: () => void }[] = [{ text: 'Estos atributos son controlados independientemente en cada componente. ' }];
      if (items.filter((v) => v.parentId === selected._id).every((v) => v.type !== AnnotationType.Group)) {
        parts.push({ text: 'Si prefieres controlarlos de forma independiente en cada componente, cambia el estado a ' }, { text: 'Grupo Enlazado', action: () => this._convertGroup(selected._id, AnnotationType.Video) }, { text: '.' });
      }
      return parts;
    }
    const parts: { text: string; action?: () => void }[] = [];
    // Antepasado enlazado que controla esto.
    let ancestor: AnnotationDocument | null = parent;
    while (ancestor?.parentId) {
      const next = items.find((v) => v._id === ancestor!.parentId);
      if (!next || next.type !== AnnotationType.Video) break;
      ancestor = next;
    }
    if (ancestor && ancestor.type === AnnotationType.Video) {
      const owner = ancestor;
      parts.push({ text: 'Estos atributos son controlados por el grupo: ' }, { text: owner.name || 'Grupo', action: () => this.session.select([owner._id]) }, { text: ', por lo que no pueden ser modificados. ' });
    }
    if (parent && !parent.parentId && parent.type === AnnotationType.Video && parent.innerType === VideoComponentType.Group) {
      parts.push({ text: 'Si prefieres controlarlos de forma independiente en cada componente, cambia el estado a ' }, {
        text: 'Grupo Estándar', action: () => {
          this._convertGroup(parent._id, AnnotationType.Group);
          this.session.select([selected._id]);
        },
      }, { text: '.' });
    }
    if (hint === 'FieldTrackingHintComponent' && !this._env().hasCalibration) {
      parts.push({ text: 'Si necesitas añadir distancia, velocidad o perspectiva 3D, ve a los Ajustes de Tracking de Campo para procesarlo (próximamente en Tobby).' });
    }
    return parts.length ? parts : null;
  }
}
