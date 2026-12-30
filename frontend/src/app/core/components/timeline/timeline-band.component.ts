import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import type { TimelineStrip, TimelineStripMarker } from './timeline.component';

/** Separación mínima entre dos rombos, para que no se junten en una raya. */
const MarkerGapPx = 13;
const Weight: Record<TimelineStripMarker['kind'], number> = { cut: 3, manual: 2, improved: 1, anchor: 0 };

/** Un proceso del vídeo a lo largo del tiempo: por dónde va, qué tramos cubre y sus puntos medidos. */
@Component({
  selector: 'tb-timeline-band',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @let strip = band();
    @if (strip.progress != null) {
      <div class="run" [style.left.px]="x(from())" [style.width.px]="x(to()) - x(from())" [title]="strip.hint ?? strip.label">
        <span class="fill" [style.width.%]="strip.progress * 100"></span><span class="note">{{ strip.running ?? strip.label }}</span>
      </div>
    } @else if (segments().length) {
      @for (segment of segments(); track segment.start + ':' + segment.kind) {
        <div class="segment" [class]="'segment ' + segment.kind" [style.left.px]="segment.left" [style.width.px]="segment.width" [title]="segment.label"></div>
      }
      @for (marker of markers(); track marker.time + ':' + marker.kind) {
        <div class="marker" [class]="'marker ' + marker.kind" [style.left.px]="x(marker.time)" [title]="marker.label"></div>
      }
      @if (strip.renew) {
        <button type="button" class="renew" [title]="strip.hint ?? strip.label" (pointerdown)="$event.stopPropagation()" (click)="run.emit()">{{ strip.renew }}</button>
      }
    } @else if (strip.action) {
      <button type="button" [disabled]="strip.disabled" [title]="strip.hint ?? strip.label" (pointerdown)="$event.stopPropagation()" (click)="run.emit()">{{ strip.action }}</button>
    }
  `,
  styles: `
    :host { position:absolute; inset:0; --band:#1f4a3c; --mark:var(--mint,#63edb0) }
    :host(.players) { --band:#27415f; --mark:#86bdf4 }
    div { position:absolute; box-sizing:border-box }
    .run, .segment { top:27%; bottom:27%; border-radius:4px }
    .segment { min-width:1px; background:var(--band) }
    .segment.misaligned { background:repeating-linear-gradient(120deg, #a05a23 0 6px, #7d4519 6px 12px) }
    .segment.candidate { background:#4a515e }
    .segment.gap { background:none; border:1px dashed #6b7583 }
    .run { display:flex; align-items:center; background:#ffffff14 }
    .fill { position:absolute; inset:0 auto 0 0; border-radius:4px; background:var(--band) }
    .note { position:sticky; left:calc(var(--gutter) + 8px); z-index:1; padding:0 8px; font-size:10.5px; line-height:1; white-space:nowrap; font-variant-numeric:tabular-nums }
    .marker { top:50%; width:9px; height:9px; margin:-4.5px; rotate:45deg; border-radius:1px; background:var(--mark) }
    .marker.improved { background:#fff }
    .marker.manual { background:var(--favorite,#ffda62) }
    .marker.cut { top:3px; bottom:3px; width:1px; height:auto; margin:0; rotate:none; background:#ffffff80 }
    button { position:sticky; left:calc(var(--gutter) + 8px); height:calc(100% - 3px); margin:1px 0 0; padding:0 10px; border:1px solid var(--edge,#343a44); border-radius:5px; background:none; color:var(--muted,#adb6c5); font:inherit; font-size:var(--caption,11px); line-height:1; cursor:pointer }
    button:hover:enabled { border-color:var(--mint,#63edb0); color:var(--mint,#63edb0) }
    .renew { z-index:2; border-color:#d9903d; background:#2b2118; color:#ffc987 }
    button:disabled { opacity:.45; cursor:default }
  `,
})
export class TimelineBandComponent {
  readonly band = input.required<TimelineStrip>();
  readonly start = input.required<number>();
  readonly end = input.required<number>();
  /** El tramo que se procesa: el del clip. Ahí crece el avance. */
  readonly from = input.required<number>();
  readonly to = input.required<number>();
  /** Píxeles por segundo y dónde cae el inicio. */
  readonly zoom = input.required<number>();
  readonly origin = input.required<number>();
  readonly run = output<void>();

  protected x(time: number): number {
    return this.origin() + (time - this.start()) / 1000 * this.zoom();
  }

  protected readonly segments = computed(() => (this.band().segments ?? []).flatMap((segment) => {
    const left = this.x(Math.max(this.start(), segment.start));
    const width = this.x(Math.min(this.end(), segment.end)) - left;
    return width > 0 ? [{ ...segment, left, width }] : [];
  }));

  /** De lejos no caben todos los puntos: gana el corte de escena, luego lo corregido a mano y después el más próximo. */
  protected readonly markers = computed(() => {
    const shown: TimelineStripMarker[] = [];
    for (const marker of this.band().markers ?? []) {
      if (marker.time < this.start() || marker.time > this.end()) continue;
      const last = shown.at(-1);
      if (!last || (marker.time - last.time) / 1000 * this.zoom() >= MarkerGapPx) shown.push(marker);
      else if (Weight[marker.kind] > Weight[last.kind]) shown[shown.length - 1] = marker;
    }
    return shown;
  });
}
