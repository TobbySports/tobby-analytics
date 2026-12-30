import { TestBed } from '@angular/core/testing';
import { describe, expect, it, vi } from 'vitest';
import { TimelineBandComponent } from './timeline-band.component';

describe('franja de una pista', () => {
  const show = (renew?: string) => {
    const fixture = TestBed.createComponent(TimelineBandComponent);
    const strip = { id: 'field', label: 'Calibración', action: 'Calibrar la cancha', renew, segments: [{ start: 0, end: 5000, kind: 'propagated', label: 'x' }] };
    for (const [name, value] of Object.entries({ band: strip, start: 0, end: 10_000, from: 0, to: 10_000, zoom: 10, origin: 0 })) fixture.componentRef.setInput(name, value);
    fixture.detectChanges();
    return { fixture, root: fixture.nativeElement as HTMLElement };
  };

  it('un resultado de hoy no ofrece nada; uno antiguo ofrece repetirlo sin ocultar sus tramos', () => {
    expect(show().root.querySelector('button')).toBeNull();
    const { fixture, root } = show('Calibración antigua: volver a calibrar');
    const run = vi.fn();
    fixture.componentInstance.run.subscribe(run);
    const button = root.querySelector('button')!;
    expect(button.textContent).toContain('volver a calibrar');
    button.click();
    expect(run).toHaveBeenCalledTimes(1);
  });
});
