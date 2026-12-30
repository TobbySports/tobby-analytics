import { DeferBlockBehavior, TestBed } from '@angular/core/testing';
import { App } from './app';

describe('App', () => {
  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [App],
      deferBlockBehavior: DeferBlockBehavior.Manual,
    })
      .compileComponents();
    // Compilar la app entera en frío pasa de 10 s en equipos modestos.
  }, 30000);

  it('should create the app', () => {
    const fixture = TestBed.createComponent(App);
    const app = fixture.componentInstance;
    expect(app).toBeTruthy();
  });

  it('should render title', async () => {
    const fixture = TestBed.createComponent(App);
    await fixture.whenStable();
    const compiled = fixture.nativeElement as HTMLElement;
    // El nombre va en dos piezas de distinto grosor: lo que se lee en voz alta es la etiqueta.
    const title = compiled.querySelector('h1')!;
    expect(title.getAttribute('aria-label')).toBe('Tobby Analytics');
    expect([...title.querySelectorAll('span')].map((part) => part.textContent)).toEqual(['Tobby', 'Analytics']);
  });

  it('shows the Tobby start screen while no project is open', () => {
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();
    const startup = (fixture.nativeElement as HTMLElement).querySelector('app-startup');
    expect(startup?.textContent).toContain('Empieza tu próximo análisis');
    expect(startup?.textContent).toContain('Crear proyecto');
    expect(startup?.textContent).toContain('Proyectos recientes');
  });

  it('offers Live capture before the project has a timeline', async () => {
    const fixture = TestBed.createComponent(App);
    const app = fixture.componentInstance as unknown as {
      workspace: { set(value: unknown): void };
    };
    app.workspace.set({ id: 'workspace-live-empty', path: 'C:/tmp/live', name: 'Live' });
    fixture.detectChanges();
    await fixture.whenStable();

    const live = fixture.nativeElement.querySelector('.empty-live') as HTMLDetailsElement | null;
    expect(fixture.nativeElement.querySelector('app-startup')).toBeNull();
    expect(live?.querySelector('summary')?.textContent).toContain('Grabar en vivo');
    expect(live?.textContent).toContain('graba sólo la codificación');
  });
});
