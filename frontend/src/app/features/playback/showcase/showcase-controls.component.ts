import { Component, computed, input, output, signal } from '@angular/core';

import { splitFrame } from '../../../core/services/playback/playback.utils';
import { IconComponent } from '../../../shared/ui/icon.component';

/** Velocidades del Showcase (las «reducidas» de la referencia). */
export const ShowcaseSpeeds = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2] as const;

/** Índice de la velocidad más cercana (para el control deslizante). */
export function showcaseSpeedIndex(speed: number): number {
  let best = 0;
  ShowcaseSpeeds.forEach((value, index) => {
    if (Math.abs(value - speed) < Math.abs(ShowcaseSpeeds[best] - speed)) best = index;
  });
  return best;
}

/** Un preset del Showcase como botón con su miniatura. */
export interface ShowcasePresetItem {
  id: string;
  name: string;
  image: string | null;
  selected: boolean;
}

/** Transporte sincronizado y herramientas temporales de la presentación. */
@Component({
  selector: 'app-showcase-controls',
  imports: [IconComponent],
  template: `
    <div class="panel" [class.collapsed]="collapsed()" [class.right]="side() === 'right'">
      <button type="button" class="toggle" [attr.aria-label]="collapsed() ? 'Mostrar controles' : 'Ocultar controles'" [attr.aria-expanded]="!collapsed()" (click)="collapsed.set(!collapsed())">
        <svg viewBox="0 0 24 24" aria-hidden="true" [class.flip]="collapsed()"><path d="m5 9 7 7 7-7"/></svg>
      </button>
      @if (!collapsed()) {
        <div class="sliders">
          <span class="clock">{{ clock().time }}<small>{{ clock().frame }}</small></span>
          <label class="slider" [title]="timeText()">
            
            <input type="range" aria-label="Posición" [attr.aria-valuetext]="timeText()" [min]="start()" [max]="end()" step="1" [value]="time()" [disabled]="disabled()"
              [style.--fill]="timeFill()"
              (input)="seek.emit({ time: +$any($event.target).value, seeking: true })" (change)="seek.emit({ time: +$any($event.target).value, seeking: false })">
          </label>
          <span class="clock end">{{ clockEnd().time }}</span>
          <button type="button" class="sound" [attr.aria-label]="muted() ? 'Activar sonido' : 'Silenciar'" (click)="toggleMute.emit()"><tb-icon [name]="muted() ? 'muted' : 'speaker'"/></button>
          <label class="slider speed" [title]="'Velocidad ' + speedLabel()">
            <span>{{ speedLabel() }}</span>
            <input type="range" aria-label="Velocidad" [attr.aria-valuetext]="speedLabel()" min="0" [max]="speeds.length - 1" step="1" [value]="speedIndex()" [disabled]="disabled()"
              [style.--fill]="speedFill()" (input)="speedChange.emit(speeds[+$any($event.target).value])">
          </label>
          <button type="button" class="square" [attr.aria-label]="fullscreen() ? 'Salir de pantalla completa' : 'Pantalla completa'" [title]="fullscreen() ? 'Salir de pantalla completa' : 'Pantalla completa'" (click)="toggleFullscreen.emit()">
            @if (fullscreen()) {
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5"/></svg>
            } @else {
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/></svg>
            }
          </button>
        </div>
        <div class="buttons">
          <div class="now" [title]="clipName()"><span>Presentación</span><strong>{{ clipName() }}</strong></div>
          <div class="transport">
          <button type="button" class="big" aria-label="Elemento anterior" title="Anterior" [disabled]="disabled()" (click)="previous.emit()">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path class="solid" d="M18 6v12l-9-6z"/><path d="M7 6v12"/></svg>
          </button>
          @if (atEnd() && !playing()) {
            <button type="button" class="big" aria-label="Repetir" title="Repetir" [disabled]="disabled()" (click)="repeat.emit()">
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M17 2l3 3-3 3"/><path d="M4 11V9a4 4 0 0 1 4-4h12"/><path d="M7 22l-3-3 3-3"/><path d="M20 13v2a4 4 0 0 1-4 4H4"/></svg>
            </button>
          } @else {
            <button type="button" class="big" [attr.aria-label]="playing() ? 'Pausar' : 'Reproducir'" [disabled]="disabled()" (click)="togglePlay.emit()">
              @if (playing()) {
                <svg viewBox="0 0 24 24" aria-hidden="true"><path class="solid" d="M7 5h3.5v14H7zM13.5 5H17v14h-3.5z"/></svg>
              } @else {
                <svg viewBox="0 0 24 24" aria-hidden="true"><path class="solid" d="M8 5v14l11-7z"/></svg>
              }
            </button>
          }
          <button type="button" class="big" aria-label="Elemento siguiente" title="Siguiente" [disabled]="disabled()" (click)="next.emit()">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path class="solid" d="M6 6v12l9-6z"/><path d="M17 6v12"/></svg>
          </button>
          </div>
          <div class="tools">
          <button type="button" class="big edit" aria-label="Deshacer" title="Deshacer la última visualización" (click)="undo.emit()">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 12a8 8 0 1 0 2.4-5.7"/><path d="M4 4v5h5"/></svg>
          </button>
          <button type="button" class="big edit" aria-label="Borrar visualizaciones" title="Borrar las visualizaciones de la presentación" (click)="clear.emit()">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path class="solid" d="M6 7h12l-1 13a1 1 0 0 1-1 1H8a1 1 0 0 1-1-1zM9 3h6l1 2h4v2H4V5h4z"/></svg>
          </button>
          <div class="presets" role="group" aria-label="Visualizaciones de presentación">
            @for (preset of presets(); track preset.id) {
              <button type="button" class="preset" [class.selected]="preset.selected" [attr.aria-pressed]="preset.selected" [title]="preset.name" [attr.aria-label]="preset.name" (click)="presetClick.emit(preset.id)">
                @if (preset.image) { <img [src]="preset.image" alt=""> } @else { <span>{{ preset.name }}</span> }
              </button>
            }
          </div>
          </div>
        </div>
      }
    </div>
  `,
  styleUrl: './showcase-controls.component.css',
})
export class ShowcaseControlsComponent {
  readonly start = input(0);
  readonly end = input(0);
  readonly time = input(0);
  readonly timeText = input('');
  readonly endText = input('');
  readonly clipName = input('');
  readonly muted = input(false);
  readonly toggleMute = output<void>();
  readonly speed = input(1);
  readonly playing = input(false);
  readonly atEnd = input(false);
  readonly disabled = input(false);
  readonly fullscreen = input(false);
  readonly presets = input<readonly ShowcasePresetItem[]>([]);
  /** Lado del panel: del derecho todo va espejado (como la referencia). */
  readonly side = input<'left' | 'right'>('left');

  readonly seek = output<{ time: number; seeking: boolean }>();
  readonly speedChange = output<number>();
  readonly togglePlay = output<void>();
  readonly repeat = output<void>();
  readonly previous = output<void>();
  readonly next = output<void>();
  readonly undo = output<void>();
  readonly clear = output<void>();
  readonly toggleFullscreen = output<void>();
  readonly presetClick = output<string>();

  protected readonly speeds = ShowcaseSpeeds;
  /** Minutos y segundos; el fotograma va aparte, en pequeño. */
  protected readonly clock = computed(() => splitFrame(this.timeText()));
  protected readonly clockEnd = computed(() => splitFrame(this.endText()));
  protected readonly collapsed = signal(false);
  protected readonly speedIndex = computed(() => showcaseSpeedIndex(this.speed()));
  protected readonly speedLabel = computed(() => `${String(this.speed()).replace('.', ',')}×`);
  /** Parte recorrida de cada riel (para pintarla en celeste). */
  protected readonly timeFill = computed(() => {
    const span = this.end() - this.start();
    return `${span > 0 ? Math.min(100, Math.max(0, ((this.time() - this.start()) / span) * 100)) : 0}%`;
  });
  protected readonly speedFill = computed(() => `${(this.speedIndex() / (ShowcaseSpeeds.length - 1)) * 100}%`);
}
