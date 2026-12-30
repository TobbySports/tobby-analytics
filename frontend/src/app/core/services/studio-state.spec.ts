import { TestBed } from '@angular/core/testing';
import { StudioState } from './studio-state';

describe('Herramientas en pantalla completa', () => {
  const create = () => {
    TestBed.resetTestingModule();
    return TestBed.inject(StudioState);
  };
  beforeEach(() => localStorage.clear());

  it('empiezan sueltas y recuerdan si se fijan o se mueven', () => {
    const state = create();
    expect(state.toolsPinned()).toBe(false);
    expect(state.toolsPlace()).toBeNull();
    state.pinTools(true);
    state.placeTools({ x: 0.2, y: 0.3 });
    expect(create().toolsPinned()).toBe(true);
    expect(create().toolsPlace()).toEqual({ x: 0.2, y: 0.3 });
  });

  it('descartan un sitio guardado que queda fuera de la pantalla', () => {
    localStorage.setItem('tobby.studio.player-tools.v1', '{"pinned":false,"place":{"x":4,"y":0.1}}');
    expect(create().toolsPlace()).toBeNull();
  });

  it('al salir vuelve el panel que había', () => {
    const state = create();
    state.reveal('presets');
    state.enterPlayer();
    expect(state.inspector()).toBe(false);
    state.reveal('inspector');
    state.leavePlayer();
    expect([state.active(), state.inspector()]).toEqual(['presets', true]);
  });
});
