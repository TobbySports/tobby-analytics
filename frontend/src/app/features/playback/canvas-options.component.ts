import { Component, inject, signal } from '@angular/core';
import { DistanceType, SpeedType } from '../../core/models/units.model';
import { CanvasService } from '../../core/services/canvas.service';
import { DrawingSessionService } from '../../core/services/rendering/drawing-session.service';
import type { ChromaKeyColor } from '../../core/services/rendering/effects/chroma-key.renderer';
import { ShowcaseService } from '../../core/services/showcase.service';
import { NumberFieldComponent, type EditEvent } from '../../core/components/controls';

const toHex = (c: ChromaKeyColor) => `#${[c.r, c.g, c.b].map((v) => Math.round(Math.min(1, Math.max(0, v)) * 255).toString(16).padStart(2, '0')).join('')}`;

/** Opciones de cómo se ve el lienzo, del chroma key y del modo presentación. */
@Component({
  selector: 'app-canvas-options',
  imports: [NumberFieldComponent],
  template: `
    <section aria-label="Opciones del lienzo">
      <fieldset>
        <legend>Lienzo</legend>
        <label><input type="checkbox" [checked]="canvas.showAnchorPoint()" (change)="canvas.toggleAnchorPoint()"> Punto de anclaje del dibujo seleccionado</label>
        <label><input type="checkbox" [checked]="canvas.showClipDescription()" (change)="canvas.toggleClipDescription()"> Descripción del clip (título, notas y etiquetas)</label>
        <label><input type="checkbox" [checked]="canvas.showCodingEventDescription()" (change)="canvas.toggleCodingEventDescription()"> Nombre del evento codificado</label>
        <label><input type="checkbox" [checked]="canvas.isAllHardwareAccelerationEnabled()" (change)="canvas.setAllHardwareAcceleration($any($event.target).checked)"> Aceleración por hardware (se aplica al abrir otra secuencia)</label>
        <label>Distancias
          <select [value]="canvas.distanceUnit()" (change)="canvas.setDistanceUnit($any($event.target).value)">
            <option [value]="distance.Meters">metros</option><option [value]="distance.Yards">yardas</option>
          </select>
        </label>
        <label>Velocidades
          <select [value]="canvas.speedUnit()" (change)="canvas.setSpeedUnit($any($event.target).value)">
            <option [value]="speed.Kmh">km/h</option><option [value]="speed.Mph">mph</option>
          </select>
        </label>
      </fieldset>
      <fieldset [disabled]="!session.canvasReady()">
        <legend>Chroma key</legend>
        <p class="hint">Recorta estos colores (el césped) para que los dibujos marcados con chroma key queden por debajo de los jugadores.</p>
        <ul>
          @for (color of session.chromaColors(); track $index) {
            <li>
              <span class="swatch" [style.background]="hex(color)"></span>
              <app-number-field label="Parecido" unit="%" [slider]="true" [min]="2" [max]="60" [step]="1" [value]="percent(color.threshold ?? 0.2)" (edit)="onEdit($index, 'threshold', $event)" />
              <app-number-field label="Borde" unit="%" [slider]="true" [min]="0" [max]="30" [step]="1" [value]="percent(color.smoothing ?? 0.05)" (edit)="onEdit($index, 'smoothing', $event)" />
              <button [attr.aria-label]="'Quitar color ' + ($index + 1)" (click)="removeColor($index)">Quitar</button>
            </li>
          }
        </ul>
        <button (click)="pickColor()" [disabled]="session.pickingColor()">{{ session.pickingColor() ? 'Haz clic en el video…' : 'Agregar color del video' }}</button>
      </fieldset>
      <fieldset>
        <legend>Presentación</legend>
        <label><input type="checkbox" [checked]="showcase.autoPlayMedias()" (change)="showcase.setAutoPlayMedias($any($event.target).checked)"> Reproducir al entrar</label>
        <label><input type="checkbox" [checked]="showcase.autoClearAnnotations()" (change)="showcase.setAutoClearAnnotations($any($event.target).checked)"> Borrar lo dibujado al salir</label>
        <label><input type="checkbox" [checked]="showcase.touchMode()" (change)="showcase.setTouchMode($any($event.target).checked)"> Botones grandes (pantalla táctil)</label>
      </fieldset>
      @if (error()) { <p role="alert">{{ error() }}</p> }
    </section>
  `,
  styles: `
    section { padding: .25rem; }
    fieldset { margin: .3rem 0; display: flex; flex-direction: column; gap: .3rem; }
    label { display: flex; align-items: center; gap: .35rem; }
    ul { list-style: none; margin: 0; padding: 0; }
    li { display: flex; flex-wrap: wrap; align-items: end; gap: .4rem .75rem; padding: .25rem 0; }
    .swatch { width: 1.5rem; height: 1.5rem; border: 1px solid #777; border-radius: .2rem; }
    .hint { font-size: .85rem; opacity: .8; margin: 0; }
  `,
})
export class CanvasOptionsComponent {
  protected readonly canvas = inject(CanvasService);
  protected readonly session = inject(DrawingSessionService);
  protected readonly showcase = inject(ShowcaseService);
  protected readonly distance = DistanceType;
  protected readonly speed = SpeedType;
  protected readonly error = signal('');
  protected readonly hex = toHex;
  /** Colores al empezar el gesto. */
  private _base: ChromaKeyColor[] | null = null;

  protected async pickColor(): Promise<void> {
    const color = await this.session.pickVideoColor();
    if (color) this._run(() => this.session.setChromaColors([...this.session.chromaColors(), { r: color[0], g: color[1], b: color[2], threshold: 0.2, smoothing: 0.05 }]));
  }

  /** Parecido y borde se muestran en % (como el resto de los controles); se guardan como fracción. */
  protected percent(value: number): number {
    return Math.round(value * 100);
  }

  /** Vista previa en el video mientras se ajusta; un solo paso de deshacer al soltar. */
  protected onEdit(index: number, key: 'threshold' | 'smoothing', event: EditEvent<number>): void {
    if (event.phase === 'start') {
      this._base = this.session.chromaColors().map((c) => ({ ...c }));
      return;
    }
    const base = this._base ?? this.session.chromaColors();
    const colors = base.map((c, i) => (i === index ? { ...c, [key]: event.value / 100 } : c));
    if (event.phase === 'preview') {
      this.session.previewChromaColors(colors);
      return;
    }
    this._base = null;
    // Sin cambios (o Escape): no se guarda ni se suma un paso de deshacer.
    if (event.phase === 'cancel' || JSON.stringify(colors) === JSON.stringify(base)) {
      this.session.previewChromaColors(null);
      return;
    }
    this._run(() => this.session.setChromaColors(colors));
  }

  protected removeColor(index: number): void {
    this._run(() => this.session.setChromaColors(this.session.chromaColors().filter((_, i) => i !== index)));
  }

  private _run(action: () => void): void {
    try {
      action();
      this.error.set('');
    } catch (error) {
      this.error.set(error instanceof Error ? error.message : String(error));
    }
  }
}
