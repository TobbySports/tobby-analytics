import { Observable, Subject } from 'rxjs';
import { generateObjectId } from './object-id.utils';

/** Permiso de uso de un recurso. `invalidation$` avisa si se cierra a la fuerza. */
export interface AcquiredResource {
  token: string;
  invalidation$: Observable<void>;
}

/** Quién está usando cada recurso compartido (un proyecto abierto): se puede cerrar cuando lo suelta el último. */
export class ResourceConsumerTracker {
  private readonly _uses = new Map<string, { groupKey: string; closed: Subject<void> }>();

  acquire(groupKey: string, consumerId: string): AcquiredResource {
    const token = `${consumerId}:${generateObjectId()}`;
    const closed = new Subject<void>();
    this._uses.set(token, { groupKey, closed });
    return { token, invalidation$: closed.asObservable() };
  }

  release(token: string): { groupKey: string; isLastConsumer: boolean } {
    const use = this._uses.get(token);
    if (!use) throw new Error(`El permiso '${token}' ya se había soltado`);
    this._uses.delete(token);
    use.closed.complete();
    return { groupKey: use.groupKey, isLastConsumer: !this._of(use.groupKey).length };
  }

  /** Cierra el recurso aunque se esté usando: avisa a todos y olvida sus permisos. */
  forceInvalidateByGroupKey(groupKey: string): void {
    for (const [token, { closed }] of this._of(groupKey)) {
      this._uses.delete(token);
      closed.next();
      closed.complete();
    }
  }

  destroy(): void {
    this._uses.forEach(({ closed }) => closed.complete());
    this._uses.clear();
  }

  private _of(groupKey: string) {
    return [...this._uses].filter(([, use]) => use.groupKey === groupKey);
  }
}
