import { Component, computed, input, output, signal } from '@angular/core';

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

/**
 * Controles del Showcase, como el panel de la referencia: tiempo y velocidad con
 * deslizadores, pantalla completa, y una fila de botones grandes (anterior,
 * reproducir / pausar / repetir, siguiente, deshacer y borrar) seguida de los
 * presets con su miniatura. Se pliega hacia abajo.
 */
@Component({
  selector: 'app-showcase-controls',
  template: `
    <div class="panel" [class.collapsed]="collapsed()" [class.right]="side() === 'right'">
      <button type="button" class="toggle" [attr.aria-label]="collapsed() ? 'Mostrar controles' : 'Ocultar controles'" [attr.aria-expanded]="!collapsed()" (click)="collapsed.set(!collapsed())">
        <svg viewBox="0 0 24 24" aria-hidden="true" [class.flip]="collapsed()"><path d="m5 9 7 7 7-7"/></svg>
      </button>
      @if (!collapsed()) {
        <div class="sliders">
          <label class="slider" [title]="timeText()">
            <svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>
            <input type="range" aria-label="Posición" [min]="start()" [max]="end()" step="1" [value]="time()" [disabled]="disabled()"
              [style.--fill]="timeFill()"
              (input)="seek.emit({ time: +$any($event.target).value, seeking: true })" (change)="seek.emit({ time: +$any($event.target).value, seeking: false })">
          </label>
          <label class="slider" [title]="'Velocidad ' + speedLabel()">
            <svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M4.5 17a8.5 8.5 0 1 1 15 0"/><path d="m12 13 3.5-4"/><path d="M7 9.5l-1-1M12 6V5M17 9.5l1-1"/></svg>
            <input type="range" aria-label="Velocidad" min="0" [max]="speeds.length - 1" step="1" [value]="speedIndex()" [disabled]="disabled()"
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
          <button type="button" class="big edit" aria-label="Deshacer" title="Deshacer la última visualización" (click)="undo.emit()">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 12a8 8 0 1 0 2.4-5.7"/><path d="M4 4v5h5"/></svg>
          </button>
          <button type="button" class="big edit" aria-label="Borrar visualizaciones" title="Borrar las visualizaciones de la presentación" (click)="clear.emit()">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path class="solid" d="M6 7h12l-1 13a1 1 0 0 1-1 1H8a1 1 0 0 1-1-1zM9 3h6l1 2h4v2H4V5h4z"/></svg>
          </button>
          <div class="presets" role="group" aria-label="Visualizaciones de Showcase">
            @for (preset of presets(); track preset.id) {
              <button type="button" class="preset" [class.selected]="preset.selected" [attr.aria-pressed]="preset.selected" [title]="preset.name" [attr.aria-label]="preset.name" (click)="presetClick.emit(preset.id)">
                @if (preset.image) { <img [src]="preset.image" alt=""> } @else { <span>{{ preset.name }}</span> }
              </button>
            }
          </div>
        </div>
      }
    </div>
  `,
  styles: `
    :host { display: contents; }
    /* Como el panel de la referencia: fondo apenas oscuro, borde fino y botones con borde de color. */
    .panel { position: relative; display: grid; gap: 1.2rem; padding: .9rem 1rem; background: rgb(12 18 33 / .55); border: 1px solid rgb(255 255 255 / .3); border-radius: .3rem; color: #fff; }
    .panel.collapsed { padding: 0; background: none; border: none; }
    .toggle { position: absolute; top: -3.6rem; left: 50%; translate: -50% 0; display: grid; place-items: center; width: 3.2rem; height: 2.6rem; padding: 0; background: rgb(12 18 33 / .25); border: 2px solid #fff; border-radius: .35rem; cursor: pointer; }
    .collapsed .toggle { position: static; translate: none; }
    .toggle svg { width: 2rem; height: 2rem; fill: none; stroke: #fff; stroke-width: 2.6; stroke-linecap: round; stroke-linejoin: round; }
    .toggle svg.flip { transform: scaleY(-1); }
    .sliders { display: flex; align-items: center; gap: 1.6rem; }
    .slider { flex: 1; display: flex; align-items: center; gap: .6rem; min-width: 0; }
    .icon { flex: none; width: 1.5rem; height: 1.5rem; fill: none; stroke: #fff; stroke-width: 1.8; stroke-linecap: round; stroke-linejoin: round; }
    /* Riel fino: lo recorrido en celeste y el resto en azul; tirador blanco. */
    .slider input { --fill: 0%; flex: 1; min-width: 0; height: 1.6rem; margin: 0; background: transparent; -webkit-appearance: none; appearance: none; cursor: pointer; }
    .slider input::-webkit-slider-runnable-track { height: 3px; border-radius: 2px; background: linear-gradient(to right, #22d3ee var(--fill), #2b4aa8 var(--fill)); }
    .slider input::-webkit-slider-thumb { -webkit-appearance: none; width: 1.1rem; height: 1.5rem; margin-top: -.7rem; background: #fff; border: none; clip-path: polygon(0 0, 100% 0, 100% 65%, 50% 100%, 0 65%); }
    .buttons { display: flex; align-items: center; gap: .6rem; min-width: 0; }
    .transport { display: flex; gap: .6rem; }
    /* Del lado derecho: arriba pantalla completa, velocidad y tiempo; abajo presets, papelera, deshacer y el transporte al borde. */
    .right .sliders, .right .buttons, .right .presets { flex-direction: row-reverse; }
    button { color: #fff; cursor: pointer; }
    .big, .square { flex: none; width: 3.2rem; height: 3.2rem; display: grid; place-items: center; padding: 0; background: transparent; border: 1px solid #22d3ee; border-radius: .15rem; }
    .big svg, .square svg { width: 1.5rem; height: 1.5rem; fill: none; stroke: #fff; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; }
    .big svg .solid { fill: #fff; stroke: none; }
    .big.edit { border-color: #ec4899; }
    .square { border-color: rgb(255 255 255 / .5); }
    button:disabled { opacity: .4; cursor: default; }
    .presets { display: flex; gap: .6rem; overflow-x: auto; scrollbar-width: none; min-width: 0; }
    .preset { flex: none; width: 3.2rem; height: 3.2rem; padding: 0; background: #000; border: 1px solid rgb(255 255 255 / .35); border-radius: .15rem; overflow: hidden; font-size: .55rem; }
    .preset.selected { border: 2px solid #22d3ee; }
    .preset img { width: 100%; height: 100%; object-fit: contain; }
  `,
})
export class ShowcaseControlsComponent {
  readonly start = input(0);
  readonly end = input(0);
  readonly time = input(0);
  readonly timeText = input('');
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
  protected readonly collapsed = signal(false);
  protected readonly speedIndex = computed(() => showcaseSpeedIndex(this.speed()));
  protected readonly speedLabel = computed(() => `${this.speed()}x`);
  /** Parte recorrida de cada riel (para pintarla en celeste). */
  protected readonly timeFill = computed(() => {
    const span = this.end() - this.start();
    return `${span > 0 ? Math.min(100, Math.max(0, ((this.time() - this.start()) / span) * 100)) : 0}%`;
  });
  protected readonly speedFill = computed(() => `${(this.speedIndex() / (ShowcaseSpeeds.length - 1)) * 100}%`);
}
