import { Observable, Subscription, combineLatest, map } from 'rxjs';
import type { OrganizerElement } from '../../utils/organizer/organizer-item.utils';
import { generateTransactionId, TransactionBehaviorSubject, TransactionValue } from '../../utils/rxjs/transaction-behavior-subject.class';
import type { WorkspaceTimeline } from './organizer-bridges';

/** Carpeta abierta en el organizer (null = raiz). */
export interface FocusedContainer {
  id: string | null;
  path: string;
  hasParent: boolean;
}

export const DefaultFocusedContainer: FocusedContainer = { id: null, path: '/', hasParent: false };

export const OrganizerWorkspaceTxSuffix = {
  RenderedElementIds: 'rendered-element-ids',
  FocusedContainer: 'focused-container',
  WorkspaceTimeline: 'workspace-timeline',
  WorkspaceTimelineSync: 'workspace-timeline-sync',
  CanNavigateFocusedPath: 'can-navigate',
  Complete: 'complete',
} as const;

/** Lo que se manda a otra ventana para que muestre el mismo estado. */
export interface OrganizerWorkspaceBroadcast {
  elements: OrganizerElement[];
  selectedElements: OrganizerElement[];
  focusedContainer: FocusedContainer;
  workspaceTimelineByPlaybackId: Map<string, WorkspaceTimeline | null>;
  canNavigateFocusedPath: boolean;
}

/**
 * Estado de pantalla de un workspace abierto: carpeta enfocada, elementos
 * visibles (en el orden en que se ven), que timeline tiene abierto cada
 * reproductor y si se puede navegar al siguiente/anterior.
 */
export class OrganizerWorkspaceObservables {
  private readonly _renderedElementIds$ = new TransactionBehaviorSubject<ReadonlySet<string>>(new Set());
  private readonly _focusedContainer$ = new TransactionBehaviorSubject<FocusedContainer>(DefaultFocusedContainer);
  private readonly _canNavigateFocusedPath$ = new TransactionBehaviorSubject<boolean>(false);
  private readonly _workspaceTimeline$ByPlaybackId = new Map<string, TransactionBehaviorSubject<WorkspaceTimeline | null>>();
  private readonly _renderedElements$: Observable<OrganizerElement[]>;
  private _subscription: Subscription | null = new Subscription();

  constructor(
    private readonly _workspaceId: string,
    elements$: Observable<OrganizerElement[]>,
    private readonly _getElements: () => OrganizerElement[],
  ) {
    this._renderedElements$ = combineLatest([elements$, this._renderedElementIds$.asObservable()]).pipe(map(([elements, ids]) => filterInRenderedOrder(elements, ids)));
    // Si cambia (o se borra) un timeline abierto en un reproductor, el reproductor se entera.
    let previousElements: OrganizerElement[] = [];
    this._subscription!.add(
      elements$.subscribe((elements) => {
        const previous = previousElements;
        previousElements = elements;
        for (const workspaceTimeline$ of this._workspaceTimeline$ByPlaybackId.values()) {
          const current = workspaceTimeline$.value;
          if (!current) {
            continue;
          }
          const element = elements.find((e) => e._id === current.timeline._id);
          if (element === previous.find((e) => e._id === current.timeline._id)) {
            continue;
          }
          workspaceTimeline$.nextTransaction(
            element ? { workspace: current.workspace, timeline: structuredClone(element) as WorkspaceTimeline['timeline'] } : null,
            OrganizerWorkspaceTxSuffix.WorkspaceTimelineSync,
          );
        }
      }),
    );
  }

  get workspaceId(): string {
    return this._workspaceId;
  }
  get renderedElements$(): Observable<OrganizerElement[]> {
    return this._renderedElements$;
  }
  get focusedContainer$(): Observable<FocusedContainer> {
    return this._focusedContainer$.asObservable();
  }
  get focusedContainer$Transaction(): Observable<TransactionValue<FocusedContainer>> {
    return this._focusedContainer$.asTransactionObservable();
  }
  get canNavigateFocusedPath$(): Observable<boolean> {
    return this._canNavigateFocusedPath$.asObservable();
  }
  get canNavigateFocusedPath$Transaction(): Observable<TransactionValue<boolean>> {
    return this._canNavigateFocusedPath$.asTransactionObservable();
  }

  getRenderedElementIds(): ReadonlySet<string> {
    return this._renderedElementIds$.value;
  }

  getRenderedElements(): OrganizerElement[] {
    return filterInRenderedOrder(this._getElements(), this._renderedElementIds$.value);
  }

  getFocusedContainer(): FocusedContainer {
    return this._focusedContainer$.value;
  }

  getCanNavigateFocusedPath(): boolean {
    return this._canNavigateFocusedPath$.value;
  }

  getWorkspaceTimeline$ByPlaybackId(playbackId: string): Observable<WorkspaceTimeline | null> {
    return this._getOrCreate(playbackId).asObservable();
  }

  getWorkspaceTimelineByPlaybackId(playbackId: string): WorkspaceTimeline | null {
    return this._workspaceTimeline$ByPlaybackId.get(playbackId)?.value ?? null;
  }

  getWorkspaceTimelinesByPlaybackId(): Map<string, WorkspaceTimeline | null> {
    return new Map(Array.from(this._workspaceTimeline$ByPlaybackId, ([id, subject]) => [id, subject.value]));
  }

  nextRenderedElementIds(ids: Iterable<string>, transactionId = generateTransactionId(OrganizerWorkspaceTxSuffix.RenderedElementIds)): void {
    this._renderedElementIds$.nextTransaction(new Set(ids), transactionId);
  }

  nextFocusedContainer(container: FocusedContainer, transactionId = generateTransactionId(OrganizerWorkspaceTxSuffix.FocusedContainer)): void {
    this._focusedContainer$.nextTransaction(container, transactionId);
  }

  nextWorkspaceTimelineByPlaybackId(playbackId: string, workspaceTimeline: WorkspaceTimeline | null, transactionId = generateTransactionId(OrganizerWorkspaceTxSuffix.WorkspaceTimeline)): void {
    this._getOrCreate(playbackId).nextTransaction(workspaceTimeline, transactionId);
  }

  nextCanNavigateFocusedPath(canNavigate: boolean, transactionId = generateTransactionId(OrganizerWorkspaceTxSuffix.CanNavigateFocusedPath)): void {
    if (canNavigate !== this._canNavigateFocusedPath$.value) {
      this._canNavigateFocusedPath$.nextTransaction(canNavigate, transactionId);
    }
  }

  /** Aplica el estado recibido de otra ventana (elementos y seleccion van por los servicios de datos). */
  nextAllObservables(data: Pick<OrganizerWorkspaceBroadcast, 'focusedContainer' | 'canNavigateFocusedPath' | 'workspaceTimelineByPlaybackId'>): void {
    this.nextFocusedContainer(data.focusedContainer);
    this.nextCanNavigateFocusedPath(data.canNavigateFocusedPath);
    data.workspaceTimelineByPlaybackId?.forEach((timeline, playbackId) => this.nextWorkspaceTimelineByPlaybackId(playbackId, timeline));
  }

  getBroadcastData(elements: OrganizerElement[], selectedElements: OrganizerElement[]): OrganizerWorkspaceBroadcast {
    return {
      elements,
      selectedElements,
      focusedContainer: this.getFocusedContainer(),
      workspaceTimelineByPlaybackId: this.getWorkspaceTimelinesByPlaybackId(),
      canNavigateFocusedPath: this.getCanNavigateFocusedPath(),
    };
  }

  /** Los ids de todos los timelines abiertos en algun reproductor. */
  areTimelinesOpen(ids: readonly string[]): boolean {
    const open = new Set(Array.from(this._workspaceTimeline$ByPlaybackId.values(), (v) => v.value?.timeline._id).filter(Boolean));
    return ids.every((id) => open.has(id));
  }

  /** Vacia todo (los suscriptores ven el estado vacio) y termina. */
  complete(): void {
    this._subscription?.unsubscribe();
    this._subscription = null;
    const tx = generateTransactionId(OrganizerWorkspaceTxSuffix.Complete);
    this._canNavigateFocusedPath$.nextTransaction(false, tx);
    this._workspaceTimeline$ByPlaybackId.forEach((v) => v.nextTransaction(null, tx));
    this._renderedElementIds$.nextTransaction(new Set(), tx);
    this._focusedContainer$.nextTransaction(DefaultFocusedContainer, tx);
    this._renderedElementIds$.complete();
    this._focusedContainer$.complete();
    this._workspaceTimeline$ByPlaybackId.forEach((v) => v.complete());
    this._canNavigateFocusedPath$.complete();
  }

  private _getOrCreate(playbackId: string): TransactionBehaviorSubject<WorkspaceTimeline | null> {
    let subject = this._workspaceTimeline$ByPlaybackId.get(playbackId);
    if (!subject) {
      subject = new TransactionBehaviorSubject<WorkspaceTimeline | null>(null);
      this._workspaceTimeline$ByPlaybackId.set(playbackId, subject);
    }
    return subject;
  }
}

function filterInRenderedOrder(elements: readonly OrganizerElement[], renderedIds: ReadonlySet<string>): OrganizerElement[] {
  const byId = new Map(elements.map((v) => [v._id, v]));
  return Array.from(renderedIds, (id) => byId.get(id)).filter((v): v is OrganizerElement => !!v);
}
