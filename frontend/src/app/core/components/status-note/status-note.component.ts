import { ChangeDetectionStrategy, Component, computed, effect, inject } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { LanguageService, type Translation } from '../../services/language.service';
import { StatusBarService } from '../../services/status-bar.service';

/** Lo que se tarda en leer un aviso (ms): uno largo dura más. */
export const readingTime = (text: string): number => Math.max(4000, 1500 + text.length * 60);

/** Aviso que flota abajo y se va solo: lo que acaba de pasar, sin quitarle sitio a la ventana. */
@Component({
  selector: 'app-status-note',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `<div role="status" aria-live="polite">@if (text()) {<p>{{ text() }}</p>}</div>`,
  styles: `
    div { position: fixed; left: 50%; bottom: 14px; z-index: 1000; translate: -50%; width: max-content; max-width: min(46rem, calc(100vw - 32px)); pointer-events: none; }
    p { margin: 0; padding: 8px 14px; border: 1px solid #4a515d; border-radius: 8px; background: #1b1f26; box-shadow: 0 12px 32px #0009; color: #f1f4f8; font-size: 13px; line-height: 1.4; animation: in .15s ease-out; }
    @keyframes in { from { opacity: 0; translate: 0 6px; } }
    @media (prefers-reduced-motion: reduce) { p { animation: none; } }
  `,
})
export class StatusNoteComponent {
  private readonly _status: StatusBarService<Translation> = inject(StatusBarService);
  private readonly _language = inject(LanguageService);
  private readonly _message = toSignal(this._status.tooltip$, { initialValue: null });
  protected readonly text = computed(() => {
    const message = this._message();
    return message ? this._language.translate(message) : '';
  });

  constructor() {
    effect((onCleanup) => {
      const text = this.text();
      if (!text) return;
      const timer = setTimeout(() => this._status.dismiss(), readingTime(text));
      onCleanup(() => clearTimeout(timer));
    });
  }
}
