import { TestBed } from '@angular/core/testing';
import { BehaviorSubject, Subject } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ActionPopupType, ComponentPopupType } from '../models/blocking-popup/blocking-popup.model';
import { BlockingPopupService } from '../services/blocking-popup.service';
import { ContextMenuSeparator, ContextMenuService, type ContextMenuElement } from '../services/context-menu.service';
import { FlexibleLayoutService } from '../services/flexible-layout.service';
import { LanguageService } from '../services/language.service';
import { LocalStorageService } from '../services/local-storage/local-storage.service';
import { NotificationsCenterService } from '../services/notifications-center.service';
import { ShortcutService } from '../services/shortcut.service';
import { StatusBarService } from '../services/status-bar.service';
import { CommunicationService } from '../services/communication/communication.service';
import { BlockingPopupComponent, type BlockingProgressData, type PitchSizePopupData, type RenamePopupData } from './blocking-popup/blocking-popup.component';
import { ContextMenuComponent, fitMenuPosition, toggleKeepOpen } from './context-menu/context-menu.component';
import { NotificationsCenterComponent } from './notifications-center/notifications-center.component';
import { NotificationType } from './notifications-center/notification-center.model';
import { StatusNoteComponent, readingTime } from './status-note/status-note.component';
import { HeaderNoticesComponent } from '../../features/layout/header-notices.component';

import { DefaultShortcuts } from '../models/shortcuts/shortcut-layout.model';
import { GeneralShortcutAction } from '../models/shortcuts/shortcut-actions.model';
import { generateShortcutTooltip } from '../services/shortcut-service.utils';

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
      { provide: FlexibleLayoutService, useValue: { reveal: vi.fn() } },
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
    expect(root.querySelector('.tb-spinner')).not.toBeNull();
  });

  it('las medidas de la cancha se corrigen a mano o se piden al video, y no acepta una cancha imposible', async () => {
    const service = TestBed.inject(BlockingPopupService);
    const fixture = TestBed.createComponent(BlockingPopupComponent);
    const root = fixture.nativeElement as HTMLElement;
    const data: PitchSizePopupData = { lengthM: 105, widthM: 68, origin: 'Se midió con momentos de todo el video.' };
    const open = async () => {
      const answer = service.showComponentPopup(ComponentPopupType.PitchSize, data);
      fixture.detectChanges();
      await tick();
      return answer;
    };
    const write = (label: string, value: string) => {
      const input = root.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`)!;
      input.value = value;
      input.dispatchEvent(new Event('input'));
      fixture.detectChanges();
    };
    const save = () => root.querySelector<HTMLButtonElement>('button[type=submit]')!;

    const saved = open();
    await tick();
    expect([...root.querySelectorAll('input')].map((input) => input.value)).toEqual(['105', '68']);
    expect(root.textContent).toContain('momentos de todo el video');
    for (const wrong of ['', '20', '110']) {
      write('Ancho en metros', wrong);
      expect(save().disabled).toBe(true);
      expect(root.querySelector('[role=alert]')?.textContent).toContain('de 45 a 90 m');
    }
    write('Ancho en metros', '70.9');
    expect(save().disabled).toBe(false);
    expect(root.querySelector('[role=alert]')).toBeNull();
    root.querySelector('form')!.dispatchEvent(new Event('submit', { cancelable: true }));
    await expect(saved).resolves.toEqual({ actionType: 'ok', returnData: { lengthM: 105, widthM: 70.9 } });

    const measured = open();
    await tick();
    [...root.querySelectorAll('button')].find((button) => button.textContent === 'Medir con el video')!.click();
    await expect(measured).resolves.toEqual({ actionType: 'measure', returnData: undefined });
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

  it('se acomoda dentro de la ventana', () => {
    expect(fitMenuPosition(900, 700, 200, 150, 1000, 768)).toEqual({ x: 800, y: 610, maxHeight: 760 });
    expect(fitMenuPosition(10, 10, 200, 150, 1000, 768)).toEqual({ x: 10, y: 10, maxHeight: 760 });
  });
});

describe('avisos pasajeros', () => {
  it('muestra lo que acaba de pasar y se va solo; sólo lo quita antes quien lo puso', () => {
    vi.useFakeTimers();
    const status = TestBed.inject(StatusBarService);
    const fixture = TestBed.createComponent(StatusNoteComponent);
    const root = fixture.nativeElement as HTMLElement;
    const text = () => { fixture.detectChanges(); return root.querySelector('p')?.textContent ?? null; };
    expect(text()).toBeNull();
    expect(root.querySelector('[role=status]')).not.toBeNull();
    status.setMessage('clips', '3 clips guardados en el organizador');
    expect(text()).toBe('3 clips guardados en el organizador');
    status.unsetMessage('otro');
    expect(text()).toBe('3 clips guardados en el organizador');
    vi.advanceTimersByTime(4000);
    expect(text()).toBeNull();
    // El mismo aviso vuelve a salir si pasa otra vez.
    status.setMessage('clips', '3 clips guardados en el organizador');
    expect(text()).toBe('3 clips guardados en el organizador');
    status.unsetMessage('clips');
    expect(text()).toBeNull();
  });

  it('uno largo dura lo que se tarda en leerlo', () => {
    expect(readingTime('Listo')).toBe(4000);
    expect(readingTime('x'.repeat(200))).toBe(13500);
  });
});

describe('campana de la cabecera', () => {
  it('sale cuando hay notificaciones, avisa de un error nuevo y abre el centro', async () => {
    const notifications = TestBed.inject(NotificationsCenterService);
    const fixture = TestBed.createComponent(HeaderNoticesComponent);
    fixture.detectChanges();
    const bell = () => (fixture.nativeElement as HTMLElement).querySelector<HTMLButtonElement>('.bell');
    expect(bell()).toBeNull();
    notifications.addNotification({ type: NotificationType.Error, title: 'x' });
    await tick();
    fixture.detectChanges();
    expect(bell()!.textContent).toContain('1');
    expect(bell()!.classList).toContain('alert');
    bell()!.click();
    fixture.detectChanges();
    expect(bell()!.getAttribute('aria-expanded')).toBe('true');
  });
});
