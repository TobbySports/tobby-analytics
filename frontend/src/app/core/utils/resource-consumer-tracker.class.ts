// Portado de Metrica Nexus: core/utils/resource-consumer-tracker.class.ts
// Lleva la cuenta de quien esta usando un recurso compartido (ej. un
// workspace abierto): cada consumidor recibe un token; al liberar el ultimo
// se puede cerrar el recurso. `forceInvalidateByGroupKey` avisa a todos.
import { Observable, Subject } from 'rxjs';
import { generateToken } from './lifecycle-token.utils';

export interface AcquiredResource {
  token: string;
  invalidation$: Observable<void>;
}

export class ResourceConsumerTracker {
  private readonly _tokensByGroupKey = new Map<string, Set<string>>();
  private readonly _groupKeyByToken = new Map<string, string>();
  private readonly _invalidationSubjects = new Map<string, Subject<void>>();

  acquire(groupKey: string, consumerId: string): AcquiredResource {
    const token = generateToken(consumerId);
    const invalidation$ = new Subject<void>();
    if (!this._tokensByGroupKey.has(groupKey)) {
      this._tokensByGroupKey.set(groupKey, new Set());
    }
    this._tokensByGroupKey.get(groupKey)!.add(token);
    this._groupKeyByToken.set(token, groupKey);
    this._invalidationSubjects.set(token, invalidation$);
    return { token, invalidation$: invalidation$.asObservable() };
  }

  release(token: string): { groupKey: string; isLastConsumer: boolean } {
    const groupKey = this._groupKeyByToken.get(token)!;
    this._groupKeyByToken.delete(token);
    const invalidation$ = this._invalidationSubjects.get(token);
    invalidation$?.complete();
    this._invalidationSubjects.delete(token);
    const tokens = this._tokensByGroupKey.get(groupKey)!;
    tokens.delete(token);
    const isLastConsumer = tokens.size === 0;
    if (isLastConsumer) {
      this._tokensByGroupKey.delete(groupKey);
    }
    return { groupKey, isLastConsumer };
  }

  forceInvalidateByGroupKey(groupKey: string): void {
    const tokens = this._tokensByGroupKey.get(groupKey);
    if (!tokens) {
      return;
    }
    for (const token of tokens) {
      const subject = this._invalidationSubjects.get(token);
      if (subject) {
        subject.next();
        subject.complete();
        this._invalidationSubjects.delete(token);
      }
      this._groupKeyByToken.delete(token);
    }
    this._tokensByGroupKey.delete(groupKey);
  }

  destroy(): void {
    this._invalidationSubjects.forEach((subject) => subject.complete());
    this._invalidationSubjects.clear();
    this._groupKeyByToken.clear();
    this._tokensByGroupKey.clear();
  }
}
