import { TestBed } from '@angular/core/testing';
import { invoke } from '@tauri-apps/api/core';
import { BehaviorSubject, of } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createMediaFromParams } from '../../factories/media.factory';
import { MediaType } from '../../models/database/media.model';
import { DatabaseType } from '../../models/database/database-type.model';
import { AnnotationType } from '../../models/rendering/annotation-type.model';
import { VideoComponentType } from '../../models/rendering/video-component-type.model';
import type { AnnotationDocument } from '../database/annotation-database';
import { DatabaseService } from '../database/database-service/database.service';
import type { TimelineDocument } from '../database/timeline-database';
import { WorkspaceDatabases } from '../database/workspace-databases';
import { LocalStorageService } from '../local-storage/local-storage.service';
import { VisualizationsLocalStorage, type VisualizationsSettings } from '../local-storage/settings-local-storages';
import { buildSettingsTabs } from '../rendering/element-settings/element-settings';
import { UndoRedoService } from '../undo-redo.service';
import { OrganizerAnnotationBridgeService } from './organizer-annotation-bridge.service';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn(), convertFileSrc: (p: string) => p }));

let db: WorkspaceDatabases;
let bridge: OrganizerAnnotationBridgeService;

beforeEach(() => {
  const saved = new Map<string, unknown>();
  vi.mocked(invoke).mockReset().mockImplementation(async (command, args: any) => {
    if (command === 'workspace_db_get_all') return args.dbType === DatabaseType.Annotation ? [...saved.values()] : [];
    if (command === 'workspace_db_apply') for (const change of args.changes) change.document ? saved.set(change.id, structuredClone(change.document)) : saved.delete(change.id);
    return undefined;
  });
  db = new WorkspaceDatabases('ws', 'Test', '/test/project.tobbyworkspace');
  db.updateMany(DatabaseType.Timeline, ['tl', 'tl2'], [{ end: 5000 }, { end: 5000 }]);
  const visualizations$ = new BehaviorSubject<VisualizationsSettings>(VisualizationsLocalStorage.GetDefaultData());
  const storage = {
    ready$: of(true),
    visualizations: { data$: visualizations$, update: (data: Partial<VisualizationsSettings>) => (visualizations$.next({ ...visualizations$.value, ...data }), true) },
    flexibleLayout: { data$: of(null), update: () => true },
  };
  TestBed.configureTestingModule({
    providers: [{ provide: DatabaseService, useValue: { get: () => db, getWorkspaceIds: () => ['ws'] } }, { provide: LocalStorageService, useValue: storage }],
  });
  bridge = TestBed.inject(OrganizerAnnotationBridgeService);
});
afterEach(async () => { await db.flush(); });

const timeline = (id = 'tl') => db.getById(DatabaseType.Timeline, id) as TimelineDocument;
const media = (type: MediaType, timelineId = 'tl') => createMediaFromParams('Fondo', 5000, 30, 1920, 1080, 0, type, timelineId, 'ws');
const annotations = () => db.getAll(DatabaseType.Annotation) as AnnotationDocument[];

describe('puente de dibujos del organizador (como la referencia)', () => {
  it('crea el fondo de una diapositiva, una imagen y un tablero táctico', () => {
    const slide = bridge.createTimelineAnnotation(timeline(), media(MediaType.Slide), 'slide')!;
    expect(slide.type).toBe(AnnotationType.Video);
    expect(slide.innerType).toBe(VideoComponentType.Slide);
    expect([slide.startTime, slide.endTime]).toEqual([0, 5000]);
    expect(slide.options!['color'].color).toBe('#242939');
    // Guardado como cualquier dibujo: el motor lo dibuja debajo de los demás.
    expect([slide.options!['dataId'], slide.options!['dataStorageType']]).toEqual([slide._id, 'db']);

    const imageMedia = media(MediaType.Slide);
    imageMedia.video.filePath = 'C:/fotos/pizarra.png';
    const image = bridge.createTimelineAnnotation(timeline(), imageMedia, 'image')!;
    expect(image.options!['color'].color).toBe('#FFFFFF');
    expect(image.options!['image'].path).toBe('C:/fotos/pizarra.png');
    expect(image.options!['imageSize'].x.value).toBe(1920);

    const board = bridge.createTimelineAnnotation(timeline(), media(MediaType.TacticalBoard), 'tactical-board')!;
    expect(board.innerType).toBe(VideoComponentType.TacticalBoard);
    expect(board.options!['camera3d']).toBeTruthy();

    expect(bridge.createTimelineAnnotation(timeline(), media(MediaType.Video), 'video')).toBeNull();
  });

  it('guarda, copia a otra secuencia con ids nuevos y quita los dibujos, todo deshacible', async () => {
    const slide = bridge.createTimelineAnnotation(timeline(), media(MediaType.Slide), 'slide')!;
    bridge.addItems([slide], 'add');
    expect(bridge.getItemsByTimelineId('tl').map((v) => v._id)).toEqual([slide._id]);

    await bridge.copyGroupKeysData('ws', ['tl'], 'ws', ['tl2'], 'copy');
    const [copy] = bridge.getItemsByTimelineId('tl2');
    expect(copy._id).not.toBe(slide._id);
    expect(copy.options!['dataId']).toBe(copy._id);
    expect(copy.timelineId).toBe('tl2');

    const removed = bridge.removeGroupKeysData('ws', ['tl'], 'remove');
    expect(removed.map((v) => v._id)).toEqual([slide._id]);
    expect(bridge.getItemsByTimelineId('tl')).toHaveLength(0);

    await TestBed.inject(UndoRedoService).undo();
    expect(bridge.getItemsByTimelineId('tl')).toHaveLength(1);
  });

  it('el fondo dura lo que su medio', () => {
    const m = media(MediaType.Slide);
    const slide = bridge.createTimelineAnnotation(timeline(), m, 'slide')!;
    bridge.addItems([slide], null);
    bridge.updateVideoAnnotationsLength('ws', m.id, 8000, true, null);
    expect(annotations()[0].endTime).toBe(8000);
    expect(annotations()[0].options!['endTime']).toBe(8000);
  });

  it('el panel de ajustes de la diapositiva y del tablero tiene las secciones de la referencia', () => {
    const env = { hasCalibration: false, hasTracking: false, hasBall: false, aspect: 16 / 9 };
    const slide = bridge.createTimelineAnnotation(timeline(), media(MediaType.Slide), 'slide')!;
    const board = bridge.createTimelineAnnotation(timeline(), media(MediaType.TacticalBoard), 'tactical-board')!;
    const groups = (item: AnnotationDocument) => buildSettingsTabs(item, [item], env).filter((t) => t.type !== 'Favorites' && t.type !== 'All').flatMap((t) => t.groups.map((g) => g.def.id));
    expect(groups(slide)).toEqual(['slide']);
    expect(groups(board)).toEqual(['field', 'isVisible', 'hasTransitionIn', 'hasTransitionOut']);
  });
});
