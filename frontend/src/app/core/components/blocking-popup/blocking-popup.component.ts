import { Component, effect, untracked, DestroyRef, ElementRef, computed, inject, signal, viewChild } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import type { Observable, Subscription } from 'rxjs';
import { Z_INDEX } from '../../constants/z-index.constants';
import { BlockingPopupType, ComponentPopupType } from '../../models/blocking-popup/blocking-popup.model';
import { BlockingPopupService, type ActionPopupContent, type BlockingPopupButton, type BlockingPopupData } from '../../services/blocking-popup.service';
import { LanguageService, type Translation } from '../../services/language.service';
import { PitchLimits, UsualPitch, isValidPitch, type PitchDimensions } from '../../services/pitch-size';
import { StudioState } from '../../services/studio-state';
import { ShortcutService } from '../../services/shortcut.service';

/** Datos de la ventana de progreso (`ComponentPopupType.BlockingProgress`). */
export interface BlockingProgressData {
  title?: Translation;
  description?: Translation;
  /** 0..1. Sin esto se muestra una rueda de espera. Al completarse, la ventana se cierra sola. */
  progress$?: Observable<number>;
  /** Con esto aparece «Cancelar» (en Metrica no se podía cancelar). */
  cancel?: () => void;
}

/** Datos de la ventana de renombrar (`ComponentPopupType.Rename`); devuelve `('ok', nombre)`. */
export interface RenamePopupData {
  title?: Translation;
  name: string;
  /** Texto del botón que confirma (por defecto «Renombrar»; «Crear» al crear algo nuevo). */
  action?: string;
  /** Aclaración bajo el título. */
  hint?: string;
  /** Se puede dejar vacío. */
  optional?: boolean;
}

/** Datos de «Ajustes de guardar clip» (`ComponentPopupType.SaveClipSettings`), en ms; devuelve `('ok', { preTime, postTime })`. */
export interface SaveClipSettingsPopupData {
  preTime: number;
  postTime: number;
}

/** Datos de «Ajustes de compartir clips» (`ComponentPopupType.SharingSettings`); devuelve `('ok', los mismos campos)`. */
export interface SharingSettingsPopupData {
  /** 'video' o 'video-annotations'. */
  layers: string;
  /** 'highest' … 'lowest'. */
  quality: string;
  hasAudio: boolean;
}

/** Datos de «Medidas de la cancha» (`ComponentPopupType.PitchSize`); devuelve `('ok', medidas)` o `('measure')` para medirla con el video. */
export interface PitchSizePopupData extends PitchDimensions {
  /** De dónde salieron las medidas. */
  origin: string;
}

/** Contenido de las ventanas personalizadas (icono, título subrayado, descripciones con formato). */
interface CustomContent extends ActionPopupContent {
  icon?: string;
  underlineTitle?: boolean;
}

/**
 * Ventana que bloquea la app hasta que se responde (como el popup
 * bloqueante de Metrica): confirmaciones con botones, ventanas
 * personalizadas, progreso de una tarea larga y renombrar. Se ve la de
 * arriba de la pila. Escape y la X cierran solo si se puede cerrar; Enter
 * elige el botón principal; el foco no sale de la ventana.
 */
@Component({
  selector: 'app-blocking-popup',
  template: `
    @if (popup(); as p) {
      <div class="backdrop" [class.studio-shell]="studio.enabled()" [class.clear]="p.clearBackdrop" [style.z-index]="zIndex()">
        <div #dialog class="dialog" [class.transparent]="p.transparent" role="dialog" aria-modal="true" aria-labelledby="blocking-title" aria-describedby="blocking-body" tabindex="-1">
          @if (p.isClosable) {
            <button type="button" class="x" aria-label="Cerrar" (click)="p.dismiss()">✕</button>
          }
          @switch (kind()) {
            @case ('action') {
              <h2 id="blocking-title" [class.underline]="content()?.underlineTitle">{{ t(content()?.title) }}</h2>
              <div id="blocking-body">
                @if (content()?.icon; as icon) { <img class="icon" [src]="icon" alt=""> }
                @for (line of content()?.descriptions ?? []; track $index) {
                  @if (p.type === customType) { <p [innerHTML]="t(line)"></p> } @else { <p>{{ t(line) }}</p> }
                }
              </div>
              <div class="buttons">
                @for (button of buttons(); track button.id) {
                  <button type="button" [class.primary]="button.isDefault" [class.danger]="isDanger(button.color)" [attr.data-default]="button.isDefault ? '' : null"
                    (click)="p.dismiss(button.id || undefined)">{{ t(button.label) }}</button>
                }
              </div>
            }
            @case ('progress') {
              <h2 id="blocking-title">{{ t(progressData()?.title) }}</h2>
              <div id="blocking-body">
                @if (progressData()?.description) { <p>{{ t(progressData()?.description) }}</p> }
                @if (progressData()?.progress$) {
                  <progress max="1" [value]="progress()" aria-label="Progreso"></progress>
                  <span class="percent">{{ (progress() * 100).toFixed(0) }} %</span>
                } @else {
                  <span class="tb-spinner waiting" role="progressbar" aria-label="Trabajando"></span>
                }
              </div>
              @if (progressData()?.cancel) {
                <div class="buttons"><button type="button" data-default (click)="progressData()!.cancel!()">Cancelar</button></div>
              }
            }
            @case ('rename') {
              <h2 id="blocking-title">{{ t(renameData()?.title || 'Renombrar') }}</h2>
              <form id="blocking-body" (submit)="$event.preventDefault(); confirmRename(p)">
                @if (renameData()?.hint) { <p>{{ renameData()!.hint }}</p> }
                <input aria-label="Nombre nuevo" data-default [value]="renameData()?.name ?? ''" (input)="renameValue.set($any($event.target).value)">
                <div class="buttons">
                  <button type="button" (click)="p.dismiss()">Cancelar</button>
                  <button type="submit" class="primary" [disabled]="!renameData()?.optional && !renameValue().trim()">{{ renameData()?.action || 'Renombrar' }}</button>
                </div>
              </form>
            }
            @case ('sharing-settings') {
              <h2 id="blocking-title">Ajustes de compartir clips</h2>
              <form id="blocking-body" class="clip-settings" (submit)="$event.preventDefault(); p.dismiss('ok', sharing())">
                <label>Qué se comparte
                  <select data-default aria-label="Qué se comparte" [value]="sharing().layers" (change)="patchSharing({ layers: $any($event.target).value })">
                    <option value="video-annotations">Vídeo con dibujos</option>
                    <option value="video">Solo vídeo</option>
                  </select>
                </label>
                <label>Calidad
                  <select aria-label="Calidad" [value]="sharing().quality" (change)="patchSharing({ quality: $any($event.target).value })">
                    <option value="highest">Máxima</option>
                    <option value="high">Alta</option>
                    <option value="medium">Media</option>
                    <option value="low">Baja</option>
                    <option value="lowest">Mínima</option>
                  </select>
                </label>
                <label class="check"><input type="checkbox" aria-label="Incluir audio" [checked]="sharing().hasAudio" (change)="patchSharing({ hasAudio: $any($event.target).checked })"> Incluir audio</label>
                <div class="buttons">
                  <button type="button" (click)="p.dismiss()">Cancelar</button>
                  <button type="submit" class="primary">Aceptar</button>
                </div>
              </form>
            }
            @case ('pitch-size') {
              <h2 id="blocking-title">Medidas de la cancha</h2>
              <form id="blocking-body" class="clip-settings" novalidate (submit)="$event.preventDefault(); confirmPitch(p)">
                <p>{{ pitchData()?.origin }}</p>
                <div class="pair">
                  <label>Largo (m) <input type="number" [min]="pitchLimits.length[0]" [max]="pitchLimits.length[1]" step="0.1" data-default aria-label="Largo en metros" [value]="pitch().lengthM" (input)="patchPitch({ lengthM: +$any($event.target).value })"></label>
                  <label>Ancho (m) <input type="number" [min]="pitchLimits.width[0]" [max]="pitchLimits.width[1]" step="0.1" aria-label="Ancho en metros" [value]="pitch().widthM" (input)="patchPitch({ widthM: +$any($event.target).value })"></label>
                </div>
                @if (!pitchValid()) {
                  <p class="wrong" role="alert">El largo va de {{ pitchLimits.length[0] }} a {{ pitchLimits.length[1] }} m y el ancho, de {{ pitchLimits.width[0] }} a {{ pitchLimits.width[1] }} m. El largo es siempre mayor.</p>
                }
                <p class="note">Valen para todos los clips de este video. Al guardar, este se vuelve a calibrar si usaba otras; los demás las toman la próxima vez que los calibres.</p>
                <div class="buttons">
                  <button type="button" (click)="p.dismiss()">Cancelar</button>
                  <button type="button" title="Recorre momentos de todo el video, mide la cancha otra vez y calibra este clip" (click)="p.dismiss('measure')">Medir con el video</button>
                  <button type="submit" class="primary" [disabled]="!pitchValid()">Guardar</button>
                </div>
              </form>
            }
            @case ('clip-settings') {
              <h2 id="blocking-title">Ajustes de guardar clip</h2>
              <form id="blocking-body" class="clip-settings" (submit)="$event.preventDefault(); confirmClipSettings(p)">
                <label>Segundos antes <input type="number" min="0" max="600" step="1" data-default aria-label="Segundos antes" [value]="clipPre()" (input)="clipPre.set(+$any($event.target).value)"></label>
                <label>Segundos después <input type="number" min="0" max="600" step="1" aria-label="Segundos después" [value]="clipPost()" (input)="clipPost.set(+$any($event.target).value)"></label>
                <div class="buttons">
                  <button type="button" (click)="p.dismiss()">Cancelar</button>
                  <button type="submit" class="primary" [disabled]="!clipSettingsValid()">Aceptar</button>
                </div>
              </form>
            }
          }
        </div>
      </div>
    }
  `,
  styles: `
    .backdrop { position: fixed; inset: 0; display: grid; place-items: center; background: #0d1a2066; padding: 1rem; }
    .backdrop.clear { background: transparent; }
    .dialog { position: relative; width: min(32rem, 100%); max-height: 90vh; overflow: auto; padding: 1.1rem 1.25rem; background: #fff; color: #1d2933;
      border-radius: .5rem; box-shadow: 0 16px 40px #0004; outline: none; }
    .dialog.transparent { background: #ffffffe6; }
    .x { position: absolute; top: .5rem; right: .5rem; margin: 0; padding: .1rem .4rem; border: none; background: none; color: inherit; }
    h2 { margin: 0 1.5rem .6rem 0; font-size: 1.1rem; }
    h2.underline { text-decoration: underline; }
    .icon { display: block; width: 4.5rem; height: 4.5rem; margin: .5rem auto; }
    p { margin: .35rem 0; }
    .buttons { display: flex; justify-content: flex-end; flex-wrap: wrap; gap: .4rem; margin-top: 1rem; }
    .buttons button { margin: 0; }
    .primary { background: #164c44; color: #fff; border-color: #164c44; font-weight: 600; }
    .primary.danger { background: #b42318; border-color: #b42318; }
    progress { width: 100%; }
    .percent { font-variant-numeric: tabular-nums; }
    input { margin: 0; width: 100%; box-sizing: border-box; }
    .clip-settings label { display: block; margin: .4rem 0; }
    .clip-settings select { display: block; width: 100%; margin: 0; }
    .clip-settings .check input { width: auto; margin-right: .4rem; }
    .pair { display: grid; grid-template-columns: 1fr 1fr; gap: .75rem; }
    .note { font-size: .85rem; opacity: .8; }
    .wrong { color: var(--danger, #b42318); }
    /* En el estudio, con sus colores y sus medidas. */
    .studio-shell {
      & .dialog { padding: 20px 22px; background: #1b1f26; color: var(--ink); border: 1px solid #4a515d; border-radius: var(--radius-panel); box-shadow: 0 24px 64px #000b; font: 400 var(--body)/1.5 var(--font-ui); color-scheme: dark; }
      & .dialog.transparent { background: #1b1f26e6; }
      & h2 { font-size: var(--title); font-weight: 600; }
      & .x { width: var(--compact); height: var(--compact); padding: 0; border-radius: var(--radius); cursor: pointer; }
      & .x:hover, & .buttons button:enabled:hover { background: var(--hover); }
      & .buttons { gap: var(--space-2); margin-top: 20px; }
      & .buttons button { min-height: var(--control); padding: 0 var(--space-4); border: 1px solid var(--edge); border-radius: var(--radius); background: transparent; color: var(--ink); font: 500 var(--body)/1.2 var(--font-ui); cursor: pointer; }
      & .buttons button:disabled { opacity: .45; cursor: default; }
      & .buttons .primary, & .buttons .primary:enabled:hover { background: var(--mint); border-color: var(--mint); color: var(--on-mint); font-weight: 600; }
      & .buttons .danger, & .buttons .danger:enabled:hover { background: #d0403a; border-color: #d0403a; color: #fff; }
      & :is(input:not([type=checkbox]), select) { min-height: var(--control); padding: var(--space-1) var(--space-2); background: var(--base); color: var(--ink); border: 1px solid var(--edge); border-radius: var(--radius); font: inherit; }
      & input[type=checkbox], & progress { accent-color: var(--mint); }
    }
    .waiting { display: block; --spinner: 2rem; margin: .75rem auto; color: var(--mint, #164c44); }
  `,
})
export class BlockingPopupComponent {
  private readonly _service = inject(BlockingPopupService);
  protected readonly studio = inject(StudioState);
  private readonly _language = inject(LanguageService);
  private readonly _shortcuts = inject(ShortcutService);
  /** Los atajos los pausó esta ventana (se reanudan al cerrarla). */
  private _pausedShortcuts = false;
  private readonly _dialog = viewChild<ElementRef<HTMLElement>>('dialog');
  protected readonly popup = toSignal(this._service.blockingPopup$, { initialValue: null });
  private readonly _offset = toSignal(this._service.zIndexOffset$, { initialValue: Z_INDEX.blockingPopupOffset });
  protected readonly zIndex = computed(() => Z_INDEX.overlayBase + this._offset());
  protected readonly customType = BlockingPopupType.Custom;
  protected readonly renameValue = signal('');
  protected readonly progress = signal(0);
  protected readonly sharing = signal<SharingSettingsPopupData>({ layers: 'video-annotations', quality: 'medium', hasAudio: false });
  protected patchSharing(change: Partial<SharingSettingsPopupData>): void { this.sharing.update((value) => ({ ...value, ...change })); }
  protected readonly pitchLimits = PitchLimits;
  protected readonly pitch = signal<PitchDimensions>(UsualPitch);
  protected patchPitch(change: Partial<PitchDimensions>): void { this.pitch.update((value) => ({ ...value, ...change })); }
  protected readonly pitchValid = computed(() => isValidPitch(this.pitch()));
  protected readonly clipPre = signal(0);
  protected readonly clipPost = signal(0);
  protected readonly clipSettingsValid = computed(() => [this.clipPre(), this.clipPost()].every((v) => Number.isFinite(v) && v >= 0));
  private _previousFocus: HTMLElement | null = null;
  private _shown: BlockingPopupData | null = null;
  private _progressSubscription: Subscription | null = null;

  protected readonly kind = computed<'action' | 'progress' | 'rename' | 'clip-settings' | 'sharing-settings' | 'pitch-size' | null>(() => {
    const p = this.popup();
    if (!p) return null;
    if (p.type !== BlockingPopupType.Component) return 'action';
    if (p.innerType === ComponentPopupType.BlockingProgress) return 'progress';
    if (p.innerType === ComponentPopupType.Rename) return 'rename';
    if (p.innerType === ComponentPopupType.SaveClipSettings) return 'clip-settings';
    if (p.innerType === ComponentPopupType.SharingSettings) return 'sharing-settings';
    if (p.innerType === ComponentPopupType.PitchSize) return 'pitch-size';
    return null;
  });
  protected readonly content = computed(() => (this.kind() === 'action' ? (this.popup()!.content as CustomContent) : null));
  protected readonly buttons = computed<BlockingPopupButton[]>(() => this.content()?.buttons ?? [{ id: 'ok', label: 'Aceptar', isDefault: true }]);
  protected readonly progressData = computed(() => (this.kind() === 'progress' ? (this.popup()!.data as BlockingProgressData) : null));
  protected readonly renameData = computed(() => (this.kind() === 'rename' ? (this.popup()!.data as RenamePopupData) : null));
  protected readonly pitchData = computed(() => (this.kind() === 'pitch-size' ? (this.popup()!.data as PitchSizePopupData) : null));

  constructor() {
    // En captura, antes que los atajos de la app: con una ventana abierta no corren.
    const onKey = (event: KeyboardEvent) => this.onKey(event);
    window.addEventListener('keydown', onKey, true);
    inject(DestroyRef).onDestroy(() => window.removeEventListener('keydown', onKey, true));
    effect(() => {
      const popup = this.popup();
      untracked(() => this._onPopup(popup));
    });
  }

  /** Cada ventana nueva: pausa los atajos, sigue su progreso y pone el foco en el botón principal. */
  private _onPopup(popup: BlockingPopupData | null): void {
    {
      if (popup === this._shown) return;
      this._shown = popup;
      this._progressSubscription?.unsubscribe();
      this._progressSubscription = null;
      if (!popup) {
        if (this._pausedShortcuts) this._shortcuts.start();
        this._pausedShortcuts = false;
        this._previousFocus?.focus();
        this._previousFocus = null;
        return;
      }
      this._previousFocus ??= document.activeElement as HTMLElement | null;
      // Como en Metrica: con una ventana bloqueante no corren los atajos de la app.
      if (!this._pausedShortcuts && this._shortcuts.isActive) {
        this._shortcuts.stop();
        this._pausedShortcuts = true;
      }
      // El progreso: al completarse, la ventana se cierra sola.
      const progress$ = this.progressData()?.progress$;
      this.progress.set(0);
      if (progress$) {
        this._progressSubscription = progress$.subscribe({ next: (v) => this.progress.set(Math.min(1, Math.max(0, v))), complete: () => popup.dismiss() });
      }
      this.renameValue.set(this.renameData()?.name ?? '');
      if (this.kind() === 'sharing-settings') this.sharing.set({ ...(popup.data as SharingSettingsPopupData) });
      const pitch = this.pitchData();
      if (pitch) this.pitch.set({ lengthM: pitch.lengthM, widthM: pitch.widthM });
      if (this.kind() === 'clip-settings') {
        const data = popup.data as SaveClipSettingsPopupData;
        this.clipPre.set(data.preTime / 1000);
        this.clipPost.set(data.postTime / 1000);
      }
      // Después de dibujarse.
      setTimeout(() => {
        if (this._shown !== popup) return;
        const dialog = this._dialog()?.nativeElement;
        const target = dialog?.querySelector<HTMLElement>('[data-default]') ?? dialog;
        target?.focus();
        if (target instanceof HTMLInputElement) target.select();
      });
    }
  }

  protected t(value: Translation | undefined): string {
    return value ? this._language.translate(value) : '';
  }

  protected isDanger(color: string | undefined): boolean {
    return !!color && /danger|red/i.test(color);
  }

  protected confirmRename(popup: BlockingPopupData): void {
    const value = this.renameValue().trim();
    if (value || this.renameData()?.optional) popup.dismiss('ok', value);
  }

  protected confirmPitch(popup: BlockingPopupData): void {
    if (this.pitchValid()) popup.dismiss('ok', this.pitch());
  }

  protected confirmClipSettings(popup: BlockingPopupData): void {
    if (this.clipSettingsValid()) popup.dismiss('ok', { preTime: this.clipPre() * 1000, postTime: this.clipPost() * 1000 });
  }

  protected onKey(event: KeyboardEvent): void {
    const popup = this.popup();
    if (!popup) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      if (popup.isClosable) popup.dismiss();
      return;
    }
    if (event.key === 'Enter' && this.kind() === 'action') {
      // Enter elige el botón principal, salvo que el foco esté en otro botón.
      if (document.activeElement instanceof HTMLButtonElement && !document.activeElement.hasAttribute('data-default')) return;
      const button = this.buttons().find((b) => b.isDefault);
      if (button) {
        event.preventDefault();
        event.stopPropagation();
        popup.dismiss(button.id || undefined);
      }
      return;
    }
    if (event.key !== 'Tab') return;
    const dialog = this._dialog()?.nativeElement;
    if (!dialog) return;
    const items = [...dialog.querySelectorAll<HTMLElement>('button:not([disabled]), input:not([disabled]), select:not([disabled])')];
    if (!items.length) return;
    const first = items[0];
    const last = items[items.length - 1];
    if (event.shiftKey && (document.activeElement === first || document.activeElement === dialog)) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }
}
