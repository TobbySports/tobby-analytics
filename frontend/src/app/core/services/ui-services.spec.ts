import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { firstValueFrom } from 'rxjs';
import { createFakeTauri, FakeTauri } from '../testing/fake-tauri';

const tauri = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock('@tauri-apps/api/core', async () => ({ invoke: tauri.invoke, Channel: (await import('../testing/fake-tauri')).FakeChannel }));
vi.mock('@tauri-apps/api/event', () => ({ emit: vi.fn(async () => {}), listen: vi.fn(async () => () => {}) }));

import { ActionPopupType } from '../models/blocking-popup/blocking-popup.model';
import { ComponentType } from '../models/flexible-layout/component-type.model';
import { HintCollectionType, HintType } from '../models/hint.model';
import { Axis, PositionSide } from '../models/position.model';
import { BlockingPopupService } from './blocking-popup.service';
import { getPositionBasedOnAxis, HINT_LAYOUT_CONTROLLER, HintService } from './hint.service';
import { LanguageService, TRANSLATION_LOADER } from './language.service';
import { LOCAL_STORAGE_WINDOW_CHANNEL, LocalStorageService } from './local-storage/local-storage.service';
import { UserActionService } from './user-action.service';

let fake: FakeTauri;

async function setup(providers: any[] = []): Promise<LocalStorageService> {
  fake = createFakeTauri();
  fake.storage.set('auth', { user: { _id: 'u1' } });
  tauri.invoke.mockReset();
  tauri.invoke.mockImplementation(fake.invoke);
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({ providers: [{ provide: LOCAL_STORAGE_WINDOW_CHANNEL, useValue: null }, ...providers] });
  const localStorage = TestBed.inject(LocalStorageService);
  await localStorage.setup(true);
  return localStorage;
}

describe('LanguageService', () => {
  const tables: Record<string, any> = {
    en: { hello: 'Hello {{name}}', only: { en: 'English only' } },
    es: { hello: 'Hola {{name}}' },
  };

  it('traduce con parametros, cae a ingles y si no a la clave', async () => {
    const localStorage = await setup([{ provide: TRANSLATION_LOADER, useValue: async (l: string) => tables[l] ?? {} }]);
    const language = TestBed.inject(LanguageService);
    await language.setup(true);
    // Tobby arranca en español.
    expect(language.currentLocale).toBe('es');
    expect(language.translate({ key: 'hello', params: { name: 'Eyner' } })).toBe('Hola Eyner');
    expect(language.translate('only.en')).toBe('English only');
    expect(language.translate('no.existe')).toBe('no.existe');
    expect(language.translateToEnglish({ key: 'hello', params: { name: 'X' } })).toBe('Hello X');
    expect(await firstValueFrom(language.direction$)).toBe('ltr');

    await language.selectLanguage('en');
    expect(language.currentLocale).toBe('en');
    expect(localStorage.app.data.languageLocale).toBe('en');
    expect(language.translate({ key: 'hello', params: { name: 'Eyner' } })).toBe('Hello Eyner');

    await language.selectLanguage('xx');
    expect(language.currentLocale).toBe('en');
    language.tearDown();
  });

  it('sigue al idioma guardado en preferencias', async () => {
    fake = createFakeTauri();
    const localStorage = await setup([{ provide: TRANSLATION_LOADER, useValue: async (l: string) => tables[l] ?? {} }]);
    const language = TestBed.inject(LanguageService);
    await language.setup(true);
    localStorage.app.setLanguage('es');
    await vi.waitFor(() => expect(language.currentLocale).toBe('es'));
    language.tearDown();
  });
});

describe('HintService', () => {
  let anchor: HTMLElement;
  beforeEach(() => {
    anchor = document.createElement('button');
    anchor.id = 'importMediaHintAnchor';
    document.body.appendChild(anchor);
  });
  afterEach(() => anchor.remove());

  it('muestra, resalta y cierra; Escape cierra, Enter avanza', async () => {
    const layout = { focusModule: vi.fn(async (m: ComponentType) => `foco:${m}`), releaseModule: vi.fn() };
    await setup([{ provide: HINT_LAYOUT_CONTROLLER, useValue: layout }]);
    const hints = TestBed.inject(HintService);
    hints.setup();

    const hint = await hints.createAndPresentHint({ type: HintType.ImportMedia, showHighlightCircle: true, focusModule: true });
    expect(hint?.target).not.toBe(anchor);
    expect(document.body.contains(hint!.highlightCircle!)).toBe(true);
    expect(layout.focusModule).toHaveBeenCalledWith(ComponentType.Organizer);
    expect((await firstValueFrom(hints.visibleHints$)).map((v) => v.id)).toEqual([hint!.id]);

    const onEnter = vi.fn();
    hints.registerEnterHandler(hint!.id, onEnter);
    hints.handleKeydown(hint!.id, new KeyboardEvent('keydown', { key: 'Enter' }));
    expect(onEnter).toHaveBeenCalled();

    hints.handleKeydown(hint!.id, new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(hints.isVisible(hint!.id)).toBe(false);
    expect(document.body.contains(hint!.highlightCircle!)).toBe(false);
    expect(layout.releaseModule).toHaveBeenCalledWith('foco:organizer');
    hints.tearDown();
  });

  it('respeta "no mostrar mas" y espera a que no haya popup bloqueante', async () => {
    await setup();
    const hints = TestBed.inject(HintService);
    hints.setup();
    hints.setDontShowAgain(true, HintCollectionType.OpenClip);
    expect(await hints.presentCollection(HintCollectionType.OpenClip)).toBeNull();

    const popups = TestBed.inject(BlockingPopupService);
    const popup = popups.showActionPopup(ActionPopupType.ConfirmAction);
    let shown = false;
    const pending = hints.createAndPresentHint({ type: HintType.ImportMedia }).then(() => (shown = true));
    await Promise.resolve();
    expect(shown).toBe(false);
    popups.hideBlockingPopup(ActionPopupType.ConfirmAction);
    await popup;
    await pending;
    expect(shown).toBe(true);
    hints.tearDown();
  });

  it('elige el lado segun la posicion del elemento en la pantalla', () => {
    const at = (left: number, top: number, width = 10) => ({ getBoundingClientRect: () => ({ left, top, width, height: 10 }) }) as Element;
    expect(getPositionBasedOnAxis(at(0, 0), Axis.Y)).toBe(PositionSide.Bottom);
    expect(getPositionBasedOnAxis(at(0, window.innerHeight), Axis.Y)).toBe(PositionSide.Top);
    expect(getPositionBasedOnAxis(at(0, 0), Axis.X)).toBe(PositionSide.Right);
    expect(getPositionBasedOnAxis(at(window.innerWidth - 20, 0), Axis.X)).toBe(PositionSide.Left);
    expect(getPositionBasedOnAxis(at(0, 0, window.innerWidth), Axis.X)).toBe(PositionSide.Top);
  });
});

describe('UserActionService', () => {
  it('bloquea mouse con una capa, teclado y atajos; y los devuelve', async () => {
    await setup();
    const userAction = TestBed.inject(UserActionService);
    const before = document.body.children.length;
    userAction.disableUserActions();
    expect(document.body.children.length).toBe(before + 1);
    expect(userAction.shortcutsEnabled).toBe(false);

    const event = new KeyboardEvent('keydown', { key: 'a', cancelable: true });
    document.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);

    userAction.enableUserActions();
    expect(document.body.children.length).toBe(before);
    expect(userAction.mouseActionsEnabled && userAction.keyboardActionsEnabled && userAction.shortcutsEnabled).toBe(true);
    const free = new KeyboardEvent('keydown', { key: 'a', cancelable: true });
    document.dispatchEvent(free);
    expect(free.defaultPrevented).toBe(false);
  });
});
