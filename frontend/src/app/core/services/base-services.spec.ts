import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { Subject, firstValueFrom } from 'rxjs';
import { NotificationType } from '../components/notifications-center/notification-center.model';
import { ActionPopupType, ComponentPopupType } from '../models/blocking-popup/blocking-popup.model';
import { SingleInstancePopupType } from '../models/single-instance-popup/single-instance-popup.model';
import { isEqual, pick, uniqBy, uniqWith } from '../utils/object.utils';
import { BlockingPopupService } from './blocking-popup.service';
import { ContextMenuService } from './context-menu.service';
import { NotificationsCenterService } from './notifications-center.service';
import { displayNotificationFromError, resetNotificationErrorHistory } from './notifications-center.utils';
import { SingleInstancePopupService } from './popups/single-instance-popup.service';
import { StatusBarService } from './status-bar.service';
import { UndoRedoManager } from './undo-redo-manager';
import { UndoRedoService } from './undo-redo.service';

describe('UndoRedoManager', () => {
  it('deshace y rehace de a un comando y descarta lo rehacible al agregar', async () => {
    const manager = new UndoRedoManager();
    const log: string[] = [];
    const cmd = (name: string) => ({ undo: () => log.push(`-${name}`), redo: () => log.push(`+${name}`) });
    manager.add(cmd('a'));
    manager.add(cmd('b'));
    await manager.undo();
    expect(log).toEqual(['-b']);
    expect(manager.hasRedo()).toBe(true);

    manager.add(cmd('c'));
    expect(manager.hasRedo()).toBe(false);
    expect(manager.getCommands()).toHaveLength(2);
    await manager.undo();
    await manager.undo();
    await manager.undo();
    expect(log).toEqual(['-b', '-c', '-a']);
    expect(manager.hasUndo()).toBe(false);
    await manager.redo();
    expect(log.at(-1)).toBe('+a');
  });

  it('los comandos consecutivos del mismo grupo van juntos', async () => {
    const manager = new UndoRedoManager();
    const log: string[] = [];
    manager.add({ groupId: 'g1', undo: () => log.push('u1'), redo: () => log.push('r1') });
    manager.add({ groupId: 'g2', undo: () => log.push('u2'), redo: () => log.push('r2') });
    manager.add({ groupId: 'g2', undo: () => log.push('u3'), redo: () => log.push('r3') });
    await manager.undo();
    expect(log).toEqual(['u3', 'u2']);
    await manager.undo();
    expect(log).toEqual(['u3', 'u2', 'u1']);
    await manager.redo();
    await manager.redo();
    expect(log.slice(3)).toEqual(['r1', 'r2', 'r3']);
    expect(manager.getCommands('g2')).toHaveLength(2);
  });

  it('respeta el limite y no deja agregar mientras ejecuta', async () => {
    const manager = new UndoRedoManager();
    manager.setLimit(2);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    manager.add({ undo: () => manager.add({ undo: () => {}, redo: () => {} }), redo: () => {} });
    manager.add({ undo: () => {}, redo: () => {} });
    manager.add({ undo: () => {}, redo: () => {} });
    expect(manager.getCommands()).toHaveLength(2);
    manager.clear();
    manager.add({ undo: () => manager.add({ undo: () => {}, redo: () => {} }), redo: () => {} });
    await manager.undo();
    expect(warn).toHaveBeenCalledWith('Cannot add command while executing.');
    warn.mockRestore();
  });
});

describe('UndoRedoService', () => {
  it('avisa la disponibilidad solo cuando cambia y respeta un delegado', async () => {
    const service = new UndoRedoService();
    const values: unknown[] = [];
    service.availability$.subscribe((v) => values.push(v));
    service.add({ undo: () => {}, redo: () => {} });
    service.add({ undo: () => {}, redo: () => {} });
    await service.undo();
    expect(values).toEqual([
      { canUndo: false, canRedo: false },
      { canUndo: true, canRedo: false },
      { canUndo: true, canRedo: true },
    ]);

    const delegate = { changes$: new Subject<void>(), undo: vi.fn(), redo: vi.fn(), hasUndo: () => false, hasRedo: () => false };
    service.setDelegate(delegate);
    await service.undo();
    expect(delegate.undo).toHaveBeenCalled();
    expect(service.hasUndo()).toBe(false);
    service.setDelegate(null);
    expect(service.hasUndo()).toBe(true);
  });
});

describe('BlockingPopupService', () => {
  it('apila popups y resuelve con lo elegido al cerrarse', async () => {
    const service = new BlockingPopupService();
    const first = service.showActionPopup(ActionPopupType.ConfirmAction);
    const second = service.showComponentPopup(ComponentPopupType.BlockingProgress, { p: 1 });
    const top = await firstValueFrom(service.blockingPopup$);
    expect(top?.innerType).toBe(ComponentPopupType.BlockingProgress);
    expect(top?.isClosable).toBe(false);

    top!.dismiss('ok', 42);
    expect(await second).toEqual({ actionType: 'ok', returnData: 42 });
    const next = await firstValueFrom(service.blockingPopup$);
    expect(next?.content).toMatchObject({ title: expect.any(String), buttons: expect.any(Array) });

    service.hideBlockingPopup(ActionPopupType.ConfirmAction);
    expect(await first).toEqual({ actionType: undefined, returnData: undefined });
    expect(await firstValueFrom(service.isVisible$)).toBe(false);
  });

  it('el contenido se puede pisar en parte', async () => {
    const service = new BlockingPopupService();
    void service.showActionPopup(ActionPopupType.ConfirmAction, { descriptions: ['otra'] });
    expect((await firstValueFrom(service.blockingPopup$))?.content).toMatchObject({ descriptions: ['otra'] });
  });
});

describe('SingleInstancePopupService', () => {
  it('un hijo se apila; otro popup cualquiera reemplaza toda la pila', async () => {
    const service = new SingleInstancePopupService();
    const sharing = service.showPopup(SingleInstancePopupType.SharingSettings);
    void service.showPopup(SingleInstancePopupType.ClipDescriptionSettings);
    expect(service.isPopupShown(SingleInstancePopupType.ClipDescriptionSettings)).toBe(true);
    expect(service.isPopupActive(SingleInstancePopupType.SharingSettings)).toBe(true);

    void service.showPopup(SingleInstancePopupType.Rename);
    expect(await sharing).toEqual({ data: undefined, role: undefined });
    await vi.waitFor(async () => expect((await firstValueFrom(service.stack$)).map((v) => v.type)).toEqual([SingleInstancePopupType.Rename]));
  });

  it('cerrar devuelve los datos a quien lo abrio', async () => {
    const service = new SingleInstancePopupService();
    const opened = service.showPopup<string>(SingleInstancePopupType.Rename, { name: 'x' }, 'chico');
    expect((await firstValueFrom(service.stack$))[0].cssClass).toEqual(['single-instance-popup', 'chico']);
    const willDismiss = service.getOnWillDismissByType(SingleInstancePopupType.Rename);
    await service.closePopup('nuevo', 'ok');
    expect(await opened).toEqual({ data: 'nuevo', role: 'ok' });
    expect(await willDismiss).toEqual({ data: 'nuevo', role: 'ok' });
    expect(await service.closePopup()).toBeNull();
  });
});

describe('NotificationsCenterService', () => {
  afterEach(() => vi.useRealTimers());

  it('la mas nueva primero; deja de ser "nueva" al vencer o al abrir el centro', () => {
    vi.useFakeTimers();
    const service = new NotificationsCenterService();
    let list: any[] = [];
    service.notifications$.subscribe((v) => (list = v));
    service.addNotification({ title: 'a', type: NotificationType.Info });
    service.addNotification({ title: 'b', type: NotificationType.Error });
    expect(list.map((v) => [v.title, v.isNew, v.timeout])).toEqual([
      ['b', true, 0],
      ['a', true, 5000],
    ]);
    vi.advanceTimersByTime(5000);
    expect(list[1].isNew).toBe(false);
    expect(list[0].isNew).toBe(true);

    service.toggleVisibility();
    expect(list.every((v) => !v.isNew)).toBe(true);
    service.addNotification({ title: 'c', type: NotificationType.Warning });
    expect(list[0].isNew).toBe(false);
    service.removeNotification(list[0].id);
    expect(list).toHaveLength(2);
    service.clearNotifications();
    expect(list).toEqual([]);
  });

  it('errores: clasifica y no repite el mismo error seguido', () => {
    resetNotificationErrorHistory();
    const service = new NotificationsCenterService();
    const add = vi.spyOn(service, 'addNotification');
    displayNotificationFromError(service, new Error('ENOSPC: no queda lugar'));
    displayNotificationFromError(service, new Error('ENOSPC: no queda lugar'));
    displayNotificationFromError(service, 'io: fallo');
    displayNotificationFromError(service, 'otra cosa');
    expect(add.mock.calls.map((c) => c[0].title)).toEqual(['notifications.noDiskSpace.title', 'notifications.ioError.title', 'notifications.unknownError.title']);
  });

  it('si falló el guardado, dice que el cambio no se ha perdido y por qué falló', () => {
    resetNotificationErrorHistory();
    const service = new NotificationsCenterService();
    const add = vi.spyOn(service, 'addNotification');
    displayNotificationFromError(service, 'sqlite: database is locked', true);
    const { title, description } = add.mock.calls[0][0];
    expect(title).toBe('notifications.saveError.title');
    expect(description).toEqual([expect.stringContaining('Otro programa'), 'notifications.saveError.description']);
  });
});

describe('ContextMenuService y StatusBarService', () => {
  it('el menu se abre en el siguiente ciclo, sin empezar pegado al borde de abajo', async () => {
    vi.useFakeTimers();
    const service = new ContextMenuService();
    const handle = vi.fn();
    service.open(10, 99999, { id: 'm', label: 'M' }, handle);
    const menu = await firstValueFrom(service.menu$);
    expect(menu.yPosition).toBe(window.innerHeight - 20);
    expect(await firstValueFrom(service.isOpen$)).toBe(false);
    vi.runAllTimers();
    expect(await firstValueFrom(service.isOpen$)).toBe(true);
    service.action('borrar');
    expect(handle).toHaveBeenCalledWith('borrar', undefined);
    service.close();
    expect(await firstValueFrom(service.isOpen$)).toBe(false);
    vi.useRealTimers();
  });

  it('el mensaje de estado solo lo borra quien lo puso', () => {
    const service = new StatusBarService<{ text: string }>();
    const values: unknown[] = [];
    service.tooltip$.subscribe((v) => values.push(v));
    service.setMessage('a', { text: 'hola' });
    service.setMessage('a', { text: 'hola' });
    service.setMessage('b', { text: 'chau' });
    service.unsetMessage('a');
    service.unsetMessage('b');
    expect(values).toEqual([null, { text: 'hola' }, { text: 'chau' }, null]);
  });
});

describe('object.utils', () => {
  it('isEqual profundo con Map y Set', () => {
    expect(isEqual({ a: [1, { b: new Map([['x', new Set([1])]]) }] }, { a: [1, { b: new Map([['x', new Set([1])]]) }] })).toBe(true);
    expect(isEqual({ a: 1 }, { a: 1, b: undefined })).toBe(false);
    expect(isEqual([1, 2], { 0: 1, 1: 2 })).toBe(false);
    expect(isEqual(NaN, NaN)).toBe(true);
  });

  it('pick, uniqBy y uniqWith', () => {
    expect(pick({ a: 1, b: 2 }, ['a', 'c'])).toEqual({ a: 1 });
    expect(uniqBy([{ id: 1, v: 'a' }, { id: 1, v: 'b' }], (x) => x.id)).toEqual([{ id: 1, v: 'a' }]);
    expect(uniqWith([{ a: 1 }, { a: 1 }, { a: 2 }], isEqual)).toEqual([{ a: 1 }, { a: 2 }]);
  });
});

describe('servicios inyectables', () => {
  beforeEach(() => TestBed.resetTestingModule());
  it('se crean desde el inyector raiz', () => {
    expect(TestBed.inject(UndoRedoService)).toBeInstanceOf(UndoRedoService);
    expect(TestBed.inject(BlockingPopupService)).toBeInstanceOf(BlockingPopupService);
  });
});
