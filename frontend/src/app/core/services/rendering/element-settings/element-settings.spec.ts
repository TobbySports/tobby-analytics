import { TestBed } from '@angular/core/testing';
import { invoke } from '@tauri-apps/api/core';
import { BehaviorSubject, of } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ElementSettingsComponent } from '../../../../features/playback/element-settings/element-settings.component';
import { cssToColorValue, colorValueToCss } from '../../../../features/playback/element-settings/settings-control.component';
import { DatabaseType } from '../../../models/database/database-type.model';
import { AnimationType } from '../../../models/rendering/animations/animation-type.model';
import { AnnotationType } from '../../../models/rendering/annotation-type.model';
import { VideoComponentType } from '../../../models/rendering/video-component-type.model';
import { DatabaseService } from '../../database/database-service/database.service';
import { WorkspaceDatabases } from '../../database/workspace-databases';
import { LocalStorageService } from '../../local-storage/local-storage.service';
import { VisualizationsLocalStorage, VisualizationsSettings } from '../../local-storage/settings-local-storages';
import type { WorkspaceTimeline } from '../../organizer/organizer-bridges';
import { UndoRedoService } from '../../undo-redo.service';
import { VisualizationService } from '../../visualization.service';
import { FlexibleLayoutService } from '../../flexible-layout.service';
import { AnnotationEditorService } from '../annotation-editor.service';
import { loopDirection } from '../base-object.renderer';
import { DrawingSessionService } from '../drawing-session.service';
import { buildSettingsTabs, readControl, writeControl, type BuiltGroup, type BuiltTab } from './element-settings';
import { SettingsPanels } from './settings-panel';
import { fromDisplay, getAt, setAt, toDisplay, unitFactor } from './element-settings.model';
import { fillMenu, hasRule, menuClick, type SettingsContext } from './element-settings.rules';
import { EntranceControls, RepeatControls, TransitionControls, Transitions } from './transition-catalog';
import { textVariableGroups, updateTextVariable } from './text-variable-settings';
import { newTransition, readTransitionRaw, transitionChoices, transitionControls, writeTransitionRaw } from './transition-settings';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn(), convertFileSrc: (p: string) => p }));

let db: WorkspaceDatabases;
let editor: AnnotationEditorService;
let target: WorkspaceTimeline;
const env = { hasCalibration: false, hasTracking: false, hasBall: false, aspect: 16 / 9 };

beforeEach(() => {
  const saved = new Map<string, unknown>();
  vi.mocked(invoke).mockReset().mockImplementation(async (command, args: any) => {
    if (command === 'workspace_db_get_all') return args.dbType === DatabaseType.Annotation ? [...saved.values()] : [];
    if (command === 'workspace_db_apply') for (const change of args.changes) change.document ? saved.set(change.id, structuredClone(change.document)) : saved.delete(change.id);
    return undefined;
  });
  db = new WorkspaceDatabases('ws', 'Test', '/test/project.tobbyworkspace');
  db.updateMany(DatabaseType.Timeline, ['tl'], [{}]);
  target = { workspace: db.workspace, timeline: db.getById(DatabaseType.Timeline, 'tl')! };
  const visualizations$ = new BehaviorSubject<VisualizationsSettings>(VisualizationsLocalStorage.GetDefaultData());
  const fakeStorage = {
    ready$: of(true),
    visualizations: { data$: visualizations$, update: (data: Partial<VisualizationsSettings>) => (visualizations$.next({ ...visualizations$.value, ...data }), true) },
    flexibleLayout: { data$: of(null), update: () => true },
  };
  TestBed.configureTestingModule({ providers: [{ provide: DatabaseService, useValue: { get: () => db } }, { provide: LocalStorageService, useValue: fakeStorage }] });
  editor = TestBed.inject(AnnotationEditorService);
});
afterEach(async () => { await db.flush(); });

const tabTypes = (tabs: BuiltTab[]) => tabs.map((t) => t.type);
const group = (tabs: BuiltTab[], type: string, id: string): BuiltGroup => tabs.find((t) => t.type === type)!.groups.find((g) => g.def.id === id)!;
const control = (g: BuiltGroup, id: string) => g.controls.find((c) => c.def.id === id)!;

describe('definiciones del panel', () => {
  it('cada tipo tiene sus pestañas y todas sus reglas están implementadas', () => {
    expect(Object.keys(SettingsPanels).sort()).toEqual(['Circle', 'Dragger', 'FieldRadar', 'Freehand', 'FutureTrail', 'Group', 'Halo', 'Line', 'Magnifier', 'Offside', 'Polygon', 'Radar', 'Ring', 'Shape3d', 'ShapePlanar', 'Slide', 'Sprite', 'StandardGroup', 'Surface', 'TacticalBoard', 'TeamSize', 'Text', 'Trace']);
    const rules = new Set<string>();
    JSON.stringify([SettingsPanels, EntranceControls, RepeatControls, TransitionControls], (_k, v) => (v && typeof v === 'object' && typeof v.rule === 'string' && rules.add(v.rule), v));
    expect(rules.size).toBeGreaterThan(40);
    for (const rule of rules) expect(hasRule(rule), rule).toBe(true);
    for (const [type, tabs] of Object.entries(SettingsPanels)) {
      const kinds = tabs.map((t) => t.type);
      if (type === 'StandardGroup') expect(kinds).toEqual(['Edit', 'Components', 'Tracking']);
      // Fondos de secuencia: sin pestaña Editar (como la referencia).
      else if (type === 'Slide') expect(kinds).toEqual(['Components']);
      else if (type === 'TacticalBoard') expect(kinds).toEqual(['Components', 'Effects']);
      else expect(kinds.slice(0, 2), type).toEqual(['Edit', 'Components']);
    }
    // Sin imágenes incrustadas en las definiciones.
    expect(JSON.stringify(SettingsPanels)).not.toMatch(/assets\/|\.svg"/);
  });

  it('posición y tamaño: en el plano y en 3D', () => {
    const transform = SettingsPanels['ShapePlanar'][0].groups.find((g) => g.id === 'transform')!;
    expect(transform.label).toBe('Posición y tamaño');
    expect(transform.components.map((c) => c.label)).toEqual(['Posición', 'Giro', 'Tamaño', 'Ancho', 'Alto', 'Altura sobre el césped (3D)', 'Inclinación (3D)', 'Profundidad (3D)']);
    expect(transform.components.map((c) => c.values.unit ?? c.values.x.unit)).toEqual(['NoUnit', 'Degree', 'Percentage', 'Percentage', 'Percentage', 'NoUnit', 'Degree', 'Percentage']);
  });

  it('convierte unidades como la referencia (pt, %, °, s) y lee/escribe por ruta', () => {
    expect(unitFactor('Percentage')).toBe(0.01);
    expect(unitFactor('Degree')).toBeCloseTo(Math.PI / 180);
    expect(unitFactor('Seconds')).toBe(1000);
    expect(toDisplay(Math.PI / 4, { unit: 'Degree', decimals: 0 })).toBe(45);
    expect(toDisplay(1.25, { unit: 'Percentage', decimals: 0 })).toBe(125);
    expect(fromDisplay(150, { unit: 'Percentage' })).toBeCloseTo(1.5);
    const o: Record<string, any> = {};
    setAt(o, 'targetParams[0].data.z.value', 3);
    expect(o['targetParams'][0].data.z.value).toBe(3);
    expect(getAt(o, 'targetParams[0].data.z.value')).toBe(3);
    // Se escribe con la misma forma que lo guardado.
    expect(writeControl({ type: 'Slider' }, { value: 1 }, 2)).toEqual({ value: 2 });
    expect(writeControl({ type: 'Slider' }, 500, 900)).toBe(900);
    expect(readControl({ type: 'Color', values: {} }, { color: '#ff0000' })).toBe('#ff0000');
    expect(cssToColorValue('rgba(255, 0, 0, 0.5)')).toEqual({ color: '#ff0000', opacity: 50 });
    expect(colorValueToCss({ color: '#00ff00', opacity: 100 })).toBe('#00ff00');
  });
});

describe('panel de un dibujo', () => {
  it('pestañas ★, Todo, Editar, Componentes, Tracking y Efectos; la rotación lee 2D o 3D según el dibujo', () => {
    const shape = editor.create(target, 'rectangle', 0, 1);
    const tabs = buildSettingsTabs(shape, editor.items(target), env);
    expect(tabTypes(tabs)).toEqual(['Favorites', 'All', 'Edit', 'Components', 'Tracking', 'Effects']);
    expect(tabs.map((t) => t.label)).toEqual(['Favoritos', 'Todo', 'Editar', 'Componentes', 'Tracking', 'Efectos']);
    const transform = group(tabs, 'Edit', 'transform');
    expect(control(transform, 'rotation.z').path).toBe('rotation2d.z');
    expect(control(transform, 'rotation').path).toBe('rotation2d');
    // Todo junta las secciones de las demás pestañas.
    expect(tabs[1].groups.length).toBe(tabs.slice(2).reduce((n, t) => n + t.groups.length, 0));
  });

  it('con el tracking fijo en «activado» (Rastro) sólo se bloquea la casilla y se puede elegir el jugador', () => {
    const line = editor.create(target, 'arrow', 0, 1);
    const trace = { ...line, innerType: VideoComponentType.Trace, options: { ...line.options, isTracking: { checked: true }, isTrackingLocked: { checked: true } } };
    const withTracking = { ...env, hasTracking: true };
    let tracking = group(buildSettingsTabs(trace, [trace], withTracking), 'Tracking', 'isTracking');
    expect(tracking.disabled).toBe(true);
    expect(tracking.controls.filter((c) => !c.hidden).every((c) => !c.disabled)).toBe(true);
    expect(tracking.controls.some((c) => !c.hidden)).toBe(true);
    // Sin datos de tracking, la lista sigue bloqueada.
    tracking = group(buildSettingsTabs(trace, [trace], env), 'Tracking', 'isTracking');
    expect(tracking.controls.every((c) => c.disabled)).toBe(true);
  });

  it('reglas: deshabilitar y ocultar como la referencia', () => {
    const line = editor.create(target, 'arrow', 0, 1);
    let tabs = buildSettingsTabs(line, editor.items(target), env);
    const lineGroup = tabs.find((t) => t.type === 'Components')!.groups[0];
    // Línea continua: el tamaño del guion está deshabilitado; sin 3D ni altura, la curvatura también.
    expect(control(lineGroup, 'dashSize').disabled).toBe(line.options!['arrowType'].selected !== 'dashed');
    expect(control(lineGroup, 'curvature').disabled).toBe(true);
    // Sin cancha calibrada no se puede activar la perspectiva 3D; sin datos, tampoco el tracking.
    expect(group(tabs, 'Tracking', 'is3d').disabled).toBe(true);
    expect(group(tabs, 'Tracking', 'isTracking').disabled).toBe(true);
    // Con la sección apagada, sus controles quedan deshabilitados.
    editor.updateOptions(target, line._id, [{ path: 'isVisible', value: { checked: false } }]);
    tabs = buildSettingsTabs(editor.items(target)[0], editor.items(target), env);
    expect(tabs.find((t) => t.type === 'Components')!.groups[0].controls.every((c) => c.disabled)).toBe(true);
    // El fundido de la forma sólo se ve con degradado.
    const shape = editor.create(target, 'rectangle', 0, 1);
    const shapeTabs = buildSettingsTabs(shape, editor.items(target), env);
    expect(control(shapeTabs.find((t) => t.type === 'Components')!.groups[0], 'fade').hidden).toBe(!shape.options!['isGradient']?.checked);
    // El encabezado «Grupo Parental» sólo aparece con componentes; sin ellos, verde.
    expect(group(shapeTabs, 'Edit', 'group-type').hidden).toBe(true);
    expect(shapeTabs.find((t) => t.type === 'Components')!.groups[0].backgroundColor).toBe('#00AA6C');
  });

  it('con componentes, la pestaña Componentes muestra las secciones de cada uno con su dibujo', () => {
    const ring = editor.create(target, 'ring', 0, 1);
    const text = editor.create(target, 'text', 0, 1);
    const groupId = editor.group(target, [ring._id, text._id]);
    const items = editor.items(target);
    const tabs = buildSettingsTabs(items.find((v) => v._id === groupId)!, items, env);
    const components = tabs.find((t) => t.type === 'Components')!.groups;
    expect(components.map((g) => g.label)).toEqual(['Grupo', 'Anillo', 'Texto', 'Variables']);
    expect(components.map((g) => g.dataId)).toEqual([groupId, ring._id, text._id, text._id]);
    // El grupo tiene componentes: encabezado violeta y «Grupo Enlazado».
    expect(components[0].backgroundColor).toBe('#773B94');
    expect(group(tabs, 'Edit', 'group-type').label).toBe('Grupo Enlazado');
    // La sección de variables sólo aparece si el texto tiene alguna.
    expect(components[3].hidden).toBe(true);
    // Como la referencia, el grupo gira por su rotación 2D y su menú sólo ofrece pasar a estándar.
    const groupType = group(tabs, 'Edit', 'group-type');
    expect(control(group(tabs, 'Edit', 'transform'), 'rotation.z').path).toBe('rotation2d.z');
    const ctx = { ...env, item: items.find((v) => v._id === groupId)!, items };
    const menu = fillMenu(groupType.def.fillMenu?.rule, structuredClone(groupType.def.menu!), ctx, { disabled: false });
    expect(menu.filter((m) => !m.hide).map((m) => m.id)).toEqual(['group-as-standard']);
  });

  it('★ muestra lo marcado como favorito (también por su ruta real, como guarda la referencia)', () => {
    const shape = editor.create(target, 'rectangle', 0, 1);
    editor.setFavorites(target, shape._id, ['color', 'rotation2d.z']);
    const tabs = buildSettingsTabs(editor.items(target)[0], editor.items(target), env);
    expect(tabs[0].groups.flatMap((g) => g.controls.map((c) => c.def.id))).toEqual(['rotation.z', 'color']);
  });
});

describe('cambios desde el panel', () => {
  it('escala «Todo» cambia X e Y; chroma key pasa a los componentes; un solo deshacer', async () => {
    const ring = editor.create(target, 'ring', 0, 1);
    const circle = editor.create(target, 'circle', 0, 1);
    const groupId = editor.group(target, [ring._id, circle._id]);
    editor.updateOptions(target, groupId, [{ path: 'scaleAll', value: { value: 1.5 } }]);
    const scale = editor.items(target).find((v) => v._id === groupId)!.options!['scale'];
    expect([scale.x.value, scale.y.value]).toEqual([1.5, 1.5]);
    editor.updateOptions(target, groupId, [{ path: 'isChromaKey', value: { checked: true } }]);
    expect(editor.items(target).every((v) => v.options!['isChromaKey'].checked)).toBe(true);
    await TestBed.inject(UndoRedoService).undo();
    expect(editor.items(target).some((v) => v.options!['isChromaKey'].checked)).toBe(false);
  });

  it('convierte un grupo enlazado en estándar (cada uno con su posición) y al revés', () => {
    const a = editor.create(target, 'circle', 0, 1);
    const b = editor.create(target, 'ring', 0, 1);
    const linked = editor.group(target, [a._id, b._id]);
    editor.updateOptions(target, linked, [{ path: 'position', value: { x: { value: 0.2 }, y: { value: 0.1 }, z: { value: 0 } } }]);
    const absolute = (id: string) => editor.items(target).find((v) => v._id === id)!.options!['position'].x.value;
    const before = absolute(a._id);
    const standard = editor.convertGroup(target, linked, AnnotationType.Group);
    const group = editor.items(target).find((v) => v._id === standard)!;
    expect(group.type).toBe(AnnotationType.Group);
    expect(editor.items(target).some((v) => v._id === linked)).toBe(false);
    expect(absolute(a._id)).toBeCloseTo(before + 0.2);
    const back = editor.convertGroup(target, standard, AnnotationType.Video);
    expect(editor.items(target).find((v) => v._id === back)!.type).toBe(AnnotationType.Video);
    // Al volver a enlazar, el grupo toma la posición del primero y los hijos quedan relativos.
    const root = editor.items(target).find((v) => v._id === back)!.options!['position'].x.value;
    expect(absolute(a._id) + root).toBeCloseTo(before + 0.2);
    expect(buildSettingsTabs(group, [group], env).map((t) => t.type)).toEqual(['Favorites', 'All', 'Edit', 'Components', 'Tracking']);
  });

  it('transiciones: las de cada tipo, editor con su base y lo propio, escala «Todo» y destello', () => {
    const ring = editor.create(target, 'ring', 0, 1);
    expect(transitionChoices(ring, 'Loop').map((v) => v.id)).toContain('ring-width');
    expect(transitionChoices(editor.create(target, 'arrow', 0, 1), 'In').map((v) => v.id)).toContain('line-curve');
    expect(transitionChoices(editor.create(target, 'polygon', 0, 1), 'In').map((v) => v.id)).toEqual(['fade', 'scale', 'position', 'rotation', 'sprite']);
    expect(transitionChoices({ innerType: VideoComponentType.Video, options: {} }, 'Loop')).toEqual([]);
    const scale = newTransition(Transitions.In['common'].find((v) => v.id === 'scale')!);
    expect(transitionControls(scale).map((c) => c.label)).toEqual(['Duración', 'Tamaño', 'Ancho', 'Alto', 'Profundidad (3D)']);
    const all = writeTransitionRaw(scale, 'targetParams[0].data.all.value', 0.5);
    expect([readTransitionRaw(all, 'targetParams[0].data.x.value'), readTransitionRaw(all, 'targetParams[0].data.y.value')]).toEqual([0.5, 0.5]);
    const loop = newTransition(Transitions.Loop['common'][0]);
    expect(loop.type).toBe(AnimationType.Loop);
    expect(transitionControls(loop).map((c) => c.label)).toEqual(['Cada', 'Cuánto se mueve', 'Empezar más adelante']);
    const sprite = newTransition(Transitions.In['common'].find((v) => v.id === 'sprite')!);
    expect(sprite.duration).toBe(1000);
    expect(transitionControls(sprite).map((c) => c.label)).toEqual(['Duración', 'Imagen', 'Color', 'Tamaño', 'Orientación']);
    expect(transitionControls(sprite)[1].values.options).toHaveLength(11);
    // Un giro en bucle con vueltas no enteras va y vuelve, como la referencia.
    const spin = Transitions.Loop['common'].find((v) => v.id === 'rotation-z')! as never;
    expect(loopDirection(spin, AnimationType.Loop)).toBe('normal');
    const half = structuredClone(spin) as any;
    half.targetParams[0].data.z.value = 0.5;
    expect(loopDirection(half, AnimationType.Loop)).toBe('alternate');
  });

  it('variables de texto: una sección por variable y el texto se reescribe al cambiarla', () => {
    const text = 'Vel %speed.default-kmh.1% y %speed.default-kmh.1% en %timer%';
    const groups = textVariableGroups(text);
    expect(groups.map((g) => g.label)).toEqual(['Velocidad 1', 'Velocidad 2', 'Cronómetro 1']);
    expect(groups[1].occurrence).toBe(1);
    const units = { speedUnit: 'km/h' as never, distanceUnit: 'meters' as never };
    // Cambiar la unidad de la segunda sólo cambia esa.
    const next = updateTextVariable(text, groups[1], { ...groups[1].values, 'speed-unit-1': 'mph' }, units);
    expect(next).toBe('Vel %speed.default-kmh.1% y %speed.mph.1% en %timer%');
    const timer = updateTextVariable(text, groups[2], { 'countdown-0': true, 'timer-decimals-0': 'tenths', 'start-time-0': { x: 2, y: 30 } }, units);
    expect(timer).toContain('%countdown.1+2:30%');
  });

  it('las visualizaciones insertadas traen sus favoritos y sus valores originales', async () => {
    const presets = TestBed.inject(VisualizationService);
    await presets.builtinsReady;
    const [root] = presets.insertPreset('builtin|ring-1', target, 0, 1);
    const items = editor.items(target);
    const ring = items.find((v) => v.innerType === VideoComponentType.Ring)!;
    expect(ring.favoriteOptionIds.length).toBeGreaterThan(0);
    expect(ring.presetAnnotationId).toBeTruthy();
    expect(ring.originalOptions).toEqual(ring.options);
    const tabs = buildSettingsTabs(items.find((v) => v._id === root)!, items, env);
    expect(tabs[0].groups.length).toBeGreaterThan(0);
  });
});

describe('favoritos por visualización y copias (como la referencia)', () => {
  it('★ en una pieza de una visualización vale para todas sus copias y las nuevas; un dibujo suelto guarda los suyos', async () => {
    const presets = TestBed.inject(VisualizationService);
    await presets.builtinsReady;
    presets.insertPreset('builtin|ring-1', target, 0, 1);
    presets.insertPreset('builtin|ring-1', target, 2000, 1);
    const key = editor.items(target).find((v) => v.innerType === VideoComponentType.Ring)!.presetAnnotationId;
    // La misma pieza («Anillo Exterior») en cada copia de la visualización.
    const rings = () => editor.items(target).filter((v) => v.presetAnnotationId === key).sort((a, b) => a.startTime - b.startTime);
    const [first, second] = rings();
    expect(second.startTime).toBe(2000);
    expect(presets.rootPresetId(editor.items(target), first._id)).toBe('builtin|ring-1');
    presets.updatePresetFavorites('builtin|ring-1', first.presetAnnotationId!, ['radius']);
    expect(presets.favoritesOf(editor.items(target), second)).toEqual(['radius']);
    presets.insertPreset('builtin|ring-1', target, 4000, 1);
    expect(presets.favoritesOf(editor.items(target), rings()[2])).toEqual(['radius']);
    // Si se le saca una pieza ya no es la visualización: vuelve a sus propios favoritos.
    editor.remove(target, [second._id]);
    expect(presets.rootPresetId(editor.items(target), rings().find((v) => v.startTime === 2000)?._id ?? '')).toBeNull();
    const loose = editor.create(target, 'ring', 0, 1);
    editor.setFavorites(target, loose._id, ['gap']);
    expect(presets.favoritesOf(editor.items(target), editor.items(target).find((v) => v._id === loose._id)!)).toEqual(['gap']);
  });

  it('copiar una pieza de un grupo la deja en el mismo grupo, corrida en su espacio', () => {
    const ring = editor.create(target, 'ring', 0, 1);
    const circle = editor.create(target, 'circle', 0, 1);
    const groupId = editor.group(target, [ring._id, circle._id]);
    const before = editor.items(target).find((v) => v._id === ring._id)!.options!['position'].x.value;
    const [copy] = editor.duplicateAt(target, [ring._id], 0.1, 0);
    const doc = editor.items(target).find((v) => v._id === copy)!;
    expect(doc.parentId).toBe(groupId);
    expect(doc.options!['position'].x.value).toBeCloseTo(before + 0.1);
    expect(editor.items(target).find((v) => v._id === ring._id)!.options!['position'].x.value).toBe(before);
  });
});

describe('componente del panel', () => {
  async function open(id: string) {
    const session = TestBed.inject(DrawingSessionService);
    session.target.set(target);
    session.selection.set([id]);
    TestBed.inject(FlexibleLayoutService).studio.level.set('advanced');
    const fixture = TestBed.createComponent(ElementSettingsComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    const root: HTMLElement = fixture.nativeElement;
    const tab = (label: string) => {
      [...root.querySelectorAll<HTMLButtonElement>('.tabs button')].find((b) => b.textContent?.trim() === label)!.click();
      fixture.detectChanges();
    };
    const row = (label: string) => [...root.querySelectorAll('app-settings-control')].find((e) => e.querySelector('.label')?.textContent?.trim() === label)!;
    return { session, fixture, root, tab, row };
  }

  it('abre la apariencia sin favoritos, busca en todas las secciones y limpia al cambiar de dibujo', async () => {
    const ring = editor.create(target, 'ring', 0, 1);
    const other = editor.create(target, 'magnifier', 0, 1);
    const { fixture, session, root, tab, row } = await open(ring._id);
    expect(root.querySelector('.tabs .active')?.textContent?.trim()).toBe('Todo');
    expect(row('Radio')).toBeTruthy();
    tab('Efectos');
    const search = root.querySelector<HTMLInputElement>('.lookup input')!;
    search.value = 'giro';
    search.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    expect(row('Giro')).toBeTruthy();
    expect(row('Radio')).toBeUndefined();
    session.select([other._id]);
    fixture.detectChanges();
    expect(search.value).toBe('');
    expect(row('Zoom')).toBeTruthy();
    fixture.destroy();
  });

  it('aplica el color hexadecimal sin borrar la opacidad y permite deshacer visibilidad y bloqueo', async () => {
    const ring = editor.create(target, 'ring', 0, 1);
    const { fixture, root, row } = await open(ring._id);
    const color = row('Color');
    const opacity = color.querySelector<HTMLInputElement>('input[type=number]')!;
    opacity.value = '65';
    opacity.dispatchEvent(new Event('input'));
    opacity.dispatchEvent(new Event('change'));
    fixture.detectChanges();
    const hex = color.querySelector<HTMLInputElement>('.hex')!;
    hex.value = 'ffda45';
    hex.dispatchEvent(new Event('change'));
    fixture.detectChanges();
    const read = () => editor.items(target)[0].options!;
    expect(read()['color'].color).toBe('rgba(255, 218, 69, 0.65)');
    hex.value = 'inválido';
    hex.dispatchEvent(new Event('change'));
    expect(hex.value).toBe('#ffda45');
    root.querySelector<HTMLButtonElement>('.lookup [aria-label=Visible]')!.click();
    fixture.detectChanges();
    expect(read()['isVisible'].checked).toBe(false);
    root.querySelector<HTMLButtonElement>('.lookup [aria-label^=Bloquear]')!.click();
    fixture.detectChanges();
    expect(read()['isLocked'].checked).toBe(true);
    const history = TestBed.inject(UndoRedoService);
    await history.undo();
    expect(read()['isLocked']?.checked).toBeFalsy();
    await history.undo();
    expect(read()['isVisible'].checked).toBe(true);
    fixture.destroy();
  });

  it('Enlace + Anillo abre sus piezas por separado y cambiar el radio no altera el enlace', async () => {
    const presets = TestBed.inject(VisualizationService);
    await presets.builtinsReady;
    const [id] = presets.insertPreset('builtin|link-ring-1', target, 0, 16 / 9);
    const { fixture, root, row } = await open(id);
    const items = () => editor.items(target);
    const link = items().find(v => v.innerType === VideoComponentType.Line)!;
    const before = structuredClone(link.options);
    const titles = [...root.querySelectorAll('.group header .title')].map(el => el.textContent);
    expect(titles.some(t => t?.includes('Anillo Exterior'))).toBe(true);
    expect(titles.some(t => t?.includes('Enlace'))).toBe(true);
    const radius = row('Radio').querySelector<HTMLInputElement>('input[type=number]')!;
    radius.value = '0.08';
    radius.dispatchEvent(new Event('input'));
    radius.dispatchEvent(new Event('change'));
    fixture.detectChanges();
    expect(items().some(v => v.innerType === VideoComponentType.Ring && v.options?.['radius']?.value === 0.08)).toBe(true);
    expect(items().find(v => v._id === link._id)?.options).toEqual(before);
    fixture.destroy();
  });

  it('en Rápidas, el color y el radio son los del mismo dibujo que edita Avanzadas y cada cambio se deshace', async () => {
    const ring = editor.create(target, 'ring', 0, 1);
    const { fixture, root } = await open(ring._id);
    const studio = TestBed.inject(FlexibleLayoutService).studio;
    studio.level.set('quick');
    fixture.detectChanges();
    const read = () => editor.items(target)[0].options!;
    const before = structuredClone(read());
    expect([...root.querySelectorAll('tb-quick-settings section')].map((e) => e.getAttribute('aria-label')).slice(0, 1)).toEqual(['Apariencia']);
    const hex = root.querySelector<HTMLInputElement>('tb-quick-settings .hex')!;
    hex.value = '63edb0';
    hex.dispatchEvent(new Event('change'));
    fixture.detectChanges();
    expect(read()['color'].color.toLowerCase()).toBe('#63edb0');
    studio.level.set('advanced');
    fixture.detectChanges();
    expect(root.querySelector<HTMLInputElement>('app-settings-control .hex')!.value.toLowerCase()).toBe('#63edb0');
    await TestBed.inject(UndoRedoService).undo();
    expect(read()).toEqual(before);
    fixture.destroy();
  });

  it('pone el título del panel con el nombre del elemento (sin volver a dispararse)', async () => {
    const item = editor.create(target, 'ring', 0, 1);
    const session = TestBed.inject(DrawingSessionService);
    session.target.set(target);
    const fixture = TestBed.createComponent(ElementSettingsComponent);
    fixture.componentRef.setInput('layoutPanelId', 'inspector');
    fixture.detectChanges();
    await fixture.whenStable();
    const layout = TestBed.inject(FlexibleLayoutService);
    expect(layout.title('inspector')).toBe('Configuración de Elementos');
    session.selection.set([item._id]);
    fixture.detectChanges();
    await fixture.whenStable();
    expect(layout.title('inspector')).toBe(`Configuración de Elemento: ${item.name}`);
    fixture.destroy();
    expect(layout.title('inspector')).toBe('inspector');
  });

  it('muestra las pestañas, previsualiza un cambio, lo cancela y lo guarda una vez', async () => {
    const item = editor.create(target, 'magnifier', 0, 1);
    const { session, fixture, root, tab, row } = await open(item._id);
    expect([...root.querySelectorAll('.tabs button')].map((b) => b.textContent?.trim())).toEqual(['★', 'Todo', 'Editar', 'Componentes', 'Tracking', 'Efectos']);
    tab('Componentes');
    const zoom = row('Zoom').querySelector<HTMLInputElement>('input[type=number]')!;
    zoom.value = '1.2'; zoom.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    expect(session.items().find((d) => d._id === item._id)!.options!['zoom'].value).toBe(1.2);
    expect(editor.items(target)[0].options!['zoom'].value).toBe(0.75);
    zoom.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    fixture.detectChanges();
    expect(session.items().find((d) => d._id === item._id)!.options!['zoom'].value).toBe(0.75);
    zoom.value = '1.1'; zoom.dispatchEvent(new Event('input'));
    zoom.dispatchEvent(new Event('change'));
    fixture.detectChanges();
    expect(editor.items(target)[0].options!['zoom'].value).toBe(1.1);
    await TestBed.inject(UndoRedoService).undo();
    expect(editor.items(target)[0].options!['zoom'].value).toBe(0.75);
    fixture.destroy();
  });

  it('las unidades se ven como en la referencia: rotación en grados y escala en %', async () => {
    const item = editor.create(target, 'rectangle', 0, 1);
    const { fixture, tab, row } = await open(item._id);
    tab('Editar');
    const rotation = row('Giro').querySelector<HTMLInputElement>('input[type=number]')!;
    rotation.value = '45'; rotation.dispatchEvent(new Event('input'));
    rotation.dispatchEvent(new Event('change'));
    expect(editor.items(target)[0].options!['rotation2d'].z.value).toBeCloseTo(Math.PI / 4);
    const scale = row('Tamaño').querySelector<HTMLInputElement>('input[type=number]')!;
    scale.value = '150'; scale.dispatchEvent(new Event('input'));
    scale.dispatchEvent(new Event('change'));
    expect(editor.items(target)[0].options!['scale'].x.value).toBeCloseTo(1.5);
    expect(row('Ancho').querySelector('.unit')?.textContent).toBe('%');
    fixture.destroy();
  });

  it('la estrella guarda el favorito y aparece en ★; el check de la sección se guarda', async () => {
    const item = editor.create(target, 'ring', 0, 1);
    const { fixture, root, tab, row } = await open(item._id);
    tab('Componentes');
    row('Radio').querySelector<HTMLButtonElement>('.star')!.click();
    fixture.detectChanges();
    expect(editor.items(target)[0].favoriteOptionIds).toContain('radius');
    tab('★');
    expect([...root.querySelectorAll('app-settings-control .label')].map((e) => e.textContent?.trim())).toEqual(['Radio']);
    tab('Componentes');
    root.querySelector<HTMLInputElement>('.group header input[type=checkbox]')!.click();
    fixture.detectChanges();
    expect(editor.items(target)[0].options!['isVisible'].checked).toBe(false);
    fixture.destroy();
  });

  it('agrega una transición desde Efectos y la edita en segundos', async () => {
    const item = editor.create(target, 'ring', 0, 1);
    const { fixture, root, tab } = await open(item._id);
    tab('Efectos');
    const component = fixture.componentInstance as unknown as { addTransition(control: unknown, id: string): void; tabs(): BuiltTab[] };
    const list = component.tabs().find((t) => t.type === 'Effects')!.groups.find((g) => g.def.id === 'hasTransitionIn')!.controls[0];
    component.addTransition(list, 'fade');
    fixture.detectChanges();
    expect(editor.items(target)[0].options!['transitionsIn'].values.map((v: { id: string }) => v.id)).toContain('fade');
    const item2 = [...root.querySelectorAll('.item')].find((e) => e.textContent?.includes('Fundido'))!;
    const duration = item2.querySelector<HTMLInputElement>('input[type=number]')!;
    expect(duration.value).toBe('0.5');
    duration.value = '1.2'; duration.dispatchEvent(new Event('input'));
    duration.dispatchEvent(new Event('change'));
    expect(editor.items(target)[0].options!['transitionsIn'].values.find((v: { id: string }) => v.id === 'fade').duration).toBe(1200);
    fixture.destroy();
  });
});

it('el menú del texto ofrece los jugadores, y «Ajustar» en 3D usa la medida de la cancha', () => {
  const item = { options: { is3d: { checked: true } } };
  const ctx = { item, items: [], hasCalibration: true, hasTracking: true, hasBall: false, aspect: 16 / 9, fieldRatio: 0.65, tracks: [{ id: 'track-7', label: 'Siete' }, { id: 'track-9', label: 'Nueve' }] } as unknown as SettingsContext;
  const [name, distance] = fillMenu('fillMenuText', [{ id: 'track-name', label: 'Nombre' }, { id: 'track-distance', label: 'Distancia' }], ctx, {} as never);
  expect([name.hide, name.children?.map((v) => v.id)]).toEqual([false, ['track-name.track-7', 'track-name.track-9']]);
  expect(menuClick('onClickMenuText', 'track-name.track-7', ctx, { text: '' })).toMatchObject({ value: { text: '%name.track-7%' } });
  expect(menuClick('onClickMenuText', distance.children![0].children![0].id!, ctx, { text: '' })).toMatchObject({ value: { text: '%distance.default-m.track-7.track-9.0%' } });
  expect(menuClick('onClickMenuSize', 'fit-to-full', ctx, {})).toMatchObject({ value: { x: { value: 1 }, y: { value: 0.65 } } });
});
