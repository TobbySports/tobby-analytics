import { Injectable, computed, inject, signal } from '@angular/core';
import { UndoRedoService } from './undo-redo.service';
import { getUndoRedoId } from '../utils/undo-redo.utils';
import { toSignal } from '@angular/core/rxjs-interop';
import { of, switchMap } from 'rxjs';
import { DistanceType, SpeedType } from '../models/units.model';
import { LocalStorageService } from './local-storage/local-storage.service';
import type { AppSettings } from './local-storage/app-local-storage';
import type { ClipDescriptionSettings } from './local-storage/settings-local-storages';

/**
 * Opciones de cómo se ve el lienzo: punto de anclaje de lo seleccionado,
 * descripción del clip y del evento, aceleración por hardware por tipo de
 * reproductor y unidades de las variables de texto. Todo se guarda en las
 * preferencias del perfil.
 */
/** Tipos de reproductor con ajustes propios (como los nombra el store de la app). */
export type CanvasPlaybackKind = 'Annotation' | 'Coding' | 'Capture';
export const CanvasPlaybackKinds: readonly CanvasPlaybackKind[] = ['Annotation', 'Coding', 'Capture'];

@Injectable({ providedIn: 'root' })
export class CanvasService {
  private readonly _storage = inject(LocalStorageService);
  private readonly _app = toSignal(this._storage.ready$.pipe(switchMap((ready) => (ready ? this._storage.app.data$ : of(null)))), { initialValue: null });
  private readonly _clip = toSignal(this._storage.ready$.pipe(switchMap((ready) => (ready ? this._storage.clipDescription.data$ : of(null)))), { initialValue: null });

  readonly showAnchorPoint = computed(() => this._app()?.showAnchorPointVisualization ?? false);
  readonly showClipDescription = computed(() => this._app()?.showClipDescription ?? false);
  readonly showCodingEventDescription = computed(() => this._app()?.showCodingEventDescription ?? false);
  readonly distanceUnit = computed(() => this._app()?.distanceUnit ?? DistanceType.Meters);
  readonly speedUnit = computed(() => this._app()?.speedUnit ?? SpeedType.Kmh);
  private readonly _history = inject(UndoRedoService);
  /** Ajustes que se están probando en la ventana (todavía sin guardar). */
  private readonly _clipPreview = signal<ClipDescriptionSettings | null>(null);
  /** La ventana «Ajustes de Descripción del Clip» está abierta (el video muestra la descripción para verla). */
  readonly editingClipDescription = signal(false);
  readonly clipDescriptionSettings = computed<ClipDescriptionSettings | null>(() => this._clipPreview() ?? this._clip() ?? null);

  /** Como la referencia: muestra un cambio sin guardarlo (`null` vuelve a lo guardado). */
  previewClipDescription(settings: ClipDescriptionSettings | null): void {
    this._clipPreview.set(settings);
  }

  /** Guarda los ajustes de la descripción del clip, con deshacer (como la referencia). */
  updateClipDescription(settings: ClipDescriptionSettings): void {
    const previous = this._clip();
    this._clipPreview.set(null);
    if (!previous || JSON.stringify(previous) === JSON.stringify(settings)) return;
    const apply = (value: ClipDescriptionSettings) => this._storage.clipDescription.update(structuredClone(value));
    apply(settings);
    this._history.add({ groupId: getUndoRedoId('clip-description-settings-update'), undo: () => apply(previous), redo: () => apply(settings) });
  }

  isHardwareAccelerationEnabled(kind: CanvasPlaybackKind): boolean {
    const app = this._app() as (AppSettings & Record<string, unknown>) | null;
    return (app?.[`isMain${kind}PlaybackHardwareAccelerationEnabled`] as boolean | undefined) ?? true;
  }

  isAllHardwareAccelerationEnabled(): boolean {
    return CanvasPlaybackKinds.every((kind) => this.isHardwareAccelerationEnabled(kind));
  }

  toggleAnchorPoint(): void {
    this._app$()?.setShowAnchorPointVisualization(!this.showAnchorPoint());
  }

  toggleClipDescription(): void {
    this._app$()?.setShowClipDescription(!this.showClipDescription());
  }

  toggleCodingEventDescription(): void {
    this._app$()?.setShowCodingEventDescription(!this.showCodingEventDescription());
  }

  setHardwareAcceleration(kind: CanvasPlaybackKind, enabled: boolean): void {
    this._app$()?.setPlaybackHardwareAccelerationEnabled(kind, enabled);
  }

  setAllHardwareAcceleration(enabled: boolean): void {
    for (const kind of CanvasPlaybackKinds) this.setHardwareAcceleration(kind, enabled);
  }

  /**
   * Como la referencia: con el renderizado directo en GPU el cuadro del video
   * pasa a WebGL sin salir de la GPU; sin él, se copia antes por la CPU
   * (más lento, pero evita fallas de algunos controladores). Se aplica al abrir otra secuencia.
   */
  isDirectGpuRenderingEnabled(kind: CanvasPlaybackKind): boolean {
    const app = this._app() as (AppSettings & Record<string, unknown>) | null;
    return (app?.[`isMain${kind}PlaybackDirectGpuRenderingEnabled`] as boolean | undefined) ?? true;
  }

  isAllDirectGpuRenderingEnabled(): boolean {
    return CanvasPlaybackKinds.every((kind) => this.isDirectGpuRenderingEnabled(kind));
  }

  setDirectGpuRendering(kind: CanvasPlaybackKind, enabled: boolean): void {
    this._app$()?.setPlaybackDirectGpuRenderingEnabled(kind, enabled);
  }

  setAllDirectGpuRendering(enabled: boolean): void {
    for (const kind of CanvasPlaybackKinds) this.setDirectGpuRendering(kind, enabled);
  }

  setDistanceUnit(unit: DistanceType): void {
    this._app$()?.setDistanceUnit(unit);
  }

  setSpeedUnit(unit: SpeedType): void {
    this._app$()?.setSpeedUnit(unit);
  }

  /** El store de la app, solo si ya está listo (antes de abrir un proyecto no hay preferencias). */
  private _app$() {
    return this._app() ? this._storage.app : null;
  }
}
