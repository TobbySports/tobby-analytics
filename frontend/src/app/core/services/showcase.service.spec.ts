import { TestBed } from '@angular/core/testing';
import { BehaviorSubject, of } from 'rxjs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { LayoutPosition } from '../models/showcase.model';
import type { WorkspaceTimeline } from './organizer/organizer-bridges';
import type { Playback } from './playback/playback.class';
import type { AnnotationDocument } from './database/annotation-database';
import { AnnotationEditorService } from './rendering/annotation-editor.service';
import { LocalStorageService } from './local-storage/local-storage.service';
import type { ShowcaseSettings } from './local-storage/settings-local-storages';
import { ShowcaseService } from './showcase.service';

const timeline = (id: string): WorkspaceTimeline => ({
  workspace: { id: 'ws', name: 'Proyecto', path: 'C:/proyecto/project.tobbyworkspace', folderPath: 'C:/proyecto', lastOpened: 0, createdAt: 0 },
  timeline: { _id: id, name: id } as WorkspaceTimeline['timeline'],
});
const doc = (id: string, parentId: string | null = null, x = 0): AnnotationDocument => ({ _id: id, parentId, options: { x } } as unknown as AnnotationDocument);
const ids = (items: readonly AnnotationDocument[]) => items.map((item) => item._id);

describe('Showcase: capa temporal propia (como las «live annotations» de la referencia)', () => {
  let settings$: BehaviorSubject<ShowcaseSettings>;
  let service: ShowcaseService;
  let editor: Record<string, ReturnType<typeof vi.fn>>;

  beforeEach(() => {
    settings$ = new BehaviorSubject<ShowcaseSettings>({
      layoutPosition: LayoutPosition.Left, touchMode: true, autoPlayMedias: false, autoAdvance: false,
      autoPlayPauses: true, autoClearAnnotations: true, showPlayerTracks: false,
    });
    const update = (change: Partial<ShowcaseSettings>) => settings$.next({ ...settings$.value, ...change });
    const store = {
      data$: settings$,
      setTouchMode: (value: boolean) => update({ touchMode: value }),
      setAutoPlayMedias: (value: boolean) => update({ autoPlayMedias: value }),
      setAutoAdvance: (value: boolean) => update({ autoAdvance: value }),
      setAutoPlayPauses: (value: boolean) => update({ autoPlayPauses: value }),
      setAutoClearAnnotations: (value: boolean) => update({ autoClearAnnotations: value }),
      setShowPlayerTracks: (value: boolean) => update({ showPlayerTracks: value }),
      setLayoutPosition: (value: LayoutPosition) => update({ layoutPosition: value }),
    };
    // El editor del proyecto no debe tocarse nunca desde el Showcase.
    editor = { save: vi.fn(), remove: vi.fn(), items: vi.fn(() => []) };
    TestBed.configureTestingModule({ providers: [
      { provide: LocalStorageService, useValue: { ready$: of(true), showcase: store } },
      { provide: AnnotationEditorService, useValue: editor },
    ] });
    service = TestBed.inject(ShowcaseService);
  });

  it('lo dibujado va a la capa temporal de cada clip y nunca al proyecto', async () => {
    service.start(timeline('a'), null);
    service.saveLive(timeline('a'), [doc('a1')]);
    service.enterTimeline(timeline('b'), null);
    service.saveLive(timeline('b'), [doc('b1'), doc('b1-texto', 'b1')]);
    expect(ids(service.liveItems(timeline('a')))).toEqual(['a1']);
    expect(ids(service.liveItems(timeline('b')))).toEqual(['b1', 'b1-texto']);
    expect(service.isLive(timeline('b'), 'b1')).toBe(true);
    await service.stop();
    expect(service.liveItems(timeline('a'))).toEqual([]);
    expect(service.liveItems(timeline('b'))).toEqual([]);
    expect(editor['save']).not.toHaveBeenCalled();
    expect(editor['remove']).not.toHaveBeenCalled();
  });

  it('mover o editar un dibujo temporal lo actualiza sin crear un paso de «Deshacer»', () => {
    service.start(timeline('a'), null);
    service.saveLive(timeline('a'), [doc('a1', null, 0)]);
    service.saveLive(timeline('a'), [doc('a2')]);
    service.saveLive(timeline('a'), [doc('a1', null, 5)]);
    expect((service.liveItems(timeline('a'))[0].options as { x: number }).x).toBe(5);
    service.undoCurrentAnnotation();
    expect(ids(service.liveItems(timeline('a')))).toEqual(['a1']);
    service.undoCurrentAnnotation();
    expect(service.liveItems(timeline('a'))).toEqual([]);
  });

  it('deshacer quita el último preset completo (con sus partes); la papelera borra todo el clip', () => {
    service.start(timeline('a'), null);
    service.saveLive(timeline('a'), [doc('p1'), doc('p1-a', 'p1'), doc('p1-b', 'p1')]);
    service.saveLive(timeline('a'), [doc('p2'), doc('p2-a', 'p2')]);
    service.undoCurrentAnnotation();
    expect(ids(service.liveItems(timeline('a')))).toEqual(['p1', 'p1-a', 'p1-b']);
    service.clearCurrentAnnotations();
    expect(service.liveItems(timeline('a'))).toEqual([]);
    service.undoCurrentAnnotation();
    expect(service.liveItems(timeline('a'))).toEqual([]);
  });

  it('borrar uno elegido quita también lo que cuelga de él', () => {
    service.start(timeline('a'), null);
    service.saveLive(timeline('a'), [doc('p1'), doc('p1-a', 'p1'), doc('otro')]);
    service.removeLive(timeline('a'), ['p1']);
    expect(ids(service.liveItems(timeline('a')))).toEqual(['otro']);
  });

  it('«Borrar Visualizaciones al Reproducir» limpia solo el clip actual, y solo si está activo', () => {
    service.start(timeline('a'), null);
    service.saveLive(timeline('a'), [doc('a1')]);
    service.enterTimeline(timeline('b'), null);
    service.saveLive(timeline('b'), [doc('b1')]);
    service.setAutoClearAnnotations(false);
    service.clearForPlayback();
    expect(ids(service.liveItems(timeline('b')))).toEqual(['b1']);
    service.setAutoClearAnnotations(true);
    service.clearForPlayback();
    expect(service.liveItems(timeline('b'))).toEqual([]);
    expect(ids(service.liveItems(timeline('a')))).toEqual(['a1']);
  });

  it('fuera del Showcase no se guarda nada en la capa temporal', () => {
    service.saveLive(timeline('a'), [doc('a1')]);
    expect(service.liveItems(timeline('a'))).toEqual([]);
  });

  it('expone y guarda todas las preferencias de Showcase', () => {
    service.setLayoutPosition(LayoutPosition.Both);
    service.setAutoPlayPauses(false);
    service.setShowPlayerTracks(true);
    service.setTouchMode(false);
    expect(service.layoutPosition()).toBe(LayoutPosition.Both);
    expect(service.autoPlayPauses()).toBe(false);
    expect(service.showPlayerTracks()).toBe(true);
    expect(service.touchMode()).toBe(false);
  });

  it('aplica reproducción automática al entrar en cada clip si está activada', () => {
    const playback = { isPlaying: false, togglePlay: vi.fn(function (this: { isPlaying: boolean }) { this.isPlaying = true; }) } as unknown as Playback;
    service.setAutoPlayMedias(true);
    service.start(timeline('a'), playback);
    expect(playback.togglePlay).toHaveBeenCalledOnce();
    (playback as unknown as { isPlaying: boolean }).isPlaying = false;
    service.enterTimeline(timeline('b'), playback);
    expect(playback.togglePlay).toHaveBeenCalledTimes(2);
  });

  it('una sesión larga no deja nada ni arrastra estado a la siguiente', async () => {
    service.start(timeline('clip-0'), null);
    for (let index = 0; index < 300; index++) {
      service.enterTimeline(timeline(`clip-${index}`), null);
      service.saveLive(timeline(`clip-${index}`), [doc(`temp-${index}`)]);
    }
    await service.stop();
    expect(service.live().size).toBe(0);
    service.start(timeline('a'), null);
    service.undoCurrentAnnotation();
    expect(service.live().size).toBe(0);
  });
});
