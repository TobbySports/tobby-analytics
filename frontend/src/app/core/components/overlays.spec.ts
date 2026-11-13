import { TestBed } from '@angular/core/testing';
import { BehaviorSubject, Subject } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ActionPopupType, ComponentPopupType } from '../models/blocking-popup/blocking-popup.model';
import { BlockingPopupService } from '../services/blocking-popup.service';
import { ContextMenuSeparator, ContextMenuService, type ContextMenuElement } from '../services/context-menu.service';
import { LanguageService } from '../services/language.service';
import { LocalStorageService } from '../services/local-storage/local-storage.service';
import { NotificationsCenterService } from '../services/notifications-center.service';
import { ShortcutService } from '../services/shortcut.service';
import { StatusBarService } from '../services/status-bar.service';
import { CommunicationService } from '../services/communication/communication.service';
import { BlockingPopupComponent, type BlockingProgressData, type RenamePopupData } from './blocking-popup/blocking-popup.component';
import { ContextMenuComponent, fitMenuPosition, toggleKeepOpen } from './context-menu/context-menu.component';
import { NotificationsCenterComponent } from './notifications-center/notifications-center.component';
import { NotificationType } from './notifications-center/notification-center.model';
import { StatusBarComponent } from './status-bar/status-bar.component';

import { DefaultShortcuts } from '../models/shortcuts/shortcut-layout.model';
import { GeneralShortcutAction } from '../models/shortcuts/shortcut-actions.model';
import { generateShortcutTooltip } from '../services/shortcut-service.utils';

vi.mock('@tauri-apps/api/app', () => ({ getVersion: vi.fn(async () => '0.1.0') }));

const shortcuts = { isActive: true, stop: vi.fn(function (this: { isActive: boolean }) { this.isActive = false; }), start: vi.fn(function (this: { isActive: boolean }) { this.isActive = true; }) };

beforeEach(() => {
  shortcuts.isActive = true;
  shortcuts.stop.mockClear();
  shortcuts.start.mockClear();
  TestBed.configureTestingModule({
    providers: [
      { provide: LanguageService, useValue: { translate: (t: string | { key: string; params?: Record<string, unknown> }) => (typeof t === 'string' ? t : t.params ? `${t.key}(${JSON.stringify(t.params)})` : t.key) } },
      { provide: ShortcutService, useValue: shortcuts },
      { provide: LocalStorageService, useValue: { ready$: new BehaviorSubject(true), app: { data$: new BehaviorSubject({ shortcuts: { duplicate: DefaultShortcuts[GeneralShortcutAction.Duplicate] } }) } } },
      { provide: CommunicationService, useValue: { room: () => null } },
    ],
  });
});
afterEach(() => vi.useRealTimers());

const tick = () => new Promise((r) => setTimeout(r));

describe('centro de notificaciones', () => {
  it('muestra las nuevas, las quita y los botones confirman la acción', async () => {
    vi.useFakeTimers();
    const service = TestBed.inject(NotificationsCenterService);
    const fixture = TestBed.createComponent(NotificationsCenterComponent);
    const action = vi.fn(() => true);
    service.addNotification({ type: NotificationType.Info, title: 'Exportación terminada', description: ['C:\\x.mp4'], buttons: [{ label: 'Abrir carpeta', action, onActionFeedback: { label: 'Abierta', durationMs: 1000 } }] });
    service.addNotification({ type: NotificationType.Error, title: 'notifications.workspaceFolderInUse.title', params: { path: 'C:\\p' } });
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    expect(root.querySelectorAll('.toast')).toHaveLength(2);
    expect(root.querySelector('[role=alert]')?.textContent).toContain('Error');
    const button = [...root.querySelectorAll('.toast button')].find((b) => b.textContent?.includes('Abrir carpeta')) as HTMLButtonElement;
    button.click();
    fixture.detectChanges();
    expect(action).toHaveBeenCalledOnce();
    const pressed = [...root.querySelectorAll('.toast .buttons button')][0] as HTMLButtonElement;
    expect(pressed.textContent).toContain('Abierta');
    expect(pressed.disabled).toBe(true);
    vi.advanceTimersByTime(1000);
    fixture.detectChanges();
    expect(([...root.querySelectorAll('.toast .buttons button')][0] as HTMLButtonElement).textContent).toContain('Abrir carpeta');
    // La información deja de ser nueva a los 5 s; el error queda.
    vi.advanceTimersByTime(5000);
    fixture.detectChanges();
    expect(root.querySelectorAll('.toast')).toHaveLength(1);
    (root.querySelector('.toast .close') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(root.querySelectorAll('.toast')).toHaveLength(0);
  });

  it('el panel guarda el historial y se borra entero', () => {
    const service = TestBed.inject(NotificationsCenterService);
    service.addNotification({ type: NotificationType.Warning, title: 'Uno' });
    service.toggleVisibility();
    const fixture = TestBed.createComponent(NotificationsCenterComponent);
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    expect(root.querySelectorAll('.panel li')).toHaveLength(1);
    expect(root.querySelector('.toast')).toBeNull();
    [...root.querySelectorAll('button')].find((b) => b.textContent?.includes('Borrar todas'))!.click();
    fixture.detectChanges();
    expect(root.querySelector('.panel')?.textContent).toContain('No hay notificaciones');
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    fixture.detectChanges();
    expect(root.querySelector('.panel')).toBeNull();
  });
});

describe('ventana bloqueante', () => {
  it('Enter elige el botón principal y pausa los atajos mientras está abierta', async () => {
    const service = TestBed.inject(BlockingPopupService);
    const fixture = TestBed.createComponent(BlockingPopupComponent);
    const result = service.showActionPopup(ActionPopupType.ConfirmDeleteElement);
    fixture.detectChanges();
    await tick();
    const root = fixture.nativeElement as HTMLElement;
    expect(root.querySelector('h2')?.textContent).toBe('play.popups.confirmDelete.title');
    expect(shortcuts.stop).toHaveBeenCalledOnce();
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', cancelable: true }));
    await expect(result).resolves.toEqual({ actionType: 'ok', returnData: undefined });
    fixture.detectChanges();
    expect(root.querySelector('[role=dialog]')).toBeNull();
    expect(shortcuts.start).toHaveBeenCalledOnce();
  });

  it('Escape cancela si se puede cerrar; si no, no', async () => {
    const service = TestBed.inject(BlockingPopupService);
    const fixture = TestBed.createComponent(BlockingPopupComponent);
    const closable = service.showActionPopup(ActionPopupType.ConfirmAction);
    fixture.detectChanges();
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', cancelable: true }));
    await expect(closable).resolves.toEqual({ actionType: undefined, returnData: undefined });
    const progress$ = new Subject<number>();
    const data: BlockingProgressData = { title: 'Reparando', progress$ };
    const blocking = service.showComponentPopup(ComponentPopupType.BlockingProgress, data);
    fixture.detectChanges();
    await tick();
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', cancelable: true }));
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    expect(root.querySelector('.x')).toBeNull();
    progress$.next(0.4);
    fixture.detectChanges();
    expect(root.querySelector('.percent')?.textContent).toContain('40 %');
    // Al completarse el progreso se cierra sola.
    progress$.complete();
    await expect(blocking).resolves.toEqual({ actionType: undefined, returnData: undefined });
  });

  it('renombrar devuelve el nombre nuevo y sin progreso muestra la rueda', async () => {
    const service = TestBed.inject(BlockingPopupService);
    const fixture = TestBed.createComponent(BlockingPopupComponent);
    const data: RenamePopupData = { name: 'Ataque' };
    const rename = service.showComponentPopup<string>(ComponentPopupType.Rename, data);
    fixture.detectChanges();
    await tick();
    const root = fixture.nativeElement as HTMLElement;
    const input = root.querySelector('input') as HTMLInputElement;
    expect(input.value).toBe('Ataque');
    expect(document.activeElement).toBe(input);
    input.value = 'Ataque rápido';
    input.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    root.querySelector('form')!.dispatchEvent(new Event('submit', { cancelable: true }));
    await expect(rename).resolves.toEqual({ actionType: 'ok', returnData: 'Ataque rápido' });
    void service.showComponentPopup(ComponentPopupType.BlockingProgress, { title: 'Esperando' } satisfies BlockingProgressData);
    fixture.detectChanges();
    expect(root.querySelector('.spinner')).not.toBeNull();
  });
});

describe('menú contextual', () => {
  const menu = (): ContextMenuElement => ({
    id: 'root',
    label: 'Dibujo',
    children: [
      { id: 'rename', label: 'Renombrar' },
      { id: ContextMenuSeparator, label: '' },
      { id: 'duplicate', label: 'Duplicar', shortcut: 'duplicate' },
      { id: 'off', label: 'Desactivado', disabled: true },
      { id: 'order', label: 'Orden', children: [{ id: 'up', label: 'Encima' }] },
    ],
  });

  it('elige una opción, muestra atajos y separadores, y abre submenús', async () => {
    const service = TestBed.inject(ContextMenuService);
    const fixture = TestBed.createComponent(ContextMenuComponent);
    const handler = vi.fn();
    service.open(10, 20, menu(), handler);
    await tick();
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    expect(root.querySelectorAll('[role=separator]')).toHaveLength(1);
    expect(root.textContent).toContain(generateShortcutTooltip(DefaultShortcuts[GeneralShortcutAction.Duplicate]));
    expect((root.querySelector('button[data-index="3"]') as HTMLButtonElement).disabled).toBe(true);
    (root.querySelector('button[data-index="4"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(root.querySelectorAll('ul.menu')).toHaveLength(2);
    (root.querySelector('ul[data-level="1"] button') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(handler).toHaveBeenCalledWith('up', expect.anything());
    expect(root.querySelector('ul.menu')).toBeNull();
  });

  it('Escape y un clic afuera lo cierran', async () => {
    const service = TestBed.inject(ContextMenuService);
    const fixture = TestBed.createComponent(ContextMenuComponent);
    service.open(0, 0, menu(), vi.fn());
    await tick();
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    root.querySelector('ul.menu')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    fixture.detectChanges();
    expect(root.querySelector('ul.menu')).toBeNull();
    service.open(0, 0, menu(), vi.fn());
    await tick();
    fixture.detectChanges();
    document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
    fixture.detectChanges();
    expect(root.querySelector('ul.menu')).toBeNull();
  });

  it('las opciones que no cierran el menú alternan su marca o son excluyentes', () => {
    const radios: ContextMenuElement[] = [{ id: 'a', label: 'A', keepOpen: true, checked: true }, { id: 'b', label: 'B', keepOpen: true }];
    toggleKeepOpen(radios, radios[1]);
    expect(radios.map((r) => r.checked)).toEqual([false, true]);
    const mixed: ContextMenuElement[] = [{ id: 'a', label: 'A', keepOpen: true }, { id: 'b', label: 'B' }];
    toggleKeepOpen(mixed, mixed[0]);
    toggleKeepOpen(mixed, mixed[0]);
    expect(mixed[0].checked).toBe(false);
  });

  it('se acomoda dentro de la ventana sin tapar la barra de estado', () => {
    expect(fitMenuPosition(900, 700, 200, 150, 1000, 768)).toEqual({ x: 800, y: 594, maxHeight: 744 });
    expect(fitMenuPosition(10, 10, 200, 150, 1000, 768)).toEqual({ x: 10, y: 10, maxHeight: 744 });
  });
});

describe('barra de estado', () => {
  it('muestra el mensaje de quien lo dejó, la versión y abre las notificaciones', async () => {
    const statusBar = TestBed.inject(StatusBarService);
    const notifications = TestBed.inject(NotificationsCenterService);
    const fixture = TestBed.createComponent(StatusBarComponent);
    statusBar.setMessage('lista', 'Rectángulo · forma');
    notifications.addNotification({ type: NotificationType.Error, title: 'x' });
    await tick();
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    expect(root.querySelector('.message')?.textContent).toBe('Rectángulo · forma');
    expect(root.querySelector('.version')?.textContent).toContain('v0.1.0');
    const bell = root.querySelector('.bell') as HTMLButtonElement;
    expect(bell.textContent).toContain('1');
    expect(bell.classList).toContain('alert');
    // Solo lo borra quien lo puso.
    statusBar.unsetMessage('otro');
    fixture.detectChanges();
    expect(root.querySelector('.message')?.textContent).toBe('Rectángulo · forma');
    bell.click();
    fixture.detectChanges();
    expect(bell.getAttribute('aria-expanded')).toBe('true');
  });
});
