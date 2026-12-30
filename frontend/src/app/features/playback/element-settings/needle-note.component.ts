import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import type { AnnotationDocument } from '../../../core/services/database/annotation-database';
import { DrawingSessionService } from '../../../core/services/rendering/drawing-session.service';
import { formatSequenceTime } from '../../../core/utils/time.utils';

/** Avisa de que el dibujo elegido no se ve porque la aguja está antes o después de él, y lleva hasta él. */
@Component({
  selector: 'tb-needle-note',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (where(); as text) {
      <p role="status" [title]="span()"><span>{{ text }}</span>
        <button type="button" title="Llevar la aguja al inicio del dibujo" (click)="session.seekTo(item())">Ir al dibujo</button></p>
    }
  `,
  styles: `
    :host { flex:none }
    p { display:flex; align-items:center; gap:8px; margin:6px 10px; padding:6px 6px 6px 10px; border-radius:6px; background:color-mix(in srgb, var(--favorite,#ffda62) 14%, transparent); font-size:var(--label,12px); line-height:1.35 }
    span { flex:1; min-width:0 }
    button { flex:none; margin:0; padding:4px 9px; border:1px solid var(--edge,#343a44); border-radius:5px; background:var(--raised,#23272f); color:var(--mint,#63edb0); font:inherit; cursor:pointer }
    button:hover { background:var(--hover,#303640) }
    button:focus-visible { outline:2px solid var(--focus,#89f8ca); outline-offset:-1px }
  `,
})
export class NeedleNoteComponent {
  protected readonly session = inject(DrawingSessionService);
  readonly item = input.required<AnnotationDocument>();
  protected readonly where = computed(() => {
    const time = this.session.frameTime();
    if (time == null || !this.session.canvasReady()) return '';
    const { startTime, endTime } = this.item();
    return time < startTime ? 'Aún no empieza' : time > endTime ? 'Ya terminó' : '';
  });
  protected readonly span = computed(() => `${formatSequenceTime(this.item().startTime, 2)}–${formatSequenceTime(this.item().endTime, 2)}`);
}
