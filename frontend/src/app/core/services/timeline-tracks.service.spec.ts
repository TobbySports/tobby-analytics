import { beforeEach, describe, expect, it } from 'vitest';
import type { AnnotationDocument } from './database/annotation-database';
import { TimelineTracksService } from './timeline-tracks.service';

const drawing = (id: string, options: object | null = { isVisible: { checked: true }, isLocked: { checked: false } }) => ({ _id: id, options }) as unknown as AnnotationDocument;

describe('pistas de la línea de tiempo: ojo, candado e imán', () => {
  beforeEach(() => localStorage.clear());

  it('ocultar o bloquear los dibujos no cambia los del proyecto: el reproductor recibe copias', () => {
    const tracks = new TimelineTracksService();
    const items = [drawing('a'), drawing('sin-opciones', null)];
    expect(tracks.drawings(items)).toBe(items);
    tracks.toggleHidden('drawing');
    const shown = tracks.drawings(items);
    expect(shown[0].options).toMatchObject({ isVisible: { checked: false }, isLocked: { checked: false } });
    expect(shown[1]).toBe(items[1]);
    expect(items[0].options).toMatchObject({ isVisible: { checked: true } });
    // La copia se conserva mientras no cambie el dibujo, para no volver a crear lo que está en pantalla.
    expect(tracks.drawings(items)[0]).toBe(shown[0]);
    tracks.toggleLocked('drawing');
    expect(tracks.drawings(items)[0].options).toMatchObject({ isVisible: { checked: false }, isLocked: { checked: true } });
    tracks.toggleHidden('drawing');
    tracks.toggleLocked('drawing');
    expect(tracks.drawings(items)).toBe(items);
  });

  it('el imán viene puesto y se recuerda; los ojos y candados, no', () => {
    const tracks = new TimelineTracksService();
    expect(tracks.magnet()).toBe(true);
    tracks.toggleMagnet();
    tracks.toggleHidden('field');
    const reopened = new TimelineTracksService();
    expect(reopened.magnet()).toBe(false);
    expect(reopened.isHidden('field')).toBe(false);
  });
});
