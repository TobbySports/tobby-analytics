import { Injectable, Renderer2, RendererFactory2, inject } from '@angular/core';

export type DocumentEventHandlers = Partial<Record<keyof DocumentEventMap, (event: any) => void>>;

/** Escucha eventos del `document` y devuelve una funcion para dejar de escucharlos todos juntos. */
@Injectable({ providedIn: 'root' })
export class EventManagerService {
  private readonly _renderer: Renderer2 = inject(RendererFactory2).createRenderer(null, null);

  startListening(events: DocumentEventHandlers): () => void {
    const unlisteners = Object.entries(events).map(([event, callback]) => this._renderer.listen('document', event, callback!));
    return () => unlisteners.forEach((unlisten) => unlisten());
  }
}
