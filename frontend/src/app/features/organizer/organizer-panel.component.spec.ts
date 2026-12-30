import { DatabaseType } from '../../core/models/database/database-type.model';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { TimelineType } from '../../core/models/database/timeline.model';
import { TestBed } from '@angular/core/testing';
import { createFakeTauri, FakeTauri } from '../../core/testing/fake-tauri';
import { NotificationsCenterService } from '../../core/services/notifications-center.service';

const tauri = vi.hoisted(() => ({ invoke: vi.fn() }));
const dialogs = vi.hoisted(() => ({ open: vi.fn(), save: vi.fn() }));
vi.mock('@tauri-apps/api/core', async () => ({ invoke: tauri.invoke, isTauri: () => false, Channel: (await import('../../core/testing/fake-tauri')).FakeChannel }));
vi.mock('@tauri-apps/api/event', () => ({ emit: vi.fn(async () => {}), listen: vi.fn(async () => () => {}) }));
vi.mock('@tauri-apps/plugin-dialog', () => dialogs);

import { ClipboardAction } from '../../core/models/clipboard.model';
import type { ContainerDocument } from '../../core/services/database/container-database';
import type { WorkspaceDatabases } from '../../core/services/database/workspace-databases';
import { BlockingPopupService } from '../../core/services/blocking-popup.service';
import { CodingElementsService } from '../../core/services/coding/coding-elements.service';
import { ContextMenuService, ContextMenuSeparator, type ContextMenuElement } from '../../core/services/context-menu.service';
import { LOCAL_STORAGE_WINDOW_CHANNEL, LocalStorageService } from '../../core/services/local-storage/local-storage.service';
import { ORGANIZER_ANNOTATION_BRIDGE, ORGANIZER_CODING_BRIDGE, ORGANIZER_PLAYBACK_BRIDGE, PlaybackKind } from '../../core/services/organizer/organizer-bridges';
import { OrganizerService } from '../../core/services/organizer/organizer.service';
import { ShortcutService } from '../../core/services/shortcut.service';
import { UndoRedoService } from '../../core/services/undo-redo.service';
import type { OrganizerElement } from '../../core/utils/organizer/organizer-item.utils';
import { isSourceTimeline, linkMismatch, trimmedPath, trimRange, VideoConversionService } from '../../core/services/export/video-conversion.service';
import { FileDialogService } from '../../core/services/file-dialog.service';
import { OrganizerPanelComponent, clipMinute, organizerColorWithOpacity, organizerDuration, organizerIcon, organizerNothingToShow, parseTagsText, type OrganizerRow } from './organizer-panel.component';

describe('color del organizador', () => {
  it('conserva color y opacidad en hexadecimal CSS', () => {
    expect(organizerColorWithOpacity('#123456', 0)).toBe('#12345600');
    expect(organizerColorWithOpacity('#123456', 50)).toBe('#12345680');
    expect(organizerColorWithOpacity('#123456', 100)).toBe('#123456ff');
  });
});

let fake: FakeTauri;
let organizer: OrganizerService;
let undoRedo: UndoRedoService;
let db: WorkspaceDatabases;
let panel: any;
let menus: { open: ReturnType<typeof vi.fn> };
let confirmDelete: ReturnType<typeof vi.fn>;

const PROBE = { hasVideo: true, hasAudio: true, width: 1920, height: 1080, rotation: 0, fps: 25, durationMs: 10000, videoBitrate: 1, audioBitrate: 1, videoFirstPts: 0 };

beforeEach(async () => {
  fake = createFakeTauri();
  fake.storage.set('auth', { user: { _id: 'u1' } });
  tauri.invoke.mockReset();
  tauri.invoke.mockImplementation(async (command: string, args?: Record<string, unknown>) => (command === 'probe_media' ? PROBE : fake.invoke(command, args)));
  menus = { open: vi.fn() };
  confirmDelete = vi.fn(async () => ({ actionType: 'ok' }));
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({
    providers: [
      { provide: LOCAL_STORAGE_WINDOW_CHANNEL, useValue: null },
      { provide: ORGANIZER_CODING_BRIDGE, useExisting: CodingElementsService },
      {
        provide: ORGANIZER_ANNOTATION_BRIDGE,
        useValue: {
          createTimelineAnnotation: (timeline: any, media: any, kind: any) => ({ _id: `annotation|${timeline._id}`, timelineId: timeline._id, workspaceId: timeline.workspaceId, kind, mediaId: media.id }),
          addItems: () => {}, removeGroupKeysData: () => [], copyGroupKeysData: async () => [], getItemsByTimelineId: () => [], updateVideoAnnotationsLength: () => {},
        },
      },
      {
        provide: ORGANIZER_PLAYBACK_BRIDGE,
        useValue: {
          getPlaybackId: (kind: PlaybackKind) => `playback-${kind}`, getFocusedKind: () => PlaybackKind.Coding, getFocusedWorkspaceTimeline: () => null,
          setWorkspaceTimeline: vi.fn(async () => {}), createPlayback: vi.fn(async () => {}), isShowcaseWindow: () => false,
        },
      },
      { provide: ContextMenuService, useValue: menus },
    ],
  });
  await TestBed.inject(LocalStorageService).setup(true);
  vi.spyOn(TestBed.inject(BlockingPopupService), 'showActionPopup').mockImplementation(confirmDelete as any);
  organizer = TestBed.inject(OrganizerService);
  undoRedo = TestBed.inject(UndoRedoService);
  organizer.setup(true);
  const created = await organizer.createWorkspace('C:/partidos/Final');
  db = (await organizer.openWorkspace(created!.workspacePath)).workspaceDatabases!;
  const fixture = TestBed.createComponent(OrganizerPanelComponent);
  fixture.componentRef.setInput('workspace', db);
  fixture.detectChanges();
  panel = fixture.componentInstance;
});

const rows = (): OrganizerRow[] => panel.rows();
const names = () => rows().map((row) => row.name);
const all = (): OrganizerElement[] => organizer.getElementsByWorkspaceId(db.id);
const byName = (name: string) => all().find((e) => e.name === name)!;
const folder = (name: string, parentId: string | null = null): ContainerDocument => organizer.addContainers(db.id, [{ name, parentId }])[0];
const sequence = async (name: string, parentId: string | null = null) => {
  const [timeline] = await organizer.addCodingSequence(db.id, parentId);
  organizer.updateElements([timeline], [{ name } as Partial<OrganizerElement>]);
  return byName(name);
};
/** Abre un menú y devuelve sus entradas (sin separadores) y la función que elige una. */
const menuOf = (open: () => void) => {
  menus.open.mockClear();
  open();
  const [, , menu, choose] = menus.open.mock.calls[0];
  return { ids: (menu.children as ContextMenuElement[]).filter((c) => c.id !== ContextMenuSeparator).map((c) => c.id), menu, choose: choose as (id: string) => void };
};
const elementMenu = (elements: OrganizerElement[]) => menuOf(() => panel.onElementMenu({ event: new MouseEvent('contextmenu'), elements: elements.map((element) => rows().find((r) => r._id === element._id) ?? ({ element } as OrganizerRow)) }));
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('OrganizerPanel: navegación', () => {
  it('entra en una carpeta con abrir, muestra sólo su contenido y su ruta, y al subir deja seleccionada la carpeta', async () => {
    const partido = folder('Partido 1');
    const goles = folder('Goles', partido._id);
    await sequence('Primer tiempo', partido._id);
    await sequence('Gol 1', goles._id);
    await sequence('Suelta');
    expect(names()).toEqual(expect.arrayContaining(['Partido 1', 'Suelta', 'Goles', 'Gol 1']));

    panel.onOpen({ element: rows().find((r) => r.name === 'Partido 1') });
    expect(panel.focused().path).toBe('/Partido 1');
    expect(names().sort()).toEqual(['Gol 1', 'Goles', 'Primer tiempo']);
    panel.onOpen({ element: rows().find((r) => r.name === 'Goles') });
    expect(panel.focused().path).toBe('/Partido 1/Goles');
    expect(names()).toEqual(['Gol 1']);

    panel.goUp();
    expect(panel.focused().path).toBe('/Partido 1');
    expect([...panel.selectedIds()]).toEqual([goles._id]);
    panel.goUp();
    expect(panel.focused().id).toBeNull();
    expect([...panel.selectedIds()]).toEqual([partido._id]);
  });

  it('abrir una secuencia la pide al reproductor', async () => {
    const opened: string[] = [];
    panel.openTimeline.subscribe((id: string) => opened.push(id));
    const timeline = await sequence('Partido');
    panel.onOpen({ element: rows().find((r) => r._id === timeline._id) });
    expect(opened).toEqual([timeline._id]);
  });

  it('el buscador filtra por nombre, notas o etiquetas dentro de toda la carpeta abierta', async () => {
    const partido = folder('Partido 1');
    const sub = folder('Ataques', partido._id);
    const a = await sequence('Contra', sub._id);
    organizer.updateElements([a], [{ notes: 'presión alta' } as Partial<OrganizerElement>]);
    const b = await sequence('Córner', partido._id);
    organizer.updateElements([b], [{ tags: ['balón parado'] } as Partial<OrganizerElement>]);
    await sequence('Fuera', null);
    panel.onOpen({ element: rows().find((r) => r.name === 'Partido 1') });
    panel.search.set('PRESIÓN');
    expect(names()).toEqual(['Contra']);
    panel.search.set('balón');
    expect(names()).toEqual(['Córner']);
    panel.search.set('fuera');
    expect(names()).toEqual([]);
  });
});

describe('OrganizerPanel: edición en la fila', () => {
  it('no acepta nombres vacíos; notas y etiquetas se guardan desde la celda', async () => {
    const timeline = await sequence('Partido');
    const row = () => rows().find((r) => r._id === timeline._id)!;
    panel.commit(row(), 'name', '   ');
    expect(row().name).toBe('Partido');
    panel.commit(row(), 'name', ' Final ');
    expect(row().name).toBe('Final');
    panel.commit(row(), 'notes', 'revisar minuto 30');
    panel.commit(row(), 'tagsText', 'local, , visitante ');
    expect(byName('Final').notes).toBe('revisar minuto 30');
    expect(byName('Final').tags).toEqual(['local', 'visitante']);
    await undoRedo.undo();
    expect(byName('Final').tags).toEqual([]);
  });

  it('el ojo cambia la visibilidad y "mostrar ocultos" es una preferencia de la app', async () => {
    const timeline = await sequence('Partido');
    panel.setVisible([timeline], false);
    expect(byName('Partido').visible).toBe(false);
    expect(panel.nothingToShow()).toBe(true);
    panel.toggleShowHidden();
    await settle();
    expect(TestBed.inject(LocalStorageService).app.organizerViewHidden).toBe(true);
    expect(panel.showHidden()).toBe(true);
    expect(panel.nothingToShow()).toBe(false);
  });
});

describe('OrganizerPanel: acciones', () => {
  it('duplicar deja cada copia junto a su original', async () => {
    const a = folder('A');
    const b = folder('B');
    const x = await sequence('X', a._id);
    const y = await sequence('Y', b._id);
    organizer.selectElements(db.id, [x._id, y._id]);
    await panel.duplicate([x, y]);
    const copies = all().filter((e) => (e.name === 'X' || e.name === 'Y') && e._id !== x._id && e._id !== y._id);
    expect(copies.map((c) => [c.name, c.parentId]).sort()).toEqual([['X', a._id], ['Y', b._id]]);
  });

  it('duplicar en una carpeta nueva la crea en la carpeta abierta', async () => {
    const partido = folder('Partido');
    const otra = folder('Otra');
    const x = await sequence('X', otra._id);
    panel.onOpen({ element: rows().find((r) => r._id === partido._id) });
    await panel.duplicateIntoNewFolder([x]);
    const created = all().find((e) => e.parentId === partido._id && e._id !== x._id)!;
    expect(created.type).toBe('container');
    expect(all().filter((e) => e.parentId === created._id).map((e) => e.name)).toEqual(['X']);
  });

  it('pegar va dentro de la carpeta si es la única selección; si no, a la carpeta abierta', async () => {
    const destino = folder('Destino');
    const x = await sequence('X');
    organizer.setClipboard(ClipboardAction.Copy, db.id, [x._id]);
    organizer.selectElements(db.id, [destino._id]);
    await panel.paste();
    expect(all().filter((e) => e.parentId === destino._id).map((e) => e.name)).toEqual(['X']);
    organizer.selectElements(db.id, [x._id]);
    await panel.paste();
    expect(all().filter((e) => e.name === 'X' && e.parentId === null)).toHaveLength(2);
  });

  it('eliminar pide confirmación; cancelar no borra y deshacer restaura', async () => {
    const x = await sequence('X');
    confirmDelete.mockResolvedValueOnce({ actionType: undefined });
    await panel.remove([x]);
    expect(byName('X')).toBeDefined();
    await panel.remove([x]);
    expect(all().find((e) => e._id === x._id)).toBeUndefined();
    await undoRedo.undo();
    expect(byName('X')).toBeDefined();
  });

  it('las carpetas nuevas van a la carpeta abierta', async () => {
    const partido = folder('Partido');
    panel.onOpen({ element: rows().find((r) => r._id === partido._id) });
    panel.newFolder();
    expect(all().filter((e) => e.parentId === partido._id && e.type === 'container')).toHaveLength(1);
  });
});

describe('OrganizerPanel: menús', () => {
  it('menú de un elemento: eliminar primero, pegar sólo con algo copiado, nuevo y ver ocultos sólo con uno', async () => {
    const x = await sequence('X');
    const y = await sequence('Y');
    let menu = elementMenu([x]);
    expect(menu.ids[0]).toBe('delete');
    expect(menu.ids).toContain('open');
    expect(menu.ids).not.toContain('paste');
    expect(menu.ids).toContain('new');
    expect(menu.ids).toContain('show-hidden');
    // Una secuencia de codificación sin video no se exporta ni se convierte.
    expect(menu.ids).not.toContain('export');
    expect(menu.ids).not.toContain('convert');

    organizer.setClipboard(ClipboardAction.Copy, db.id, [x._id]);
    menu = elementMenu([x, y]);
    expect(menu.ids).toContain('paste');
    expect(menu.ids).not.toContain('open');
    expect(menu.ids).not.toContain('new');
    expect(menu.ids.slice(0, 4)).toEqual(['delete', 'rename', 'cut', 'copy']);
  });

  it('un video ofrece exportar y mostrar en carpeta; convertir sólo si el archivo existe', async () => {
    const [video] = await organizer.addTimelinesFromVideoPaths(db.id, {}, ['C:/videos/partido.mp4']);
    let element = byName(video.name) as any;
    // El archivo no está en disco: tiene error y no se ofrece convertir (como en la referencia).
    let menu = elementMenu([element]);
    expect(menu.ids).toEqual(expect.arrayContaining(['export', 'link-video', 'show-in-folder']));
    expect(menu.ids).not.toContain('convert');
    const medias = structuredClone(element.medias);
    medias[0].video.exists = true;
    organizer.updateElements([element], [{ medias } as Partial<OrganizerElement>]);
    element = byName(video.name);
    menu = elementMenu([element]);
    expect(menu.ids).toEqual(expect.arrayContaining(['export', 'convert', 'link-video', 'show-in-folder']));
    // Convertir y enlazar van seguidos, como en la referencia.
    expect(menu.ids.indexOf('link-video')).toBe(menu.ids.indexOf('convert') + 1);
  });

  it('cerrar sólo aparece sobre la secuencia abierta', async () => {
    const x = await sequence('X');
    expect(elementMenu([x]).ids).not.toContain('close');
    const fixture = TestBed.createComponent(OrganizerPanelComponent);
    fixture.componentRef.setInput('workspace', db);
    fixture.componentRef.setInput('activeTimelineId', x._id);
    fixture.detectChanges();
    panel = fixture.componentInstance;
    expect(elementMenu([x]).ids).toContain('close');
  });

  it('clic derecho en vacío: pegar sólo con algo copiado, nuevo elemento, ver ocultos e importar contenedor', async () => {
    let menu = menuOf(() => panel.onBackgroundMenu(new MouseEvent('contextmenu')));
    expect(menu.ids).toEqual(['new', 'show-hidden', 'import-container']);
    const x = await sequence('X');
    organizer.setClipboard(ClipboardAction.Copy, db.id, [x._id]);
    menu = menuOf(() => panel.onBackgroundMenu(new MouseEvent('contextmenu')));
    expect(menu.ids).toEqual(['paste', 'new', 'show-hidden', 'import-container']);
  });

  it('nuevo elemento: mismo orden que la referencia; diapositiva, tablero e imagen crean su secuencia', () => {
    const menu = menuOf(() => panel.openNewMenu(new MouseEvent('click')));
    expect(menu.ids).toEqual(['import-video', 'import-image', 'new-slide', 'new-board', 'new-folder', 'new-coding']);
    expect((menu.menu.children as ContextMenuElement[]).filter((c) => c.disabled).map((c) => c.id)).toEqual([]);
    const add = vi.spyOn(organizer, 'addTimelineWithType').mockResolvedValue(null as any);
    const images = vi.spyOn(organizer, 'addTimelinesFromImagePaths').mockResolvedValue(undefined as any);
    menu.choose('new-slide');
    menu.choose('new-board');
    menu.choose('import-image');
    expect(add.mock.calls.map((c) => c[1])).toEqual([TimelineType.Slide, TimelineType.TacticalBoard]);
    expect(images).toHaveBeenCalledTimes(1);
  });
});

describe('OrganizerPanel: pestañas de proyecto (como la referencia)', () => {
  it('menú ≡: abrir, nuevo y cerrar proyecto; en nueva pestaña; «Cerrar pestaña» sólo con más de una', () => {
    const emitted: string[] = [];
    panel.openWorkspace.subscribe((tab: boolean) => emitted.push(`abrir${tab ? '-pestaña' : ''}`));
    panel.newWorkspace.subscribe((tab: boolean) => emitted.push(`nuevo${tab ? '-pestaña' : ''}`));
    panel.closeWorkspace.subscribe(() => emitted.push('cerrar'));
    panel.closeTab.subscribe(() => emitted.push('cerrar-pestaña'));
    let menu = menuOf(() => (panel as any).openPanelMenu(new MouseEvent('click')));
    expect(menu.ids.slice(0, 6)).toEqual(['open-workspace', 'new-workspace', 'close-workspace', 'new-workspace-tab', 'open-workspace-tab', 'reveal-workspace']);
    // Después, reproducir, exportar y cómo se ve la lista (antes repartidos en otros botones).
    expect(menu.ids).toEqual(expect.arrayContaining(['play-full-screen', 'export', 'all-columns', 'text-size']));
    expect(menu.ids).not.toContain('close-tab');
    for (const id of ['open-workspace', 'new-workspace', 'close-workspace', 'new-workspace-tab', 'open-workspace-tab']) menu.choose(id);
    (panel as any).tabCount = () => 2;
    menu = menuOf(() => (panel as any).openPanelMenu(new MouseEvent('click')));
    expect(menu.ids).toContain('close-tab');
    menu.choose('close-tab');
    return settle().then(() => expect(emitted).toEqual(['abrir', 'nuevo', 'cerrar', 'nuevo-pestaña', 'abrir-pestaña', 'cerrar-pestaña']));
  });
});

describe('OrganizerPanel: atajos', () => {
  it('sólo se activan con el foco dentro del panel', () => {
    const shortcuts = TestBed.inject(ShortcutService);
    const enable = vi.spyOn(shortcuts, 'enableComponentId');
    const disable = vi.spyOn(shortcuts, 'disableComponentId');
    panel.onFocusIn();
    expect(enable).toHaveBeenCalledWith('organizer-panel', false);
    panel.onFocusOut(new FocusEvent('focusout', { relatedTarget: null }));
    expect(disable).toHaveBeenCalledWith('organizer-panel');
  });
});

describe('OrganizerPanel: utilidades', () => {
  it('nada que mostrar, etiquetas e íconos', () => {
    expect(organizerNothingToShow([], false)).toBe(true);
    expect(organizerNothingToShow([{ visible: false }], false)).toBe(true);
    expect(organizerNothingToShow([{ visible: false }], true)).toBe(false);
    expect(parseTagsText(' a, ,b ,')).toEqual(['a', 'b']);
    expect(organizerIcon({ kind: 'video', error: true, warning: false })).toBe('missing');
    expect(organizerIcon({ kind: 'video', error: false, warning: true })).toBe('warning');
    expect(organizerIcon({ kind: 'container', error: false, warning: false })).toBe('folder');
  });
});


describe('OrganizerPanel: video (recortar, enlazar, mostrar en carpeta)', () => {
  const until = async (check: () => boolean) => { for (let i = 0; i < 50 && !check(); i++) await settle(); };
  /** Video importado, con archivo en disco; `patch` cambia la secuencia y `videoPatch` su archivo. */
  const video = async (patch: Record<string, unknown> = {}, videoPatch: Record<string, unknown> = {}) => {
    const [created] = await organizer.addTimelinesFromVideoPaths(db.id, {}, ['C:/videos/partido.mp4']);
    const element = all().find((e) => e._id === created._id) as any;
    const medias = structuredClone(element.medias);
    Object.assign(medias[0].video, { exists: true, needsConversion: false, isConverted: false }, videoPatch);
    organizer.updateElements([element], [{ medias, ...patch } as Partial<OrganizerElement>]);
    return all().find((e) => e._id === created._id) as any;
  };
  const get = (id: string) => all().find((e) => e._id === id) as any;

  it('tramo a recortar, ruta del archivo nuevo y control al enlazar', () => {
    const timeline = { start: 2000, end: 6000, startOffset: 500, endOffset: 1000, medias: [{ video: { fromTime: 0, length: 10000 } }] } as any;
    expect(trimRange(timeline)).toEqual({ from: 2500, to: 5000, fileFrom: 2500, fileTo: 5000 });
    // Con fromTime el tramo del archivo se corre; se limita a lo que tiene el archivo.
    timeline.medias[0].video.fromTime = 3000;
    expect(trimRange(timeline)).toEqual({ from: 2500, to: 5000, fileFrom: 5500, fileTo: 8000 });
    timeline.medias[0].video.fromTime = 7000;
    expect(trimRange(timeline)).toEqual({ from: 2500, to: 3000, fileFrom: 9500, fileTo: 10000 });
    timeline.medias[0].video.fromTime = 9000;
    expect(trimRange(timeline)).toBeNull();
    expect(trimmedPath('C:\\proyecto\\', 'D:\\videos\\partido.final.mov', 'abc')).toBe('C:\\proyecto/videos/partido.final-recortado-abc.mp4');
    expect(isSourceTimeline({ sourceId: null })).toBe(true);
    expect(isSourceTimeline({ sourceId: 'x' })).toBe(false);
    const original = { filePath: 'a.mp4', fps: 25, length: 10000 };
    expect(linkMismatch(original, { fps: 25, durationMs: 10800 })).toBe(false);
    expect(linkMismatch(original, { fps: 29.97, durationMs: 10000 })).toBe(true);
    expect(linkMismatch(original, { fps: 25, durationMs: 11500 })).toBe(true);
    expect(linkMismatch({ ...original, filePath: '' }, { fps: 60, durationMs: 1 })).toBe(false);
  });

  it('convertir una secuencia fuente convierte el archivo entero, sin preguntar', async () => {
    const conversions = TestBed.inject(VideoConversionService);
    const convert = vi.spyOn(conversions, 'convertTimelineVideo').mockResolvedValue('x' as any);
    const trim = vi.spyOn(conversions, 'trimTimelineVideo').mockResolvedValue('x');
    const element = await video();
    confirmDelete.mockClear();
    elementMenu([element]).choose('convert');
    await until(() => convert.mock.calls.length > 0);
    expect(convert).toHaveBeenCalledTimes(1);
    expect(trim).not.toHaveBeenCalled();
    expect(confirmDelete).not.toHaveBeenCalled();
  });

  it('convertir un recorte guarda sólo su tramo; si no hacía falta convertir, pide confirmación', async () => {
    const conversions = TestBed.inject(VideoConversionService);
    const trim = vi.spyOn(conversions, 'trimTimelineVideo').mockResolvedValue('x');
    let element = await video({ sourceId: 'origen' });
    confirmDelete.mockClear();
    confirmDelete.mockResolvedValueOnce({ actionType: '' });
    elementMenu([element]).choose('convert');
    await until(() => confirmDelete.mock.calls.length > 0);
    await settle();
    expect(confirmDelete).toHaveBeenCalledWith('confirm-trim');
    expect(trim).not.toHaveBeenCalled();
    // Si el video necesitaba conversión, recorta directamente.
    element = await video({ sourceId: 'origen' }, { needsConversion: true });
    confirmDelete.mockClear();
    elementMenu([element]).choose('convert');
    await until(() => trim.mock.calls.length > 0);
    expect(confirmDelete).not.toHaveBeenCalled();
    expect(trim).toHaveBeenCalledTimes(1);
  });

  it('recortar crea el archivo del tramo y la secuencia pasa a usarlo sin mover sus tiempos', async () => {
    const conversions = TestBed.inject(VideoConversionService);
    const processes = (conversions as any)._processes;
    vi.spyOn(processes, 'run').mockImplementation(async (_id: any, start: any) => { await start(); return { status: 'finished', progress: 1 }; });
    const element = await video({ sourceId: 'origen', start: 2000, end: 6000, startOffset: 500, endOffset: 1000 });
    const calls: [string, any][] = [];
    tauri.invoke.mockImplementation(async (command: string, args?: Record<string, unknown>) => {
      calls.push([command, args]);
      if (command === 'probe_media') return { ...PROBE, durationMs: 2500 };
      if (command === 'ensure_dir' || command === 'trim_video_start') return undefined;
      return fake.invoke(command, args);
    });
    const output = await conversions.trimTimelineVideo({ workspace: db.workspace, timeline: element });
    const trimCall = calls.find(([c]) => c === 'trim_video_start')![1];
    expect(trimCall).toMatchObject({ input: 'C:/videos/partido.mp4', output, fromMs: 2500, toMs: 5000 });
    expect(calls.some(([c, a]) => c === 'ensure_dir' && /[\\/]videos$/.test(a.path))).toBe(true);
    const after = get(element._id);
    expect([after.start, after.end, after.startOffset, after.endOffset]).toEqual([2500, 5000, 0, 0]);
    expect(after.medias[0].video).toMatchObject({ filePath: `videos/${output.slice(output.lastIndexOf('/') + 1)}`, isConverted: true, isChecked: true, length: 2500, fromTime: -2500 });
    // Deshacer vuelve al archivo original.
    undoRedo.undo();
    expect(get(element._id).medias[0].video.filePath).toBe('C:/videos/partido.mp4');
  });

  it('enlazar: si el video corresponde, todas las secuencias que usaban el anterior pasan al nuevo; si no, avisa', async () => {
    const conversions = TestBed.inject(VideoConversionService);
    const popups = TestBed.inject(BlockingPopupService);
    const notMatch = vi.spyOn(popups, 'showCustomPopup').mockResolvedValue({} as any);
    const dialog = vi.spyOn(TestBed.inject(FileDialogService), 'showOpenDialog');
    const first = await video();
    const second = await video();
    const other = await sequence('Sin video');
    // Mismo archivo: no hace nada.
    dialog.mockResolvedValueOnce('C:/videos/partido.mp4');
    expect(await conversions.linkTimelineVideo({ workspace: db.workspace, timeline: first })).toBe(false);
    // Otro video (otros fps): avisa y no cambia.
    tauri.invoke.mockImplementation(async (command: string, args?: Record<string, unknown>) => (command === 'probe_media' ? { ...PROBE, fps: 50 } : fake.invoke(command, args)));
    dialog.mockResolvedValueOnce('D:/otro.mp4');
    expect(await conversions.linkTimelineVideo({ workspace: db.workspace, timeline: first })).toBe(false);
    expect(notMatch).toHaveBeenCalledWith('linkVideoNotMatch');
    expect(get(first._id).medias[0].video.filePath).toBe('C:/videos/partido.mp4');
    // El mismo video movido: se enlazan las dos secuencias que lo usaban.
    tauri.invoke.mockImplementation(async (command: string, args?: Record<string, unknown>) => (command === 'probe_media' ? PROBE : fake.invoke(command, args)));
    dialog.mockResolvedValueOnce('E:/movido/partido.mp4');
    expect(await conversions.linkTimelineVideo({ workspace: db.workspace, timeline: first })).toBe(true);
    expect(get(first._id).medias[0].video.filePath).toBe('E:/movido/partido.mp4');
    expect(get(second._id).medias[0].video.filePath).toBe('E:/movido/partido.mp4');
    expect(get(other._id).medias[0]?.video.filePath).not.toBe('E:/movido/partido.mp4');
  });

  it('el ícono de error enlaza; el de advertencia convierte; mostrar en carpeta marca el archivo', async () => {
    const conversions = TestBed.inject(VideoConversionService);
    const link = vi.spyOn(conversions, 'linkTimelineVideo').mockResolvedValue(true);
    const convert = vi.spyOn(conversions, 'convertTimelineVideo').mockResolvedValue('x' as any);
    const element = await video({}, { needsConversion: true });
    panel.onStatusIconClick({ element, error: true, warning: false });
    await until(() => link.mock.calls.length > 0);
    expect(link).toHaveBeenCalledTimes(1);
    panel.onStatusIconClick({ element, error: false, warning: true });
    await until(() => convert.mock.calls.length > 0);
    expect(convert).toHaveBeenCalledTimes(1);
    // Como la referencia: si el archivo ya no está, avisa en vez de abrir la carpeta.
    tauri.invoke.mockClear();
    elementMenu([element]).choose('show-in-folder');
    const notices = TestBed.inject(NotificationsCenterService) as any;
    await until(() => notices._notifications$.value.some((n: { title: string }) => n.title === 'notifications.fileNoLongerExists.title'));
    expect(tauri.invoke).not.toHaveBeenCalledWith('reveal_in_folder', expect.anything());
    fake.existingPaths.add('C:/videos/partido.mp4');
    elementMenu([element]).choose('show-in-folder');
    await until(() => tauri.invoke.mock.calls.some(([c]) => c === 'reveal_in_folder'));
    expect(tauri.invoke).toHaveBeenCalledWith('reveal_in_folder', { path: 'C:/videos/partido.mp4' });
  });
});

describe('OrganizerPanel: como el organizador de referencia', () => {
  it('el tamaño de la tabla se aplica enseguida y se guarda al dejar de moverlo', async () => {
    vi.useFakeTimers();
    try {
      const storage = TestBed.inject(LocalStorageService);
      panel.onScale(1.8);
      expect(panel.tableScale()).toBe(1.8);
      expect(storage.app.organizerTableScale).toBe(1);
      vi.advanceTimersByTime(350);
      expect(storage.app.organizerTableScale).toBe(1.8);
    } finally {
      vi.useRealTimers();
    }
  });

  it('avisa al servicio qué filas se ven (para anterior/siguiente) sólo si cambiaron', async () => {
    const spy = vi.spyOn(organizer, 'setWorkspaceRenderedElements');
    panel.onRendered(['a', 'b']);
    panel.onRendered(['a', 'b']);
    panel.onRendered(['b', 'a']);
    expect(spy).toHaveBeenCalledTimes(2);
    expect(spy).toHaveBeenLastCalledWith(db.id, ['b', 'a']);
  });

  it('nueva secuencia de codificación: pide el video y nace violeta', async () => {
    const spy = vi.spyOn(organizer, 'addTimelinesFromVideoPaths').mockResolvedValue([]);
    const menu = menuOf(() => panel.openNewMenu(new MouseEvent('click')));
    menu.choose('new-coding');
    await settle();
    expect(spy).toHaveBeenCalledWith(db.id, expect.objectContaining({ timelineType: 'coding', color: '#A000C7', parentId: null }));
  });

  it('los menús muestran los atajos configurados, no texto fijo', async () => {
    const x = await sequence('X');
    const menu = elementMenu([x]);
    const byId = new Map((menu.menu.children as ContextMenuElement[]).map((c) => [c.id, c]));
    expect(byId.get('delete')?.shortcut).toBe('delete-selected');
    expect(byId.get('rename')?.shortcut).toBe('rename');
    expect(byId.get('copy')?.shortcut).toBe('copy');
    expect(byId.get('duplicate-folder')?.shortcut).toBe('duplicate-into-new-container');
  });

  it('reproducir en pantalla completa: abre la secuencia y pide la presentación; sólo con una secuencia sin error', async () => {
    const { ShowcaseService } = await import('../../core/services/showcase.service');
    const showcase = TestBed.inject(ShowcaseService);
    const x = await sequence('X');
    const f = folder('Carpeta');
    const opened: string[] = [];
    panel.openTimeline.subscribe((id: string) => opened.push(id));
    expect(panel.canPlay([f])).toBe(false);
    expect(panel.canPlay([x, x])).toBe(false);
    expect(elementMenu([x]).ids).toContain('play-full-screen');
    const before = showcase.startRequest();
    elementMenu([x]).choose('play-full-screen');
    await settle();
    expect(opened).toEqual([x._id]);
    expect(showcase.startRequest()).toBe(before + 1);
  });

  it('exportar como vídeo deja elegidas las secuencias con video (también dentro de carpetas) y muestra Exportar', async () => {
    const { ExportVideoService } = await import('../../core/services/export/export-video.service');
    const { FlexibleLayoutService } = await import('../../core/services/flexible-layout.service');
    const exports = TestBed.inject(ExportVideoService);
    const reveal = vi.spyOn(TestBed.inject(FlexibleLayoutService), 'reveal').mockImplementation(() => {});
    const f = folder('Partidos');
    const [video] = await organizer.addTimelinesFromVideoPaths(db.id, { parentId: f._id }, ['C:/videos/partido.mp4']);
    const empty = await sequence('Vacía', f._id);
    panel.exportAsVideo([f]);
    expect(exports.requestedTimelineIds()).toEqual([video._id]);
    expect(exports.requestedTimelineIds()).not.toContain(empty._id);
    expect(reveal).toHaveBeenCalledWith('export');
  });

  it('las secuencias en captura quedan desactivadas', async () => {
    const x = await sequence('X') as any;
    const medias = structuredClone(x.medias);
    medias[0].video.isCapturing = true;
    organizer.updateElements([x], [{ medias } as Partial<OrganizerElement>]);
    const row = rows().find((r) => r._id === x._id)!;
    expect(panel.rowDisabled(row)).toBe(true);
    expect(panel.canPlay([row.element])).toBe(false);
  });
});

describe('Duración y minuto de un clip', () => {
  it('por debajo de un segundo da décimas, y nunca 0', () => {
    expect([0, 40, 400, 990, 1_000, 33_640, 5_810_000].map(organizerDuration)).toEqual(['—', '0,1 s', '0,4 s', '0,9 s', '00:01', '00:33', '1:36:50']);
  });

  it('un recorte dice en qué minuto del partido empieza; el partido entero, no', () => {
    const clip = { type: DatabaseType.Timeline, sourceId: 'partido', start: 0, startOffset: 1_666_160 } as unknown as Parameters<typeof clipMinute>[0];
    expect(clipMinute(clip)).toBe('27:46');
    expect(clipMinute({ ...clip, sourceId: null } as typeof clip)).toBe('');
  });
});
