// Detector de atajos de teclado (reemplaza la libreria `shortcuts` que usa
// Metrica). Formato de un atajo: modificadores y tecla unidos con '+', ej.
// 'CmdOrCtrl+Shift+Z', 'Alt+Left', 'Space', 'NumpadAdd'. CmdOrCtrl es Cmd en
// macOS y Ctrl en el resto.
import { isMacOs } from './platform';

export interface ShortcutDescriptor {
  shortcut: string;
  /** Devolver true = manejado: no se prueban mas atajos y se corta la propagacion. */
  handler: (event: KeyboardEvent) => boolean | void;
  /** Si es true, el atajo siempre se da por manejado, devuelva lo que devuelva el manejador. */
  consume?: boolean;
}

export interface ShortcutsOptions {
  /** Si devuelve false, el evento se ignora (ej. escribiendo en un input). */
  shouldHandleEvent?: (event: KeyboardEvent) => boolean;
  /** Donde escuchar (por defecto `document`). */
  target?: Pick<Document, 'addEventListener' | 'removeEventListener'>;
  isMac?: boolean;
}

const KeyMapping: Record<string, string> = {
  ' ': 'Space',
  ArrowLeft: 'Left',
  ArrowRight: 'Right',
  ArrowUp: 'Up',
  ArrowDown: 'Down',
  Esc: 'Escape',
  Del: 'Delete',
};

interface ParsedShortcut {
  cmdOrCtrl: boolean;
  alt: boolean;
  shift: boolean;
  key: string;
}

export function parseShortcut(shortcut: string, isMac = isMacOs): ParsedShortcut {
  // La tecla '+' se escribe como ultimo elemento: 'CmdOrCtrl++' -> ['CmdOrCtrl', '', ''].
  const parts = shortcut.endsWith('++') || shortcut === '+' ? [...shortcut.slice(0, -2).split('+').filter(Boolean), '+'] : shortcut.split('+');
  const key = parts[parts.length - 1];
  const modifiers = parts.slice(0, -1).map((v) => v.toLowerCase());
  const has = (...names: string[]) => modifiers.some((m) => names.includes(m));
  return {
    cmdOrCtrl: has('cmdorctrl', isMac ? 'cmd' : 'ctrl', isMac ? 'meta' : 'control', isMac ? 'command' : 'ctrl'),
    alt: has('alt', 'option'),
    shift: has('shift'),
    key: key.length === 1 ? key.toUpperCase() : key,
  };
}

/** Nombres con los que un evento puede coincidir con la tecla de un atajo. */
export function eventKeyNames(event: Pick<KeyboardEvent, 'key' | 'code'>): string[] {
  const names = new Set<string>();
  if (event.key) {
    const mapped = KeyMapping[event.key] ?? event.key;
    names.add(mapped.length === 1 ? mapped.toUpperCase() : mapped);
  }
  if (event.code?.startsWith('Numpad')) {
    names.add(event.code);
  }
  return [...names];
}

export function shortcutMatches(shortcut: string | ParsedShortcut, event: KeyboardEvent, isMac = isMacOs): boolean {
  const parsed = typeof shortcut === 'string' ? parseShortcut(shortcut, isMac) : shortcut;
  const keyNames = eventKeyNames(event);
  if (!keyNames.includes(parsed.key)) {
    return false;
  }
  const cmdOrCtrl = isMac ? event.metaKey : event.ctrlKey;
  const otherCommandKey = isMac ? event.ctrlKey : event.metaKey;
  // Simbolos como '+' o '?' necesitan Shift segun el teclado: si el atajo no
  // pide Shift, no se exige que no este apretado.
  const isSymbol = parsed.key.length === 1 && !/[A-Z0-9]/.test(parsed.key);
  const shiftOk = parsed.shift ? event.shiftKey : isSymbol || !event.shiftKey;
  return cmdOrCtrl === parsed.cmdOrCtrl && !otherCommandKey && event.altKey === parsed.alt && shiftOk;
}

export class Shortcuts {
  private _descriptors: ShortcutDescriptor[] = [];
  private _parsed = new Map<ShortcutDescriptor, ParsedShortcut>();
  private _listening = false;
  private readonly _target: Pick<Document, 'addEventListener' | 'removeEventListener'>;
  private readonly _isMac: boolean;

  constructor(private readonly _options: ShortcutsOptions = {}) {
    this._target = _options.target ?? document;
    this._isMac = _options.isMac ?? isMacOs;
  }

  get(): readonly ShortcutDescriptor[] {
    return this._descriptors;
  }

  add(descriptors: readonly ShortcutDescriptor[]): void {
    for (const descriptor of descriptors) {
      this._descriptors.push(descriptor);
      this._parsed.set(descriptor, parseShortcut(descriptor.shortcut, this._isMac));
    }
  }

  /** Saca por identidad del descriptor (o, si no esta, por atajo + handler). */
  remove(descriptors: readonly ShortcutDescriptor[]): void {
    for (const descriptor of descriptors) {
      let index = this._descriptors.indexOf(descriptor);
      if (index < 0) {
        index = this._descriptors.findIndex((d) => d.shortcut === descriptor.shortcut && d.handler === descriptor.handler);
      }
      if (index >= 0) {
        this._parsed.delete(this._descriptors[index]);
        this._descriptors.splice(index, 1);
      }
    }
  }

  reset(): void {
    this._descriptors = [];
    this._parsed.clear();
  }

  start(): void {
    if (!this._listening) {
      this._target.addEventListener('keydown', this._onKeydown as EventListener);
      this._listening = true;
    }
  }

  stop(): void {
    if (this._listening) {
      this._target.removeEventListener('keydown', this._onKeydown as EventListener);
      this._listening = false;
    }
  }

  /** Procesa un evento (lo usa el listener; publico para tests). */
  handle(event: KeyboardEvent): boolean {
    if (this._options.shouldHandleEvent && !this._options.shouldHandleEvent(event)) {
      return false;
    }
    // Los agregados ultimo tienen prioridad.
    for (let i = this._descriptors.length - 1; i >= 0; i -= 1) {
      const descriptor = this._descriptors[i];
      if (!shortcutMatches(this._parsed.get(descriptor)!, event, this._isMac)) {
        continue;
      }
      const handled = descriptor.handler(event) === true;
      if (handled || descriptor.consume) {
        event.preventDefault();
        event.stopImmediatePropagation();
        return true;
      }
    }
    return false;
  }

  private readonly _onKeydown = (event: KeyboardEvent): void => {
    this.handle(event);
  };
}
