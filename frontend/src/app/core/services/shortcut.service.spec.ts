import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { createFakeTauri } from '../testing/fake-tauri';

const tauri = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock('@tauri-apps/api/core', async () => ({ invoke: tauri.invoke, Channel: (await import('../testing/fake-tauri')).FakeChannel }));
vi.mock('@tauri-apps/api/event', () => ({ emit: vi.fn(async () => {}), listen: vi.fn(async () => () => {}) }));

import { eventKeyNames, parseShortcut, Shortcuts, shortcutMatches } from '../libs/shortcuts';
import { DefaultShortcuts } from '../models/shortcuts/shortcut-layout.model';
import { GeneralShortcutAction } from '../models/shortcuts/shortcut-actions.model';
import { Scope } from '../models/shortcuts/shortcut.model';
import { LOCAL_STORAGE_WINDOW_CHANNEL, LocalStorageService } from './local-storage/local-storage.service';
import {
  generateShortcutFromEvent,
  generateShortcutSequence,
  generateShortcutSequenceFromString,
  generateShortcutTooltip,
  generateTooltipFromSequence,
  shortcutMatchesEvent,
  shortcutStringMatchesEvent,
} from './shortcut-service.utils';
import { physicalKeyFromCode, ShortcutService } from './shortcut.service';

function key(k: string, init: Partial<KeyboardEventInit> = {}): KeyboardEvent {
  return new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...init });
}

describe('libs/shortcuts', () => {
  it('parsea y compara atajos (CmdOrCtrl segun plataforma)', () => {
    expect(parseShortcut('CmdOrCtrl+Shift+z', false)).toEqual({ cmdOrCtrl: true, alt: false, shift: true, key: 'Z' });
    expect(parseShortcut('CmdOrCtrl++', false).key).toBe('+');
    expect(shortcutMatches('CmdOrCtrl+Z', key('z', { ctrlKey: true }), false)).toBe(true);
    expect(shortcutMatches('CmdOrCtrl+Z', key('z', { metaKey: true }), false)).toBe(false);
    expect(shortcutMatches('CmdOrCtrl+Z', key('z', { metaKey: true }), true)).toBe(true);
    expect(shortcutMatches('Z', key('Z', { shiftKey: true }), false)).toBe(false);
    // Simbolos: Shift no importa si el atajo no lo pide ('+' necesita Shift en muchos teclados).
    expect(shortcutMatches('+', key('+', { shiftKey: true }), false)).toBe(true);
    expect(shortcutMatches('Space', key(' '), false)).toBe(true);
    expect(shortcutMatches('Left', key('ArrowLeft'), false)).toBe(true);
    expect(eventKeyNames({ key: '+', code: 'NumpadAdd' })).toEqual(['+', 'NumpadAdd']);
  });

  it('el ultimo agregado gana y devolver true corta la propagacion', () => {
    const shortcuts = new Shortcuts({ isMac: false, target: { addEventListener: vi.fn(), removeEventListener: vi.fn() } });
    const a = vi.fn(() => true);
    const b = vi.fn(() => true);
    shortcuts.add([{ shortcut: 'K', handler: a }]);
    shortcuts.add([{ shortcut: 'K', handler: b }]);
    const event = key('k');
    expect(shortcuts.handle(event)).toBe(true);
    expect(b).toHaveBeenCalled();
    expect(a).not.toHaveBeenCalled();
    expect(event.defaultPrevented).toBe(true);
    shortcuts.remove([{ shortcut: 'K', handler: b }]);
    shortcuts.handle(key('k'));
    expect(a).toHaveBeenCalled();
  });
});

describe('shortcut-service.utils', () => {
  it('genera atajos desde eventos, textos y secuencias', () => {
    expect(generateShortcutFromEvent({ key: 'a', ctrlKey: true, altKey: false, shiftKey: true })).toEqual({ keys: ['A'], modifiers: { control: true, alt: false, shift: true } });
    expect(generateShortcutFromEvent({ key: 'Control', ctrlKey: true, altKey: false, shiftKey: false }).keys).toEqual([]);
    expect(generateShortcutFromEvent({ key: 'Enter', ctrlKey: false, altKey: false, shiftKey: false }).keys).toEqual([]);
    expect(generateShortcutSequenceFromString('ctrl + shift + a')).toBe('CmdOrCtrl+Shift+A');
    expect(generateShortcutSequence({ keys: ['Z'], modifiers: { control: true, alt: true, shift: false } })).toBe('CmdOrCtrl+Alt+Z');
    expect(generateTooltipFromSequence('CmdOrCtrl+Shift+Z', false)).toBe('Ctrl+⇧+Z');
    expect(generateShortcutTooltip([{ keys: ['Z'], modifiers: { control: true, alt: true, shift: false } }], true)).toBe('⌘+⌥+Z');
    expect(generateShortcutTooltip([])).toBe('');
  });

  it('compara textos y atajos guardados contra eventos', () => {
    expect(shortcutStringMatchesEvent('ctrl+k', key('k', { ctrlKey: true }))).toBe(true);
    expect(shortcutStringMatchesEvent('ctrl+k', key('k'))).toBe(false);
    expect(shortcutMatchesEvent({ keys: ['Backspace'], modifiers: { control: false, alt: false, shift: false } }, key('Backspace'))).toBe(true);
    expect(physicalKeyFromCode('KeyE')).toBe('E');
    expect(physicalKeyFromCode('Digit7')).toBe('7');
    expect(physicalKeyFromCode('Enter')).toBeUndefined();
  });
});

describe('ShortcutService', () => {
  let service: ShortcutService;
  const action = GeneralShortcutAction.Undo;
  const undoEvent = () => {
    const shortcut = (DefaultShortcuts as any)[action][0];
    return key(shortcut.keys[0].toLowerCase(), { ctrlKey: shortcut.modifiers.control, altKey: shortcut.modifiers.alt, shiftKey: shortcut.modifiers.shift });
  };

  beforeEach(async () => {
    const fake = createFakeTauri();
    tauri.invoke.mockReset();
    tauri.invoke.mockImplementation(fake.invoke);
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({ providers: [{ provide: LOCAL_STORAGE_WINDOW_CHANNEL, useValue: null }] });
    await TestBed.inject(LocalStorageService).setup(true);
    service = TestBed.inject(ShortcutService);
    service.setup();
  });

  afterEach(() => service.tearDown());

  it('global siempre; un scope gana sobre el global mientras esta activo', () => {
    const global = vi.fn();
    const organizer = vi.fn();
    service.addByScopes([Scope.Global], [{ shortcut: action, handler: global }]);
    service.addByScopes([Scope.Organizer], [{ shortcut: action, handler: organizer }]);

    service.handleKeydown(undoEvent());
    expect(global).toHaveBeenCalledTimes(1);

    service.enableScope(Scope.Organizer, true);
    service.handleKeydown(undoEvent());
    expect(organizer).toHaveBeenCalledTimes(1);
    expect(global).toHaveBeenCalledTimes(1);

    service.disableScope(Scope.Organizer);
    service.handleKeydown(undoEvent());
    expect(global).toHaveBeenCalledTimes(2);
  });

  it('un componente gana sobre el global y al sacarlo vuelve el global', () => {
    const global = vi.fn();
    const component = vi.fn();
    service.addByScopes([Scope.Global], [{ shortcut: action, handler: global }]);
    service.addByComponentId('panel-1', [{ shortcut: action, handler: component }]);
    service.enableComponentId('panel-1', true);
    service.handleKeydown(undoEvent());
    expect(component).toHaveBeenCalledTimes(1);

    service.removeByComponentId('panel-1', [{ shortcut: action, handler: component }]);
    service.handleKeydown(undoEvent());
    expect(global).toHaveBeenCalledTimes(1);
    expect(service.enableComponentId('panel-1', false)).toEqual([]);
  });

  it('no dispara escribiendo en un input, ni pausado, ni al repetir la tecla', () => {
    const handler = vi.fn();
    service.addByScopes([Scope.Global], [{ shortcut: action, handler }]);

    const input = document.createElement('input');
    document.body.appendChild(input);
    input.focus();
    service.handleKeydown(undoEvent());
    input.remove();
    expect(handler).not.toHaveBeenCalled();

    const shortcut = (DefaultShortcuts as any)[action][0];
    service.pauseShortcuts([shortcut]);
    service.handleKeydown(undoEvent());
    expect(handler).not.toHaveBeenCalled();
    service.resumeShortcuts([shortcut]);

    const repeated = undoEvent();
    Object.defineProperty(repeated, 'repeat', { value: true });
    service.handleKeydown(repeated);
    expect(handler).not.toHaveBeenCalled();
    service.handleKeydown(undoEvent());
    expect(handler).toHaveBeenCalledTimes(1);
  });

  it('stop apaga los atajos', () => {
    service.stop();
    expect(service.isActive).toBe(false);
    service.start();
    expect(service.isActive).toBe(true);
  });
});

it('un atajo global quitado mientras otro lo tapaba no vuelve a responder', async () => {
  tauri.invoke.mockImplementation(createFakeTauri().invoke);
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({ providers: [{ provide: LOCAL_STORAGE_WINDOW_CHANNEL, useValue: null }] });
  await TestBed.inject(LocalStorageService).setup(true);
  const service = TestBed.inject(ShortcutService);
  service.setup();
  const handler = vi.fn();
  const added = service.addByScopes([Scope.Global], [{ shortcut: GeneralShortcutAction.CloseSelectedModule, handler }]);
  service.addByComponentId('panel', [{ shortcut: GeneralShortcutAction.CloseSelectedModule, handler: vi.fn() }]);
  service.enableComponentId('panel', false);
  service.removeByScopes(added);
  service.disableComponentId('panel');
  service.handleKeydown(key('w', { ctrlKey: true }));
  expect(handler).not.toHaveBeenCalled();
  service.tearDown();
});
