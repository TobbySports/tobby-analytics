import { Component, computed, effect, inject, input, output, signal, untracked, OnDestroy } from '@angular/core';
import { ColorFieldComponent, NumberFieldComponent, SelectFieldComponent, type ColorValue, type EditEvent, type SelectOption } from '../../../core/components/controls';
import { AnnotationType } from '../../../core/models/rendering/annotation-type.model';
import { AutomatedTrackingDataService } from '../../../core/services/automated-tracking-data.service';
import type { AnnotationDocument } from '../../../core/services/database/annotation-database';
import { FieldTrackingService } from '../../../core/services/field-tracking.service';
import { FlexibleLayoutService } from '../../../core/services/flexible-layout.service';
import { AnnotationEditorService } from '../../../core/services/rendering/annotation-editor.service';
import { DrawingSessionService } from '../../../core/services/rendering/drawing-session.service';
import { readControl, type BuiltControl, type BuiltTab } from '../../../core/services/rendering/element-settings/element-settings';
import { getAt, type SettingsTabType } from '../../../core/services/rendering/element-settings/element-settings.model';
import {
  isPlainText, quickColors, quickDefinition, quickEntrance, quickField, quickOpacity, quickPieces, quickRadius, quickShape, quickSize, quickThickness, quickUnits, recolor,
  type QuickChange, type QuickMeasure, type RingShape,
} from '../../../core/services/rendering/element-settings/quick-settings';
import { teamColorEdits, withChosenColors } from '../../../core/services/rendering/element-settings/team-color';
import { groupMemberChanges, linksPlayers, toFeetChanges, trackIdsOf, trackListChanges } from '../../../core/services/rendering/element-settings/track-list';
import { EntranceSeconds } from '../../../core/services/rendering/element-settings/transition-settings';
import { descendants } from '../../../core/services/rendering/element-settings/element-settings.rules';
import { VisualizationService } from '../../../core/services/visualization.service';
import { IconComponent } from '../../../shared/ui/icon.component';
import { MarkArtComponent } from '../../../shared/ui/mark-art.component';
import { SettingsControlComponent } from './settings-control.component';

type Section = 'look' | 'shape' | 'follow' | 'motion' | 'time';

/**
 * Propiedades rápidas: lo que más se toca de una visualización, en una sola vista y como un
 * todo aunque tenga varias piezas. Son los mismos datos que «Avanzadas»: lo que se cambia en
 * una se ve en la otra, y cada gesto es un solo paso de deshacer.
 */
@Component({
  selector: 'tb-quick-settings',
  imports: [IconComponent, MarkArtComponent, NumberFieldComponent, ColorFieldComponent, SelectFieldComponent, SettingsControlComponent],
  templateUrl: './quick-settings.component.html',
  styleUrl: './quick-settings.component.css',
})
export class QuickSettingsComponent implements OnDestroy {
  protected readonly session = inject(DrawingSessionService);
  private readonly _editor = inject(AnnotationEditorService);
  private readonly _visualizations = inject(VisualizationService);
  private readonly _tracking = inject(AutomatedTrackingDataService);
  private readonly _field = inject(FieldTrackingService);
  private readonly _layout = inject(FlexibleLayoutService);

  readonly itemId = input.required<string>();
  /** Los ajustes de «Avanzadas»: algunos también se muestran aquí. */
  readonly tabs = input<readonly BuiltTab[]>([]);
  readonly calibrated = input(false);
  /** Abrir «Avanzadas» en esa pestaña. */
  readonly more = output<SettingsTabType>();
  readonly failed = output<string>();
  readonly controlEdit = output<{ control: BuiltControl; event: EditEvent<unknown> }>();
  readonly controlPath = output<BuiltControl>();
  readonly savePreset = output<void>();

  private readonly _closed = signal<ReadonlySet<Section>>(new Set(['time']));
  protected readonly shapes: readonly { id: RingShape; art: string; label: string }[] = [
    { id: 'solid', art: 'simple-ring', label: 'Línea continua' },
    { id: 'dashed', art: 'simple-ring-dashed', label: 'Línea de trazos' },
    { id: 'glow', art: 'glow-ring', label: 'Línea con brillo' },
  ];
  /** Pieza elegida en Apariencia (`''` = todas). */
  protected readonly pieceId = signal('');
  protected readonly entranceSeconds = EntranceSeconds;
  private _previewing = false;

  protected readonly item = computed(() => this.session.items().find((v) => v._id === this.itemId()) ?? null);
  protected readonly pieces = computed(() => {
    const item = this.item();
    return item ? quickPieces(this.session.items(), item) : [];
  });
  protected readonly pieceOptions = computed<SelectOption[]>(() => [
    { value: '', label: 'Todo' },
    ...this.pieces().map((v) => ({ value: v._id, label: v.name || 'Sin nombre' })),
  ]);
  protected readonly look = computed(() => this._look(this.session.items()));
  protected readonly entrance = computed(() => {
    const item = this.item();
    return item && quickEntrance(this.session.items(), item);
  });

  constructor() {
    effect(() => {
      const id = this.pieceId();
      if (id && !this.pieces().some(piece => piece._id === id)) untracked(() => this.pieceId.set(''));
    });
  }

  ngOnDestroy(): void {
    if (this._previewing) this.session.previewItems([]);
  }

  protected isOpen(section: Section): boolean {
    return !this._closed().has(section);
  }

  protected toggle(section: Section): void {
    const next = new Set(this._closed());
    if (!next.delete(section)) next.add(section);
    this._closed.set(next);
  }

  // -- Apariencia ---------------------------------------------------------------------

  /** Lo que se ajusta, leído de esos dibujos (los que se ven, o los guardados al escribir). */
  private _look(items: readonly AnnotationDocument[]) {
    const item = items.find((v) => v._id === this.itemId());
    if (!item) return null;
    const all = quickPieces(items, item);
    const piece = all.find((v) => v._id === this.pieceId());
    const chosen = piece ? [piece] : all;
    const units = quickUnits(items, item);
    const media = this.session.target()?.timeline.medias[0];
    const scale = { fieldLengthM: (media && this._field.player(media.id)?.file.fieldLengthM) ?? null, videoHeight: media?.video.height || 720 };
    const radius = quickRadius(items, chosen, scale);
    return {
      shape: quickShape(chosen),
      colors: quickColors(chosen),
      opacity: piece ? quickOpacity([piece], false) : quickOpacity(units, true),
      thickness: quickThickness(items, chosen, scale),
      radius,
      size: radius ? null : quickSize(piece ? [piece] : units),
      single: chosen.length === 1,
    };
  }

  /** Controles de «Avanzadas» que ayudan aquí: el texto, el zoom de la lupa, el equipo… */
  protected readonly extras = computed<BuiltControl[]>(() => {
    const piece = this.pieces().find((v) => v._id === this.pieceId());
    const pieces = piece ? [piece] : this.pieces();
    const controls = this.tabs().filter((tab) => tab.type === 'Components').flatMap((tab) => tab.groups).flatMap((group) => group.controls);
    return pieces.flatMap((doc) => (quickDefinition(doc.innerType)?.extra ?? []).flatMap((path) => {
      if (path === 'text' ? !isPlainText(doc) : pieces.length > 1) return [];
      const control = controls.find((v) => v.dataId === doc._id && (v.path === path || v.def.id === path));
      return control && !control.hidden ? [control] : [];
    }));
  });

  protected raw(control: BuiltControl): unknown {
    const item = this.session.items().find((v) => v._id === control.dataId);
    return readControl(control.def, getAt(item?.options, control.path));
  }

  /** Un gesto sobre varias piezas: se previsualiza y se guarda una vez, siempre desde lo guardado. */
  private _edit(phase: EditEvent<unknown>['phase'], change: (saved: readonly AnnotationDocument[]) => readonly QuickChange[]): void {
    const target = this.session.target();
    if (!target || phase === 'start') return;
    this._previewing = phase === 'preview';
    if (phase === 'cancel') return this.session.previewItems([]);
    this._try(() => {
      const documents = this._editor.buildChanges(target, change(this._editor.items(target)));
      if (phase === 'preview') return this.session.previewItems(documents);
      this.session.previewItems([]);
      if (documents.length) this._editor.save(target, documents);
    });
  }

  private _try(action: () => void): void {
    try {
      action();
      this.failed.emit('');
    } catch (error) {
      this._previewing = false;
      this.session.previewItems([]);
      this.failed.emit(error instanceof Error ? error.message : String(error));
    }
  }

  protected onShape(shape: RingShape): void {
    this._edit('end', (saved) => this._look(saved)?.shape?.choose(shape) ?? []);
  }

  protected onColor(index: number, event: EditEvent<ColorValue>): void {
    this._edit(event.phase, (saved) => {
      const color = this._look(saved)?.colors[index];
      return color ? withChosenColors(saved, recolor(saved, color, event.value.color)) : [];
    });
  }

  protected onColorOpacity(index: number, event: EditEvent<number>): void {
    this._edit(event.phase, (saved) => {
      const color = this._look(saved)?.colors[index];
      return color ? recolor(saved, color, color.color, event.value) : [];
    });
  }

  protected onOpacity(event: EditEvent<number>): void {
    this._edit(event.phase, (saved) => this._look(saved)?.opacity?.change(event.value) ?? []);
  }

  protected onMeasure(key: 'thickness' | 'radius' | 'size', event: EditEvent<number>): void {
    this._edit(event.phase, (saved) => this._look(saved)?.[key]?.change(event.value) ?? []);
  }

  protected shown(measure: QuickMeasure): number {
    return Number(measure.value.toFixed(measure.decimals));
  }

  // -- Seguimiento ----------------------------------------------------------------------

  private readonly _mediaId = computed(() => this.session.target()?.timeline.medias[0]?.id ?? null);
  protected readonly players = computed(() => this._tracking.players(this._mediaId()));

  /** Quien decide a qué jugadores sigue: el dibujo, o el grupo enlazado (o ya vinculado) que lo lleva. */
  protected readonly leader = computed<AnnotationDocument | null>(() => {
    const items = this.session.items();
    let leader = this.item();
    for (let current = leader, depth = 0; current?.parentId && depth < 32; depth++) {
      const parent = items.find((v) => v._id === current!.parentId);
      if (!parent) break;
      if (parent.type === AnnotationType.Video || trackIdsOf(parent).length) leader = parent;
      current = parent;
    }
    return leader;
  });
  /** Une a varios: el botón deja elegirlos uno tras otro. */
  protected readonly links = computed(() => linksPlayers(this.session.items(), this.leader()));
  protected readonly tracks = computed(() => trackIdsOf(this.leader()));
  protected readonly canFollow = computed(() => {
    const leader = this.leader();
    if (!leader?.options?.['trackIds']) return false;
    if (leader.options['isTrackingLocked']?.checked && !leader.options['isTracking']?.checked) return false;
    // Un grupo con vínculos individuales ya tiene dueños del seguimiento.
    return leader.type !== AnnotationType.Group || !descendants(this.session.items(), leader._id).some(child => trackIdsOf(child).length);
  });
  protected readonly following = computed(() => this.leader()?.options?.['isTracking']?.checked !== false);
  protected readonly onField = computed(() => {
    const leader = this.leader();
    return leader && quickField(quickUnits(this.session.items(), leader));
  });

  protected playerOptions(current: string): SelectOption[] {
    const used = new Set(this.tracks());
    const players = this.players().map((p) => ({ value: String(p.id), label: p.label, disabled: String(p.id) !== current && used.has(String(p.id)) }));
    if (!current) return [{ value: '', label: used.size ? '+ Vincular otro' : 'Elegir jugador…', disabled: true }, ...players];
    return players.some((p) => p.value === current) ? players : [{ value: current, label: `Jugador ${current} (ya no está)` }, ...players];
  }

  protected follow(index: number, trackId: string): void {
    const values = this.tracks();
    if (!this.canFollow() || !trackId || values.includes(trackId) || index < 0 || index > values.length) return;
    this._follow(values.map((v, i) => (i === index ? trackId : v)).concat(index === values.length ? trackId : []));
  }

  protected unfollow(index: number): void {
    this._follow(this.tracks().filter((_, i) => i !== index));
  }

  private _follow(values: string[]): void {
    const leader = this.leader();
    if (!leader) return;
    this._edit('end', (saved) => {
      const item = saved.find((v) => v._id === leader._id)!;
      const isTracking = item.options?.['isTracking'];
      return [
        ...trackListChanges(item, values).map((change) => ({ id: item._id, ...change })),
        ...(isTracking && !isTracking.checked && values.length ? [{ id: item._id, path: 'isTracking', value: { ...isTracking, checked: true } }] : []),
        ...[...groupMemberChanges(saved, item, values), ...teamColorEdits(saved, item, this._tracking.teamColors(item.mediaId, values))].flatMap(({ id, changes }) => changes.map((change) => ({ id, ...change }))),
      ];
    });
  }

  /** Un anillo que sigue a un jugador, pero guardado lejos de sus pies. */
  protected readonly offFeet = computed(() => {
    const leader = this.leader();
    return !!leader && this.following() && toFeetChanges(this.session.items(), leader).length > 0;
  });

  protected toFeet(): void {
    const leader = this.leader();
    if (leader) this._edit('end', (saved) => toFeetChanges(saved, saved.find((v) => v._id === leader._id) ?? leader));
  }

  /** Sin jugadores en el clip, abre el seguimiento de la línea de tiempo. */
  protected openTracking(event: MouseEvent): void {
    const rect = (event.currentTarget as HTMLElement).getBoundingClientRect();
    this._layout.reveal('timeline');
    this._layout.trackingMenu.next({ id: 'clip-tracking', x: rect.left, y: rect.bottom });
  }

  protected setOnField(checked: boolean, box: HTMLInputElement): void {
    const target = this.session.target();
    const leader = this.leader();
    if (!target || !leader || !this.calibrated() || this.onField()?.locked) return;
    this._try(() => this._editor.save(target, this._visualizations.buildOnField(target, leader._id, checked, this.session.currentTime(), this.session.aspect())));
    box.checked = !!this.onField()?.checked;
    box.indeterminate = !!this.onField()?.mixed;
  }

  // -- Animación, tiempo y capas -----------------------------------------------------------

  protected onEntrance(event: EditEvent<string>): void {
    const item = this.item();
    if (item && event.phase === 'end') this._edit('end', (saved) => quickEntrance(saved, saved.find((v) => v._id === item._id) ?? item)?.choose(event.value) ?? []);
  }

  protected onEntranceTime(event: EditEvent<number>): void {
    const item = this.item();
    if (item) this._edit(event.phase, (saved) => quickEntrance(saved, saved.find((v) => v._id === item._id) ?? item)?.setDuration(event.value * 1000) ?? []);
  }

  protected readonly seconds = computed(() => {
    const item = this.item();
    return item ? (item.endTime - item.startTime) / 1000 : 0;
  });

  protected onDuration(event: EditEvent<number>): void {
    const target = this.session.target();
    const item = this.item();
    if (target && item && event.phase === 'end') this._try(() => this._editor.updateInterval(target, item._id, item.startTime, Math.round(item.startTime + event.value * 1000)));
  }

  protected snap(edge: 'start' | 'end'): void {
    const target = this.session.target();
    const now = this.session.currentTime();
    if (target) this._try(() => this._editor.setEdges(target, [this.itemId()], edge === 'start' ? now : null, edge === 'end' ? now : null));
  }

  protected move(direction: 'up' | 'down'): void {
    const target = this.session.target();
    if (target) this._try(() => this._editor.moveOrder(target, this.itemId(), direction));
  }
}
