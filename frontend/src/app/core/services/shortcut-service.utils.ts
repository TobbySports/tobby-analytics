import { isMacOs } from '../libs/platform';

/** Un atajo guardado en preferencias: teclas + modificadores. */
export interface Shortcut {
  keys: string[];
  modifiers: { control: boolean; alt: boolean; shift: boolean };
}

const ModifierKeys = ['CmdOrCtrl', 'Alt', 'Shift', 'Meta', 'Control'];
// Teclas que no se pueden asignar solas al grabar un atajo.
const ForbiddenKeys = ['Enter', 'Tab', 'Escape', 'Delete', 'Backspace', 'Left', 'Right', 'Up', 'Down'];
const KeyMapping: Record<string, string> = { ' ': 'Space', ArrowLeft: 'Left', ArrowRight: 'Right', ArrowUp: 'Up', ArrowDown: 'Down' };

function capitalize(text: string): string {
  return text[0].toUpperCase() + text.slice(1);
}

/** Atajo a partir de lo que el usuario aprieta (pantalla de configurar atajos). */
export function generateShortcutFromEvent(event: Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'altKey' | 'shiftKey'>): Shortcut {
  const keys: string[] = [];
  const key = capitalize(event.key);
  if (![...ModifierKeys, ...ForbiddenKeys].includes(key)) {
    keys.push(KeyMapping[key] ?? key);
  }
  return { keys, modifiers: { control: event.ctrlKey, alt: event.altKey, shift: event.shiftKey } };
}

/** 'CmdOrCtrl+Alt+K' -> atajo. */
export function generateShortcutFromSequence(sequence: string): Shortcut {
  const parts = sequence.split('+');
  return {
    keys: [parts[parts.length - 1]],
    modifiers: { control: parts.includes('CmdOrCtrl'), alt: parts.includes('Alt'), shift: parts.includes('Shift') },
  };
}

/** Atajo -> 'CmdOrCtrl+Alt+Shift+K' (formato del detector). */
export function generateShortcutSequence(shortcut: Shortcut): string {
  const parts: string[] = [];
  if (shortcut.modifiers.control) {
    parts.push('CmdOrCtrl');
  }
  if (shortcut.modifiers.alt) {
    parts.push('Alt');
  }
  if (shortcut.modifiers.shift) {
    parts.push('Shift');
  }
  return [...parts, ...shortcut.keys].join('+');
}

/** Texto libre ('ctrl + shift + a', 'Cmd+Space') -> formato interno ('CmdOrCtrl+Shift+A'). */
export function generateShortcutSequenceFromString(shortcut: string): string {
  const keys: string[] = [];
  const addOnce = (key: string) => {
    if (!keys.includes(key)) {
      keys.push(key);
    }
  };
  for (const part of shortcut.split('+')) {
    const trimmed = part.trim().toLowerCase();
    if (!trimmed) {
      continue;
    }
    if (trimmed === 'cmd' || trimmed === 'ctrl') {
      addOnce('CmdOrCtrl');
    } else if (trimmed === 'alt') {
      addOnce('Alt');
    } else if (trimmed === 'shift') {
      addOnce('Shift');
    } else {
      const key = capitalize(trimmed);
      if (![...ModifierKeys, ...ForbiddenKeys].includes(key)) {
        keys.push(KeyMapping[key] ?? key);
      }
    }
  }
  return keys.join('+');
}

/** Texto para mostrar: '⌘+⇧+Z' en macOS, 'Ctrl+⇧+Z' en Windows. */
export function generateShortcutTooltip(shortcuts: readonly Shortcut[], isMac = isMacOs): string {
  const shortcut = shortcuts[0];
  if (!shortcut) {
    return '';
  }
  const parts: string[] = [];
  if (shortcut.modifiers.control) {
    parts.push(isMac ? '⌘' : 'Ctrl');
  }
  if (shortcut.modifiers.alt) {
    parts.push(isMac ? '⌥' : 'Alt');
  }
  if (shortcut.modifiers.shift) {
    parts.push('⇧');
  }
  return [...parts, ...shortcut.keys].join('+');
}

export function generateTooltipFromSequence(sequence: string, isMac = isMacOs): string {
  return generateShortcutTooltip([generateShortcutFromSequence(sequence)], isMac);
}

/** 'ctrl+shift+k' contra un evento (modificadores exactos). */
export function shortcutStringMatchesEvent(shortcutString: string, event: Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'shiftKey' | 'metaKey' | 'altKey'>): boolean {
  let key = '';
  let ctrlKey = false;
  let shiftKey = false;
  let metaKey = false;
  let altKey = false;
  for (const raw of shortcutString.split('+')) {
    const part = raw.trim().toLowerCase();
    if (part === 'ctrl' || part === 'control') {
      ctrlKey = true;
    } else if (part === 'shift') {
      shiftKey = true;
    } else if (part === 'meta') {
      metaKey = true;
    } else if (part === 'alt') {
      altKey = true;
    } else {
      key = part;
    }
  }
  return !!key && key === event.key.toLowerCase() && ctrlKey === event.ctrlKey && shiftKey === event.shiftKey && metaKey === event.metaKey && altKey === event.altKey;
}

/** Un atajo guardado contra un evento. */
export function shortcutMatchesEvent(shortcut: Shortcut, event: Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'altKey' | 'shiftKey' | 'metaKey'>): boolean {
  return (
    shortcut.keys.some((key) => key.toLowerCase() === event.key.toLowerCase()) &&
    shortcut.modifiers.control === event.ctrlKey &&
    shortcut.modifiers.alt === event.altKey &&
    shortcut.modifiers.shift === event.shiftKey &&
    !event.metaKey
  );
}
