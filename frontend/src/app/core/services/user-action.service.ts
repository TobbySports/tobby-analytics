import { Injectable, Renderer2, RendererFactory2, inject } from '@angular/core';
import { getMaxZIndex } from '../utils/ui.utils';
import { EventManagerService } from './event-manager.service';
import { ShortcutService } from './shortcut.service';

/**
 * Bloquea/desbloquea lo que puede hacer el usuario mientras corre algo que no
 * se debe interrumpir: mouse (capa transparente encima de todo), teclado y atajos.
 */
@Injectable({ providedIn: 'root' })
export class UserActionService {
  private readonly _renderer: Renderer2 = inject(RendererFactory2).createRenderer(null, null);
  private readonly _shortcutService = inject(ShortcutService);
  private readonly _eventManagerService = inject(EventManagerService);
  private _overlayElement: HTMLElement | null = null;
  private _unlistenToKeyboardActions: (() => void) | null = null;
  private _shortcutsEnabled = true;

  get mouseActionsEnabled(): boolean {
    return this._overlayElement === null;
  }

  get keyboardActionsEnabled(): boolean {
    return this._unlistenToKeyboardActions === null;
  }

  get shortcutsEnabled(): boolean {
    return this._shortcutsEnabled;
  }

  setup(): void {}

  tearDown(): void {
    this.enableUserActions();
  }

  disableUserActions(): void {
    this.disableMouseActions();
    this.disableShortcuts();
    this.disableKeyboardActions();
  }

  enableUserActions(): void {
    this.enableMouseActions();
    this.enableShortcuts();
    this.enableKeyboardActions();
  }

  /** Capa transparente por encima de todo que se come los clicks. */
  disableMouseActions(): void {
    if (this._overlayElement) {
      return;
    }
    const overlay: HTMLElement = this._renderer.createElement('div');
    for (const [style, value] of Object.entries({ position: 'fixed', top: '0', left: '0', width: '100%', height: '100%' })) {
      this._renderer.setStyle(overlay, style, value);
    }
    this._renderer.setStyle(overlay, 'z-index', String(getMaxZIndex(document.body) + 1));
    this._renderer.appendChild(document.body, overlay);
    this._overlayElement = overlay;
  }

  enableMouseActions(): void {
    if (!this._overlayElement) {
      return;
    }
    this._renderer.removeChild(this._overlayElement.parentNode, this._overlayElement);
    this._overlayElement = null;
  }

  disableShortcuts(): void {
    this._shortcutService.stop();
    this._shortcutsEnabled = false;
  }

  enableShortcuts(): void {
    this._shortcutService.start();
    this._shortcutsEnabled = true;
  }

  disableKeyboardActions(): void {
    if (this._unlistenToKeyboardActions) {
      return;
    }
    const block = (event: Event) => {
      event.preventDefault();
      event.stopPropagation();
    };
    this._unlistenToKeyboardActions = this._eventManagerService.startListening({ keydown: block, keypress: block, keyup: block });
  }

  enableKeyboardActions(): void {
    this._unlistenToKeyboardActions?.();
    this._unlistenToKeyboardActions = null;
  }
}
