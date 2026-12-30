import { NgTemplateOutlet } from '@angular/common';
import { Component, DestroyRef, effect, untracked, ElementRef, HostListener, computed, inject, signal, viewChild } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { filter, switchMap } from 'rxjs';
import { Z_INDEX } from '../../constants/z-index.constants';
import { StudioState } from '../../services/studio-state';
import { ContextMenuSeparator, ContextMenuService, type ContextMenuElement } from '../../services/context-menu.service';
import { LanguageService, type Translation } from '../../services/language.service';
import { LocalStorageService } from '../../services/local-storage/local-storage.service';
import { generateShortcutTooltip } from '../../services/shortcut-service.utils';

/** Margen que el menú deja abajo. */
const BottomMarginPx = 8;

/** Corre el menú para que entre en la ventana. */
export function fitMenuPosition(x: number, y: number, width: number, height: number, viewportWidth: number, viewportHeight: number, bottomReserved = BottomMarginPx): { x: number; y: number; maxHeight: number } {
  const maxBottom = viewportHeight - bottomReserved;
  return {
    x: Math.max(0, Math.min(x, viewportWidth - width)),
    y: Math.max(0, Math.min(y, maxBottom - height)),
    maxHeight: maxBottom,
  };
}

/**
 * Elige un elemento con `keepOpen`: si todos los hermanos lo tienen son
 * opciones excluyentes (solo queda marcado este); si no, alterna la marca.
 */
export function toggleKeepOpen(siblings: readonly ContextMenuElement[], child: ContextMenuElement): void {
  if (siblings.every((s) => s.keepOpen || s.id === ContextMenuSeparator)) {
    siblings.forEach((s) => (s.checked = s.id === child.id));
  } else {
    child.checked = !child.checked;
  }
}

/**
 * Menú del clic derecho (como el de Metrica): submenús, separadores, marcas,
 * opciones que no cierran el menú, atajo de cada acción, iconos y colores.
 * Se navega con el teclado; Escape o un clic afuera lo cierran.
 */
@Component({
  selector: 'app-context-menu',
  imports: [NgTemplateOutlet],
  template: `
    @if (open()) {
      <div class="menus" [class.studio-shell]="studio.enabled()" [style.z-index]="zIndex">
        <ng-container *ngTemplateOutlet="list; context: { $implicit: menu().element, level: 0, left: menu().xPosition, top: menu().yPosition }" />
        @for (sub of submenus(); track $index) {
          <ng-container *ngTemplateOutlet="list; context: { $implicit: sub.element, level: $index + 1, left: sub.x, top: sub.y }" />
        }
      </div>
    }
    <ng-template #list let-element let-level="level" let-left="left" let-top="top">
      <ul class="menu" role="menu" [attr.data-level]="level" [attr.aria-label]="t(element.label) || 'Menú'" [style.left.px]="left" [style.top.px]="top" (keydown)="onKey($event, element, level)">
        @for (child of element.children ?? []; track $index) {
          @if (child.id === separator) {
            <li role="separator" class="separator"></li>
          } @else {
            <li role="none">
              <button type="button" [attr.data-index]="$index" [attr.role]="child.keepOpen ? 'menuitemcheckbox' : 'menuitem'" [attr.aria-checked]="child.keepOpen ? !!child.checked : null"
                [attr.aria-haspopup]="child.children?.length ? 'menu' : null" [attr.aria-expanded]="child.children?.length ? isExpanded(level, child) : null"
                [disabled]="child.disabled" [title]="t(child.tooltip)" [style.color]="child.color || null"
                (pointerenter)="hover($event, element, child, level)" (click)="choose($event, element, child, level)">
                <span class="mark" aria-hidden="true">{{ child.checked ? '✓' : (child.icon ?? '') }}</span>
                <span class="label">{{ t(child.label) }}</span>
                @if (child.children?.length) { <span class="arrow" aria-hidden="true">▸</span> }
                @else if (shortcutText(child)) { <span class="shortcut">{{ shortcutText(child) }}</span> }
                @else if (child.shortcutLabel) { <span class="shortcut">{{ child.shortcutLabel }}</span> }
              </button>
            </li>
          }
        }
      </ul>
    </ng-template>
  `,
  styles: `
    :host { display: contents; }
    .menus { position: fixed; inset: 0; pointer-events: none; }
    .menu { position: fixed; pointer-events: auto; min-width: 12rem; max-width: 28rem; max-height: calc(100vh - 24px); overflow: auto; margin: 0; padding: .25rem 0; list-style: none;
      background: #fff; color: #1d2933; border: 1px solid #acc7c0; border-radius: .35rem; box-shadow: 0 8px 22px #0003; font-size: .95rem; }
    button { display: flex; align-items: center; gap: .5rem; width: 100%; margin: 0; padding: .32rem .7rem .32rem .4rem; border: none; border-radius: 0; background: none; color: inherit; text-align: left; }
    button:hover:not(:disabled), button:focus-visible { background: #e3efec; outline: none; }
    button:disabled { opacity: .45; }
    .mark { width: 1rem; text-align: center; flex: none; }
    .label { flex: 1; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .shortcut, .arrow { opacity: .65; font-size: .85em; white-space: nowrap; }
    .separator { height: 1px; margin: .25rem 0; background: #dce4e3; }
    .studio-shell .menu { padding: 5px; background: #1b1f26; color: var(--ink); border-color: #4a515d; border-radius: 10px; box-shadow: 0 12px 32px #0009; font: 400 var(--body)/1.35 var(--font-ui); scrollbar-width: thin; }
    .studio-shell button { padding: 6px 10px 6px 6px; border-radius: 6px; }
    .studio-shell button:is(:hover, :focus-visible, [aria-expanded=true]):not(:disabled) { background: var(--hover); outline: none; }
    .studio-shell button[style*="color"] { color: var(--danger) !important; }
    .studio-shell .mark { color: var(--mint); }
    .studio-shell .separator { margin: 5px 6px; background: var(--edge); }
    .studio-shell .shortcut { font-size: var(--caption); }
  `,
})
export class ContextMenuComponent {
  private readonly _service = inject(ContextMenuService);
  private readonly _language = inject(LanguageService);
  private readonly _storage = inject(LocalStorageService);
  private readonly _host = inject(ElementRef<HTMLElement>);
  protected readonly studio = inject(StudioState);
  protected readonly separator = ContextMenuSeparator;
  protected readonly zIndex = Z_INDEX.overlayBase + 3;
  protected readonly open = toSignal(this._service.isOpen$, { initialValue: false });
  private readonly _menu = toSignal(this._service.menu$, { requireSync: true });
  /** Submenús abiertos, uno por nivel. */
  protected readonly submenus = signal<{ element: ContextMenuElement; parent: ContextMenuElement; x: number; y: number; parentLeft: number }[]>([]);
  /** Se modifica `checked` en el lugar: esto avisa que hay que redibujar. */
  private readonly _revision = signal(0);
  /** Las preferencias (con los atajos) se cargan después de abrir la app. */
  private readonly _app = toSignal(this._storage.ready$.pipe(filter(Boolean), switchMap(() => this._storage.app.data$)), { initialValue: null });
  protected readonly menu = computed(() => {
    this._revision();
    return this._menu();
  });
  private _previousFocus: HTMLElement | null = null;
  private _fitted = new WeakSet<HTMLElement>();
  /** El último menú acomodado: al pasar de uno a otro se reutiliza la misma lista y hay que repetirlo. */
  private _fittedMenu: unknown = null;
  private _focusSubmenu = false;

  constructor() {
    // Antes que nadie («capture»): la línea de tiempo y otras zonas se quedan con sus clics, y el menú no se cerraba.
    const outside = (event: PointerEvent) => this.onOutside(event);
    document.addEventListener('pointerdown', outside, true);
    inject(DestroyRef).onDestroy(() => document.removeEventListener('pointerdown', outside, true));
    // Al abrir: acomoda cada menú dentro de la ventana y enfoca su primera opción.
    effect(() => {
      const open = this.open();
      this.submenus();
      this._menu();
      // Después de dibujarse.
      untracked(() => setTimeout(() => this._fit(open)));
    });
  }

  private _fit(open: boolean): void {
    {
      if (!open) {
        this._fitted = new WeakSet();
        this._fittedMenu = null;
        return;
      }
      if (this._fittedMenu !== this._menu().element) {
        this._fittedMenu = this._menu().element;
        this._fitted = new WeakSet();
      }
      const lists = [...(this._host.nativeElement as HTMLElement).querySelectorAll<HTMLElement>('ul.menu')];
      for (const list of lists) {
        if (this._fitted.has(list)) continue;
        this._fitted.add(list);
        const rect = list.getBoundingClientRect();
        // Un submenú que no entra a la derecha se abre a la izquierda de su menú.
        const sub = this.submenus()[Number(list.dataset['level']) - 1];
        const left = sub && rect.right > window.innerWidth ? sub.parentLeft - rect.width + 2 : rect.left;
        const fit = fitMenuPosition(left, rect.top, rect.width, rect.height, window.innerWidth, window.innerHeight);
        list.style.left = `${fit.x}px`;
        list.style.top = `${fit.y}px`;
        list.style.maxHeight = `${fit.maxHeight}px`;
        const isRoot = list.dataset['level'] === '0';
        if (isRoot) this._previousFocus ??= document.activeElement as HTMLElement | null;
        // El menú principal y los submenús abiertos con teclado o clic reciben el foco; al pasar el ratón, no.
        if (isRoot || this._focusSubmenu) list.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus();
      }
      this._focusSubmenu = false;
    }
  }

  protected t(value: Translation | undefined): string {
    return value ? this._language.translate(value) : '';
  }

  /** Atajo de la acción, según los atajos guardados (puede cambiarlos el usuario). */
  protected shortcutText(element: ContextMenuElement): string {
    const shortcuts = element.shortcut ? (this._app()?.shortcuts as Record<string, never[]> | undefined)?.[element.shortcut] : undefined;
    return shortcuts ? generateShortcutTooltip(shortcuts) : '';
  }

  protected isExpanded(level: number, child: ContextMenuElement): boolean {
    return this.submenus()[level]?.element === child;
  }

  /** Pasar sobre una opción con submenú lo abre; sobre otra, cierra los más profundos. */
  protected hover(event: PointerEvent, parent: ContextMenuElement, child: ContextMenuElement, level: number): void {
    if (child.children?.length && !child.disabled) this._openSubmenu(event.currentTarget as HTMLElement, parent, child, level, false);
    else if (this.submenus().length > level) this.submenus.update((list) => list.slice(0, level));
  }

  protected choose(event: Event, parent: ContextMenuElement, child: ContextMenuElement, level: number): void {
    if (child.disabled) return;
    if (child.children?.length) {
      this._openSubmenu(event.currentTarget as HTMLElement, parent, child, level, true);
      return;
    }
    this._service.action(child.id, event);
    if (child.keepOpen) {
      toggleKeepOpen(parent.children ?? [], child);
      this._revision.update((v) => v + 1);
      return;
    }
    this.close();
  }

  close(): void {
    if (!this.open()) return;
    this.submenus.set([]);
    this._service.close();
    this._previousFocus?.focus();
    this._previousFocus = null;
  }

  protected onKey(event: KeyboardEvent, element: ContextMenuElement, level: number): void {
    const list = event.currentTarget as HTMLElement;
    const buttons = [...list.querySelectorAll<HTMLButtonElement>(':scope > li > button:not(:disabled)')];
    const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
    const focus = (i: number) => buttons[(i + buttons.length) % buttons.length]?.focus();
    switch (event.key) {
      case 'ArrowDown':
        focus(index + 1);
        break;
      case 'ArrowUp':
        focus(index - 1);
        break;
      case 'Home':
        focus(0);
        break;
      case 'End':
        focus(buttons.length - 1);
        break;
      case 'ArrowRight': {
        const active = document.activeElement as HTMLElement;
        const child = element.children?.[Number(active?.dataset['index'])];
        // Sin submenú, la tecla queda para la barra de menús de la cabecera, que pasa al siguiente.
        if (!child?.children?.length) return;
        this._openSubmenu(document.activeElement as HTMLElement, element, child, level, true);
        break;
      }
      case 'ArrowLeft':
      case 'Escape':
        if (level > 0) {
          this.submenus.update((list) => list.slice(0, level - 1));
          (this._host.nativeElement as HTMLElement).querySelector<HTMLElement>(`ul[data-level="${level - 1}"] button[aria-expanded="true"]`)?.focus();
        } else if (event.key === 'Escape') {
          this.close();
        } else {
          return;
        }
        break;
      case 'Tab':
        this.close();
        return;
      default:
        return;
    }
    event.preventDefault();
    event.stopPropagation();
  }

  private _openSubmenu(button: HTMLElement, parent: ContextMenuElement, child: ContextMenuElement, level: number, focus: boolean): void {
    const rect = button.getBoundingClientRect();
    const current = this.submenus();
    if (current[level]?.element === child) return;
    // A la derecha de la opción; si no entra, se acomoda al abrirse.
    this.submenus.set([...current.slice(0, level), { element: child, parent, x: rect.right - 2, y: rect.top - 4, parentLeft: (button.closest('ul.menu') ?? button).getBoundingClientRect().left }]);
    this._focusSubmenu = focus;
  }

  protected onOutside(event: PointerEvent): void {
    if (this.open() && !(event.target as Element)?.closest?.('ul.menu')) this.close();
  }

  /** Escape cierra también si el foco se quedó fuera del menú. */
  @HostListener('document:keydown.escape', ['$event'])
  protected onEscape(event: Event): void {
    if (!this.open() || event.defaultPrevented) return;
    event.preventDefault();
    this.close();
  }

  @HostListener('window:blur')
  @HostListener('window:resize')
  protected onWindowChange(): void {
    this.close();
  }
}
