import { Injectable, NgZone, inject } from '@angular/core';
import { Subscription } from 'rxjs';
import { isMacOs } from '../libs/platform';
import { ShortcutDescriptor as MatcherDescriptor, Shortcuts } from '../libs/shortcuts';
import { DefaultShortcuts, NonThrottledShortcuts } from '../models/shortcuts/shortcut-layout.model';
import { Scope } from '../models/shortcuts/shortcut.model';
import { blurActiveElement, isActiveElementInput } from '../utils/ui.utils';
import { isEqual, uniqWith } from '../utils/object.utils';
import type { AppSettings } from './local-storage/app-local-storage';
import { LocalStorageService } from './local-storage/local-storage.service';
import { generateShortcutFromEvent, generateShortcutSequence, Shortcut } from './shortcut-service.utils';

export type ShortcutAction = keyof typeof DefaultShortcuts;

/** Lo que registra un componente: que accion y que hacer cuando se aprieta. */
export interface ActionDescriptor {
  shortcut: ShortcutAction;
  handler: (event: KeyboardEvent) => void;
}

interface PausedShortcut {
  shortcut: Shortcut;
  isPaused: (event: KeyboardEvent) => boolean;
}

/**
 * Atajos de teclado por niveles (inspirado en el ShortcutService de Metrica):
 *   - global: siempre activos;
 *   - scope: los del modulo enfocado (organizer, timeline, ...);
 *   - componente: los de un componente puntual.
 * Si dos niveles usan la misma tecla gana el mas especifico (el global queda
 * suprimido mientras tanto). Las teclas salen de las preferencias del usuario.
 */
@Injectable({ providedIn: 'root' })
export class ShortcutService {
  private readonly _localStorageService = inject(LocalStorageService);
  private readonly _ngZone = inject(NgZone);
  private readonly _shortcuts = new Shortcuts({ shouldHandleEvent: (event) => this.shouldHandleEvent(event) });
  private readonly _enabledScopes: Scope[] = [Scope.Global];
  private readonly _enabledComponentIds: string[] = [];
  private readonly _descriptorsByScope = new Map<Scope, MatcherDescriptor[]>();
  private readonly _descriptorsByComponentId = new Map<string, MatcherDescriptor[]>();
  private readonly _suppressedGlobalByScope = new Map<Scope, MatcherDescriptor[]>();
  private readonly _suppressedByComponentId = new Map<string, MatcherDescriptor[]>();
  private _pausedShortcuts: PausedShortcut[] = [];
  private _isShortcutsActive = true;
  private _appSettings: AppSettings | null = null;
  private _subscription: Subscription | null = null;

  setup(): void {
    this.start();
    // Un solo listener en `window` (despues del de `document`): maneja Escape
    // y Alt/AltGr. Fuera de la zona de Angular para no disparar deteccion de
    // cambios por cada tecla.
    this._ngZone.runOutsideAngular(() => window.addEventListener('keydown', this._handleGlobalKeydown));
    this._subscription = this._localStorageService.app.data$.subscribe((appSettings) => (this._appSettings = appSettings));
  }

  tearDown(): void {
    this.stop();
    window.removeEventListener('keydown', this._handleGlobalKeydown);
    this._subscription?.unsubscribe();
    this._subscription = null;
  }

  getDescriptors(): readonly MatcherDescriptor[] {
    return this._shortcuts.get();
  }

  /** Registra atajos en uno o mas scopes. Devuelve lo agregado (para `removeByScopes`). */
  addByScopes(scopes: Scope[], descriptors: ActionDescriptor[]): Map<Scope, MatcherDescriptor[]> {
    const added = new Map<Scope, MatcherDescriptor[]>();
    const shortcutDescriptors = this._generateShortcutDescriptors(descriptors);
    for (const scope of scopes) {
      const existing = this._descriptorsByScope.get(scope) ?? [];
      this._warnDuplicates(existing, shortcutDescriptors, `scope ${scope}`);
      this._descriptorsByScope.set(scope, [...existing, ...shortcutDescriptors]);
      if (this._enabledScopes.includes(scope)) {
        this._shortcuts.add(shortcutDescriptors);
      }
      added.set(scope, shortcutDescriptors);
    }
    return added;
  }

  addByComponentId(componentId: string, descriptors: ActionDescriptor[]): void {
    const shortcutDescriptors = this._generateShortcutDescriptors(descriptors);
    const existing = this._descriptorsByComponentId.get(componentId) ?? [];
    this._warnDuplicates(existing, shortcutDescriptors, `component ${componentId}`);
    this._descriptorsByComponentId.set(componentId, [...existing, ...shortcutDescriptors]);
    if (this._enabledComponentIds.includes(componentId)) {
      this._shortcuts.add(shortcutDescriptors);
    }
  }

  removeByScopes(descriptorsByScope: Map<Scope, MatcherDescriptor[]>): void {
    for (const [scope, shortcutDescriptors] of descriptorsByScope) {
      const scopeDescriptors = this._descriptorsByScope.get(scope);
      if (!scopeDescriptors) {
        continue;
      }
      for (const descriptor of shortcutDescriptors) {
        const index = scopeDescriptors.indexOf(descriptor);
        if (index >= 0) {
          scopeDescriptors.splice(index, 1);
        }
      }
      if (this._enabledScopes.includes(scope)) {
        this._shortcuts.remove(shortcutDescriptors);
      }
      // Los que estaban en pausa no vuelven cuando se cierre quien los pausó.
      for (const store of [this._suppressedGlobalByScope, this._suppressedByComponentId] as Map<unknown, MatcherDescriptor[]>[]) {
        for (const [key, suppressed] of store) store.set(key, suppressed.filter((v) => !shortcutDescriptors.includes(v)));
      }
    }
  }

  /** Saca atajos de un componente; si no le quedan, el componente deja de estar registrado. */
  removeByComponentId(componentId: string, descriptors: ActionDescriptor[]): void {
    const componentDescriptors = this._descriptorsByComponentId.get(componentId);
    if (!componentDescriptors) {
      return;
    }
    // Se comparan por la tecla, pero se sacan los descriptores guardados (son
    // los que tiene el detector).
    const toRemove: MatcherDescriptor[] = [];
    for (const generated of this._generateShortcutDescriptors(descriptors)) {
      const index = componentDescriptors.findIndex((d) => d.shortcut === generated.shortcut);
      if (index >= 0) {
        toRemove.push(...componentDescriptors.splice(index, 1));
      }
    }
    if (this._enabledComponentIds.includes(componentId) && toRemove.length > 0) {
      this._shortcuts.remove(toRemove);
    }
    if (componentDescriptors.length === 0) {
      const index = this._enabledComponentIds.indexOf(componentId);
      if (index >= 0) {
        this._enabledComponentIds.splice(index, 1);
        this._restoreSuppressed(this._suppressedByComponentId, componentId);
      }
      this._descriptorsByComponentId.delete(componentId);
    }
  }

  /** Activa un scope; con `disableOthers` apaga los demas (menos el global). Devuelve los apagados. */
  enableScope(scope: Scope, disableOthers: boolean): Scope[] {
    const scopesToDisable = disableOthers ? this._enabledScopes.filter((v) => v !== scope && v !== Scope.Global) : [];
    if (!this._descriptorsByScope.has(scope) && disableOthers) {
      scopesToDisable.forEach((v) => this.disableScope(v));
      return scopesToDisable;
    }
    if (this._enabledScopes.includes(scope)) {
      return [];
    }
    scopesToDisable.forEach((v) => this.disableScope(v));
    const descriptors = this._descriptorsByScope.get(scope) ?? [];
    this._shortcuts.add(descriptors);
    this._enabledScopes.push(scope);
    if (scope !== Scope.Global) {
      this._suppressGlobal(this._suppressedGlobalByScope, scope, descriptors);
    }
    return scopesToDisable;
  }

  enableComponentId(componentId: string, disableOthers: boolean): string[] {
    const componentIdsToDisable = disableOthers ? this._enabledComponentIds.filter((v) => v !== componentId) : [];
    if (!this._descriptorsByComponentId.has(componentId)) {
      if (disableOthers) {
        componentIdsToDisable.forEach((v) => this.disableComponentId(v));
        return componentIdsToDisable;
      }
      return [];
    }
    if (this._enabledComponentIds.includes(componentId)) {
      return [];
    }
    componentIdsToDisable.forEach((v) => this.disableComponentId(v));
    const descriptors = this._descriptorsByComponentId.get(componentId)!;
    this._shortcuts.add(descriptors);
    this._enabledComponentIds.push(componentId);
    this._suppressGlobal(this._suppressedByComponentId, componentId, descriptors);
    return componentIdsToDisable;
  }

  disableScope(scope: Scope): void {
    const descriptors = this._descriptorsByScope.get(scope);
    if (!descriptors || !this._enabledScopes.includes(scope)) {
      return;
    }
    this._shortcuts.remove(descriptors);
    this._enabledScopes.splice(this._enabledScopes.indexOf(scope), 1);
    this._restoreSuppressed(this._suppressedGlobalByScope, scope);
  }

  disableComponentId(componentId: string): void {
    const descriptors = this._descriptorsByComponentId.get(componentId);
    if (!descriptors || !this._enabledComponentIds.includes(componentId)) {
      return;
    }
    this._shortcuts.remove(descriptors);
    this._enabledComponentIds.splice(this._enabledComponentIds.indexOf(componentId), 1);
    this._restoreSuppressed(this._suppressedByComponentId, componentId);
  }

  enableScopes(scopes: Scope[], disableOthers: boolean): void {
    if (disableOthers) {
      this.disableScopes();
    }
    scopes.forEach((v) => this.enableScope(v, false));
  }

  enableComponentIds(componentIds: string[], disableOthers: boolean): void {
    if (disableOthers) {
      this.disableComponentIds();
    }
    componentIds.forEach((v) => this.enableComponentId(v, false));
  }

  /** Apaga todos los scopes menos el global. Devuelve cuales estaban (para restaurarlos). */
  disableScopes(): Scope[] {
    const disabled = this._enabledScopes.filter((v) => v !== Scope.Global);
    disabled.forEach((v) => this.disableScope(v));
    return disabled;
  }

  disableComponentIds(): string[] {
    const disabled = [...this._enabledComponentIds];
    disabled.forEach((v) => this.disableComponentId(v));
    return disabled;
  }

  /** Pausa atajos puntuales (mientras `isPaused(event)` diga que si). */
  pauseShortcuts(shortcuts: Shortcut[], isPaused: (event: KeyboardEvent) => boolean = () => true): void {
    if (shortcuts.length === 0) {
      return;
    }
    this._pausedShortcuts = uniqWith([...this._pausedShortcuts, ...shortcuts.map((shortcut) => ({ shortcut, isPaused }))], (a, b) => isEqual(a.shortcut, b.shortcut));
  }

  resumeShortcuts(shortcuts: Shortcut[]): void {
    if (shortcuts.length === 0) {
      return;
    }
    this._pausedShortcuts = this._pausedShortcuts.filter((v) => !shortcuts.some((w) => isEqual(v.shortcut, w)));
  }

  start(): void {
    this._shortcuts.start();
    this._isShortcutsActive = true;
  }

  stop(): void {
    this._isShortcutsActive = false;
    this._shortcuts.stop();
  }

  get isActive(): boolean {
    return this._isShortcutsActive;
  }

  /** Mientras se escribe en un input no hay atajos; tampoco los pausados. */
  shouldHandleEvent(event: KeyboardEvent): boolean {
    if (!event.type.startsWith('key')) {
      return false;
    }
    if (event.type === 'keydown' && isActiveElementInput()) {
      return false;
    }
    if (this._pausedShortcuts.length === 0) {
      return true;
    }
    const shortcut = generateShortcutFromEvent(event);
    return !this._pausedShortcuts.some((v) => isEqual(v.shortcut, shortcut) && v.isPaused(event));
  }

  /** Procesa un evento a mano (tests o ventanas sin listener). */
  handleKeydown(event: KeyboardEvent): boolean {
    return this._shortcuts.handle(event) || this._handleAltKeyFallback(event);
  }

  private _generateShortcutDescriptors(descriptors: ActionDescriptor[]): MatcherDescriptor[] {
    const shortcuts = (this._appSettings?.shortcuts ?? DefaultShortcuts) as Record<string, Shortcut[]>;
    return descriptors.flatMap((descriptor) => {
      // Los de NonThrottledShortcuts (avanzar frame, zoom...) se repiten al
      // mantener la tecla; el resto se dispara una vez por pulsacion.
      const allowRepeat = (NonThrottledShortcuts as string[]).includes(descriptor.shortcut);
      // La tecla se consume siempre (también la repetición que se ignora).
      const handler = (event: KeyboardEvent): void => {
        if (allowRepeat || !event?.repeat) descriptor.handler(event);
      };
      return (shortcuts[descriptor.shortcut] ?? []).map((shortcut) => ({ shortcut: generateShortcutSequence(shortcut), handler, consume: true }));
    });
  }

  private _warnDuplicates(existing: MatcherDescriptor[], added: MatcherDescriptor[], where: string): void {
    const addedShortcuts = added.map((w) => w.shortcut);
    existing.filter((v) => addedShortcuts.includes(v.shortcut)).forEach((v) => console.warn(`Shortcut ${v.shortcut} from ${where} is duplicated.`));
  }

  /** Mientras `key` esta activo, saca los globales que usan sus mismas teclas. */
  private _suppressGlobal<K>(store: Map<K, MatcherDescriptor[]>, key: K, descriptors: MatcherDescriptor[]): void {
    const globalDescriptors = this._descriptorsByScope.get(Scope.Global);
    if (!globalDescriptors) {
      return;
    }
    const keys = new Set(descriptors.map((d) => d.shortcut));
    const alreadySuppressed = new Set([...this._suppressedGlobalByScope.values(), ...this._suppressedByComponentId.values()].flat());
    const toSuppress = globalDescriptors.filter((d) => keys.has(d.shortcut) && !alreadySuppressed.has(d));
    if (toSuppress.length > 0) {
      this._shortcuts.remove(toSuppress);
      store.set(key, toSuppress);
    }
  }

  private _restoreSuppressed<K>(store: Map<K, MatcherDescriptor[]>, key: K): void {
    const suppressed = store.get(key);
    if (suppressed) {
      this._shortcuts.add(suppressed);
      store.delete(key);
    }
  }

  /** Escape saca el foco (si nadie lo uso); Alt/AltGr se resuelven por tecla fisica. */
  private readonly _handleGlobalKeydown = (event: KeyboardEvent): void => {
    if (this._handleAltKeyFallback(event)) {
      return;
    }
    if (event.key === 'Escape' && !event.defaultPrevented) {
      blurActiveElement();
    }
  };

  /**
   * Con Alt (o AltGr) el teclado cambia el caracter (AltGr+E = '€', Option+F = 'ƒ')
   * y el atajo no coincide: se reintenta con la tecla fisica (event.code).
   */
  private _handleAltKeyFallback(event: KeyboardEvent): boolean {
    if (!this._isShortcutsActive || isActiveElementInput() || event.repeat) {
      return false;
    }
    const isAltGraph = event.getModifierState?.('AltGraph') ?? false;
    if (!event.altKey && !isAltGraph) {
      return false;
    }
    if (!this.shouldHandleEvent(event)) {
      return false;
    }
    const physicalKey = physicalKeyFromCode(event.code);
    if (!physicalKey) {
      return false;
    }
    const hasCmdOrCtrl = isMacOs ? event.metaKey : event.ctrlKey || isAltGraph;
    const parts = [...(hasCmdOrCtrl ? ['CmdOrCtrl'] : []), 'Alt', ...(event.shiftKey ? ['Shift'] : []), physicalKey];
    const descriptor = this._shortcuts.get().find((d) => d.shortcut === parts.join('+'));
    if (!descriptor) {
      return false;
    }
    this._ngZone.run(() => descriptor.handler(event));
    event.preventDefault();
    event.stopImmediatePropagation();
    return true;
  }
}

/** 'KeyA' -> 'A', 'Digit5' -> '5'; el resto no. */
export function physicalKeyFromCode(code: string): string | undefined {
  if (code?.startsWith('Key') && code.length === 4) {
    return code[3];
  }
  if (code?.startsWith('Digit') && code.length === 6) {
    return code[5];
  }
  return undefined;
}
