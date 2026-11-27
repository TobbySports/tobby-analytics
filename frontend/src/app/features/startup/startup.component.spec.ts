import { TestBed } from '@angular/core/testing';
import { describe, expect, it } from 'vitest';
import { StartupComponent } from './startup.component';

describe('pantalla de inicio', () => {
  it('abre un reciente y permite quitarlo sin abrirlo', () => {
    const fixture = TestBed.createComponent(StartupComponent);
    fixture.componentRef.setInput('recents', [{ id: 'w1', name: 'Final', path: 'C:/Final/proyecto.tobbyworkspace', folderPath: 'C:/Final', lastOpened: Date.now(), createdAt: null }]);
    const opened: string[] = [], forgotten: string[] = [];
    fixture.componentInstance.openRecent.subscribe((value) => opened.push(value));
    fixture.componentInstance.forgetRecent.subscribe((value) => forgotten.push(value));
    fixture.detectChanges();
    const buttons = [...(fixture.nativeElement as HTMLElement).querySelectorAll('button')];
    buttons.find((button) => button.classList.contains('recent-open'))!.click();
    buttons.find((button) => button.classList.contains('forget'))!.click();
    expect(opened).toEqual(['C:/Final/proyecto.tobbyworkspace']);
    expect(forgotten).toEqual(['w1']);
    expect(fixture.nativeElement.textContent).toContain('Final');
    expect(fixture.nativeElement.textContent).toContain('Hoy');
  });

  it('muestra un estado útil cuando no hay recientes', () => {
    const fixture = TestBed.createComponent(StartupComponent);
    fixture.componentRef.setInput('recents', []);
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('Aún no hay proyectos recientes');
  });
});
