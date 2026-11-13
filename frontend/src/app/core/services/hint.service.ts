import { Injectable, InjectionToken, Renderer2, RendererFactory2, inject } from '@angular/core';
import { BehaviorSubject, Observable, Subscription, filter, firstValueFrom } from 'rxjs';
import { HintCollections } from '../../features/hints/constants/hint.constants';
import { HintAnchors } from '../../features/hints/model/hint.model';
import { ComponentType } from '../models/flexible-layout/component-type.model';
import { HintCollectionType, HintType } from '../models/hint.model';
import { Axis, PositionSide } from '../models/position.model';
import { GeneralShortcutAction } from '../models/shortcuts/shortcut-actions.model';
import { generateObjectId } from '../utils/object-id.utils';
import { BlockingPopupService } from './blocking-popup.service';
import type { HintsSettings } from './local-storage/settings-local-storages';
import { LocalStorageService } from './local-storage/local-storage.service';
import { Shortcut, shortcutMatchesEvent } from './shortcut-service.utils';

/**
 * Lo que la pista necesita del layout de paneles: enfocar el modulo donde
 * esta su ancla y soltarlo al cerrar. Lo implementa el layout flexible; sin
 * layout, las pistas se muestran sin mover paneles.
 */
export interface HintLayoutController {
  focusModule(module: ComponentType): Promise<unknown>;
  releaseModule(focused: unknown): void;
}

export const HINT_LAYOUT_CONTROLLER = new InjectionToken<HintLayoutController | null>('HINT_LAYOUT_CONTROLLER', {
  providedIn: 'root',
  factory: () => null,
});

export interface HintProps {
  type: HintType;
  showHighlightCircle?: boolean;
  focusModule?: boolean;
  axis?: Axis;
  customAnchor?: HTMLElement;
}

/** Una pista en pantalla (la dibuja el componente anfitrion de pistas). */
export interface VisibleHint {
  id: string;
  type: HintType;
  axis: Axis;
  /** Elemento al que apunta (el circulo resaltado o el ancla). */
  target: HTMLElement | null;
  /** De que lado del objetivo se dibuja. */
  side: PositionSide;
  highlightCircle?: HTMLElement;
  customAnchor?: HTMLElement;
  collectionId: HintCollectionType | null;
  componentProps: Record<string, unknown>;
  onEnter?: () => void;
  onBack?: () => void;
  onClose?: () => void;
}

/**
 * Pistas para el usuario (globos que explican una parte de la interfaz).
 * Respeta "no mostrar mas", espera a que no haya popups bloqueantes, puede
 * resaltar el elemento con un circulo y se reubica al cambiar el tamano de
 * la ventana. Teclado: Enter = siguiente, Escape = cerrar, atajo "Atras".
 */
@Injectable({ providedIn: 'root' })
export class HintService {
  private readonly _renderer: Renderer2 = inject(RendererFactory2).createRenderer(null, null);
  private readonly _localStorageService = inject(LocalStorageService);
  private readonly _blockingPopupService = inject(BlockingPopupService);
  private readonly _layout = inject(HINT_LAYOUT_CONTROLLER);
  private readonly _visibleHints = new Map<string, VisibleHint>();
  private readonly _visibleHints$ = new BehaviorSubject<VisibleHint[]>([]);
  private readonly _focusedModules = new Map<string, unknown>();
  private _hintSettings: HintsSettings | null = null;
  private _backShortcut: Shortcut[] = [];
  private _subscriptions: Subscription[] = [];
  private _resizeTimeout: ReturnType<typeof setTimeout> | null = null;

  get visibleHints$(): Observable<VisibleHint[]> {
    return this._visibleHints$.asObservable();
  }

  setup(): void {
    this._subscriptions = [
      this._localStorageService.hints.data$.subscribe((settings) => (this._hintSettings = settings)),
      this._localStorageService.app.data$.subscribe((settings) => (this._backShortcut = (settings.shortcuts as Record<string, Shortcut[]>)[GeneralShortcutAction.Back] ?? [])),
    ];
    window.addEventListener('resize', this._onWindowResize);
  }

  tearDown(): void {
    this._subscriptions.forEach((s) => s.unsubscribe());
    this._subscriptions = [];
    window.removeEventListener('resize', this._onWindowResize);
  }

  /** Crea y muestra una pista. `null` si el usuario pidio no verla mas. */
  async createAndPresentHint(props: HintProps, collectionId: HintCollectionType | null = null, componentProps: Record<string, unknown> = {}): Promise<VisibleHint | null> {
    if (!this._canShowAgain(collectionId || props.type)) {
      return null;
    }
    await this._waitIfBlockingPopupIsVisible();

    const id = `${props.type}|${generateObjectId()}`;
    if (props.focusModule && this._layout) {
      this._focusedModules.set(id, await this._layout.focusModule(HintAnchors[props.type].module));
    }
    const anchor = props.customAnchor ?? document.getElementById(HintAnchors[props.type].id);
    const target = props.showHighlightCircle && anchor ? this._renderHighlightCircle(anchor) : anchor;
    const axis = props.axis ?? Axis.X;
    const hint: VisibleHint = {
      id,
      type: props.type,
      axis,
      target,
      side: target ? getPositionBasedOnAxis(target, axis) : PositionSide.Bottom,
      highlightCircle: props.showHighlightCircle && target ? target : undefined,
      customAnchor: props.customAnchor,
      collectionId,
      componentProps: { id, collectionId, ...componentProps },
    };
    this._visibleHints.set(id, hint);
    this._emit();
    return hint;
  }

  /** Muestra la primera pista de una coleccion (las siguientes las encadena cada pista). */
  presentCollection(collectionId: HintCollectionType): Promise<VisibleHint | null> {
    if (!this._canShowAgain(collectionId)) {
      return Promise.resolve(null);
    }
    const collection = HintCollections[collectionId] as Map<HintType, Partial<HintProps>>;
    const [firstHintType, firstHintProps] = Array.from(collection.entries())[0];
    return this.createAndPresentHint({ type: firstHintType, ...firstHintProps }, collectionId, { checkBoxValue: false });
  }

  closeHint(id: string): void {
    const hint = this._visibleHints.get(id);
    if (!hint) {
      return;
    }
    if (hint.highlightCircle) {
      this._removeHighlightCircle(hint.highlightCircle);
    }
    this._visibleHints.delete(id);
    const focused = this._focusedModules.get(id);
    if (focused !== undefined) {
      this._layout?.releaseModule(focused);
      this._focusedModules.delete(id);
    }
    this._emit();
  }

  registerEnterHandler(id: string, handler: () => void): void {
    this._registerHintHandler(id, 'onEnter', handler);
  }

  registerBackHandler(id: string, handler: () => void): void {
    this._registerHintHandler(id, 'onBack', handler);
  }

  registerCloseHandler(id: string, handler: () => void): void {
    this._registerHintHandler(id, 'onClose', handler);
  }

  setDontShowAgain(dontShowAgain: boolean, item: string): void {
    this._localStorageService.hints.setDontShowAgain(dontShowAgain, item);
  }

  isVisible(id: string): boolean {
    return this._visibleHints.has(id);
  }

  /** Tecla apretada con la pista enfocada (la llama el componente de la pista). */
  handleKeydown(id: string, event: KeyboardEvent): void {
    const hint = this._visibleHints.get(id);
    if (!hint) {
      return;
    }
    if (this._backShortcut.some((shortcut) => shortcutMatchesEvent(shortcut, event))) {
      hint.onBack?.();
      return;
    }
    if (event.key === 'Enter' && hint.onEnter) {
      hint.onEnter();
    } else if (event.key === 'Enter' || event.key === 'Escape') {
      // onClose guarda el "no mostrar mas" y cierra; si no hay, se cierra directo.
      if (hint.onClose) {
        hint.onClose();
      } else {
        this.closeHint(id);
      }
    }
  }

  private _registerHintHandler(id: string, key: 'onEnter' | 'onBack' | 'onClose', handler: () => void): void {
    const hint = this._visibleHints.get(id);
    if (hint) {
      hint[key] = handler;
    }
  }

  private _canShowAgain(item: string): boolean {
    return !(this._hintSettings ?? this._localStorageService.hints.data).dontShowAgain.includes(item);
  }

  private async _waitIfBlockingPopupIsVisible(): Promise<void> {
    await firstValueFrom(this._blockingPopupService.isVisible$.pipe(filter((visible) => !visible)));
  }

  /** Circulo alrededor del elemento + fondo oscuro con un agujero en el circulo. */
  private _renderHighlightCircle(element: HTMLElement): HTMLElement {
    const rect = element.getBoundingClientRect();
    const borderWidth = 3;
    const diameter = Math.max(rect.width, rect.height) + borderWidth * 5;
    const radius = diameter / 2;
    const centerX = rect.left + window.scrollX + rect.width / 2;
    const centerY = rect.top + window.scrollY + rect.height / 2;

    const circle: HTMLElement = this._renderer.createElement('div');
    const circleStyles: Record<string, string> = {
      position: 'absolute',
      border: `${borderWidth}px solid var(--primary-cyan, #00c2d1)`,
      'border-radius': '50%',
      width: `${diameter}px`,
      height: `${diameter}px`,
      left: `${centerX - radius}px`,
      top: `${centerY - radius}px`,
    };
    Object.entries(circleStyles).forEach(([k, v]) => this._renderer.setStyle(circle, k, v));

    const overlay: HTMLElement = this._renderer.createElement('div');
    const overlayStyles: Record<string, string> = {
      position: 'fixed',
      top: '0',
      left: '0',
      width: '100vw',
      height: '100vh',
      background: `radial-gradient(circle at ${centerX}px ${centerY}px, transparent ${radius}px, rgba(0, 0, 0, 0.75) ${radius}px)`,
    };
    Object.entries(overlayStyles).forEach(([k, v]) => this._renderer.setStyle(overlay, k, v));
    this._renderer.appendChild(circle, overlay);
    this._renderer.appendChild(document.body, circle);
    return circle;
  }

  private _removeHighlightCircle(circle: HTMLElement): void {
    if (circle.parentNode) {
      this._renderer.removeChild(circle.parentNode, circle);
    }
  }

  /** Al cambiar el tamano de la ventana se rearman las pistas visibles en su nueva posicion. */
  private readonly _onWindowResize = (): void => {
    if (this._resizeTimeout) {
      clearTimeout(this._resizeTimeout);
    }
    this._resizeTimeout = setTimeout(() => void this.repositionVisibleHints(), 500);
  };

  async repositionVisibleHints(): Promise<void> {
    for (const hint of Array.from(this._visibleHints.values())) {
      const handlers = { onEnter: hint.onEnter, onBack: hint.onBack, onClose: hint.onClose };
      this.closeHint(hint.id);
      const newHint = await this.createAndPresentHint(
        { type: hint.type, showHighlightCircle: !!hint.highlightCircle, axis: hint.axis, focusModule: false, customAnchor: hint.customAnchor },
        hint.collectionId,
        hint.componentProps,
      );
      if (newHint) {
        Object.assign(newHint, handlers);
      }
    }
  }

  private _emit(): void {
    this._visibleHints$.next(Array.from(this._visibleHints.values()));
  }
}

/**
 * De que lado del elemento va la pista. Eje Y: arriba o abajo segun la mitad
 * de la pantalla. Eje X: izquierda/derecha (o arriba/abajo si el elemento es
 * mas ancho que media pantalla).
 */
export function getPositionBasedOnAxis(element: Element, axis: Axis): PositionSide {
  const rect = element.getBoundingClientRect();
  const verticalMidpoint = window.innerHeight / 2;
  if (axis === Axis.Y) {
    return rect.top > verticalMidpoint ? PositionSide.Top : PositionSide.Bottom;
  }
  const horizontalMidpoint = window.innerWidth / 2;
  if (rect.width > horizontalMidpoint) {
    return rect.top < verticalMidpoint ? PositionSide.Top : PositionSide.Bottom;
  }
  return rect.left < horizontalMidpoint ? PositionSide.Right : PositionSide.Left;
}
