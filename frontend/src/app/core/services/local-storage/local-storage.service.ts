import { Injectable, InjectionToken, inject } from '@angular/core';
import { invoke } from '@tauri-apps/api/core';
import { BehaviorSubject, Observable, Subscription, distinctUntilChanged, map, skip } from 'rxjs';
import { LocalStorageType } from '../../models/local-storage/local-storage.model';
import { AppLocalStorage } from './app-local-storage';
import { AuthLocalStorage } from './auth-local-storage';
import { BaseLocalStorage } from './base/base-local-storage';
import { LocalStorageBackend, TauriLocalStorageBackend } from './base/local-storage-backend';
import type { LocalStorageWindowChannel } from './base/reactive-local-storage';
import { TauriLocalStorageWindowChannel } from './base/tauri-window-channel';
import { CaptureLocalStorage } from './capture-local-storage';
import { ExplorerLocalStorage } from './explorer-local-storage';
import { OngoingMetadataLocalStorage } from './ongoing-local-storage';
import {
  ClipDescriptionLocalStorage,
  CodingLocalStorage,
  ExportContainerLocalStorage,
  ExportHistoryLocalStorage,
  ExportVideoLocalStorage,
  FlexibleLayoutLocalStorage,
  HintsLocalStorage,
  SharingLocalStorage,
  ShowcaseLocalStorage,
  VisualizationsLocalStorage,
} from './settings-local-storages';
import { WorkspacesLocalStorage } from './workspaces-local-storage';

export type DamagedSettings = { kind: 'rebuilt'; kept: number; damagedCopy: string } | { kind: 'temporary'; reason: string };

/** Donde persisten los stores (en tests se reemplaza por uno en memoria). */
export const LOCAL_STORAGE_BACKEND = new InjectionToken<LocalStorageBackend>('LOCAL_STORAGE_BACKEND', {
  providedIn: 'root',
  factory: () => new TauriLocalStorageBackend(),
});

/** Canal para sincronizar stores entre ventanas. */
export const LOCAL_STORAGE_WINDOW_CHANNEL = new InjectionToken<LocalStorageWindowChannel | null>('LOCAL_STORAGE_WINDOW_CHANNEL', {
  providedIn: 'root',
  factory: () => new TauriLocalStorageWindowChannel(),
});

/**
 * Todos los stores de preferencias. `auth` es global; el resto es por
 * usuario: se activan cuando hay un usuario logueado y se desactivan
 * (vuelven a defaults) al cerrar sesion.
 */

/** Perfil de las preferencias cuando no hay sesion iniciada (la app funciona sin cuentas). */
export const LocalProfileId = 'local';

@Injectable({ providedIn: 'root' })
export class LocalStorageService {
  private readonly _backend = inject(LOCAL_STORAGE_BACKEND);
  private readonly _channel = inject(LOCAL_STORAGE_WINDOW_CHANNEL);
  private readonly _localStorages = new Map<LocalStorageType, BaseLocalStorage<object>>();
  private _userScopedStorages: BaseLocalStorage<object>[] = [];
  private _authSubscription: Subscription | null = null;
  private _isSetUp = false;
  private readonly _ready$ = new BehaviorSubject(false);

  private _auth!: AuthLocalStorage;
  private _app!: AppLocalStorage;
  private _workspaces!: WorkspacesLocalStorage;
  private _flexibleLayout!: FlexibleLayoutLocalStorage;
  private _clipDescription!: ClipDescriptionLocalStorage;
  private _exportVideo!: ExportVideoLocalStorage;
  private _exportContainer!: ExportContainerLocalStorage;
  private _exportHistory!: ExportHistoryLocalStorage;
  private _visualizations!: VisualizationsLocalStorage;
  private _hints!: HintsLocalStorage;
  private _capture!: CaptureLocalStorage;
  private _ongoingMetadata!: OngoingMetadataLocalStorage;
  private _coding!: CodingLocalStorage;
  private _sharing!: SharingLocalStorage;
  private _showcase!: ShowcaseLocalStorage;
  private _explorer!: ExplorerLocalStorage;

  async setup(isMainWindow: boolean): Promise<void> {
    if (this._isSetUp) {
      return;
    }
    this._isSetUp = true;
    const backend = this._backend;
    const channel = this._channel;

    this._auth = this._register(new AuthLocalStorage(backend, channel));
    this._app = this._register(new AppLocalStorage(backend, channel));
    this._workspaces = this._register(new WorkspacesLocalStorage(backend, channel));
    this._flexibleLayout = this._register(new FlexibleLayoutLocalStorage(backend, channel));
    this._clipDescription = this._register(new ClipDescriptionLocalStorage(backend, channel));
    this._exportVideo = this._register(new ExportVideoLocalStorage(backend, channel));
    this._exportContainer = this._register(new ExportContainerLocalStorage(backend, channel));
    this._exportHistory = this._register(new ExportHistoryLocalStorage(backend, channel));
    this._visualizations = this._register(new VisualizationsLocalStorage(backend, channel));
    this._hints = this._register(new HintsLocalStorage(backend, channel));
    this._capture = this._register(new CaptureLocalStorage(backend, channel));
    this._ongoingMetadata = this._register(new OngoingMetadataLocalStorage(backend));
    this._coding = this._register(new CodingLocalStorage(backend, channel));
    this._sharing = this._register(new SharingLocalStorage(backend, channel));
    this._showcase = this._register(new ShowcaseLocalStorage(backend, channel));
    this._explorer = this._register(new ExplorerLocalStorage(backend, channel));

    this._userScopedStorages = [...this._localStorages.values()].filter((v) => v.isUserScoped);

    // Los stores por usuario arrancan inactivos; auth es el unico que carga ya.
    for (const localStorage of this._localStorages.values()) {
      await localStorage.setup(isMainWindow);
    }
    await this._auth.isLoaded;

    // Sin sesion se usa el perfil de este equipo: las preferencias se guardan igual.
    await this._initializeUserScopedStorages(this._auth.data.user?._id ?? LocalProfileId);

    // Cambios de usuario posteriores (login/logout): al salir se vuelve al perfil local.
    this._authSubscription = this._auth.data$
      .pipe(
        map((data) => data.user?._id ?? LocalProfileId),
        distinctUntilChanged(),
        skip(1),
      )
      .subscribe((newUserId) => {
        void this._switchUserScopedStorages(newUserId);
      });
    this._ready$.next(true);
  }

  /** true cuando los stores ya se pueden leer y escribir (despues de `setup`). */
  get ready$(): Observable<boolean> {
    return this._ready$.pipe(distinctUntilChanged());
  }

  async tearDown(): Promise<void> {
    this._ready$.next(false);
    this._authSubscription?.unsubscribe();
    this._authSubscription = null;
    for (const localStorage of this._localStorages.values()) {
      await localStorage.tearDown();
    }
    this._localStorages.clear();
    this._userScopedStorages = [];
    this._isSetUp = false;
  }

  /** Vuelve a defaults los stores indicados (o todos). */
  reset(types?: LocalStorageType[]): void {
    const storages = types ? types.map((type) => this._localStorages.get(type)).filter((v) => !!v) : [...this._localStorages.values()];
    storages.forEach((localStorage) => localStorage.reset());
  }

  /** Espera a que se escriban todos los cambios pendientes. */
  async flush(): Promise<void> {
    await Promise.all([...this._localStorages.values()].map((v) => v.flush()));
  }

  /** Lo que pasó si los ajustes estaban dañados al arrancar. Se dice una sola vez. */
  startupNotice(): Promise<DamagedSettings | null> {
    return invoke('local_storage_notice');
  }

  /** Copia de seguridad de todo el local-storage (opcionalmente a un archivo JSON). */
  async backup(backupPath?: string): Promise<unknown> {
    await this.flush();
    return invoke('local_storage_backup', { backupPath: backupPath ?? null });
  }

  /** Restaura un backup y recarga los stores activos. */
  async restore(backupPath: string): Promise<void> {
    await this.flush();
    await invoke('local_storage_restore', { backupPath });
    for (const localStorage of this._localStorages.values()) {
      await localStorage.load();
    }
  }

  get auth(): AuthLocalStorage {
    return this._auth;
  }
  get app(): AppLocalStorage {
    return this._app;
  }
  get workspaces(): WorkspacesLocalStorage {
    return this._workspaces;
  }
  get flexibleLayout(): FlexibleLayoutLocalStorage {
    return this._flexibleLayout;
  }
  get clipDescription(): ClipDescriptionLocalStorage {
    return this._clipDescription;
  }
  get exportVideo(): ExportVideoLocalStorage {
    return this._exportVideo;
  }
  get exportContainer(): ExportContainerLocalStorage {
    return this._exportContainer;
  }
  get exportHistory(): ExportHistoryLocalStorage {
    return this._exportHistory;
  }
  get visualizations(): VisualizationsLocalStorage {
    return this._visualizations;
  }
  get hints(): HintsLocalStorage {
    return this._hints;
  }
  get capture(): CaptureLocalStorage {
    return this._capture;
  }
  get ongoingMetadata(): OngoingMetadataLocalStorage {
    return this._ongoingMetadata;
  }
  get coding(): CodingLocalStorage {
    return this._coding;
  }
  get sharing(): SharingLocalStorage {
    return this._sharing;
  }
  get showcase(): ShowcaseLocalStorage {
    return this._showcase;
  }
  get explorer(): ExplorerLocalStorage {
    return this._explorer;
  }

  private _register<T extends BaseLocalStorage<any>>(instance: T): T {
    if (this._localStorages.has(instance.id)) {
      throw new Error(`Local-storage '${instance.id}' is registered twice`);
    }
    this._localStorages.set(instance.id, instance);
    return instance;
  }

  private async _initializeUserScopedStorages(userId: string): Promise<void> {
    for (const storage of this._userScopedStorages) {
      storage.setUserScope(userId);
      await storage.load();
    }
  }

  /** Deja los datos del usuario anterior (sin pisarlos) y carga los del nuevo. */
  private async _switchUserScopedStorages(userId: string): Promise<void> {
    for (const storage of this._userScopedStorages) {
      await storage.clearUserScope();
    }
    await this._initializeUserScopedStorages(userId);
  }
}
