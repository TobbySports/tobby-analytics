import { BehaviorSubject, Observable, Subject, Subscription, map } from 'rxjs';
import { generateObjectId } from '../object-id.utils';

// Observables "con transaccion": cada emision lleva un id que identifica la
// operacion que la produjo. Sirve para que quien escucha sepa si un cambio
// lo causo el mismo (y no reaccionar dos veces).

export function generateTransactionId(transactionSuffix: string): string {
  return `${transactionSuffix}-${generateObjectId()}`;
}

export interface TransactionValue<T> {
  value: T;
  transactionId: string | null;
}

export class TransactionSubject<T> extends Observable<T> {
  protected _transactionId: string | null = null;
  private _transactionObservable: Observable<TransactionValue<T>> | null = null;
  private readonly _source: Subject<T>;

  constructor(sourceFactory: () => Subject<T> = () => new Subject<T>()) {
    const source = sourceFactory();
    super((subscriber) => source.subscribe(subscriber));
    this._source = source;
  }

  /** Id de la ultima transaccion emitida. */
  get transactionId(): string | null {
    return this._transactionId;
  }

  subscribeTransaction(callback: (value: T, transactionId: string | null) => void): Subscription {
    return this.subscribe((value) => callback(value, this._transactionId));
  }

  asTransactionObservable(): Observable<TransactionValue<T>> {
    if (!this._transactionObservable) {
      this._transactionObservable = this.pipe(map((value) => ({ value, transactionId: this._transactionId })));
    }
    return this._transactionObservable;
  }

  nextTransaction(value: T, transactionId: string): void {
    this._transactionId = transactionId;
    this._source.next(value);
  }

  complete(): void {
    this._source.complete();
  }

  error(err: unknown): void {
    this._source.error(err);
  }

  asObservable(): Observable<T> {
    return this;
  }
}

export class TransactionBehaviorSubject<T> extends TransactionSubject<T> {
  private _value: T;

  constructor(initialValue: T) {
    super(() => new BehaviorSubject<T>(initialValue));
    this._value = initialValue;
  }

  get value(): T {
    return this._value;
  }

  override nextTransaction(value: T, transactionId: string): void {
    this._value = value;
    super.nextTransaction(value, transactionId);
  }
}
