import { Component, computed, effect, forwardRef, inject, input, signal, untracked } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { VideoComponentType } from '../../core/models/rendering/video-component-type.model';
import { commonOptionFields, drawingOptionFields, drawingOptionValue, type DrawingOptionField, type DrawingOptionValue } from '../../core/services/rendering/drawing-option-fields';
import { FileDialogService } from '../../core/services/file-dialog.service';
import { AnnotationEditorService, DrawingProperties, drawingComponents, drawingProperties, drawingStyleFields, isEditableDrawing } from '../../core/services/rendering/annotation-editor.service';
import { MaxTransitionMs, MinTransitionMs, TransitionKinds, transitionLabel, transitionPresets, transitionState, type TransitionKind, type TransitionState } from '../../core/services/rendering/drawing-transitions';
import type { RendererAnimation } from '../../core/services/rendering/animations/renderer-animation-engine';
import { DrawingSessionService } from '../../core/services/rendering/drawing-session.service';
import { NumberWheelDirective } from '../../shared/number-wheel.directive';
import { ColorFieldComponent, NumberFieldComponent, PositionFieldComponent, SelectFieldComponent, type ColorValue, type EditEvent, type PositionValue } from '../../core/components/controls';

/** Nombre corto de cada tipo, para la lista de componentes de un grupo. */
const ComponentKindLabels: Partial<Record<VideoComponentType, string>> = {
  [VideoComponentType.Ring]: 'Anillo', [VideoComponentType.Halo]: 'Foco', [VideoComponentType.Radar]: 'Radar', [VideoComponentType.Circle]: 'Círculo',
  [VideoComponentType.ShapePlanar]: 'Rectángulo', [VideoComponentType.Line]: 'Línea', [VideoComponentType.Polygon]: 'Polígono', [VideoComponentType.Freehand]: 'Mano alzada',
  [VideoComponentType.Text]: 'Texto', [VideoComponentType.Sprite]: 'Imagen', [VideoComponentType.Shape3d]: 'Forma 3D', [VideoComponentType.Magnifier]: 'Lupa',
  [VideoComponentType.Dragger]: 'Arrastrador',
};

/** Tipos con puntos que se pueden agregar o quitar. */
const PointTypes: readonly VideoComponentType[] = [VideoComponentType.Line, VideoComponentType.Polygon, VideoComponentType.Freehand];

/**
 * Propiedades del dibujo seleccionado: nombre, colores, grosor, escala,
 * tiempos y lo propio de cada tipo (texto, imagen, puntos). Cada control
 * muestra el cambio en el lienzo mientras se ajusta y lo guarda al terminar,
 * en un solo paso de deshacer.
 *
 * Si lo seleccionado es un grupo (una visualización armada), como en la
 * referencia se muestra su transformación y, debajo, cada componente con sus
 * propios ajustes. Cada componente usa este mismo inspector en modo compacto
 * (`itemId` + `compact`), así no hace falta bajar pieza por pieza en la lista.
 */
@Component({
  selector: 'app-annotation-inspector',
  host: { '[class.compact]': 'compact()' },
  imports: [FormsModule, NgTemplateOutlet, NumberWheelDirective, ColorFieldComponent, NumberFieldComponent, PositionFieldComponent, SelectFieldComponent, forwardRef(() => AnnotationInspectorComponent)],
  template: `
    <section aria-label="Inspector de dibujos">
      @if (!itemId()) {
        @if (session.selection().length > 1) {
          <p>Hay {{ session.selection().length }} dibujos seleccionados. Selecciona uno solo para editar sus propiedades.</p>
        } @else if (!selected()) {
          <p>Selecciona un dibujo en el lienzo o en la lista.</p>
        }
      }
      @if (selected(); as item) {
        @if (isGroup()) { <h4 class="section-title">Transformación</h4> }
        <div class="properties">
          @if (!compact()) {
            <label class="text-field">Nombre <input [value]="draft().name" (change)="commitText('name', $any($event.target).value)"></label>
          }
          @if (fields().color) {
            <app-color-field label="Color" [value]="{ color: draft().color, opacity: draft().opacity }" (edit)="onEdit($event, colorPatch)" />
          }
          @if (fields().border) {
            <app-color-field [label]="borderLabel()" [value]="{ color: draft().borderColor, opacity: draft().borderOpacity }" (edit)="onEdit($event, borderPatch)" />
          }
          @if (fields().thickness) {
            <app-number-field [label]="thicknessLabel()" [value]="draft().thickness" [min]="0" [max]="20" [step]="0.1" [slider]="true" (edit)="onEdit($event, thicknessPatch)" />
          }
          @if (isText()) {
            <label class="wide text-field">Texto <textarea rows="2" [value]="draft().text ?? ''" (input)="previewText($any($event.target).value)" (change)="commitText('text', $any($event.target).value)"></textarea></label>
            <app-number-field label="Tamaño de letra" [value]="draft().fontSize ?? 0.1" [min]="0.01" [max]="4" [step]="0.005" (edit)="onEdit($event, fontSizePatch)" />
          }
          @if (!compact()) {
            <app-number-field label="Escala horizontal" unit="%" [value]="draft().scaleX" [min]="1" [max]="1000" [step]="1" (edit)="onEdit($event, scaleXPatch)" />
            <app-number-field label="Escala vertical" unit="%" [value]="draft().scaleY" [min]="1" [max]="1000" [step]="1" (edit)="onEdit($event, scaleYPatch)" />
            <app-number-field label="Giro" unit="°" [value]="draft().rotation" [min]="-360" [max]="360" [step]="1" (edit)="onEdit($event, rotationPatch)" />
            <app-position-field [value]="{ x: draft().x, y: draft().y }" (edit)="onEdit($event, positionPatch)" />
            @if (!isGroup()) {
              <app-number-field label="Inicio" unit="s" [value]="draft().start" [min]="0" [step]="0.001" (edit)="onEdit($event, startPatch)" />
              <app-number-field label="Fin" unit="s" [value]="draft().end" [min]="0" [step]="0.001" (edit)="onEdit($event, endPatch)" />
            }
          }
        </div>
        @if (specificFields().length) {
          @if (compact()) {
            <ng-container *ngTemplateOutlet="fieldList; context: { $implicit: specificFields(), item }" />
          } @else {
            <details open class="specific">
              <summary>Ajustes de {{ item.name || 'este dibujo' }}</summary>
              <ng-container *ngTemplateOutlet="fieldList; context: { $implicit: specificFields(), item }" />
            </details>
          }
        }
        @if (components().length) {
          <details open class="specific components">
            <summary>Componentes ({{ components().length }})</summary>
            @for (component of components(); track component.item._id) {
              @if (isEditable(component.item)) {
                <details class="component" [style.margin-left.rem]="(component.depth - 1) * 0.8" [open]="component.depth === 1 && components().length <= 4">
                  <summary>{{ component.item.name || 'Componente' }} <span class="kind">· {{ kindLabel(component.item) }}</span></summary>
                  <app-annotation-inspector [itemId]="component.item._id" [compact]="true" />
                </details>
              }
            }
          </details>
        }
        @if (!compact()) {
        <details class="specific">
          <summary>Ajustes generales</summary>
          <ng-container *ngTemplateOutlet="fieldList; context: { $implicit: commonFields(), item }" />
          <div class="properties">
            <!-- La perspectiva funciona en el motor, pero al activarla la posición pasa a coordenadas de cancha: falta convertirla. -->
            <label class="toggle unavailable" title="Falta convertir la posición de pantalla a la cancha calibrada">
              <input type="checkbox" disabled [checked]="!!item.options?.['is3d']?.checked"> Perspectiva 3D sobre el césped <em>· próximamente</em></label>
          </div>
          <fieldset class="tracking unavailable" disabled title="Disponible cuando esté el tracking automático">
            <legend>Tracking <em>· próximamente</em></legend>
            <label class="toggle"><input type="checkbox" [checked]="false"> Seguir a un jugador</label>
            <label>Jugador <select><option>Sin jugadores</option></select></label>
            <label>Anclaje al jugador X <input type="number" value="0"></label>
            <label>Anclaje al jugador Y <input type="number" value="0"></label>
            <label class="toggle"><input type="checkbox" [checked]="false"> Soltar la posición del jugador</label>
          </fieldset>
        </details>
        <details class="specific">
          <summary>Transiciones y animación</summary>
          @for (group of transitionKinds; track group.kind) {
            <div class="transition">
              <label class="toggle"><input type="checkbox" [checked]="transitions()[group.kind].enabled" [disabled]="locked()"
                (change)="setTransitionsEnabled(group.kind, $any($event.target).checked)"> <strong>{{ group.label }}</strong></label>
              @for (animation of transitions()[group.kind].list; track $index) {
                <div class="transition-row">
                  <span>{{ label(animation) }}</span>
                  <label class="inline">Duración <input type="number" [min]="minMs" [max]="maxMs" step="50" [value]="animation.duration ?? 0" [disabled]="locked()"
                    (change)="setTransitionDuration(group.kind, $index, +$any($event.target).value)"> ms</label>
                  <button type="button" [disabled]="locked()" (click)="removeTransition(group.kind, $index)">Quitar</button>
                </div>
              } @empty {
                <span class="hint inline-hint">Sin efectos</span>
              }
              <label class="inline">Agregar
                <select [disabled]="locked()" (change)="addTransition(group.kind, $any($event.target).value); $any($event.target).value = ''">
                  <option value="">Elegir efecto…</option>
                  @for (option of presets(group.kind); track option.id) { <option [value]="option.id">{{ option.label }}</option> }
                </select></label>
            </div>
          }
        </details>
        <p class="hint">Los cambios se ven mientras ajustas y se guardan al soltar, pulsar Enter o salir del campo. Escape los descarta.</p>
        }
        <div class="extra">
          <label><input type="checkbox" [checked]="item.options?.['isVisible']?.checked !== false" (change)="toggleVisible($any($event.target).checked)">
            Visible</label>
          @if (!compact()) {
            <label><input type="checkbox" [checked]="!!item.options?.['isChromaKey']?.checked" (change)="toggleChromaKey($any($event.target).checked)">
              Por debajo de los jugadores (chroma key)</label>
            <label><input type="checkbox" [checked]="!!item.options?.['isLocked']?.checked" (change)="toggleLocked($any($event.target).checked)">
              Bloqueado</label>
          }
          @if (isImage()) {
            <span>Imagen: {{ imagePath() || 'sin elegir' }}</span>
            <button type="button" (click)="chooseImage()">Cambiar imagen…</button>
          }
          @if (hasPoints()) {
            <label>Punto <input type="number" min="1" [max]="pointCount()" [(ngModel)]="pointNumber" name="point"></label>
            <button type="button" (click)="editPoint('insert')">Agregar punto después</button>
            <button type="button" [disabled]="pointCount() <= minPoints()" (click)="editPoint('remove')">Quitar punto</button>
            <span class="hint">{{ pointCount() }} puntos</span>
          }
        </div>
      }
      @if (error()) { <p role="alert">{{ error() }}</p> }
    </section>
    <ng-template #fieldList let-fields let-item="item">
      <div class="properties">
              @for (field of fields; track field.key) {
                @if (field.kind !== 'boolean' && specificValue(field) !== null) {
                  <div class="specific-field" [title]="field.hint ?? ''">
                  @switch (field.kind) {
                    @case ('number') {
                      <app-number-field [label]="field.label" [value]="$any(specificValue(field))" [min]="field.min!" [max]="field.max!"
                        [step]="field.step!" [slider]="true" [disabled]="!!item.options?.['isLocked']?.checked"
                        (edit)="onSpecificEdit(field, $event)" />
                    }
                    @case ('select') {
                      <app-select-field [label]="field.label" [value]="$any(specificValue(field))" [options]="field.choices!"
                        [disabled]="!!item.options?.['isLocked']?.checked" (edit)="onSpecificEdit(field, $event)" />
                    }
                  }
                  @if (field.hint) { <small class="hint">{{ field.hint }}</small> }
                  </div>
                } @else if (field.kind === 'boolean') {
                  <label class="toggle"><input type="checkbox" [checked]="specificValue(field) === true"
                    [disabled]="!!item.options?.['isLocked']?.checked" (change)="setSpecificBoolean(field, $any($event.target).checked)">
                    {{ field.label }}</label>
                }
              }
      </div>
    </ng-template>
  `,
  styles: `
    section { padding: .5rem; }
    .properties, .extra { display: flex; flex-wrap: wrap; gap: .5rem .75rem; margin-top: .5rem; align-items: end; }
    .extra { align-items: center; }
    label { display: flex; flex-direction: column; gap: .2rem; }
    .extra label { flex-direction: row; align-items: center; }
    .wide { flex-basis: 100%; }
    textarea { font: inherit; width: 100%; box-sizing: border-box; }
    .extra input[type=number] { width: 5rem; }
    .text-field input { margin: 0; }
    .specific { flex-basis: 100%; margin-top: .65rem; border-top: 1px solid #cbd8d4; padding-top: .5rem; }
    .specific summary { cursor: pointer; font-weight: 600; }
    .toggle { align-self: end; flex-direction: row; align-items: center; }
    .hint { font-size: .85rem; opacity: .8; }
    .specific-field { display: flex; flex-direction: column; gap: .15rem; }
    .specific-field small { max-width: 14rem; }
    .unavailable { opacity: .55; cursor: not-allowed; }
    .tracking { display: flex; flex-wrap: wrap; gap: .5rem .75rem; align-items: end; margin-top: .5rem; border: 1px solid #cbd8d4; border-radius: 4px; }
    .tracking input[type=number] { width: 5rem; }
    .transition { display: flex; flex-direction: column; gap: .3rem; margin-top: .6rem; }
    .transition-row { display: flex; flex-wrap: wrap; gap: .5rem; align-items: center; padding-left: 1.4rem; }
    .transition-row input { width: 5.5rem; }
    .inline { flex-direction: row; align-items: center; gap: .35rem; }
    .transition > .inline, .inline-hint { padding-left: 1.4rem; }
    .section-title { margin: .2rem 0 0; font-size: .95rem; }
    .component { margin-top: .4rem; border-left: 3px solid #cbd8d4; padding-left: .5rem; }
    .component > summary { cursor: pointer; }
    .component .kind { font-weight: 400; opacity: .7; }
    :host(.compact) section { padding: 0; }
  `,
})
export class AnnotationInspectorComponent {
  protected readonly editor = inject(AnnotationEditorService);
  protected readonly session = inject(DrawingSessionService);
  private readonly _dialogs = inject(FileDialogService);
  /** Dibujo fijo a editar (un componente de un grupo); sin él, se edita lo seleccionado. */
  readonly itemId = input<string | null>(null);
  /** Sólo los ajustes propios del dibujo (para los componentes de un grupo). */
  readonly compact = input(false);
  protected readonly selected = computed(() => {
    const fixed = this.itemId();
    const ids = fixed ? [fixed] : this.session.selection();
    return ids.length === 1 ? (this.session.items().find((item) => item._id === ids[0] && isEditableDrawing(item)) ?? null) : null;
  });
  protected readonly isGroup = computed(() => this.selected()?.innerType === VideoComponentType.Group);
  /** Componentes del grupo seleccionado (vacío si no es un grupo o si es un componente). */
  protected readonly components = computed(() => {
    const item = this.selected();
    return item && !this.compact() && item.innerType === VideoComponentType.Group ? drawingComponents(this.session.items(), item._id) : [];
  });
  protected isEditable(item: Parameters<typeof isEditableDrawing>[0]): boolean {
    return isEditableDrawing(item) && item.innerType !== VideoComponentType.Group;
  }
  protected kindLabel(item: { innerType: VideoComponentType }): string {
    return ComponentKindLabels[item.innerType] ?? 'Dibujo';
  }
  protected readonly fields = computed(() => drawingStyleFields(this.selected()?.innerType ?? VideoComponentType.Group));
  protected readonly specificFields = computed(() => drawingOptionFields(this.selected()?.innerType ?? VideoComponentType.Group));
  protected readonly commonFields = computed(() => commonOptionFields(this.selected()?.options));
  protected readonly locked = computed(() => !!this.selected()?.options?.['isLocked']?.checked);
  protected readonly transitionKinds = TransitionKinds;
  protected readonly minMs = MinTransitionMs;
  protected readonly maxMs = MaxTransitionMs;
  protected readonly transitions = computed(() => {
    const options = this.selected()?.options ?? {};
    return { In: transitionState(options, 'In'), Out: transitionState(options, 'Out'), Loop: transitionState(options, 'Loop') } as Record<TransitionKind, TransitionState>;
  });
  protected presets(kind: TransitionKind) { return transitionPresets(this.selected()?.innerType ?? VideoComponentType.Group, kind); }
  protected label(animation: RendererAnimation): string { return transitionLabel(animation); }
  private readonly specificDraft = signal<{ id: string; key: string; value: DrawingOptionValue } | null>(null);
  private specificEdit: { id: string; key: string } | null = null;
  protected readonly isText = computed(() => this.selected()?.innerType === VideoComponentType.Text);
  protected readonly isImage = computed(() => this.selected()?.innerType === VideoComponentType.Sprite);
  protected readonly hasPoints = computed(() => PointTypes.includes(this.selected()?.innerType ?? VideoComponentType.Group));
  protected readonly pointCount = computed(() => (this.selected()?.options?.['points'] as unknown[] | undefined)?.length ?? 0);
  protected readonly minPoints = computed(() => (this.selected()?.innerType === VideoComponentType.Polygon ? 3 : 2));
  protected readonly imagePath = computed(() => (this.selected()?.options?.['sprite']?.path as string | undefined) ?? '');
  protected readonly borderLabel = computed(() => {
    switch (this.selected()?.innerType) {
      case VideoComponentType.Text:
        return 'Color del contorno';
      case VideoComponentType.Polygon:
        return 'Color del relleno';
      case VideoComponentType.Halo:
        return 'Color del aro';
      case VideoComponentType.Magnifier:
        return 'Color de la sombra';
      default:
        return 'Color del borde';
    }
  });
  /** El control común de grosor guarda cosas distintas según el tipo. */
  protected readonly thicknessLabel = computed(() => {
    switch (this.selected()?.innerType) {
      case VideoComponentType.Line:
      case VideoComponentType.Polygon:
      case VideoComponentType.Freehand:
        return 'Ancho';
      case VideoComponentType.Circle:
      case VideoComponentType.ShapePlanar:
        return 'Grosor del borde';
      case VideoComponentType.Ring:
        return 'Ancho del aro';
      default:
        return 'Grosor relativo';
    }
  });
  protected readonly error = signal('');
  protected readonly draft = signal<DrawingProperties>({ name: '', color: '#ffffff', borderColor: '#ffffff', opacity: 100, borderOpacity: 100, x: 0, y: 0, thickness: 1, scaleX: 100, scaleY: 100, rotation: 0, start: 0, end: 5 });
  protected pointNumber = 1;
  /** Gesto en curso: a qué dibujo va y desde qué valores (aunque cambie la selección). */
  private _edit: { id: string; base: DrawingProperties } | null = null;
  private _draftId: string | null = null;

  protected readonly colorPatch = (v: ColorValue): Partial<DrawingProperties> => ({ color: v.color, opacity: v.opacity });
  protected readonly borderPatch = (v: ColorValue): Partial<DrawingProperties> => ({ borderColor: v.color, borderOpacity: v.opacity });
  protected readonly thicknessPatch = (v: number): Partial<DrawingProperties> => ({ thickness: v });
  protected readonly fontSizePatch = (v: number): Partial<DrawingProperties> => ({ fontSize: v });
  protected readonly scaleXPatch = (v: number): Partial<DrawingProperties> => ({ scaleX: v });
  protected readonly scaleYPatch = (v: number): Partial<DrawingProperties> => ({ scaleY: v });
  protected readonly rotationPatch = (v: number): Partial<DrawingProperties> => ({ rotation: v });
  protected readonly positionPatch = (v: PositionValue): Partial<DrawingProperties> => ({ x: v.x, y: v.y });
  protected readonly startPatch = (v: number): Partial<DrawingProperties> => ({ start: v });
  protected readonly endPatch = (v: number): Partial<DrawingProperties> => ({ end: v });
  protected specificValue(field: DrawingOptionField): DrawingOptionValue | null {
    const item = this.selected();
    if (!item) return null;
    const draft = this.specificDraft();
    return draft?.id === item._id && draft.key === field.key ? draft.value : drawingOptionValue(item.options!, field);
  }

  protected onSpecificEdit(field: DrawingOptionField, event: EditEvent<number | string>): void {
    const item = this.selected();
    const target = this.session.target();
    if (event.phase === 'start') {
      if (item) this.specificEdit = { id: item._id, key: field.key };
      return;
    }
    const edit = this.specificEdit;
    if (!edit || !target || !item || item._id !== edit.id || field.key !== edit.key) return;
    if (event.phase === 'cancel') {
      this.specificEdit = null;
      this.specificDraft.set(null);
      this.session.previewItem(null);
      this.error.set('');
      return;
    }
    try {
      const next = this.editor.buildSpecificOption(target, edit.id, field.key, event.value);
      if (event.phase === 'preview') {
        this.specificDraft.set({ id: edit.id, key: field.key, value: event.value });
        this.session.previewItem(next);
      } else {
        this.specificEdit = null;
        this.specificDraft.set(null);
        this.session.previewItem(null);
        this.editor.updateSpecificOption(target, edit.id, field.key, event.value);
      }
      this.error.set('');
    } catch (error) {
      this.specificDraft.set(null);
      this.session.previewItem(null);
      this.error.set(error instanceof Error ? error.message : String(error));
    }
  }

  private saveTransitions(kind: TransitionKind, change: (state: TransitionState) => TransitionState): void {
    const item = this.selected();
    const target = this.session.target();
    if (!item || !target) return;
    const current = this.transitions()[kind];
    this.run(() => this.editor.updateTransitions(target, item._id, kind, change({ enabled: current.enabled, list: structuredClone(current.list) })));
  }

  protected setTransitionsEnabled(kind: TransitionKind, enabled: boolean): void {
    this.saveTransitions(kind, (state) => ({ ...state, enabled }));
  }

  protected addTransition(kind: TransitionKind, presetId: string): void {
    const preset = this.presets(kind).find((p) => p.id === presetId);
    // Agregar un efecto lo activa: si no, no se vería.
    if (preset) this.saveTransitions(kind, (state) => ({ enabled: true, list: [...state.list, preset.build(preset.duration)] }));
  }

  protected removeTransition(kind: TransitionKind, index: number): void {
    this.saveTransitions(kind, (state) => ({ ...state, list: state.list.filter((_, i) => i !== index) }));
  }

  protected setTransitionDuration(kind: TransitionKind, index: number, ms: number): void {
    this.saveTransitions(kind, (state) => ({ ...state, list: state.list.map((a, i) => (i === index ? { ...a, duration: ms } : a)) }));
  }

  protected setSpecificBoolean(field: DrawingOptionField, checked: boolean): void {
    const item = this.selected();
    const target = this.session.target();
    if (item && target) this.run(() => this.editor.updateSpecificOption(target, item._id, field.key, checked));
  }

  constructor() {
    // Los campos muestran lo guardado; mientras se edita, no se pisan.
    effect(() => {
      const item = this.selected();
      untracked(() => {
        if (item && (item._id !== this._draftId || !this._edit)) {
          this.draft.set(drawingProperties(this._saved(item._id) ?? item));
          this._draftId = item._id;
        }
        this.pointNumber = Math.min(Math.max(1, this.pointNumber), Math.max(1, this.pointCount()));
        if (!this._edit) this.error.set('');
      });
    });
  }

  /** Protocolo de los controles: vista previa sin guardar y un guardado al final. */
  protected onEdit<T>(event: EditEvent<T>, patch: (value: T) => Partial<DrawingProperties>): void {
    const target = this.session.target();
    if (event.phase === 'start') {
      const item = this.selected();
      if (item) this._edit = { id: item._id, base: { ...this.draft() } };
      return;
    }
    const edit = this._edit;
    if (!edit || !target) return;
    if (event.phase === 'cancel') {
      this._finish(edit.id);
      return;
    }
    const value = { ...edit.base, ...patch(event.value) };
    if (event.phase === 'preview') {
      if (this.selected()?._id === edit.id) this.draft.set(value);
      try {
        this.session.previewItem(this.editor.buildProperties(target, edit.id, value));
        this.error.set('');
      } catch (error) {
        this.session.previewItem(null);
        this.error.set(error instanceof Error ? error.message : String(error));
      }
      return;
    }
    this._finish(edit.id, () => this.editor.updateProperties(target, edit.id, value));
  }

  /** Nombre y texto: se guardan al salir del campo. */
  protected commitText(key: 'name' | 'text', text: string): void {
    const item = this.selected();
    const target = this.session.target();
    if (!item || !target) return;
    const saved = this._saved(item._id);
    const value = { ...(saved ? drawingProperties(saved) : this.draft()), [key]: text };
    this._finish(item._id, () => this.editor.updateProperties(target, item._id, value));
  }

  /** El texto se ve en el lienzo mientras se escribe. */
  protected previewText(text: string): void {
    const item = this.selected();
    const target = this.session.target();
    if (!item || !target) return;
    if (!this._edit) this._edit = { id: item._id, base: { ...this.draft() } };
    try {
      this.session.previewItem(this.editor.buildProperties(target, item._id, { ...this._edit.base, text }));
    } catch {
      // Se avisa al guardar.
    }
  }

  private _finish(id: string, save: (() => void) | null = null): void {
    this._edit = null;
    this.session.previewItem(null);
    if (save) this.run(save);
    // Lo que no se pudo guardar vuelve a lo guardado.
    const saved = this._saved(id);
    if (saved && this.selected()?._id === id) this.draft.set(drawingProperties(saved));
  }

  /** El dibujo tal como está guardado (sin la vista previa). */
  private _saved(id: string) {
    const target = this.session.target();
    return target ? (this.editor.items(target).find((item) => item._id === id) ?? null) : null;
  }

  protected editPoint(action: 'insert' | 'remove'): void {
    const item = this.selected();
    const target = this.session.target();
    if (item && target) this.run(() => this.editor.editPoint(target, item._id, this.pointNumber - 1, action));
  }

  protected toggleChromaKey(checked: boolean): void {
    const item = this.selected();
    const target = this.session.target();
    if (item && target) this.run(() => this.editor.setChromaKey(target, item._id, checked));
  }

  protected toggleVisible(checked: boolean): void {
    const item = this.selected();
    const target = this.session.target();
    if (item && target) this.run(() => this.editor.setVisible(target, item._id, checked));
  }

  protected toggleLocked(checked: boolean): void {
    const item = this.selected();
    const target = this.session.target();
    if (item && target) this.run(() => this.editor.setLocked(target, item._id, checked));
  }

  protected async chooseImage(): Promise<void> {
    const item = this.selected();
    const target = this.session.target();
    if (!item || !target) return;
    const path = await this._dialogs.showOpenDialog('Elegir imagen', [{ name: 'Imágenes', extensions: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'apng', 'bmp'] }]);
    if (path) this.run(() => this.editor.setImagePath(target, item._id, path));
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
