import { BehaviorSubject, Observable, Subscription } from 'rxjs';
import type { OrganizerElement } from '../utils/organizer/organizer-item.utils';

/** Elementos y seleccion de un workspace, como valores sincronos + observables. */
export class WorkspaceElementsObservables {
  private readonly _elements$ = new BehaviorSubject<OrganizerElement[]>([]);
  private readonly _selectedElements$ = new BehaviorSubject<OrganizerElement[]>([]);
  private _subscription: Subscription | null = new Subscription();

  constructor(
    private readonly _workspaceId: string,
    elementsSource$: Observable<OrganizerElement[]>,
    selectedElementsSource$: Observable<OrganizerElement[]>,
  ) {
    this._subscription!.add(elementsSource$.subscribe((elements) => this._elements$.next(elements)));
    this._subscription!.add(selectedElementsSource$.subscribe((selected) => this._selectedElements$.next(selected)));
  }

  get workspaceId(): string {
    return this._workspaceId;
  }

  get elements$(): Observable<OrganizerElement[]> {
    return this._elements$.asObservable();
  }

  get selectedElements$(): Observable<OrganizerElement[]> {
    return this._selectedElements$.asObservable();
  }

  getElements(): OrganizerElement[] {
    return this._elements$.value;
  }

  getSelectedElements(): OrganizerElement[] {
    return this._selectedElements$.value;
  }

  /** Vacia los datos y termina (asi nadie necesita manejar `complete`). */
  complete(): void {
    this._subscription?.unsubscribe();
    this._subscription = null;
    this._selectedElements$.next([]);
    this._elements$.next([]);
    this._selectedElements$.complete();
    this._elements$.complete();
  }
}
