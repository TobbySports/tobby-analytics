import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { invoke } from '@tauri-apps/api/core';
import { vi, describe, it, beforeEach, afterEach, expect } from 'vitest';
import { DatabaseType as D } from '../../core/models/database/database-type.model';
import { WorkspaceDatabases } from '../../core/services/database/workspace-databases';
import { DatabaseService } from '../../core/services/database/database-service/database.service';
import { CodingService } from '../../core/services/coding/coding.service';
import { CodingPadService, clampPadBounds } from '../../core/services/coding/coding-pad.service';
import { CodingElementsService } from '../../core/services/coding/coding-elements.service';
import { UndoRedoService } from '../../core/services/undo-redo.service';
import { Playback } from '../../core/services/playback/playback.class';
import { PlaybackKind } from '../../core/services/organizer/organizer-bridges';
import { CodingPadComponent } from './coding-pad.component';
vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));
const ref = { workspaceId: 'ws', _id: 'timeline-1' };
let db: WorkspaceDatabases;
let coding: CodingService;
let pad: CodingPadService;
let fixture: ComponentFixture<CodingPadComponent> | null;
let persisted: Map<string, Map<string, any>>;
beforeEach(async () => {
  localStorage.removeItem('tobby.coding-pad.templates.v1');
  persisted = new Map();
  const local = new Map<string, unknown>();
  fixture = null;
  vi.mocked(invoke)
    .mockReset()
    .mockImplementation(async (command, args: any) => {
      const store = (type: string) => {
        if (!persisted.has(type)) persisted.set(type, new Map());
        return persisted.get(type)!;
      };
      // El registro de recuperación pasa por el almacenamiento local antes de escribir el proyecto.
      if (command === 'local_storage_get') return structuredClone(local.get(args.id) ?? null);
      if (command === 'local_storage_put') return void local.set(args.id, structuredClone(args.data));
      if (command === 'local_storage_remove') return void local.delete(args.id);
      if (command === 'workspace_db_get_all') return [...store(args.dbType).values()];
      if (command === 'workspace_db_put')
        for (const doc of args.documents) store(args.dbType).set(doc._id, structuredClone(doc));
      if (command === 'workspace_db_apply')
        for (const change of args.changes) {
          if (change.document)
            store(change.dbType).set(change.id, structuredClone(change.document));
          else store(change.dbType).delete(change.id);
        }
      return undefined;
    });
  db = new WorkspaceDatabases('ws', 'Local', '/project/project.tobbyworkspace');
  TestBed.configureTestingModule({
    providers: [{ provide: DatabaseService, useValue: { get: () => db } }],
  });
  db.updateMany(D.Timeline, [ref._id], [{}]);
  coding = TestBed.inject(CodingService);
  pad = TestBed.inject(CodingPadService);
  coding.selectTimeline(ref);
  coding.addCode('Pase');
  coding.addTag('Derecha');
  coding.addCaption('Ataque');
  await db.flush();
});
afterEach(async () => {
  fixture?.destroy();
  await db.flush();
});
function mount() {
  const playback = new Playback('p', PlaybackKind.Coding);
  playback.setTimes(ref._id, {
    start: 0,
    startOffset: 0,
    end: 10000,
    endOffset: 0,
    fps: 25,
    length: 10000,
  });
  playback.seekTime(1200);
  fixture = TestBed.createComponent(CodingPadComponent);
  fixture.componentRef.setInput('playback', playback);
  fixture.detectChanges();
  return {
    component: fixture.componentInstance as any,
    root: fixture.nativeElement as HTMLElement,
    playback,
  };
}

it('los proyectos antiguos reciben una disposición utilizable sin escrituras al abrir el panel', () => {
  const calls = vi.mocked(invoke).mock.calls.length;
  const { root } = mount();
  expect(root.querySelectorAll('.pad-item')).toHaveLength(3);
  expect(pad.items()[0].bounds.x).not.toBe(pad.items()[1].bounds.x);
  expect(vi.mocked(invoke).mock.calls).toHaveLength(calls);
});

it('guarda disposición y aspecto, se deshace y se recupera al reabrir', async () => {
  const id = coding.codes()[0]._id;
  const bounds = { x: 0.4, y: 0.5, width: 0.3, height: 0.2 };
  pad.saveBounds(new Map([[id, bounds]]));
  await TestBed.inject(UndoRedoService).undo();
  expect(pad.items()[0].bounds.x).toBe(0.015);
  await TestBed.inject(UndoRedoService).redo();
  const appearance = {
    ...pad.appearance(id),
    color: '#ff0000',
    shortcut: 'Ctrl+1',
    showCounter: true,
  };
  pad.saveAppearance(id, appearance);
  await db.flush();
  const reopened = new WorkspaceDatabases('ws', 'Local', '/project/project.tobbyworkspace');
  await reopened.open();
  db = reopened;
  coding.selectTimeline(ref);
  expect(pad.items()[0].bounds).toEqual(bounds);
  expect(pad.appearance(id)).toMatchObject({ color: '#ff0000', shortcut: 'Ctrl+1' });
});

it('rechaza posiciones no finitas y mantiene los límites al redimensionar', () => {
  expect(() => clampPadBounds({ x: NaN, y: 0, width: 0.2, height: 0.2 })).toThrow();
  expect(() => clampPadBounds({ x: 0 } as any)).toThrow();
  expect(clampPadBounds({ x: 0.9, y: -1, width: 2, height: 0 })).toEqual({
    x: 0,
    y: 0,
    width: 1,
    height: 0.07,
  });
});

it('un botón registra en el reloj del vídeo y el contador refleja los eventos', async () => {
  // El panel se abre en Registrar.
  pad.editing.set(false);
  const { root } = mount();
  (root.querySelector('button.element') as HTMLButtonElement).click();
  await fixture!.whenStable();
  fixture!.detectChanges();
  expect(coding.events()[0].endTime).toBe(1200);
  expect(pad.items()[0].count).toBe(1);
});

it('un atajo activa el código, se ignora al escribir y reconoce conflictos equivalentes', async () => {
  pad.editing.set(false);
  const id = coding.codes()[0]._id;
  pad.saveAppearance(id, { ...pad.appearance(id), shortcut: 'Ctrl+1' });
  const { root } = mount();
  root
    .querySelector('section')!
    .dispatchEvent(
      new KeyboardEvent('keydown', { key: '1', ctrlKey: true, bubbles: true, cancelable: true }),
    );
  await fixture!.whenStable();
  expect(coding.events()).toHaveLength(1);
  const input = document.createElement('input');
  root.querySelector('section')!.append(input);
  input.dispatchEvent(new KeyboardEvent('keydown', { key: '1', ctrlKey: true, bubbles: true }));
  expect(coding.events()).toHaveLength(1);
  const tag = coding.tags()[0]._id;
  expect(() =>
    pad.saveAppearance(tag, { ...pad.appearance(tag), shortcut: 'CmdOrCtrl+1' }),
  ).toThrow('ya está asignado');
  expect(() => pad.saveAppearance(tag, { ...pad.appearance(tag), shortcut: 'Ctlr+1' })).toThrow('Atajo inválido');
  expect(() => pad.saveAppearance(tag, { ...pad.appearance(tag), shortcut: 'CmdOrCtrl+Z' })).toThrow('reservado');
});

it('la etiqueta se muestra pendiente y se aplica al evento; un intervalo se puede cerrar tras cambiar de modo', () => {
  const code = coding.codes()[0]._id,
    tag = coding.tags()[0]._id;
  pad.activate(tag, 1000);
  expect(coding.pendingTagIds().has(tag)).toBe(true);
  pad.activate(code, 1000, true);
  pad.activate(code, 3000, false);
  expect(coding.events()[0]).toMatchObject({ startTime: 1000, endTime: 3000, tagIds: [tag] });
  expect(coding.recordingEvent()).toBeNull();
  expect(coding.pendingTagIds().size).toBe(0);
});

it('arrastra con previsualización, guarda un solo cambio y Escape cancela', async () => {
  const { component, root } = mount();
  component.setEditing(true);
  fixture!.detectChanges();
  const board = root.querySelector('.board') as HTMLElement;
  board.getBoundingClientRect = () => ({ width: 1000 }) as DOMRect;
  board.setPointerCapture = () => {};
  board.hasPointerCapture = () => false;
  const id = coding.codes()[0]._id;
  const event = (x: number, y: number) =>
    ({
      pointerId: 1,
      button: 0,
      clientX: x,
      clientY: y,
      preventDefault() {},
      stopPropagation() {},
    }) as PointerEvent;
  const commands = TestBed.inject(UndoRedoService).getCommands().length;
  component.down(event(0, 0), id);
  component.move(event(100, 80));
  expect(pad.items()[0].bounds.x).toBe(0.015);
  component.up(event(100, 80));
  await fixture!.whenStable();
  expect(pad.items()[0].bounds.x).toBeCloseTo(0.115);
  expect(TestBed.inject(UndoRedoService).getCommands()).toHaveLength(commands + 1);
  component.down(event(0, 0), id);
  component.move(event(100, 80));
  board.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  expect(pad.items()[0].bounds.x).toBeCloseTo(0.115);
});

it('con zoom, el arrastre vertical sigue al ratón (el tablero mide 400 px por el zoom)', async () => {
  const { component, root } = mount();
  component.setEditing(true);
  fixture!.detectChanges();
  const board = root.querySelector('.board') as HTMLElement;
  board.getBoundingClientRect = () => ({ width: 1000 }) as DOMRect;
  board.setPointerCapture = () => {};
  board.hasPointerCapture = () => false;
  const id = coding.codes()[0]._id;
  const event = (x: number, y: number) =>
    ({ pointerId: 1, button: 0, clientX: x, clientY: y, preventDefault() {}, stopPropagation() {} }) as PointerEvent;
  const startY = pad.items()[0].bounds.y;
  for (const [zoom, pixels] of [[150, 120], [50, 40]] as const) {
    component.zoom.set(zoom);
    const y = pad.items()[0].bounds.y;
    component.down(event(0, 0), id);
    component.move(event(0, pixels));
    component.up(event(0, pixels));
    await fixture!.whenStable();
    // 120 px en pantalla a 150 % son 80 px del tablero (0,2); 40 px a 50 % también son 80 px.
    expect(pad.items()[0].bounds.y - y).toBeCloseTo(0.2);
  }
  expect(pad.items()[0].bounds.y - startY).toBeCloseTo(0.4);
});

it('la copia del timeline conserva el diseño y reasigna los vínculos', () => {
  const id = coding.codes()[0]._id;
  pad.saveBounds(new Map([[id, { x: 0.4, y: 0.2, width: 0.2, height: 0.2 }]]));
  coding.linkTag(id, coding.tags()[0]._id, true);
  TestBed.inject(CodingElementsService).copyGroupKeysData('ws', [ref._id], 'ws', ['copy'], null);
  db.updateMany(D.Timeline, ['copy'], [{}]);
  coding.selectTimeline({ workspaceId: 'ws', _id: 'copy' });
  expect(pad.items()[0].bounds.x).toBe(0.4);
  expect(pad.links()[0].from.item._id).toBe(coding.codes()[0]._id);
  expect(coding.codes()[0]._id).not.toBe(id);
});

it('la disposición admite desplazamiento vertical y descarta datos antiguos corruptos', () => {
  const code = coding.codes()[0];
  TestBed.inject(CodingElementsService).save('ws', [
    { ...code, options: { ...code.options, padBounds: { x: 0.2 } } },
  ]);
  expect(pad.items()[0].bounds.x).toBe(0.015);
  pad.saveBounds(new Map([[code._id, { x: 0.2, y: 2, width: 0.3, height: 0.2 }]]));
  const { component } = mount();
  expect(component.boardHeight()).toBeGreaterThan(800);
});

it('redimensionar se guarda y un cambio de secuencia cancela el gesto anterior', async () => {
  const { component, root } = mount();
  component.setEditing(true);
  fixture!.detectChanges();
  const board = root.querySelector('.board') as HTMLElement;
  board.getBoundingClientRect = () => ({ width: 1000 }) as DOMRect;
  board.setPointerCapture = () => {};
  board.hasPointerCapture = () => false;
  const id = coding.codes()[0]._id;
  const event = (x: number, y: number) =>
    ({
      pointerId: 1,
      button: 0,
      clientX: x,
      clientY: y,
      preventDefault() {},
      stopPropagation() {},
    }) as PointerEvent;
  const before = { ...pad.items()[0].bounds };
  component.down(event(0, 0), id, true);
  component.move(event(100, 40));
  component.up(event(100, 40));
  await fixture!.whenStable();
  // 100 px de 1000 de ancho y 40 de 400 de alto; la posición no cambia.
  const after = pad.items()[0].bounds;
  expect(after.width - before.width).toBeCloseTo(0.1);
  expect(after.height - before.height).toBeCloseTo(0.1);
  expect([after.x, after.y]).toEqual([before.x, before.y]);
  component.down(event(0, 0), id);
  component.move(event(100, 40));
  const save = vi.spyOn(pad, 'saveBounds');
  db.updateMany(D.Timeline, ['other'], [{}]);
  coding.selectTimeline({ workspaceId: 'ws', _id: 'other' });
  component.up(event(100, 40));
  expect(save).not.toHaveBeenCalled();
});

it('el inspector conserva la posibilidad de quitar textos del panel', async () => {
  const { component, root } = mount();
  component.setEditing(true);
  component.selected.set([coding.captions()[0]._id]);
  fixture!.detectChanges();
  const remove = [...root.querySelectorAll('button')].find(
    (button) => button.getAttribute('aria-label') === 'Eliminar',
  );
  expect(remove).toBeDefined();
  remove!.click();
  await fixture!.whenStable();
  expect(coding.captions()).toHaveLength(0);
});

it('duplica la selección con vínculos internos, sin eventos ni atajos repetidos, en un solo deshacer', async () => {
  const code = coding.codes()[0],
    tag = coding.tags()[0];
  pad.saveAppearance(code._id, { ...pad.appearance(code._id), shortcut: 'Ctrl+1' });
  coding.record(code._id, 1000);
  coding.linkTag(code._id, tag._id, true);
  const positions = new Map(pad.items().map((view) => [view.item._id, view.bounds]));
  const history = TestBed.inject(UndoRedoService);
  const before = history.getCommands().length;
  const ids = pad.duplicate([code._id, tag._id]);
  const copy = coding.codes().find((item) => ids.includes(item._id))!;
  expect(copy._id).not.toBe(code._id);
  expect(copy.name).toBe('Pase (copia)');
  expect(copy.options?.['name']?.text).toBe(copy.name);
  expect(copy.options?.['dataId']).toBe(copy._id);
  expect(copy.options?.['shortcut']?.text).toBe('');
  expect(pad.items().find((view) => view.item._id === copy._id)?.count).toBe(0);
  expect(coding.events()).toHaveLength(1);
  expect(pad.links()).toHaveLength(2);
  const copiedLink = pad.links().find((link) => link.from.item._id === copy._id)!;
  expect(ids).toContain(copiedLink.to.item._id);
  for (const [id, bounds] of positions)
    expect(pad.items().find((view) => view.item._id === id)?.bounds).toEqual(bounds);
  expect(history.getCommands()).toHaveLength(before + 1);
  await history.undo();
  expect(coding.codes()).toHaveLength(1);
  expect(coding.tags()).toHaveLength(1);
  expect(pad.links()).toHaveLength(1);
  await history.redo();
  expect(coding.codes().find((item) => item._id === copy._id)).toBeDefined();
  expect(pad.links()).toHaveLength(2);
  await db.flush();
  const reopened = new WorkspaceDatabases('ws', 'Local', '/project/project.tobbyworkspace');
  await reopened.open();
  db = reopened;
  coding.selectTimeline(ref);
  expect(coding.codes().find((item) => item._id === copy._id)).toBeDefined();
  expect(pad.links()).toHaveLength(2);
});

it('duplicar solo el código conserva los vínculos originales y deja su copia independiente', () => {
  const code = coding.codes()[0]._id;
  coding.linkTag(code, coding.tags()[0]._id, true);
  const [copy] = pad.duplicate([code]);
  expect(pad.links()).toHaveLength(1);
  expect(pad.links().some((link) => link.from.item._id === copy)).toBe(false);
});

it('alinea los bordes y centros de una selección conservando el tamaño y el deshacer', async () => {
  const [a, b] = pad.items();
  pad.saveBounds(
    new Map([
      [a.item._id, { x: 0.1, y: 0.1, width: 0.2, height: 0.2 }],
      [b.item._id, { x: 0.6, y: 0.7, width: 0.3, height: 0.1 }],
    ]),
  );
  const ids = [a.item._id, b.item._id];
  pad.align(ids, 'right');
  let views = pad.items().filter((view) => ids.includes(view.item._id));
  expect(views[0].bounds.x + views[0].bounds.width).toBeCloseTo(
    views[1].bounds.x + views[1].bounds.width,
  );
  expect(views[0].bounds.width).toBe(0.2);
  expect(views[1].bounds.width).toBe(0.3);
  await TestBed.inject(UndoRedoService).undo();
  expect(pad.items()[0].bounds.x).toBe(0.1);
  pad.align(ids, 'middle');
  views = pad.items().filter((view) => ids.includes(view.item._id));
  expect(views[0].bounds.y + views[0].bounds.height / 2).toBeCloseTo(
    views[1].bounds.y + views[1].bounds.height / 2,
  );
});

it('el movimiento con teclado conserva la separación del grupo al tocar el borde', async () => {
  const [a, b] = pad.items();
  pad.saveBounds(
    new Map([
      [a.item._id, { x: 0.1, y: 0.1, width: 0.2, height: 0.2 }],
      [b.item._id, { x: 0.7, y: 0.2, width: 0.3, height: 0.1 }],
    ]),
  );
  const ids = [a.item._id, b.item._id];
  const before = TestBed.inject(UndoRedoService).getCommands().length;
  pad.translate(ids, 0.5, 0);
  expect(TestBed.inject(UndoRedoService).getCommands()).toHaveLength(before);
  const { component, root } = mount();
  component.setEditing(true);
  component.selected.set(ids);
  fixture!.detectChanges();
  root
    .querySelector('.board')!
    .dispatchEvent(
      new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true, cancelable: true }),
    );
  await fixture!.whenStable();
  const views = pad.items();
  expect(views[1].bounds.x - views[0].bounds.x).toBeCloseTo(0.6);
  expect(views[0].bounds.x).toBeCloseTo(0.095);
});

it('el panel permite duplicar con teclado y seleccionar las copias', async () => {
  const { component, root } = mount();
  const id = coding.codes()[0]._id;
  component.setEditing(true);
  component.selected.set([id]);
  fixture!.detectChanges();
  const event = new KeyboardEvent('keydown', {
    key: 'd',
    ctrlKey: true,
    bubbles: true,
    cancelable: true,
  });
  root.querySelector('.board')!.dispatchEvent(event);
  await fixture!.whenStable();
  expect(event.defaultPrevented).toBe(true);
  expect(coding.codes()).toHaveLength(2);
  expect(component.selected()).toEqual([coding.codes()[1]._id]);
  await TestBed.inject(UndoRedoService).undo();
  fixture!.detectChanges();
  expect(component.selected()).toEqual([]);
});

it('crea un vínculo desde la selección del panel y rechaza pares incompatibles', async () => {
  const { component, root } = mount();
  const code = coding.codes()[0]._id,
    tag = coding.tags()[0]._id;
  component.setEditing(true);
  component.selected.set([code, tag]);
  fixture!.detectChanges();
  const button = root.querySelector<HTMLButtonElement>('button[aria-label="Vincular"]')!;
  expect(button.disabled).toBe(false);
  component.linkSelection('deactivation');
  await fixture!.whenStable();
  fixture!.detectChanges();
  expect(pad.links()[0].exclude).toBe(true);
  expect(root.querySelector('line.exclude')).not.toBeNull();
  expect(() => pad.linkSelection([code, coding.captions()[0]._id], true)).toThrow(
    'código y una etiqueta',
  );
});

it('ordenar repetidamente no agrega cambios redundantes al historial', () => {
  pad.arrange();
  const history = TestBed.inject(UndoRedoService);
  const count = history.getCommands().length;
  pad.arrange();
  expect(history.getCommands()).toHaveLength(count);
});

it('desactivar el panel impide clics y atajos sin ocultar sus elementos', () => {
  pad.editing.set(false);
  pad.enabled.set(false);
  const { root } = mount();
  expect(root.querySelectorAll('.pad-item')).toHaveLength(3);
  expect(root.querySelector('.board')?.classList.contains('inactive')).toBe(true);
  (root.querySelector('button.element') as HTMLButtonElement).click();
  expect(coding.events()).toHaveLength(0);
  pad.activate(coding.codes()[0]._id, 1000);
  expect(coding.events()).toHaveLength(0);
});

it('crea una plantilla propia solo en un panel vacío y en un único deshacer', async () => {
  db.updateMany(D.Timeline, ['empty'], [{}]);
  coding.selectTimeline({ workspaceId: 'ws', _id: 'empty' });
  const history = TestBed.inject(UndoRedoService);
  const before = history.getCommands().length;
  pad.applyTemplate(0);
  expect(coding.codes().map((code) => code.name)).toEqual(['Gol', 'Tiro', 'Pase clave', 'Recuperación', 'Pérdida', 'Falta']);
  expect(coding.tags().map((tag) => tag.name)).toEqual(['Local', 'Visitante']);
  expect(coding.captions()[0].name).toBe('Partido básico');
  expect(history.getCommands()).toHaveLength(before + 1);
  expect(() => pad.applyTemplate(1)).toThrow('panel vacío');
  await history.undo();
  expect(pad.items()).toHaveLength(0);
});

it('oculta vínculos y ajusta zoom y fondo sin alterar los datos', () => {
  coding.linkTag(coding.codes()[0]._id, coding.tags()[0]._id, true);
  const { component, root } = mount();
  fixture!.detectChanges();
  expect(root.querySelector('line')).not.toBeNull();
  component.showLinks.set(false);
  component.setZoom(173);
  component.setBackground('#123456');
  fixture!.detectChanges();
  expect(root.querySelector('line')).toBeNull();
  expect(component.zoom()).toBe(170);
  expect((root.querySelector('.board') as HTMLElement).style.backgroundColor).toBe('rgb(18, 52, 86)');
  expect(pad.links()).toHaveLength(1);
  expect(db.getById(D.Timeline, ref._id)).toMatchObject({ codingPadBackgroundColor: '#123456', codingPadZoom: 1.7 });
});

it('añade una imagen estática al panel y conserva su ruta', () => {
  const id = pad.addImage('C:\\equipo\\escudo.png');
  const image = coding.captions().find((item) => item._id === id)!;
  expect(image.name).toBe('escudo.png');
  expect(image.options?.['image']?.path).toBe('C:\\equipo\\escudo.png');
  expect(pad.items().find((item) => item.item._id === id)?.bounds.width).toBe(.3);
});

it('crea códigos, etiquetas y estáticos directamente desde el panel', () => {
  const code = pad.addCode('Remate');
  const tag = pad.addTag('Izquierda');
  const heading = pad.addStatic('heading', 'Ataque organizado');
  expect(coding.codes().find((item) => item._id === code)?.name).toBe('Remate');
  expect(coding.tags().find((item) => item._id === tag)?.name).toBe('Izquierda');
  expect(coding.captions().find((item) => item._id === heading)?.name).toBe('Ataque organizado');
});

it('copia, pega y elimina una selección con sus eventos y vínculos', () => {
  const code = coding.codes()[0]._id;
  const tag = coding.tags()[0]._id;
  coding.linkTag(code, tag, true);
  coding.record(code, 1000);
  expect(pad.copy([code, tag])).toBe(2);
  const copies = pad.paste();
  expect(copies).toHaveLength(2);
  expect(pad.links()).toHaveLength(2);
  pad.remove([code]);
  expect(coding.codes().some((item) => item._id === code)).toBe(false);
  expect(coding.events()).toHaveLength(0);
  expect(pad.links().every((link) => link.from.item._id !== code)).toBe(true);
});

it('admite vínculo absoluto entre dos elementos cualesquiera', () => {
  const code = coding.codes()[0]._id;
  const caption = coding.captions()[0]._id;
  pad.linkSelection([code, caption], 'absolute' as any);
  expect(coding.links()[0].options?.['type']?.selected).toBe('absolute');
  expect(pad.links()[0].from.item._id).toBe(code);
  expect(pad.links()[0].to.item._id).toBe(caption);
});

it('guarda una plantilla del usuario y la reconstruye con vínculos e IDs nuevos', () => {
  coding.linkTag(coding.codes()[0]._id, coding.tags()[0]._id, false);
  const oldIds = new Set(pad.items().map((view) => view.item._id));
  pad.saveTemplate('Presión propia');
  expect(pad.savedTemplates().map((item) => item.name)).toContain('Presión propia');
  db.updateMany(D.Timeline, ['from-template'], [{}]);
  coding.selectTimeline({ workspaceId: 'ws', _id: 'from-template' });
  pad.applySavedTemplate(0);
  expect(pad.items()).toHaveLength(3);
  expect(pad.items().every((view) => !oldIds.has(view.item._id))).toBe(true);
  expect(coding.links()[0].options?.['type']?.selected).toBe('deactivation');
});

it('con el panel en uso, T e I añaden sólo al editar y Alt+C recorre los vínculos también al grabar', () => {
  const { component, root } = mount();
  const addTag = vi.spyOn(component, 'addTag').mockImplementation(() => {});
  const addImage = vi.spyOn(component, 'addImage').mockImplementation(async () => {});
  const press = (key: string, altKey = false) =>
    root.querySelector('.coding-pad')!.dispatchEvent(new KeyboardEvent('keydown', { key, altKey, bubbles: true, cancelable: true }));
  pad.editing.set(true);
  press('t');
  press('i');
  const seen = [component.linksVisibility()];
  for (let i = 0; i < 3; i++) { press('c', true); seen.push(component.linksVisibility()); }
  expect(seen).toEqual(['back', 'hidden', 'front', 'back']);
  pad.editing.set(false);
  press('t');
  press('i');
  press('c', true);
  expect(component.linksVisibility()).toBe('hidden');
  expect(addTag).toHaveBeenCalledTimes(1);
  expect(addImage).toHaveBeenCalledTimes(1);
});

it('convierte un elemento y elimina referencias incompatibles en un solo cambio', async () => {
  const tag = coding.tags()[0]._id;
  coding.linkTag(coding.codes()[0]._id, tag, true);
  const converted = pad.convert(tag, D.CodingStatic);
  expect(coding.tags().some((item) => item._id === tag)).toBe(false);
  expect(coding.captions().some((item) => item._id === converted)).toBe(true);
  expect(coding.links()).toHaveLength(0);
  await TestBed.inject(UndoRedoService).undo();
  expect(coding.tags().some((item) => item._id === tag)).toBe(true);
});

it('un botón nuevo va al primer hueco y no pisa a los que ya están colocados', () => {
  mount();
  const [first] = pad.items();
  pad.saveBounds(new Map([[first.item._id, { ...first.bounds }]]));
  coding.addCode('Nuevo');
  const boxes = pad.items().map((view) => view.bounds);
  for (const [at, a] of boxes.entries())
    for (const b of boxes.slice(at + 1))
      expect(a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height).toBe(false);
});

it('registrando, un clic en una etiqueta la prepara y el siguiente la suelta', () => {
  const { component } = mount();
  const tag = coding.tags()[0]._id;
  expect(component.editing()).toBe(false);
  component.activate(new MouseEvent('click'), tag);
  expect(coding.pendingTagIds().has(tag)).toBe(true);
  component.activate(new MouseEvent('click'), tag);
  expect(coding.pendingTagIds().has(tag)).toBe(false);
});

it('descartar un intervalo abierto no deja ningún evento', () => {
  mount();
  const before = coding.events().length;
  pad.activate(coding.codes()[0]._id, 1200, true);
  expect(coding.recordingEvent()).not.toBeNull();
  coding.cancelRecording();
  expect(coding.recordingEvent()).toBeNull();
  expect(coding.events()).toHaveLength(before);
});

it('«Responden a los clics: solo las etiquetas» apaga el clic de un código, no su tecla', () => {
  const code = coding.codes()[0];
  const { component } = mount();
  const activate = vi.spyOn(pad, 'activate').mockImplementation((() => undefined) as never);
  vi.spyOn(component, 'shortcutView').mockReturnValue({ item: code });
  const press = () => {
    const event = new KeyboardEvent('keydown', { key: 'p' });
    Object.defineProperty(event, 'target', { value: document.createElement('div') });
    component.key(event);
  };
  component.padMode.set('tags');
  component.activate(new MouseEvent('click', { detail: 1 }), code._id);
  expect(activate).not.toHaveBeenCalled();
  press();
  expect(activate).toHaveBeenCalledTimes(1);
});
