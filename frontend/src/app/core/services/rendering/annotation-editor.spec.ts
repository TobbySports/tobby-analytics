import { isShownAt } from './awake-range';
import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { invoke } from '@tauri-apps/api/core';
import { drawingComponents, drawingProperties, isEditableDrawing, followInterval } from './annotation-editor.service';
import { drawingOptionFields, drawingOptionValue, setDrawingOption } from './drawing-option-fields';
import { DrawingSessionService } from './drawing-session.service';
import { AnnotationEditorService } from './annotation-editor.service';
import { DatabaseService } from '../database/database-service/database.service';
import { WorkspaceDatabases } from '../database/workspace-databases';
import { DatabaseType } from '../../models/database/database-type.model';
import { UndoRedoService } from '../undo-redo.service';
import { WorkspaceTimeline } from '../organizer/organizer-bridges';
import { BehaviorSubject, of } from 'rxjs';
import { LocalStorageService } from '../local-storage/local-storage.service';
import { VisualizationsLocalStorage, VisualizationsSettings } from '../local-storage/settings-local-storages';
import { colorToCss } from '../../components/controls/edit-event';
import { TrackRoleColors } from '../../constants/tracking-data.constants';
import { VisualizationService } from '../visualization.service';
import { toBuiltinVisualization, VisualizationCategories } from '../visualization-catalog';
import { BuiltinDesigns as BuiltinPresetsData } from '../visualization-designs';
import { createDefaultRenderingController } from './controllers/default-controllers';
import { VideoComponentType } from '../../models/rendering/video-component-type.model';
import { AnnotationType } from '../../models/rendering/annotation-type.model';
import { DrawingTool } from './annotation-editor.service';
import { buildAnnotationRows } from '../../../features/playback/annotation-list.component';
import { placeAt, polygonFromPoints, shapeFromGesture, translateAnnotation } from './drawing-gesture';
vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));
let db: WorkspaceDatabases;
let editor: AnnotationEditorService;
let saved: Map<string, any>;
let visualizations$: BehaviorSubject<VisualizationsSettings>;
let target: WorkspaceTimeline;
beforeEach(() => {
  saved = new Map();
  // El registro de recuperación pasa por el almacenamiento local antes de escribir el proyecto.
  const local = new Map<string, unknown>();
  vi.mocked(invoke).mockReset().mockImplementation(async (command, args: any) => {
    if (command === 'local_storage_get') return structuredClone(local.get(args.id) ?? null);
    if (command === 'local_storage_put') return void local.set(args.id, structuredClone(args.data));
    if (command === 'local_storage_remove') return void local.delete(args.id);
    if (command === 'workspace_db_get_all') return args.dbType === DatabaseType.Annotation ? [...saved.values()] : [];
    if (command === 'workspace_db_apply') for (const change of args.changes) {
      if (change.document) saved.set(change.id, structuredClone(change.document));
      else saved.delete(change.id);
    }
    return undefined;
  });
  db = new WorkspaceDatabases('ws', 'Test', '/test/project.tobbyworkspace');
  db.updateMany(DatabaseType.Timeline, ['tl'], [{}]);
  target = { workspace: db.workspace, timeline: db.getById(DatabaseType.Timeline, 'tl')! };
  visualizations$ = new BehaviorSubject<VisualizationsSettings>(VisualizationsLocalStorage.GetDefaultData());
  const fakeStorage = {
    ready$: of(true),
    visualizations: { data$: visualizations$, update: (data: Partial<VisualizationsSettings>) => (visualizations$.next({ ...visualizations$.value, ...data }), true) },
  };
  TestBed.configureTestingModule({ providers: [{ provide: DatabaseService, useValue: { get: () => db } }, { provide: LocalStorageService, useValue: fakeStorage }] });
  editor = TestBed.inject(AnnotationEditorService);
});
afterEach(async () => { await db.flush(); });
describe('editor persistente de anotaciones', () => {
  it('edita solo el intervalo del dibujo y permite deshacerlo', async () => {
    const circle = editor.create(target, 'circle', 1200, 16 / 9);
    editor.updateInterval(target, circle._id, 2000, 7000);
    expect(editor.items(target)[0]).toMatchObject({ startTime: 2000, endTime: 7000 });
    expect(editor.items(target)[0].options).toMatchObject({ startTime: 2000, endTime: 7000 });
    expect(() => editor.updateInterval(target, circle._id, 8000, 7000)).toThrow();
    await TestBed.inject(UndoRedoService).undo();
    expect(editor.items(target)[0]).toMatchObject({ startTime: 1200, endTime: 6200 });
  });
  it('el texto viejo de una distancia dura lo que su línea; recortado a propósito, se respeta', () => {
    const line = editor.create(target, 'arrow', 1000, 16 / 9);
    const text = editor.create(target, 'text', 1000, 16 / 9);
    const saved = (endTime: number) => {
      const child = structuredClone(text);
      Object.assign(child, { parentId: line._id, endTime });
      Object.assign(child.options!, { startTime: 1000, endTime });
      child.options!['text'].text = '%distance.default-m%';
      editor.save(target, [child]);
      return editor.items(target).find((item) => item._id === text._id)!;
    };
    expect(saved(2000)).toMatchObject({ startTime: 1000, endTime: line.endTime });
    expect(saved(3000).endTime).toBe(3000);
  });
  it('crea formas independientes con dimensiones visibles y tiempos en milisegundos', () => {
    const circle = editor.create(target, 'circle', 1200, 16 / 9);
    const rectangle = editor.create(target, 'rectangle', 1200, 16 / 9);
    const arrow = editor.create(target, 'arrow', 1200, 16 / 9);
    expect(new Set([circle._id, rectangle._id, arrow._id]).size).toBe(3);
    expect(circle.startTime).toBe(1200);
    expect(circle.endTime).toBe(6200);
    expect(circle.options!['radius'].x.value).toBeGreaterThan(0);
    expect(rectangle.options!['size'].x.value).toBeGreaterThan(0);
    expect(arrow.options!['points'][0]).not.toEqual(arrow.options!['points'][1]);
    expect(editor.items(target)).toHaveLength(3);
  });
  it('restaura crear, mover y eliminar con deshacer y rehacer', async () => {
    const history = TestBed.inject(UndoRedoService);
    const item = editor.create(target, 'circle', 0, 1);
    const moved = structuredClone(item);
    moved.options!['position'].x.value = 0.8;
    editor.save(target, [moved]);
    await history.undo();
    expect(editor.items(target)[0].options!['position'].x.value).toBe(0.5);
    await history.redo();
    expect(editor.items(target)[0].options!['position'].x.value).toBe(0.8);
    editor.save(target, [], [moved]);
    expect(editor.items(target)).toHaveLength(0);
    await history.undo();
    expect(editor.items(target)[0]._id).toBe(item._id);
  });
  it('conserva las opciones al reabrir y separa las secuencias', async () => {
    const item = editor.create(target, 'arrow', 2400, 1.5);
    await db.flush();
    await db.close();
    await db.open();
    expect(editor.items(target)[0]).toEqual(item);
    expect(editor.items({ ...target, timeline: { ...target.timeline, _id: 'other' } })).toHaveLength(0);
  });
  it('rechaza coordenadas y tiempos no finitos', () => {
    expect(() => editor.create(target, 'circle', NaN, 1)).toThrow();
    expect(() => editor.create(target, 'circle', 0, Infinity)).toThrow();
    expect(editor.items(target)).toHaveLength(0);
  });
});


describe('propiedades e inspector', () => {
  it('edita los ajustes propios de cada tipo con validación y un paso de deshacer', async () => {
    const magnifier = editor.create(target, 'magnifier', 0, 1);
    const draft = editor.buildSpecificOption(target, magnifier._id, 'zoom', 1.2)!;
    expect(draft.options!['zoom'].value).toBe(1.2);
    expect(editor.items(target)[0].options!['zoom'].value).toBe(0.75);
    editor.updateSpecificOption(target, magnifier._id, 'zoom', 1.2);
    expect(editor.items(target)[0].options!['zoom'].value).toBe(1.2);
    expect(() => editor.updateSpecificOption(target, magnifier._id, 'zoom', 2)).toThrow();
    expect(() => editor.updateSpecificOption(target, magnifier._id, 'shapeType', 'triangle')).toThrow();
    await TestBed.inject(UndoRedoService).undo();
    expect(editor.items(target)[0].options!['zoom'].value).toBe(0.75);
    const ring = editor.create(target, 'ring', 0, 1);
    editor.updateSpecificOption(target, ring._id, 'segments', 6);
    expect(editor.items(target).find(item => item._id === ring._id)!.options!['segments'].value).toBe(6);
    expect(() => editor.updateSpecificOption(target, ring._id, 'segments', 2.5)).toThrow();
  });

  it('gira el dibujo desde el inspector sin alterar otras transformaciones', async () => {
    const item = editor.create(target, 'rectangle', 0, 1);
    editor.updateProperties(target, item._id, { ...drawingProperties(item), rotation: 45 });
    const changed = editor.items(target)[0];
    expect(changed.options!['rotation2d'].z.value).toBeCloseTo(Math.PI / 4);
    expect(changed.options!['scale']).toEqual(item.options!['scale']);
    await TestBed.inject(UndoRedoService).undo();
    expect(editor.items(target)[0].options!['rotation2d'].z.value).toBe(0);
  });


  it('todos los campos específicos declarados existen en los documentos de Tobby', () => {
    for (const tool of ['circle', 'rectangle', 'arrow', 'polygon', 'freehand', 'text', 'image', 'ring', 'halo', 'radar', 'shape3d', 'magnifier', 'dragger'] as const) {
      const item = editor.create(target, tool, 0, 16 / 9);
      for (const field of drawingOptionFields(item.innerType))
        expect(drawingOptionValue(item.options!, field), `${tool}.${field.key}`).not.toBeNull();
    }
  });

  it('edita los tres tipos, conserva la posición y restaura todo con un deshacer', async () => {
    for (const tool of ['circle', 'rectangle', 'arrow'] as const) {
      const original = editor.create(target, tool, 2000, 1.5);
      editor.updateProperties(target, original._id, { ...drawingProperties(original), name: 'Ataque', color: '#ff0000', borderColor: '#00ff00', thickness: 3, scaleX: 150, scaleY: 70, start: 1.25, end: 8.5 });
      const changed = editor.items(target).find(item => item._id === original._id)!;
      expect(changed.startTime).toBe(1250);
      expect(changed.options!['endTime']).toBe(8500);
      expect(changed.options!['position']).toEqual(original.options!['position']);
      expect(drawingProperties(changed)).toMatchObject({ name: 'Ataque', color: '#ff0000', thickness: 3, scaleX: 150, scaleY: 70 });
      await TestBed.inject(UndoRedoService).undo();
      expect(editor.items(target).find(item => item._id === original._id)).toEqual(original);
      await TestBed.inject(UndoRedoService).redo();
      await db.flush();
      expect(saved.get(original._id)).toEqual(changed);
    }
  });
  it('rechaza propiedades inválidas y referencias de otra secuencia sin alterar datos', () => {
    const original = editor.create(target, 'circle', 0, 1);
    const properties = drawingProperties(original);
    for (const patch of [{ start: -1 }, { end: 0 }, { scaleX: NaN }, { scaleY: 0 }, { thickness: Infinity }, { color: 'red' }, { opacity: 101 }, { x: NaN }]) {
      expect(() => editor.updateProperties(target, original._id, { ...properties, ...patch })).toThrow();
    }
    const other = { ...target, timeline: { ...target.timeline, _id: 'other' } };
    expect(() => editor.updateProperties(other, original._id, properties)).toThrow();
    expect(() => editor.save(other, [original])).toThrow();
    expect(editor.items(target)[0]).toEqual(original);
  });
  it('permite escribir posición y transparencia con un solo deshacer', async () => {
    const original = editor.create(target, 'rectangle', 0, 1.5);
    editor.updateProperties(target, original._id, { ...drawingProperties(original), x: 0.25, y: 0.75, opacity: 45, borderOpacity: 80 });
    const changed = editor.items(target).find(item => item._id === original._id)!;
    expect(drawingProperties(changed)).toMatchObject({ x: 0.25, y: 0.75, opacity: 45, borderOpacity: 80 });
    await TestBed.inject(UndoRedoService).undo();
    expect(editor.items(target).find(item => item._id === original._id)).toEqual(original);
  });
  it('aplicar valores idénticos no añade una entrada al historial', async () => {
    const original = editor.create(target, 'circle', 0, 1);
    editor.updateProperties(target, original._id, drawingProperties(original));
    await TestBed.inject(UndoRedoService).undo();
    expect(editor.items(target)).toHaveLength(0);
  });
});
describe('grupos, puntos y otros dibujos', () => {
  it('crea mano alzada, texto e imagen válidos para la base', () => {
    for (const tool of ['freehand', 'text', 'image'] as const) {
      const doc = editor.create(target, tool, 0, 16 / 9);
      expect(editor.items(target).some((d) => d._id === doc._id)).toBe(true);
    }
    expect(editor.items(target)).toHaveLength(3);
  });

  it('agrupa con el intervalo de los hijos, desagrupa y lo deshace', async () => {
    const history = TestBed.inject(UndoRedoService);
    const a = editor.create(target, 'circle', 0, 1);
    const b = editor.create(target, 'arrow', 2000, 1);
    const groupId = editor.group(target, [a._id, b._id]);
    const group = editor.items(target).find((d) => d._id === groupId)!;
    expect([group.startTime, group.endTime]).toEqual([0, 7000]);
    expect(editor.items(target).filter((d) => d.parentId === groupId)).toHaveLength(2);
    expect(editor.selectedTree(target, [groupId])).toHaveLength(3);
    expect(editor.ungroup(target, groupId).sort()).toEqual([a._id, b._id].sort());
    expect(editor.items(target).some((d) => d._id === groupId)).toBe(false);
    expect(editor.items(target).every((d) => !d.parentId)).toBe(true);
    await history.undo();
    expect(editor.items(target).some((d) => d._id === groupId)).toBe(true);
  });

  it('agrupa juntos los dibujos planos; con alguno de la cancha, o si no todos usan chroma key, cada uno conserva su lugar', () => {
    const make = (is3d: boolean, isChromaKey: boolean) => {
      const item = structuredClone(editor.create(target, 'circle', 0, 1));
      item.options = { ...item.options, is3d: { checked: is3d }, isChromaKey: { checked: isChromaKey } };
      editor.save(target, [item]);
      return item._id;
    };
    const kind = (...ids: string[]) => {
      const id = editor.group(target, ids);
      const group = editor.items(target).find((d) => d._id === id)!;
      return [group.type, group.options!['is3d'].checked, group.options!['isChromaKey'].checked];
    };
    expect(kind(make(false, false), make(false, false))).toEqual([AnnotationType.Video, false, false]);
    expect(kind(make(false, true), make(false, true))).toEqual([AnnotationType.Video, false, true]);
    expect(kind(make(false, true), make(false, false))).toEqual([AnnotationType.Group, false, false]);
    expect(kind(make(true, true), make(true, false))).toEqual([AnnotationType.Group, true, false]);
    expect(kind(make(true, false), make(false, false))).toEqual([AnnotationType.Group, false, false]);
  });

  it('desagrupar suma la posición del grupo sólo a los dibujos que ese grupo movía', () => {
    const flat = editor.create(target, 'circle', 0, 1);
    const onField = structuredClone(editor.create(target, 'circle', 0, 1));
    onField.options!['is3d'] = { checked: true };
    editor.save(target, [onField]);
    const x = (id: string) => editor.items(target).find((d) => d._id === id)!.options!['position'].x.value;
    const [flatX, fieldX] = [x(flat._id), x(onField._id)];
    // Un grupo como los de antes: plano, con un dibujo de cancha adentro, y movido en la pantalla.
    const id = editor.group(target, [flat._id, onField._id]);
    const group = structuredClone(editor.items(target).find((d) => d._id === id)!);
    group.options!['position'].x.value = 0.2;
    editor.save(target, [group]);
    editor.ungroup(target, group._id);
    expect(x(flat._id)).toBeCloseTo(flatX + 0.2);
    expect(x(onField._id)).toBeCloseTo(fieldX);
  });

  it('agrupar bajo un dibujo (parental): los elegidos toman su intervalo y no forman ciclos; un solo deshacer', async () => {
    const history = TestBed.inject(UndoRedoService);
    const parent = editor.create(target, 'circle', 1000, 1);
    const a = editor.create(target, 'arrow', 4000, 1);
    const b = editor.create(target, 'arrow', 6000, 1);
    editor.groupParental(target, parent._id, [parent._id, a._id, b._id]);
    const items = editor.items(target);
    expect(items.filter((d) => d.parentId === parent._id).map((d) => d._id).sort()).toEqual([a._id, b._id].sort());
    // Los hijos toman el intervalo del padre, que no se mueve.
    const child = items.find((d) => d._id === a._id)!;
    expect([child.startTime, child.endTime]).toEqual([parent.startTime, parent.endTime]);
    expect(items.find((d) => d._id === parent._id)!.startTime).toBe(1000);
    // Un padre que estaba bajo uno de los elegidos sale de esa cadena (sin ciclo).
    const top = editor.create(target, 'circle', 0, 1);
    editor.groupParental(target, top._id, [top._id, parent._id]);
    editor.groupParental(target, parent._id, [parent._id, top._id]);
    const after = editor.items(target);
    expect(after.find((d) => d._id === parent._id)!.parentId).toBeFalsy();
    expect(after.find((d) => d._id === top._id)!.parentId).toBe(parent._id);
    // Sin padre elegido o con menos de dos, no hace nada y lanza un error claro.
    expect(() => editor.groupParental(target, 'no-existe', [a._id, b._id])).toThrow('Elige el dibujo padre');
    await history.undo();
    expect(editor.items(target).find((d) => d._id === top._id)!.parentId).toBeFalsy();
  });

  it('agrupar bajo un nieto de un elegido no guarda un ciclo de padres (C > M > P, C bajo P)', () => {
    const c = editor.create(target, 'circle', 0, 1);
    const m = editor.create(target, 'circle', 0, 1);
    const p = editor.create(target, 'circle', 0, 1);
    editor.groupParental(target, c._id, [c._id, m._id]);
    editor.groupParental(target, m._id, [m._id, p._id]);
    editor.groupParental(target, p._id, [p._id, c._id]);
    const items = editor.items(target);
    const parentOf = (id: string) => items.find((d) => d._id === id)!.parentId ?? null;
    expect(parentOf(c._id)).toBe(p._id);
    // Ningún dibujo es su propio antepasado.
    for (const start of [c._id, m._id, p._id]) {
      const seen = new Set<string>();
      let cursor: string | null = start;
      while (cursor) {
        expect(seen.has(cursor)).toBe(false);
        seen.add(cursor);
        cursor = parentOf(cursor);
      }
    }
    // Los tres se siguen viendo: el árbol bajo la raíz los contiene a todos.
    const root = [c._id, m._id, p._id].find((id) => !parentOf(id))!;
    expect(drawingComponents(items, root).map((x) => x.item._id).sort()).toEqual([c._id, m._id, p._id].filter((id) => id !== root).sort());
  });

  it('un ciclo ya guardado no cuelga el recorrido de componentes', () => {
    const doc = (id: string, parentId: string) => ({ ...editor.create(target, 'circle', 0, 1), _id: id, parentId });
    const items = [doc('x', 'y'), doc('y', 'x')];
    expect(drawingComponents(items, 'x').map((v) => v.item._id)).toEqual(['y']);
  });

  it('actualizar un preset guardado conserva su id, nombre y grupo y cambia su contenido', () => {
    const visualizations = TestBed.inject(VisualizationService);
    const a = editor.create(target, 'circle', 0, 1);
    const id = visualizations.savePreset('Ataque', [a], null);
    const before = visualizations.presets().find((p) => p.id === id)!;
    const b = editor.create(target, 'arrow', 3000, 1);
    visualizations.updatePreset(id, [a, b]);
    const after = visualizations.presets().find((p) => p.id === id)!;
    expect(after).toMatchObject({ id, name: before.name, groupId: before.groupId, createdAt: before.createdAt });
    expect(after.items).toHaveLength(2);
    expect(() => visualizations.updatePreset('preset|no-existe', [a])).toThrow('Solo se pueden actualizar');
  });

  it('un preset propio con un radar de antes sale con los colores de los recuadros', () => {
    const visualizations = TestBed.inject(VisualizationService);
    const radar = editor.create(target, 'circle', 0, 1);
    radar.innerType = VideoComponentType.FieldRadar;
    radar.options = { ...radar.options, teamAColor: { color: '#2354FF' }, teamBColor: { color: '#ff3333' }, teamCColor: { color: 'rgba(0, 235, 0, 0)' } };
    const rectangle = editor.create(target, 'rectangle', 0, 1);
    rectangle.options = { ...rectangle.options, color: { color: 'rgba(255, 0, 0, 0.6)' } };
    const pieces = (name: string, documents: (typeof radar)[]) => {
      const id = visualizations.savePreset(name, documents, null);
      return visualizations.presets().find((p) => p.id === id)!.items.map((item) => item.options);
    };
    const [dots, area] = pieces('Mi radar', [radar, rectangle]);
    expect(dots).toMatchObject({ teamAColor: { color: TrackRoleColors.team0 }, teamBColor: { color: TrackRoleColors.team1 }, teamCColor: { color: TrackRoleColors.referee } });
    expect(area['color'].color).toBe(colorToCss({ color: TrackRoleColors.team1, opacity: 60 }));
    // Sin radar, ese rojo lo eligió alguien.
    expect(pieces('Mi rectángulo', [rectangle])[0]['color'].color).toBe('rgba(255, 0, 0, 0.6)');
  });

  it('un grupo se edita como transformación y lista sus componentes en orden y profundidad', async () => {
    const ring = editor.create(target, 'ring', 0, 1);
    const circle = editor.create(target, 'circle', 0, 1);
    const text = editor.create(target, 'text', 0, 1);
    const inner = editor.group(target, [ring._id, circle._id]);
    const outer = editor.group(target, [inner, text._id]);
    const items = editor.items(target);
    const list = drawingComponents(items, outer);
    expect(new Map(list.map((c) => [c.item._id, c.depth]))).toEqual(new Map([[inner, 1], [circle._id, 2], [ring._id, 2], [text._id, 1]]));
    // Cada componente viene justo después de su grupo (recorrido en profundidad).
    const at = (id: string) => list.findIndex((c) => c.item._id === id);
    expect(Math.min(at(ring._id), at(circle._id))).toBe(at(inner) + 1);
    expect(list.filter((c) => c.depth === 2).map((c) => c.item._id).sort()).toEqual([ring._id, circle._id].sort());
    expect(drawingComponents(items, ring._id)).toEqual([]);
    // El grupo ahora es editable: se mueve y se escala, y se deshace en un paso.
    const group = items.find((d) => d._id === outer)!;
    expect(isEditableDrawing(group)).toBe(true);
    editor.updateProperties(target, outer, { ...drawingProperties(group), x: 0.3, scaleX: 150 });
    const moved = editor.items(target).find((d) => d._id === outer)!;
    expect([moved.options!['position'].x.value, moved.options!['scale'].x.value]).toEqual([0.3, 1.5]);
    await TestBed.inject(UndoRedoService).undo();
    expect(editor.items(target).find((d) => d._id === outer)!.options!['position'].x.value).toBe(0);
  });

  it('inserta puntos en el medio de un tramo (también desde el último) y los quita', () => {
    const arrow = editor.create(target, 'arrow', 0, 1);
    const xs = () => editor.items(target)[0].options!['points'].map((p: { x: { value: number } }) => p.x.value);
    editor.editPoint(target, arrow._id, 0, 'insert');
    expect(xs()).toEqual([-0.12, 0, 0.12]);
    editor.editPoint(target, arrow._id, 2, 'insert');
    expect(xs()).toEqual([-0.12, 0, 0.06, 0.12]);
    editor.editPoint(target, arrow._id, 1, 'remove');
    expect(xs()).toEqual([-0.12, 0.06, 0.12]);
    editor.editPoint(target, arrow._id, 0, 'remove');
    expect(() => editor.editPoint(target, arrow._id, 0, 'remove')).toThrow('al menos dos puntos');
  });
});

describe('todas las herramientas y las operaciones de la lista', () => {
  const tools: DrawingTool[] = ['circle', 'rectangle', 'arrow', 'line', 'polygon', 'freehand', 'text', 'image', 'ring', 'halo', 'radar', 'shape3d', 'magnifier', 'dragger'];

  it('cada herramienta crea un documento válido de su tipo, con propiedades editables', () => {
    for (const tool of tools) {
      const doc = editor.create(target, tool, 1000, 16 / 9);
      expect(editor.items(target).some((d) => d._id === doc._id)).toBe(true);
      const props = drawingProperties(doc);
      expect(props.color).toMatch(/^#[0-9a-f]{6}$/);
      expect(props.borderColor).toMatch(/^#[0-9a-f]{6}$/);
    }
    const line = editor.items(target).find((d) => d.name === 'Línea')!;
    expect(line.options!['arrowMultiplier'].value).toBe(0);
    const dragger = editor.items(target).find((d) => d.innerType === VideoComponentType.Dragger)!;
    expect(dragger.options!['endPoint'].x.value).toBeGreaterThan(dragger.options!['startPoint'].x.value);
  });

  it('los colores con transparencia se editan sin perderla', () => {
    const polygon = editor.create(target, 'polygon', 0, 1);
    expect(drawingProperties(polygon).borderColor).toBe('#ffffff');
    editor.updateProperties(target, polygon._id, { ...drawingProperties(polygon), borderColor: '#ff0000' });
    expect(editor.items(target)[0].options!['fillColor'].color).toBe('rgba(255, 0, 0, 0.5)');
  });

  it('eliminar un grupo borra sus hijos; visibilidad, bloqueo, chroma key, nombre y orden con deshacer', async () => {
    const history = TestBed.inject(UndoRedoService);
    const a = editor.create(target, 'circle', 0, 1);
    const b = editor.create(target, 'arrow', 0, 1);
    const c = editor.create(target, 'text', 0, 1);
    editor.setVisible(target, a._id, false);
    editor.setLocked(target, a._id, true);
    editor.setChromaKey(target, a._id, true);
    editor.rename(target, a._id, '  Zona  ');
    const get = (id: string) => editor.items(target).find((d) => d._id === id)!;
    expect(get(a._id).options!['isVisible'].checked).toBe(false);
    expect(get(a._id).options!['isLocked'].checked).toBe(true);
    expect(get(a._id).options!['isChromaKey'].checked).toBe(true);
    expect(get(a._id).name).toBe('Zona');
    await history.undo();
    expect(get(a._id).name).toBe('Círculo');
    const before = [get(b._id).order, get(c._id).order];
    editor.moveOrder(target, b._id, 'up');
    expect([get(b._id).order, get(c._id).order]).toEqual([before[1], before[0]]);
    const group = editor.group(target, [a._id, b._id]);
    editor.remove(target, [group]);
    expect(editor.items(target).map((d) => d._id)).toEqual([c._id]);
    await history.undo();
    expect(editor.items(target)).toHaveLength(4);
  });

  it('copiar, pegar en otro momento y duplicar con ids nuevos (también los hijos)', () => {
    const a = editor.create(target, 'circle', 2000, 1);
    const b = editor.create(target, 'arrow', 3000, 1);
    const group = editor.group(target, [a._id, b._id]);
    expect(editor.copy(target, [group])).toBe(3);
    expect(editor.clipboardSize()).toBe(3);
    const pasted = editor.paste(target, 10000);
    expect(pasted).toHaveLength(1);
    const copyGroup = editor.items(target).find((d) => d._id === pasted[0])!;
    expect(copyGroup.startTime).toBe(10000);
    const children = editor.items(target).filter((d) => d.parentId === copyGroup._id);
    expect(children).toHaveLength(2);
    expect(children.every((d) => d.options!['parentDataId'] === copyGroup._id && d.options!['dataId'] === d._id)).toBe(true);
    const duplicated = editor.duplicate(target, [a._id]);
    const copy = editor.items(target).find((d) => d._id === duplicated[0])!;
    expect(copy.options!['position'].x.value).toBeCloseTo(a.options!['position'].x.value + 0.02);
    expect(editor.items(target)).toHaveLength(3 + 3 + 1);
  });

  it('dividir en la aguja: dos mitades del mismo dibujo, y un solo deshacer las vuelve a unir', async () => {
    const circle = editor.create(target, 'circle', 1000, 1); // 1–6 s
    const [right] = editor.split(target, [circle._id], 3000);
    const interval = (id: string) => editor.items(target).filter((d) => d._id === id).map((d) => [d.startTime, d.endTime, d.options!['startTime'], d.options!['endTime']]);
    expect(interval(circle._id)).toEqual([[1000, 2999, 1000, 2999]]);
    expect(interval(right)).toEqual([[3000, 6000, 3000, 6000]]);
    // La aguja ya no cae dentro de ninguna: no hay nada que partir.
    expect(editor.split(target, [circle._id, right], 3000)).toEqual([]);
    await TestBed.inject(UndoRedoService).undo();
    expect(editor.items(target)).toHaveLength(1);
    expect(interval(circle._id)).toEqual([[1000, 6000, 1000, 6000]]);
  });

  it('al dividir, en cada cuadro se ve una sola mitad, en pausa y reproduciendo', () => {
    const circle = editor.create(target, 'circle', 1000, 1); // 1–6 s
    editor.split(target, [circle._id], 3000);
    const seen = (time: number) => editor.items(target).filter((d) => isShownAt(d as { startTime: number; endTime: number }, time)).length;
    for (let time = 2900; time <= 3100; time += 0.25) expect(seen(time)).toBe(1);
    expect([seen(999.9), seen(1000), seen(6000), seen(6001)]).toEqual([0, 1, 1, 0]);
  });

  it('dividir un grupo: lo que empieza después del corte pasa entero a la mitad de la derecha', () => {
    const a = editor.create(target, 'circle', 0, 1); // 0–5 s
    const b = editor.create(target, 'arrow', 4000, 1); // 4–9 s
    const group = editor.group(target, [a._id, b._id]);
    const [right] = editor.split(target, [group], 3000);
    const children = (id: string) => editor.items(target).filter((d) => d.parentId === id).map((d) => [d.startTime, d.endTime]).sort((x, y) => x[0] - y[0]);
    expect(children(group)).toEqual([[0, 2999]]);
    expect(children(right)).toEqual([[3000, 5000], [4000, 9000]]);
  });

  it('puntos del polígono: al menos tres', () => {
    const polygon = editor.create(target, 'polygon', 0, 1);
    const withPoints = polygonFromPoints(polygon, [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }]);
    editor.save(target, [withPoints]);
    expect(() => editor.editPoint(target, polygon._id, 0, 'remove')).toThrow('tres puntos');
    editor.editPoint(target, polygon._id, 2, 'insert');
    const points = editor.items(target)[0].options!['points'];
    expect(points).toHaveLength(4);
    expect(points[3]).toEqual({ x: { value: 0.5 }, y: { value: 0.5 } });
  });

  it('la imagen se cambia solo en dibujos de imagen', () => {
    const image = editor.create(target, 'image', 0, 1, true, { sprite: { path: 'C:/a.png' } });
    expect(image.options!['sprite'].path).toBe('C:/a.png');
    editor.setImagePath(target, image._id, 'C:/b.png');
    expect(editor.items(target)[0].options!['sprite'].path).toBe('C:/b.png');
    const circle = editor.create(target, 'circle', 0, 1);
    expect(() => editor.setImagePath(target, circle._id, 'x')).toThrow('imagen');
  });
});

describe('gestos de creación', () => {
  it('mano alzada guarda el trazo relativo al inicio; anillo y lupa toman el radio; el arrastrador va de inicio a fin', () => {
    const freehand = shapeFromGesture(editor.create(target, 'freehand', 0, 1, false), { x: 0.2, y: 0.2 }, { x: 0.4, y: 0.3 }, [{ x: 0.2, y: 0.2 }, { x: 0.3, y: 0.25 }, { x: 0.4, y: 0.3 }]);
    expect(freehand.options!['position'].x.value).toBeCloseTo(0.2);
    expect(freehand.options!['points'].map((p: any) => p.x.value)).toEqual([0, expect.closeTo(0.1), expect.closeTo(0.2)]);
    const ring = shapeFromGesture(editor.create(target, 'ring', 0, 1, false), { x: 0.5, y: 0.5 }, { x: 0.53, y: 0.54 });
    expect(ring.options!['radius'].value).toBeCloseTo(0.05);
    expect(ring.options!['position'].x.value).toBeCloseTo(0.5);
    const lens = shapeFromGesture(editor.create(target, 'magnifier', 0, 1, false), { x: 0.5, y: 0.5 }, { x: 0.5, y: 0.6 });
    expect(lens.options!['radius'].value).toBeCloseTo(0.1);
    const dragger = shapeFromGesture(editor.create(target, 'dragger', 0, 1, false), { x: 0.1, y: 0.2 }, { x: 0.6, y: 0.4 });
    expect([dragger.options!['startPoint'].x.value, dragger.options!['endPoint'].x.value]).toEqual([0.1, 0.6]);
    const moved = translateAnnotation(dragger, 0.1, 0);
    expect([moved.options!['startPoint'].x.value, moved.options!['endPoint'].x.value, moved.options!['position'].x.value]).toEqual([expect.closeTo(0.2), expect.closeTo(0.7), expect.closeTo(0.2)]);
    const text = placeAt(editor.create(target, 'text', 0, 1, false), { x: 0.3, y: 0.7 });
    expect([text.options!['position'].x.value, text.options!['position'].y.value]).toEqual([0.3, 0.7]);
  });

  it('la mano alzada: al soltar se simplifica el temblor y nace con flecha', () => {
    const source = editor.create(target, 'freehand', 0, 1, false);
    expect(source.options!['hasArrow'].checked).toBe(true);
    // Trazo casi recto con temblor chico y una esquina real.
    const path = [...Array.from({ length: 20 }, (_, i) => ({ x: 0.1 + i * 0.01, y: 0.5 + (i % 2) * 0.002 })), { x: 0.3, y: 0.7 }];
    const preview = shapeFromGesture(source, path[0], path.at(-1)!, path);
    expect(preview.options!['points']).toHaveLength(path.length);
    const final = shapeFromGesture(source, path[0], path.at(-1)!, path, true);
    expect(final.options!['points'].length).toBeLessThanOrEqual(4);
    expect(final.options!['points'].at(-1).y.value).toBeCloseTo(0.2);
  });

  it('el polígono ignora los clics repetidos del doble clic', () => {
    const polygon = polygonFromPoints(editor.create(target, 'polygon', 0, 1, false), [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 1, y: 1 }]);
    expect(polygon.options!['points']).toHaveLength(3);
  });
});

describe('lista de dibujos', () => {
  it('lo de más arriba primero, los hijos debajo de su grupo y los grupos plegados no muestran hijos', () => {
    const a = editor.create(target, 'circle', 0, 1);
    const b = editor.create(target, 'arrow', 0, 1);
    const c = editor.create(target, 'text', 0, 1);
    const group = editor.group(target, [a._id, b._id]);
    const rows = buildAnnotationRows(editor.items(target), new Set());
    expect(rows.map((r) => [r.item._id, r.depth])).toEqual([
      [c._id, 0],
      [group, 0],
      [b._id, 1],
      [a._id, 1],
    ]);
    expect(rows[1].hasChildren).toBe(true);
    expect(buildAnnotationRows(editor.items(target), new Set([group])).map((r) => r.item._id)).toEqual([c._id, group]);
  });
});

describe('presets', () => {
  it('guardar, insertar en otro momento con ids nuevos, favoritos, presentación y grupos', () => {
    const presets = TestBed.inject(VisualizationService);
    const a = editor.create(target, 'circle', 4000, 1);
    const b = editor.create(target, 'arrow', 5000, 1);
    const group = editor.group(target, [a._id, b._id]);
    const id = presets.savePreset('Presión', editor.selectedTree(target, [group]));
    expect(presets.presets()).toHaveLength(1);
    expect(presets.presets()[0].items.find((i) => !i.parentKey)!.offset).toBe(0);
    const inserted = presets.insertPreset(id, target, 20000, 1);
    expect(inserted).toHaveLength(1);
    const newGroup = editor.items(target).find((d) => d._id === inserted[0])!;
    expect(newGroup.innerType).toBe(VideoComponentType.Group);
    expect(newGroup.startTime).toBe(20000);
    const children = editor.items(target).filter((d) => d.parentId === newGroup._id);
    expect(children.map((d) => d.startTime).sort()).toEqual([20000, 21000]);
    expect(children.every((d) => d.options!['dataId'] === d._id && d.options!['timelineId'] === target.timeline._id)).toBe(true);
    const dropped = presets.buildPreset(id, target, 22000, 1, { x: 0.2, y: 0.3 });
    const droppedGroup = dropped.find((d) => !d.parentId)!;
    const droppedChild = dropped.find((d) => d.parentId)!;
    expect(droppedGroup.options!['position'].x.value + droppedChild.options!['position'].x.value).toBeCloseTo(0.2);
    expect(droppedGroup.options!['position'].y.value + droppedChild.options!['position'].y.value).toBeCloseTo(0.3);
    presets.toggleFavorite(id);
    presets.toggleShowcase(id);
    expect(presets.favoriteIds().has(id)).toBe(true);
    expect(presets.showcaseIds().has(id)).toBe(true);
    const groupId = presets.addGroup('Defensa');
    presets.setPresetGroup(id, groupId);
    presets.renamePreset(id, 'Presión alta');
    expect(presets.presets()[0]).toMatchObject({ name: 'Presión alta', groupId });
    presets.removeGroup(groupId);
    expect(presets.presets()[0].groupId).toBeNull();
    presets.removePreset(id);
    expect(presets.presets()).toHaveLength(0);
    expect(presets.favoriteIds().has(id)).toBe(false);
    expect(() => presets.savePreset('  ', [])).toThrow('nombre');
  });

  it('ubica un preset propio completo en el punto donde se suelta', () => {
    const presets = TestBed.inject(VisualizationService);
    const left = editor.create(target, 'circle', 0, 1, false);
    const right = editor.create(target, 'circle', 0, 1, false);
    left.options!['position'].x.value = 0.2;
    right.options!['position'].x.value = 0.4;
    const id = presets.savePreset('Dos jugadores', [left, right]);
    const docs = presets.buildPreset(id, target, 3000, 1, { x: 0.7, y: 0.6 });
    expect(docs[0].options!['position'].x.value).toBeCloseTo(0.6);
    expect(docs[1].options!['position'].x.value).toBeCloseTo(0.8);
    expect(docs[0].options!['position'].y.value).toBeCloseTo(0.6);
    expect(docs[1].options!['position'].y.value).toBeCloseTo(0.6);
    expect(docs.every((doc) => doc.startTime === 3000)).toBe(true);
  });
});

describe('catálogo de visualizaciones incluidas', () => {
  const Builtins = BuiltinPresetsData.map(toBuiltinVisualization);
  const byId = (id: string) => Builtins.find((p) => p.id === `builtin|${id}`)!;

  it('tiene las 70 de la referencia en sus 9 categorías, bien armadas', () => {
    expect(Builtins).toHaveLength(70);
    const entries = VisualizationCategories.reduce((sum, c) => sum + Builtins.filter((p) => p.categories.includes(c.id)).length, 0);
    expect(entries).toBe(75);
    expect(new Set(Builtins.map((p) => p.id)).size).toBe(70);
    for (const category of VisualizationCategories) expect(Builtins.some((p) => p.categories.includes(category.id))).toBe(true);
    expect(byId('ring-1').name).toBe('Anillo 01');
    expect(byId('dragger').name).toBe('Arrastre');
    const registry = createDefaultRenderingController();
    for (const preset of Builtins) {
      const keys = new Set(preset.items.map((i) => i.key));
      expect(keys.size, preset.id).toBe(preset.items.length);
      for (const item of preset.items) {
        if (item.parentKey) expect(keys.has(item.parentKey), `${preset.id}:${item.key}`).toBe(true);
        if (item.innerType !== VideoComponentType.Surface) expect(registry.hasType(item.innerType), `${preset.id}:${item.innerType}`).toBe(true);
        // Ninguna imagen de la referencia: todas propias de Tobby.
        expect(JSON.stringify(item.options), preset.id).not.toContain('assets/img');
      }
    }
  });

  it('en cada categoría van en el mismo orden que la referencia', () => {
    const order = (category: string) =>
      Builtins.filter((p) => p.categories.includes(category as never))
        .sort((a, b) => (a.categoryOrder[category as never] ?? 0) - (b.categoryOrder[category as never] ?? 0))
        .map((p) => p.id.replace('builtin|', ''));
    expect(order('player-vizs')).toEqual(['ring-1', 'spotlight-1', 'id-1', 'link', 'id-ring-1', 'link-ring-1', 'magnifier', 'trace', 'future-trail', 'distance', 'dragger', 'radar', 'segments', 'speed']);
    expect(order('drawing-vizs')).toEqual(['3d-shape', '2d-rectangle', 'circle', 'circle-radar', 'arrow-1', 'arrow-2', 'arrow-3', 'arrow-4', 'polygon', 'freehand']);
    expect(order('ring-vizs').slice(-4)).toEqual(['id-ring-1', 'id-ring-2', 'link-ring-1', 'link-ring-2']);
  });

  it('pide lo mismo que la referencia: 4 necesitan seguimiento y 9 sólo funcionan sobre la cancha', () => {
    const atd = Builtins.filter((p) => p.requiresTracking).map((p) => p.id.replace('builtin|', '')).sort();
    expect(atd).toEqual(['field-radar-2d-team-size', 'offside', 'team-size-area', 'team-size-lines']);
    const only3d = Builtins.filter((p) => !p.requiresTracking && p.requires3d).map((p) => p.id.replace('builtin|', '')).sort();
    expect(only3d).toEqual(['channels', 'field-radar-3d', 'field-radar-3d-fixed', 'future-trail', 'half-spaces', 'surface', 'thirds', 'trace', 'zone-14']);
  });

  it('sin cancha calibrada no inserta lo que necesita cancha o seguimiento', async () => {
    const presets = TestBed.inject(VisualizationService);
    await presets.builtinsReady;
    // Las 70 del catálogo y las 6 de trazo fino de la barra flotante.
    expect(presets.builtins()).toHaveLength(76);
    expect(presets.builtins().filter((p) => p.id.startsWith('builtin|simple-'))).toHaveLength(6);
    expect(() => presets.insertPreset('builtin|offside', target, 0, 1)).toThrow('seguimiento');
    expect(() => presets.insertPreset('builtin|zone-14', target, 0, 1)).toThrow('cancha calibrada');
    expect(presets.unavailableReason('builtin|ring-1', target)).toBeNull();
    expect(editor.items(target)).toHaveLength(0);
  });

  it('las de dibujo se dibujan con el ratón y su estilo, como la referencia', async () => {
    const presets = TestBed.inject(VisualizationService);
    await presets.builtinsReady;
    expect(['arrow-1', 'arrow-4', 'polygon', 'freehand'].map((id) => presets.drawingToolFor(`builtin|${id}`))).toEqual(['arrow', 'arrow', 'polygon', 'freehand']);
    // Como la referencia, el rectángulo, la forma 3D, el círculo y el arrastrador también se dibujan con el ratón.
    expect(['2d-rectangle', '3d-shape', 'circle', 'dragger'].map((id) => presets.drawingToolFor(`builtin|${id}`))).toEqual(['rectangle', 'rectangle', 'circle', 'dragger']);
    // La imagen nueva pide antes el archivo; las de tamaño propio se insertan.
    expect(presets.drawingToolFor('builtin|image-new')).toBeNull();
    expect(presets.drawingToolFor('builtin|circle-radar')).toBeNull();
    // Las que tienen más piezas (enlace con anillos) se insertan y su línea se dibuja arrastrando.
    expect(presets.drawingToolFor('builtin|link-ring-1')).toBeNull();
    expect(presets.drawingToolFor('builtin|ring-1')).toBeNull();
    const source = presets.drawingSource('builtin|arrow-1', target, 2000, 16 / 9)!;
    expect(source.innerType).toBe(VideoComponentType.Line);
    expect([source.startTime, source.endTime]).toEqual([2000, 3000]);
    expect(source.options!['color'].color).toBe('rgba(255, 230, 10, 0.95)');
  });

  it('la distancia se dibuja con el ratón y su texto se agrega colgado de la línea', async () => {
    const presets = TestBed.inject(VisualizationService);
    await presets.builtinsReady;
    expect(presets.drawingToolFor('builtin|distance')).toBe('arrow');
    const line = presets.drawingSource('builtin|distance', target, 2000, 16 / 9)!;
    expect(line.innerType).toBe(VideoComponentType.Line);
    expect(presets.takeDrawingCompanions('otro')).toEqual([]);
    const companions = presets.takeDrawingCompanions(line._id);
    expect(companions.map((doc) => doc.innerType)).toEqual([VideoComponentType.Text]);
    expect(companions[0].parentId).toBe(line._id);
    expect(companions[0].options!['text'].text).toBe('%distance.default-m%');
    // Sólo una vez: los guardados siguientes de la línea no repiten el texto.
    expect(presets.takeDrawingCompanions(line._id)).toEqual([]);
  });

  it('«Nueva Imagen...» pide elegir la imagen y adapta el tamaño a su proporción', async () => {
    const presets = TestBed.inject(VisualizationService);
    await presets.builtinsReady;
    expect(presets.needsImage('builtin|image-new')).toBe(true);
    expect(presets.needsImage('builtin|ring-1')).toBe(false);
    expect(() => presets.buildPreset('builtin|image-new', target, 0, 16 / 9)).toThrow('Elige una imagen');
    const docs = presets.buildPreset('builtin|image-new', target, 0, 16 / 9, null, { path: 'C:/fotos/escudo.png', width: 400, height: 200 });
    const shape = docs.find((d) => d.innerType === VideoComponentType.ShapePlanar)!;
    expect(shape.options!['image'].path).toBe('C:/fotos/escudo.png');
    expect(shape.options!['size'].y.value).toBeCloseTo(shape.options!['size'].x.value / 2);
  });

  it('cada una usable se inserta como la referencia: 1 s desde ahora, centrada y en 2D', async () => {
    const presets = TestBed.inject(VisualizationService);
    await presets.builtinsReady;
    const usable = presets.builtins().filter((p) => !presets.unavailableReason(p.id, target));
    expect(usable).toHaveLength(63);
    for (const preset of usable) {
      const image = presets.needsImage(preset.id) ? { path: 'C:/x.png', width: 2, height: 1 } : null;
      const docs = presets.buildPreset(preset.id, target, 3000, 16 / 9, null, image);
      expect(docs.length, preset.id).toBeGreaterThan(0);
      expect(new Set(docs.map((d) => d._id)).size, preset.id).toBe(docs.length);
      for (const doc of docs) {
        expect([doc.startTime, doc.endTime], `${preset.id}:${doc.name}`).toEqual([3000, 4000]);
        expect(doc.options!['is3d']?.checked, `${preset.id}:${doc.name}`).toBe(false);
        expect(doc.options!['trackIds']?.values ?? [], `${preset.id}:${doc.name}`).toEqual([]);
      }
      // Lo de arriba va al centro; un grupo estándar no tiene posición propia (como la referencia) y van sus hijos.
      const standard = new Set(docs.filter((d) => d.type === AnnotationType.Group).map((d) => d._id));
      for (const root of docs.filter((d) => (!d.parentId && !standard.has(d._id)) || (d.parentId && standard.has(d.parentId)))) {
        if (root.options!['detachTrackPosition']?.checked) continue;
        expect(root.options!['position'].x.value, preset.id).toBeCloseTo(8 / 9);
        expect(root.options!['position'].y.value, preset.id).toBeCloseTo(0.5);
      }
      for (const id of standard) expect(docs.find((d) => d._id === id)!.options!['position'].x.value, preset.id).toBe(0);
    }
    const ring = presets.insertPreset('builtin|ring-1', target, 1000, 16 / 9, { x: 0.3, y: 0.4 });
    const root = editor.items(target).find((d) => d._id === ring[0])!;
    expect([root.options!['position'].x.value, root.options!['position'].y.value]).toEqual([0.3, 0.4]);
    expect(editor.items(target).filter((d) => d.parentId === root._id).length).toBeGreaterThan(0);
  });
});

describe('opciones agregadas después (valor por defecto)', () => {
  it('muestra el valor por defecto y lo crea al editar un dibujo viejo', async () => {
    const { setDrawingOption } = await import('./drawing-option-fields');
    const options: Record<string, any> = { arrowMultiplier: { value: 2 } };
    const fields = drawingOptionFields(VideoComponentType.Line);
    const fade = fields.find((f) => f.key === 'tOpacity')!;
    const height = fields.find((f) => f.key === 'height')!;
    expect(drawingOptionValue(options, fade)).toBe(0);
    setDrawingOption(options, fade, 0.4);
    expect(options['tOpacity']).toEqual({ value: 0.4 });
    setDrawingOption(options, height, 0.3);
    expect(drawingOptionValue(options, height)).toBe(0.3);
    expect(() => setDrawingOption(options, fade, 2)).toThrow();
  });

  it('las líneas exponen fundido, ancho de punta, grosor, altura, curvatura y tipo de línea', () => {
    const keys = drawingOptionFields(VideoComponentType.Line).map((f) => f.key);
    for (const key of ['tOpacity', 'arrowMultiplier', 'thicknessMultiplier', 'height', 'heightCenter', 'curvature', 'arrowType', 'tMax'])
      expect(keys).toContain(key);
  });
});

describe('ajustes comunes y transiciones', () => {
  it('punto de anclaje y seleccionable se guardan como opciones comunes', async () => {
    const { commonOptionFields } = await import('./drawing-option-fields');
    const item = editor.create(target, 'circle', 0, 16 / 9);
    expect(commonOptionFields(item.options).map((f) => f.key)).not.toContain('rotation3d.x');
    editor.updateSpecificOption(target, item._id, 'anchorPointVisualization.x', 0.1);
    editor.updateSpecificOption(target, item._id, 'isSelectable', false);
    const saved = editor.items(target)[0].options!;
    expect(saved['anchorPointVisualization'].x.value).toBe(0.1);
    expect(saved['isSelectable'].checked).toBe(false);
    expect(() => editor.updateSpecificOption(target, item._id, 'rotation3d.x', 10)).toThrow();
  });

  it('en 3D la inclinación se muestra en grados y se guarda en radianes', async () => {
    const { commonOptionFields } = await import('./drawing-option-fields');
    const item = editor.create(target, 'ring', 0, 16 / 9);
    const options = structuredClone(item.options!);
    options['is3d'] = { checked: true };
    const tilt = commonOptionFields(options).find((f) => f.key === 'rotation3d.x')!;
    setDrawingOption(options, tilt, 90);
    expect(options['rotation3d'].x.value).toBeCloseTo(Math.PI / 2);
    expect(drawingOptionValue(options, tilt)).toBeCloseTo(90);
  });

  it('agrega, cambia y quita transiciones en un paso de deshacer cada una', async () => {
    const { transitionPresets, transitionState } = await import('./drawing-transitions');
    const item = editor.create(target, 'arrow', 0, 16 / 9);
    const draw = transitionPresets(VideoComponentType.Line, 'In').find((p) => p.id === 'dibujar')!;
    expect(transitionPresets(VideoComponentType.Circle, 'In').some((p) => p.id === 'dibujar')).toBe(false);
    editor.updateTransitions(target, item._id, 'In', { enabled: true, list: [draw.build(700)] });
    let state = transitionState(editor.items(target)[0].options!, 'In');
    expect(state.list.map((a) => a.id)).toEqual(['dibujar']);
    expect(() => editor.updateTransitions(target, item._id, 'In', { enabled: true, list: [{ ...state.list[0], duration: 10 }] })).toThrow();
    editor.updateTransitions(target, item._id, 'In', { enabled: false, list: [] });
    state = transitionState(editor.items(target)[0].options!, 'In');
    expect(state).toEqual({ enabled: false, list: [] });
    await TestBed.inject(UndoRedoService).undo();
    expect(transitionState(editor.items(target)[0].options!, 'In').list).toHaveLength(1);
  });
});

describe('ajustar y alinear tiempos', () => {
  const times = () => new Map(editor.items(target).map((i) => [i._id, [i.startTime, i.endTime, i.options!['startTime'], i.options!['endTime']]]));

  it('al alargar o mover un grupo, sus piezas lo acompañan en un solo paso de deshacer', async () => {
    const a = editor.create(target, 'circle', 1000, 16 / 9);
    const b = editor.create(target, 'text', 1000, 16 / 9);
    const group = editor.group(target, [a._id, b._id]);
    const [start, end] = times().get(group)!;
    // Antes sólo cambiaba el grupo: la etiqueta y el anillo desaparecían a mitad del dibujo.
    editor.updateIntervals(target, [{ id: group, startTime: start, endTime: end + 5000 }], true);
    for (const id of [group, a._id, b._id]) expect(times().get(id)).toEqual([start, end + 5000, start, end + 5000]);
    editor.updateIntervals(target, [{ id: group, startTime: start + 2000, endTime: end + 7000 }], true);
    for (const id of [group, a._id, b._id]) expect(times().get(id)).toEqual([start + 2000, end + 7000, start + 2000, end + 7000]);
    await TestBed.inject(UndoRedoService).undo();
    for (const id of [group, a._id, b._id]) expect(times().get(id)!.slice(0, 2)).toEqual([start, end + 5000]);
    // Una pieza suelta sigue pudiendo tener su propio tiempo sin tocar a las demás.
    editor.updateIntervals(target, [{ id: b._id, startTime: start + 500, endTime: start + 900 }], true);
    expect(times().get(a._id)!.slice(0, 2)).toEqual([start, end + 5000]);
    expect(times().get(group)!.slice(0, 2)).toEqual([start, end + 5000]);
  });

  it('una pieza con tiempos propios se mueve con el grupo y sólo sigue el borde que compartía', () => {
    const from = { startTime: 1000, endTime: 5000 };
    expect(followInterval({ startTime: 2000, endTime: 3000 }, from, { startTime: 1500, endTime: 5500 })).toEqual({ startTime: 2500, endTime: 3500 });
    expect(followInterval({ startTime: 2000, endTime: 3000 }, from, { startTime: 1000, endTime: 9000 })).toEqual({ startTime: 2000, endTime: 3000 });
    expect(followInterval({ startTime: 2000, endTime: 5000 }, from, { startTime: 1000, endTime: 9000 })).toEqual({ startTime: 2000, endTime: 9000 });
    // Recortar por delante del inicio de la pieza no la deja al revés.
    expect(followInterval({ startTime: 4000, endTime: 5000 }, from, { startTime: 1000, endTime: 3000 })).toEqual({ startTime: 2000, endTime: 3000 });
    expect(followInterval({ startTime: 1000, endTime: 2000 }, from, { startTime: 3000, endTime: 5000 })).toEqual({ startTime: 3000, endTime: 4000 });
  });

  it('lleva inicios o fines a un tiempo en un paso, y no cambia nada si alguno queda al revés', async () => {
    const a = editor.create(target, 'circle', 0, 16 / 9);
    const b = editor.create(target, 'ring', 2000, 16 / 9);
    editor.setEdges(target, [a._id, b._id], 1000, null);
    expect(editor.items(target).map(i => [i.startTime, i.endTime])).toEqual([[1000, 5000], [1000, 7000]]);
    expect(() => editor.setEdges(target, [a._id, b._id], null, 6000)).not.toThrow();
    expect(() => editor.setEdges(target, [a._id, b._id], 6500, null)).toThrow(/inicio después del fin/);
    expect(editor.items(target).map(i => i.startTime)).toEqual([1000, 1000]);
    await TestBed.inject(UndoRedoService).undo();
    expect(editor.items(target).map(i => i.endTime)).toEqual([5000, 7000]);
  });
});

describe('pausas', () => {
  it('agregar una pausa corre lo de después, alarga lo que la contiene y la secuencia; deshacer vuelve todo', async () => {
    db.updateMany(DatabaseType.Timeline, ['tl'], [{ ...db.getById(DatabaseType.Timeline, 'tl')!, start: 0, end: 60_000, length: 60_000 }]);
    target = { workspace: db.workspace, timeline: db.getById(DatabaseType.Timeline, 'tl')! };
    const before = editor.create(target, 'circle', 0, 16 / 9);      // 0–5 s
    const around = editor.create(target, 'ring', 8000, 16 / 9);     // 8–13 s
    const after = editor.create(target, 'halo', 20_000, 16 / 9);    // 20–25 s
    const id = editor.addPause(target, 10_000, 4000);
    expect(editor.items(target).some(i => i._id === id)).toBe(false);
    expect(editor.sequencePauses(target)).toEqual([{ start: 10_000, end: 14_000 }]);
    const times = () => Object.fromEntries(editor.items(target).map(i => [i._id, [i.startTime, i.endTime]]));
    expect(times()).toEqual({ [before._id]: [0, 5000], [around._id]: [8000, 17_000], [after._id]: [24_000, 29_000] });
    expect(db.getById(DatabaseType.Timeline, 'tl')!.end).toBe(64_000);
    expect(() => editor.addPause(target, 12_000)).toThrow(/Ya hay una pausa/);
    editor.removePause(target, id);
    expect(times()).toEqual({ [before._id]: [0, 5000], [around._id]: [8000, 13_000], [after._id]: [20_000, 25_000] });
    expect(db.getById(DatabaseType.Timeline, 'tl')!.end).toBe(60_000);
    const history = TestBed.inject(UndoRedoService);
    await history.undo(); // vuelve la pausa (dibujos y secuencia juntos)
    expect(editor.sequencePauses(target)).toHaveLength(1);
    expect(db.getById(DatabaseType.Timeline, 'tl')!.end).toBe(64_000);
    expect(times()[after._id]).toEqual([24_000, 29_000]);
    await history.undo(); // y deshacer de nuevo la saca
    expect(editor.sequencePauses(target)).toHaveLength(0);
    expect(db.getById(DatabaseType.Timeline, 'tl')!.end).toBe(60_000);
  });
});

describe('varios dibujos a la vez: un solo deshacer', () => {
  const byId = (id: string) => editor.items(target).find((d) => d._id === id)!;
  const history = () => TestBed.inject(UndoRedoService);
  const stack = () => [...editor.items(target)].sort((a, b) => a.order - b.order).map((d) => d.name);
  const make = (...names: string[]) => names.map((name, i) => {
    const item = editor.create(target, 'circle', i * 1000, 1);
    editor.rename(target, item._id, name);
    return item._id;
  });

  it('dos vecinos suben y bajan en bloque, sin intercambiarse ni pasar del borde', async () => {
    const [, b, c] = make('A', 'B', 'C', 'D');
    editor.moveOrder(target, [b, c], 'up');
    expect(stack()).toEqual(['A', 'D', 'B', 'C']);
    editor.moveOrder(target, [b, c], 'up');
    expect(stack()).toEqual(['A', 'D', 'B', 'C']);
    editor.moveOrder(target, [c, b], 'down');
    editor.moveOrder(target, [c, b], 'down');
    expect(stack()).toEqual(['B', 'C', 'A', 'D']);
    for (let i = 0; i < 3; i++) await history().undo();
    expect(stack()).toEqual(['A', 'B', 'C', 'D']);
    expect(editor.items(target).every((d) => d.options!['order'] === d.order)).toBe(true);
  });

  it('si dos compartían puesto, se separan sin alterar a los demás', () => {
    const [a, b, c] = make('A', 'B', 'C');
    editor.save(target, [a, b].map((id) => ({ ...structuredClone(byId(id)), order: 5 })).concat({ ...structuredClone(byId(c)), order: 6 }));
    editor.moveOrder(target, stack()[0] === 'A' ? a : b, 'up');
    expect(new Set(editor.items(target).map((d) => d.order)).size).toBe(3);
    expect(stack()[2]).toBe('C');
  });

  it('bloquear varios se deshace de una vez', async () => {
    const ids = make('A', 'B', 'C');
    editor.setLocked(target, ids, true);
    expect(ids.every((id) => byId(id).options!['isLocked'].checked)).toBe(true);
    await history().undo();
    expect(ids.some((id) => byId(id).options!['isLocked']?.checked)).toBe(false);
  });

  it('desagrupa todos los grupos elegidos, también uno dentro de otro, en un paso', async () => {
    const [a, b, c, d, e] = make('A', 'B', 'C', 'D', 'E');
    const inner = editor.group(target, [a, b]);
    const outer = editor.group(target, [inner, c]);
    const other = editor.group(target, [d, e]);
    expect(editor.ungroup(target, [outer, inner, other]).sort()).toEqual([a, b, c, d, e].sort());
    expect(editor.items(target).every((item) => !item.parentId && item.options!['parentDataId'] === null)).toBe(true);
    await history().undo();
    expect(byId(a).parentId).toBe(inner);
    expect(byId(inner).parentId).toBe(outer);
    expect(byId(d).parentId).toBe(other);
  });

  it('una tecla repetida se deshace entera; otro paso, aparte', async () => {
    const [a] = make('A');
    for (let i = 1; i <= 5; i++) editor.updateIntervals(target, [{ id: a, startTime: i * 40, endTime: 5000 + i * 40 }], true, 'teclas|1');
    editor.updateIntervals(target, [{ id: a, startTime: 400, endTime: 5400 }], true, 'teclas|2');
    await history().undo();
    expect(byId(a).startTime).toBe(200);
    await history().undo();
    expect(byId(a).startTime).toBe(0);
    await history().redo();
    expect(byId(a).startTime).toBe(200);
  });

  describe('la selección sigue al deshacer', () => {
    const open = () => {
      const session = TestBed.inject(DrawingSessionService);
      session.target.set(target);
      return session;
    };
    const settle = async (action: Promise<void>) => { await action; TestBed.tick(); };

    it('lo borrado vuelve elegido, y deshacer un duplicado no deja elegido algo que no existe', async () => {
      const [a, b] = make('A', 'B');
      const session = open();
      session.select([a, b]);
      session.remove();
      await settle(history().undo());
      expect([...session.selection()].sort()).toEqual([a, b].sort());
      session.duplicate();
      await settle(history().undo());
      expect(session.selection().every((id) => !!byId(id))).toBe(true);
    });

    it('al deshacer un grupo quedan elegidos sus dibujos; al rehacerlo, el grupo', async () => {
      const [a, b] = make('A', 'B');
      const session = open();
      session.select([a, b]);
      session.group();
      const [group] = session.selection();
      await settle(history().undo());
      expect([...session.selection()].sort()).toEqual([a, b].sort());
      await settle(history().redo());
      expect(session.selection()).toEqual([group]);
    });

    it('deshacer un movimiento no cambia lo elegido', async () => {
      const [a, b] = make('A', 'B');
      const session = open();
      editor.updateIntervals(target, [{ id: a, startTime: 500, endTime: 5500 }], true);
      session.select([b]);
      await settle(history().undo());
      expect(session.selection()).toEqual([b]);
    });
  });
});
