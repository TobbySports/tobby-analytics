import { TestBed } from '@angular/core/testing';
import { BehaviorSubject, of } from 'rxjs';
import { describe, expect, it } from 'vitest';
import { CanvasService } from '../../core/services/canvas.service';
import { LocalStorageService } from '../../core/services/local-storage/local-storage.service';
import { ClipDescriptionLocalStorage, type ClipDescriptionSettings } from '../../core/services/local-storage/settings-local-storages';
import { UndoRedoService } from '../../core/services/undo-redo.service';
import { ClipDescriptionSettingsComponent } from './clip-description-settings.component';

function setup() {
  const clip$ = new BehaviorSubject<ClipDescriptionSettings>(ClipDescriptionLocalStorage.GetDefaultData());
  const storage = {
    ready$: of(true),
    app: { data$: of(null) },
    clipDescription: { data$: clip$, update: (data: Partial<ClipDescriptionSettings>) => (clip$.next({ ...clip$.value, ...data }), true) },
  };
  TestBed.configureTestingModule({ providers: [{ provide: LocalStorageService, useValue: storage }] });
  const fixture = TestBed.createComponent(ClipDescriptionSettingsComponent);
  fixture.detectChanges();
  const root: HTMLElement = fixture.nativeElement;
  const row = (group: string, label: string) => [...[...root.querySelectorAll('section.group')].find((g) => g.getAttribute('aria-label') === group)!
    .querySelectorAll('app-settings-control')].find((c) => c.querySelector('.label')?.textContent?.trim() === label)!;
  return { fixture, root, clip$, row, canvas: TestBed.inject(CanvasService) };
}

describe('ajustes de descripción del clip (como la referencia)', () => {
  it('tiene los grupos de la referencia: transformación, título, notas, etiquetas y fondo', () => {
    const { root } = setup();
    expect([...root.querySelectorAll('section.group')].map((g) => g.getAttribute('aria-label'))).toEqual(['Transformación', 'Título', 'Notas', 'Etiquetas', 'Fondo']);
    expect([...root.querySelectorAll('section.group header input[type=checkbox]')]).toHaveLength(4);
  });

  it('se ve mientras se ajusta, se guarda al soltar y se deshace en un paso', async () => {
    const { fixture, clip$, row, canvas } = setup();
    const size = row('Título', 'Tamaño de Fuente').querySelector<HTMLInputElement>('input[type=number]')!;
    size.value = '0.3'; size.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    expect(canvas.clipDescriptionSettings()!.titleSize.value).toBeCloseTo(0.3);
    expect(clip$.value.titleSize.value).toBeCloseTo(0.2);
    size.dispatchEvent(new Event('change'));
    expect(clip$.value.titleSize.value).toBeCloseTo(0.3);
    await TestBed.inject(UndoRedoService).undo();
    expect(clip$.value.titleSize.value).toBeCloseTo(0.2);
  });

  it('la casilla de cada grupo lo activa o lo quita y deshabilita sus controles', () => {
    const { fixture, root, clip$ } = setup();
    const notes = [...root.querySelectorAll('section.group')].find((g) => g.getAttribute('aria-label') === 'Notas')!;
    notes.querySelector<HTMLInputElement>('header input[type=checkbox]')!.click();
    fixture.detectChanges();
    expect(clip$.value.hasNotes.checked).toBe(false);
    expect(notes.querySelector('app-settings-control')!.classList.contains('disabled')).toBe(true);
  });
});
