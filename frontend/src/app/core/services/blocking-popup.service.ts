import { Injectable } from '@angular/core';
import { BehaviorSubject, Observable, map } from 'rxjs';
import { Z_INDEX } from '../constants/z-index.constants';
import { ActionPopupContents } from '../models/blocking-popup/action-popups.model';
import { ActionPopupType, BlockingPopupType, ComponentPopupIsClosable, ComponentPopupType, CustomPopupType } from '../models/blocking-popup/blocking-popup.model';
import { CustomPopupContents } from '../models/blocking-popup/custom-popup.model';

export interface BlockingPopupButton {
  id: string;
  label: string;
  color?: string;
  isDefault?: boolean;
}

export interface ActionPopupContent {
  title?: string;
  descriptions?: string[];
  buttons?: BlockingPopupButton[];
  isClosable?: boolean;
  [key: string]: unknown;
}

/** Lo que devuelve un popup al cerrarse: el boton elegido ('' = cancelar/cerrar) y datos opcionales. */
export interface BlockingPopupResult<R = unknown> {
  actionType: string | undefined;
  returnData: R | undefined;
}

export type BlockingPopupInnerType = ActionPopupType | CustomPopupType | ComponentPopupType;

export interface BlockingPopupData {
  type: BlockingPopupType;
  innerType: BlockingPopupInnerType;
  content: ActionPopupContent | { type: BlockingPopupInnerType };
  isClosable: boolean;
  data: unknown;
  transparent: boolean;
  clearBackdrop: boolean;
  /** Cierra este popup y resuelve la promesa de quien lo abrio. */
  dismiss: (actionType?: string, returnData?: unknown) => void;
}

/**
 * Popups que bloquean la app hasta que el usuario responde. Se apilan: se
 * muestra el ultimo abierto. `show*` devuelve una promesa que se resuelve
 * al cerrarse con lo que eligio el usuario.
 */
@Injectable({ providedIn: 'root' })
export class BlockingPopupService {
  private readonly _blockingPopups$ = new BehaviorSubject<BlockingPopupData[]>([]);
  private readonly _blockingPopup$ = this._blockingPopups$.pipe(map((v) => v[0] ?? null));
  private readonly _isVisible$ = this._blockingPopups$.pipe(map((v) => v.length > 0));
  private readonly _zIndexOffset$ = new BehaviorSubject<number>(Z_INDEX.blockingPopupOffset);

  get isVisible$(): Observable<boolean> {
    return this._isVisible$;
  }

  get isVisible(): boolean {
    return this._blockingPopups$.value.length > 0;
  }

  /** El popup de arriba de la pila (el que se ve). */
  get blockingPopup$(): Observable<BlockingPopupData | null> {
    return this._blockingPopup$;
  }

  get zIndexOffset$(): Observable<number> {
    return this._zIndexOffset$.asObservable();
  }

  /** Popup de confirmacion con botones (contenido predefinido, se puede pisar en parte). */
  showActionPopup(type: ActionPopupType, contentOverride?: Partial<ActionPopupContent>): Promise<BlockingPopupResult> {
    const content: ActionPopupContent = { ...(ActionPopupContents as Record<string, ActionPopupContent>)[type], ...contentOverride };
    return this._showBlockingPopup(BlockingPopupType.Action, type, content, content.isClosable ?? true);
  }

  showCustomPopup(type: CustomPopupType): Promise<BlockingPopupResult> {
    const content = (CustomPopupContents as Record<string, ActionPopupContent>)[type];
    return this._showBlockingPopup(BlockingPopupType.Custom, type, content, content?.isClosable ?? true);
  }

  /** Popup con un componente propio (ej. barra de progreso). */
  showComponentPopup<R = unknown>(type: ComponentPopupType, data: unknown = null, transparent = false, clearBackdrop = false): Promise<BlockingPopupResult<R>> {
    const isClosable = (ComponentPopupIsClosable as Record<string, boolean>)[type] ?? false;
    return this._showBlockingPopup(BlockingPopupType.Component, type, { type }, isClosable, data, transparent, clearBackdrop) as Promise<BlockingPopupResult<R>>;
  }

  /** Pide un texto en un diálogo de la app (los del navegador congelan la ventana). `null` si se cancela. */
  async askText(title: string, value: string, options: { action?: string; hint?: string; optional?: boolean } = {}): Promise<string | null> {
    const { actionType, returnData } = await this.showComponentPopup<string>(ComponentPopupType.Rename, { title, name: value, action: 'Guardar', ...options });
    return actionType === 'ok' ? returnData?.trim() ?? '' : null;
  }

  /** Cierra el popup de ese tipo como si se hubiera cancelado. */
  hideBlockingPopup(type: BlockingPopupInnerType): void {
    this._blockingPopups$.value.find((v) => v.innerType === type)?.dismiss();
  }

  /** Para que un popup de instancia unica quede por encima mientras tanto. */
  moveBelowOverlays(): void {
    this._zIndexOffset$.next(-Z_INDEX.overlayBase - 1);
  }

  resetZIndex(): void {
    this._zIndexOffset$.next(Z_INDEX.blockingPopupOffset);
  }

  private _showBlockingPopup(
    type: BlockingPopupType,
    innerType: BlockingPopupInnerType,
    content: BlockingPopupData['content'],
    isClosable: boolean,
    data: unknown = null,
    transparent = false,
    clearBackdrop = false,
  ): Promise<BlockingPopupResult> {
    return new Promise((resolve) => {
      let dismissed = false;
      const popupData: BlockingPopupData = {
        type,
        innerType,
        content,
        isClosable,
        data,
        transparent,
        clearBackdrop,
        dismiss: (actionType, returnData) => {
          if (dismissed) {
            return;
          }
          dismissed = true;
          this._blockingPopups$.next(this._blockingPopups$.value.filter((v) => v !== popupData));
          resolve({ actionType, returnData });
        },
      };
      this._blockingPopups$.next([popupData, ...this._blockingPopups$.value]);
    });
  }
}
