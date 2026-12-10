import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { describe, expect, it, vi } from 'vitest';
import { ExportContainerService, type ContainerDraft, type ContainerDraftNode } from '../../core/services/export/export-container.service';
import { FileDialogService } from '../../core/services/file-dialog.service';
import { ExportContainerDialogComponent } from './export-container-dialog.component';

function setup(nodes: ContainerDraftNode[]) {
  const draft = signal<ContainerDraft | null>({ name: 'Partido', nodes });
  const jobs = signal<any[]>([]);
  const updateDraftNodes = vi.fn((next: ContainerDraftNode[]) => draft.update((value) => value ? { ...value, nodes: next } : value));
  const service = {
    draft, jobs, updateDraftNodes, closeDraft: vi.fn(() => draft.set(null)), addDraftFolder: vi.fn(), renameDraftNode: vi.fn(),
    uniqueOutputPath: vi.fn(async (path: string) => path.replace(/\.tobbycontainer$/i, ' (2).tobbycontainer')),
    enqueueDraft: vi.fn(async () => null), cancel: vi.fn(), removeJob: vi.fn(),
  };
  const dialogs = { showSaveDialog: vi.fn(async () => 'C:\\salida\\Partido.tobbycontainer') };
  TestBed.configureTestingModule({ providers: [
    { provide: ExportContainerService, useValue: service },
    { provide: FileDialogService, useValue: dialogs },
  ] });
  const fixture = TestBed.createComponent(ExportContainerDialogComponent);
  fixture.detectChanges();
  return { fixture, service, dialogs, draft };
}

describe('preparación de contenedores', () => {
  it('muestra archivos ausentes, bloquea la cola y al quitar una carpeta quita todo su subárbol', () => {
    const { fixture, draft } = setup([
      { id: 'f1', parentId: null, order: 0, kind: 'folder', name: 'Ataque' },
      { id: 'f2', parentId: 'f1', order: 1, kind: 'folder', name: 'Presión' },
      { id: 't1', parentId: 'f2', order: 2, kind: 'timeline', name: 'Clip', validation: 'missing', message: 'El archivo ya no existe' },
    ]);
    const root = fixture.nativeElement as HTMLElement;
    expect(root.textContent).toContain('No disponible');
    expect(root.querySelector<HTMLButtonElement>('button.primary')!.disabled).toBe(true);
    // La carpeta raíz no puede elegir como padre a su descendiente (evita ciclos).
    const firstParent = root.querySelector<HTMLSelectElement>('.node select')!;
    expect([...firstParent.options].map((option) => option.text)).toEqual(['Raíz']);
    root.querySelector<HTMLButtonElement>('.node button.danger')!.click();
    fixture.detectChanges();
    expect(draft()!.nodes).toEqual([]);
  });

  it('sugiere otro nombre si existe y añade una selección válida a su cola propia', async () => {
    const { fixture, service } = setup([{ id: 't1', parentId: null, order: 0, kind: 'timeline', name: 'Clip', validation: 'ready' }]);
    const root = fixture.nativeElement as HTMLElement;
    [...root.querySelectorAll('button')].find((button) => button.textContent?.trim() === 'Elegir…')!.click();
    await fixture.whenStable(); fixture.detectChanges();
    expect(root.textContent).toContain('Partido (2).tobbycontainer');
    const enqueue = root.querySelector<HTMLButtonElement>('button.primary')!;
    expect(enqueue.disabled).toBe(false);
    enqueue.click(); await fixture.whenStable();
    expect(service.enqueueDraft).toHaveBeenCalledWith('C:\\salida\\Partido (2).tobbycontainer');
  });
});
