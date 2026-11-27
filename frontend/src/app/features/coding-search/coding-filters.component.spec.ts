import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { describe, expect, it } from 'vitest';
import { CodingService } from '../../core/services/coding/coding.service';
import { CodingFiltersComponent } from './coding-filters.component';
import { DefaultCodingFilters, type CodingFilters } from './utils/coding-filter.utils';

function setup(filters: Partial<CodingFilters>) {
  const coding = {
    codes: signal([{ _id: 'gol', name: 'Gol', options: { color: { color: '#aa0000' } } }]),
    tags: signal([{ _id: 'pt', name: 'Primer tiempo' }]),
    imports: signal([{ _id: 'xml', name: 'partido.xml' }]),
  };
  TestBed.configureTestingModule({ providers: [{ provide: CodingService, useValue: coding }] });
  const fixture = TestBed.createComponent(CodingFiltersComponent);
  fixture.componentRef.setInput('filters', { ...DefaultCodingFilters, enabled: true, ...filters });
  fixture.componentRef.setInput('passingDurations', [1000, 65000]);
  const emitted: CodingFilters[] = [];
  fixture.componentInstance.filtersChange.subscribe((f) => emitted.push(f));
  fixture.detectChanges();
  return { root: fixture.nativeElement as HTMLElement, emitted };
}

describe('bloque «Filtros» de codificación (como la referencia)', () => {
  it('muestra las fichas elegidas, quita con × y resume eventos y duración', () => {
    const { root, emitted } = setup({ codeIds: ['gol'], tagIds: ['pt'], importIds: ['xml'] });
    expect([...root.querySelectorAll('.chip')].map((c) => c.firstChild?.textContent?.trim())).toEqual(['Gol', 'Primer tiempo', 'partido.xml']);
    root.querySelector<HTMLButtonElement>('button[aria-label="Quitar Primer tiempo del filtro"]')!.click();
    expect(emitted.at(-1)!.tagIds).toEqual([]);
    expect(root.querySelector('.summary')!.textContent).toContain('2 eventos · 01:06');
  });

  it('dónde buscar (código, etiqueta, notas) y el texto', () => {
    const { root, emitted } = setup({});
    const notes = [...root.querySelectorAll<HTMLButtonElement>('.search-by button')].find((b) => b.textContent === 'Notas')!;
    expect(notes.getAttribute('aria-pressed')).toBe('true');
    notes.click();
    expect(emitted.at(-1)!.searchByNotes).toBe(false);
    const input = root.querySelector<HTMLInputElement>('input[type=search]')!;
    input.value = 'remate';
    input.dispatchEvent(new Event('input'));
    expect(emitted.at(-1)!.searchString).toBe('remate');
  });
});
