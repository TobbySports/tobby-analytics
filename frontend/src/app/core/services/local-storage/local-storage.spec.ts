import { beforeEach, describe, expect, it, vi } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { firstValueFrom } from 'rxjs';
import { createFakeTauri, FakeTauri } from '../../testing/fake-tauri';

const tauri = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock('@tauri-apps/api/core', async () => ({ invoke: tauri.invoke, Channel: (await import('../../testing/fake-tauri')).FakeChannel }));
vi.mock('@tauri-apps/api/event', () => ({ emit: vi.fn(async () => {}), listen: vi.fn(async () => () => {}) }));

import { CaptureSourceType } from '../../models/capture.model';
import { LocalStorageType } from '../../models/local-storage/local-storage.model';
import { DefaultShortcuts } from '../../models/shortcuts/shortcut-layout.model';
import { AppLocalStorage } from './app-local-storage';
import { deserializeStorageData, serializeStorageData, TauriLocalStorageBackend } from './base/local-storage-backend';
import type { LocalStorageWindowChannel } from './base/reactive-local-storage';
import { CaptureLocalStorage } from './capture-local-storage';
import { ExplorerLocalStorage } from './explorer-local-storage';
import { LOCAL_STORAGE_WINDOW_CHANNEL, LocalProfileId, LocalStorageService } from './local-storage.service';
import { OngoingMetadataLocalStorage } from './ongoing-local-storage';
import { HintsLocalStorage, VisualizationsLocalStorage } from './settings-local-storages';
import { WorkspacesLocalStorage } from './workspaces-local-storage';

let fake: FakeTauri;
let backend: TauriLocalStorageBackend;

beforeEach(() => {
  fake = createFakeTauri();
  tauri.invoke.mockReset();
  tauri.invoke.mockImplementation(fake.invoke);
  backend = new TauriLocalStorageBackend();
});

async function activeStore<T extends { setUserScope(id: string): void; setup(main: boolean): Promise<void>; load(): Promise<void> }>(store: T): Promise<T> {
  store.setUserScope('u1');
  await store.setup(true);
  await store.load();
  return store;
}

describe('BaseLocalStorage', () => {
  it('sin usuario esta inactivo: no lee ni escribe', async () => {
    const app = new AppLocalStorage(backend);
    await app.setup(true);
    expect(app.update({ languageLocale: 'en' })).toBe(false);
    expect(app.data.languageLocale).toBe('es');
    expect(fake.storage.size).toBe(0);
  });

  it('update hace merge y guarda en el documento del usuario', async () => {
    const app = await activeStore(new AppLocalStorage(backend));
    app.setLanguage('en');
    expect(app.data.languageLocale).toBe('en');
    await app.flush();
    expect(fake.storage.get('app|u1')).toMatchObject({ languageLocale: 'en', languageChosen: true, preTime: 10000 });
  });

  it('al cargar mezcla lo guardado con los defaults (campos nuevos quedan con su default)', async () => {
    fake.storage.set('app|u1', { languageLocale: 'es', shortcuts: DefaultShortcuts });
    const app = await activeStore(new AppLocalStorage(backend));
    expect(app.data.languageLocale).toBe('es');
    expect(app.data.followLiveTime).toBe(true);
  });

  it('el inglés heredado por defecto pasa a español; el elegido se respeta', async () => {
    fake.storage.set('app|u1', { languageLocale: 'en', shortcuts: DefaultShortcuts });
    expect((await activeStore(new AppLocalStorage(backend))).data.languageLocale).toBe('es');
    fake.storage.set('app|u1', { languageLocale: 'en', languageChosen: true, shortcuts: DefaultShortcuts });
    expect((await activeStore(new AppLocalStorage(backend))).data.languageLocale).toBe('en');
  });

  it('remove vuelve a defaults y borra el documento', async () => {
    const app = await activeStore(new AppLocalStorage(backend));
    app.setLanguage('en');
    await app.flush();
    app.remove();
    expect(app.data.languageLocale).toBe('es');
    await app.flush();
    expect(fake.storage.has('app|u1')).toBe(false);
  });

  it('clearUserScope desactiva el store y vuelve a defaults', async () => {
    const app = await activeStore(new AppLocalStorage(backend));
    app.setLanguage('en');
    await app.clearUserScope();
    expect(app.data.languageLocale).toBe('es');
    expect(app.update({ languageLocale: 'fr' })).toBe(false);
  });

  it('data$ emite cada cambio y dataChange$ dice que claves cambiaron', async () => {
    const app = await activeStore(new AppLocalStorage(backend));
    const change = firstValueFrom(app.dataChange$);
    app.setDelayTime(3000);
    expect((await change).changedKeys).toEqual(['delayTime']);
    expect((await firstValueFrom(app.data$)).delayTime).toBe(3000);
  });

  it('la ventana principal publica los cambios; las otras los reciben', async () => {
    const published: unknown[] = [];
    let listener: ((id: LocalStorageType, data: unknown) => void) | null = null;
    const channel: LocalStorageWindowChannel = {
      publish: (_id, data) => published.push(data),
      subscribe: (callback) => {
        listener = callback;
        return () => (listener = null);
      },
    };
    const main = await activeStore(new AppLocalStorage(backend, channel));
    main.setLanguage('es');
    expect(published.at(-1)).toMatchObject({ languageLocale: 'es' });

    const secondary = new AppLocalStorage(backend, channel);
    await secondary.setup(false);
    listener!(LocalStorageType.App, { ...main.data, languageLocale: 'pt' });
    expect(secondary.data.languageLocale).toBe('pt');
    await secondary.tearDown();
    expect(listener).toBeNull();
  });
});

describe('AppLocalStorage', () => {
  it('agrega atajos nuevos de los defaults sin pisar los del usuario', async () => {
    const [firstAction] = Object.keys(DefaultShortcuts);
    fake.storage.set('app|u1', { shortcuts: { [firstAction]: [{ keys: ['Q'] }] } });
    const app = await activeStore(new AppLocalStorage(backend));
    expect(Object.keys(app.data.shortcuts)).toEqual(expect.arrayContaining(Object.keys(DefaultShortcuts)));
    expect((app.data.shortcuts as any)[firstAction]).toEqual([{ keys: ['Q'] }]);
  });

  it('colores: sin repetidos, el mas nuevo primero, con tope', async () => {
    const app = await activeStore(new AppLocalStorage(backend));
    for (const color of ['1', '2', '3', '4', '5', '6', '7', '8', '9', '10']) {
      app.addPresetColor(color);
      app.addLastUsedColor(color);
    }
    app.addPresetColor('5');
    // Presets: 8 (uno queda para el boton "+").
    expect(app.data.presetColors).toEqual(['5', '10', '9', '8', '7', '6', '4', '3']);
    expect(app.data.lastUsedColors).toEqual(['10', '9', '8', '7', '6', '5', '4', '3', '2']);
    app.removePresetColor('5');
    app.removeLastUsedColor('10');
    expect(app.data.presetColors[0]).toBe('10');
    expect(app.data.lastUsedColors[0]).toBe('9');
  });

  it('aceleracion por hardware y render directo en GPU van atados', async () => {
    const app = await activeStore(new AppLocalStorage(backend));
    app.setPlaybackHardwareAccelerationEnabled('Coding', false);
    expect(app.isPlaybackDirectGpuRenderingEnabled('Coding')).toBe(false);
    app.setPlaybackDirectGpuRenderingEnabled('Coding', true);
    expect(app.isPlaybackHardwareAccelerationEnabled('Coding')).toBe(true);
    expect(app.isPlaybackHardwareAccelerationEnabled('Annotation')).toBe(true);
  });
});

describe('WorkspacesLocalStorage', () => {
  it('recientes: el ultimo abierto primero y sin duplicados', async () => {
    const workspaces = await activeStore(new WorkspacesLocalStorage(backend));
    const ws = (id: string) => ({ id, name: id, path: `C:/${id}.tobbyworkspace`, folderPath: 'C:/', lastOpened: 0, createdAt: null });
    workspaces.addToRecentWorkspaces(ws('a'));
    workspaces.addToRecentWorkspaces(ws('b'));
    workspaces.addToRecentWorkspaces(ws('a'));
    expect(workspaces.getRecentWorkspaces().map((v) => v.id)).toEqual(['a', 'b']);
    workspaces.removeRecentWorkspace('a');
    expect(workspaces.getRecentWorkspaces().map((v) => v.id)).toEqual(['b']);
  });

  it('al cargar saca los recientes cuyo archivo ya no existe', async () => {
    fake.storage.set('workspaces|u1', { recents: [{ id: 'a', path: 'C:/a' }, { id: 'b', path: 'C:/b' }], opening: [] });
    fake.existingPaths.add('C:/b');
    const workspaces = await activeStore(new WorkspacesLocalStorage(backend));
    expect(workspaces.getRecentWorkspaces().map((v) => v.id)).toEqual(['b']);
  });

  it('marca workspaces como "abriendose" y los desmarca', async () => {
    const workspaces = await activeStore(new WorkspacesLocalStorage(backend));
    await workspaces.markAsOpening('ws1');
    await workspaces.markAsOpening('ws1');
    expect(workspaces.data.opening).toEqual(['ws1']);
    expect(fake.storage.get('workspaces|u1')).toMatchObject({ opening: ['ws1'] });
    await workspaces.markAsOpened('ws1');
    expect(workspaces.isWorkspaceOpening('ws1')).toBe(false);
  });
});

describe('otros stores', () => {
  it('ongoing: borra los HLS al olvidar una captura y no duplica timelines', async () => {
    const ongoing = await activeStore(new OngoingMetadataLocalStorage(backend));
    ongoing.setCaptureTimeline('t1', { hlsPath: 'C:/tmp/hls' });
    ongoing.setCaptureTimeline('t1', { other: 1 });
    expect(ongoing.getCaptureTimeline('t1')).toEqual({ hlsPath: 'C:/tmp/hls', other: 1 });
    await ongoing.removeCaptureTimeline('t1');
    expect(fake.removedPaths).toEqual(['C:/tmp/hls']);
    expect(ongoing.getCaptureTimeline('t1')).toBeNull();

    ongoing.addTimelineData('t1', 'ws');
    ongoing.addTimelineData('t1', 'ws');
    expect(ongoing.getTimelineData()).toHaveLength(1);
    ongoing.removeTimelineData('t1');
    expect(ongoing.getTimelineData()).toHaveLength(0);
  });

  it('explorer: crear, actualizar, abrir, la mas reciente, borrar y deshacer', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(1000);
    const explorer = await activeStore(new ExplorerLocalStorage(backend));
    const a = explorer.createSession('A', { q: 1 });
    vi.setSystemTime(2000);
    const b = explorer.createSession('B', { q: 2 });
    expect(a.id).toMatch(/^[0-9a-f]{24}$/);
    expect(explorer.getLatestSession()?.id).toBe(b.id);

    vi.setSystemTime(3000);
    explorer.markSessionOpened(a.id);
    expect(explorer.getLatestSession()?.id).toBe(a.id);
    expect(explorer.updateSession(b.id, { name: 'B2' })).toMatchObject({ name: 'B2', state: { q: 2 }, createdAt: 2000 });

    const index = explorer.sessions.findIndex((s) => s.id === a.id);
    const removed = explorer.getSession(a.id)!;
    explorer.removeSession(a.id);
    explorer.insertSession(removed, index);
    expect(explorer.sessions.map((s) => s.id)[index]).toBe(a.id);
    vi.useRealTimers();
  });

  it('capture: streamings y servidores se agregan; dispositivos se detectan', async () => {
    const capture = await activeStore(new CaptureLocalStorage(backend));
    capture.addSource({ id: 's1', type: CaptureSourceType.Streaming, url: 'rtmp://x' });
    capture.addSource({ id: 'v1', type: CaptureSourceType.Server });
    capture.updateSource({ id: 's1', type: CaptureSourceType.Streaming, url: 'rtmp://y' });
    expect(capture.data.captureStreamings).toEqual([{ id: 's1', type: 'streaming', url: 'rtmp://y' }]);
    expect(capture.data.captureServers).toHaveLength(1);
    expect(() => capture.addSource({ id: 'd', type: CaptureSourceType.Device })).toThrow();
    capture.updateDeviceSources([{ id: 'd', type: CaptureSourceType.Device }]);
    capture.removeSource({ id: 's1', type: CaptureSourceType.Streaming });
    expect(capture.data.captureStreamings).toEqual([]);
    expect(capture.data.captureDevices).toHaveLength(1);
  });

  it('capture: los perfiles guardan la fuente y la codificación completas', async () => {
    const capture = await activeStore(new CaptureLocalStorage(backend));
    capture.saveProfile({
      id: 'tactica', name: '  Cámara táctica  ',
      selection: { ...capture.selection, sourceKind: 'server', serverWidth: 1920, serverHeight: 1080, videoCodec: 'h265', hardwareAcceleration: false },
    });
    expect(capture.profiles[0]).toMatchObject({
      id: 'tactica', name: 'Cámara táctica',
      selection: { sourceKind: 'server', serverWidth: 1920, serverHeight: 1080, videoCodec: 'h265', hardwareAcceleration: false },
    });
    capture.removeProfile('tactica');
    expect(capture.profiles).toEqual([]);
  });

  it('hints: marcar y desmarcar "no mostrar mas"', async () => {
    const hints = await activeStore(new HintsLocalStorage(backend));
    hints.setDontShowAgain(true, 'trimming-clips');
    hints.setDontShowAgain(true, 'trimming-clips');
    expect(hints.data.dontShowAgain).toEqual(['trimming-clips']);
    hints.setDontShowAgain(false, 'trimming-clips');
    expect(hints.data.dontShowAgain).toEqual([]);
  });

  it('visualizaciones: los Map sobreviven a guardar y cargar', async () => {
    const viz = await activeStore(new VisualizationsLocalStorage(backend));
    const groups = new Map(viz.data.groupIdToMetadata);
    groups.set('mio', [{ id: 'p1', order: 0 }]);
    viz.update({ groupIdToMetadata: groups });
    await viz.flush();

    const again = await activeStore(new VisualizationsLocalStorage(backend));
    expect(again.data.groupIdToMetadata).toBeInstanceOf(Map);
    expect(again.data.groupIdToMetadata.get('mio')).toEqual([{ id: 'p1', order: 0 }]);
  });

  it('serializacion de Map ida y vuelta (anidados)', () => {
    const data = { a: new Map([['x', new Map([['y', 1]])]]), b: [1, { c: 2 }] };
    expect(deserializeStorageData(serializeStorageData(data))).toEqual(data);
  });
});

describe('LocalStorageService', () => {
  function service(): LocalStorageService {
    TestBed.configureTestingModule({ providers: [{ provide: LOCAL_STORAGE_WINDOW_CHANNEL, useValue: null }] });
    return TestBed.inject(LocalStorageService);
  }

  it('sin sesion usa el perfil local; con login, los datos del usuario; al salir, vuelve al local', async () => {
    const s = service();
    await s.setup(true);
    expect(s.app.userId).toBe(LocalProfileId);
    expect(s.app.update({ languageLocale: 'es' })).toBe(true);
    await vi.waitFor(() => expect(fake.storage.get(`app|${LocalProfileId}`)).toMatchObject({ languageLocale: 'es' }));

    fake.storage.set('app|u7', { languageLocale: 'de', languageChosen: true });
    s.auth.setAuth({ user: { _id: 'u7' } });
    await vi.waitFor(() => expect(s.app.data.languageLocale).toBe('de'));
    expect(s.app.userId).toBe('u7');

    s.auth.clearAuth();
    await vi.waitFor(() => expect(s.app.userId).toBe(LocalProfileId));
    await vi.waitFor(() => expect(s.app.data.languageLocale).toBe('es'));
    // Lo del usuario quedo guardado aparte.
    expect(fake.storage.get('app|u7')).toMatchObject({ languageLocale: 'de' });
    await s.tearDown();
  });

  it('con usuario ya logueado al arrancar, carga sus preferencias', async () => {
    fake.storage.set('auth', { user: { _id: 'u1' } });
    fake.storage.set('coding|u1', { linksVisibility: 'hidden' });
    const s = service();
    await s.setup(true);
    expect(s.coding.data.linksVisibility).toBe('hidden');

    s.coding.updateLinksVisibility('back' as any);
    s.reset([LocalStorageType.Coding]);
    expect(s.coding.data.linksVisibility).toBe('front');
    await s.tearDown();
  });
});
