import { describe, expect, it } from 'vitest';
import { colorToCss } from '../../../components/controls/edit-event';
import { TrackRoleColors } from '../../../constants/tracking-data.constants';
import { withTrackRoleColors } from '../../../factories/rendering/field-options.factory';
import type { AnnotationDocument } from '../../database/annotation-database';
import { BuiltinDesigns } from '../../visualization-designs';
import { TobbyYellow, teamColorChanges, teamColorEdits, withChosenColors } from './team-color';

const [home, away] = Object.values(TrackRoleColors);
const solid = (color: string) => colorToCss({ color: color.toLowerCase(), opacity: 100 });
const mark = (color: string) => ({ color: { color }, teamColor: { fields: ['color'] } });
const applied = (options: Record<string, any>, players: string[]) => teamColorChanges(options, players).map((c) => (c.value as { color: string }).color.toLowerCase());

describe('color del equipo en las marcas', () => {
  it('toma el del equipo si todos los jugadores son del mismo', () => {
    expect(applied(mark(TobbyYellow), [home])).toEqual([solid(home)]);
    expect(applied(mark(TobbyYellow), [home, home])).toEqual([solid(home)]);
  });

  it('vuelve al amarillo con jugadores de equipos distintos o sin ninguno', () => {
    expect(applied(mark(home), [home, away])).toEqual([solid(TobbyYellow)]);
    expect(applied(mark(home), [])).toEqual([solid(TobbyYellow)]);
  });

  it('no toca un color elegido por el usuario ni una marca sin color automático', () => {
    expect(applied(mark('#8844cc'), [home])).toEqual([]);
    expect(applied({ color: { color: TobbyYellow } }, [home])).toEqual([]);
  });

  it('conserva la transparencia', () => {
    const [color] = applied(mark('rgba(255, 230, 10, 0.4)'), [away]);
    expect(color).toMatch(/0\.4\)$/);
  });

  it('cambia las piezas de dentro aunque vengan antes que su padre, y nada de fuera', () => {
    const item = (_id: string, parentId: string | null) => ({ _id, parentId, options: mark(TobbyYellow) }) as unknown as AnnotationDocument;
    const items = [item('nieto', 'hijo'), item('hijo', 'raiz'), item('otro', null), item('raiz', null)];
    expect(teamColorEdits(items, items[3], [home]).map((e) => e.id).sort()).toEqual(['hijo', 'nieto', 'raiz']);
  });
});

describe('diseños del catálogo', () => {
  const design = (id: string) => BuiltinDesigns.find((p) => p.id === `builtin|${id}`)!;

  it('los radares 2D van planos en la pantalla aunque haya cancha', () => {
    for (const id of ['field-radar-2d-1', 'field-radar-2d-2', 'field-radar-2d-mini', 'field-radar-2d-team-size']) {
      const radar = design(id).items.find((i) => i.innerType === 'field-radar')!;
      expect((radar.options['is3d'] as { checked: boolean }).checked, id).toBe(false);
    }
  });

  it('las líneas del fuera de juego cruzan la cancha', () => {
    const lines = design('offside').items.filter((i) => i.innerType === 'line');
    expect(lines).toHaveLength(2);
    for (const line of lines) expect((line.options['points'] as { y: { value: number } }[]).map((p) => p.y.value)).toEqual([0, 1]);
  });

  it('cada pieza dice dónde va, para no nacer lejos de su grupo', () => {
    for (const p of BuiltinDesigns) for (const i of p.items) expect(i.options['position'], i.key).toBeDefined();
  });
});

describe('proyectos guardados antes', () => {
  const colors = (a: string, b: string) => ({ teamAColor: { color: a }, teamBColor: { color: b }, teamCColor: { color: 'rgba(0, 235, 0, 0)' } });

  it('un radar con los colores de fábrica antiguos pasa a los de los recuadros', () => {
    const radar = withTrackRoleColors('field-radar', colors('#2354FF', '#ff3333'));
    expect(radar.teamAColor.color).toBe(TrackRoleColors.team0);
    expect(radar.teamBColor.color).toBe(TrackRoleColors.team1);
  });

  it('un radar con colores elegidos por el usuario se respeta', () => {
    const chosen = colors('#112233', '#445566');
    expect(withTrackRoleColors('field-radar', chosen)).toBe(chosen);
  });
});

it('un color elegido por el usuario no cambia al elegir jugador, aunque sea uno de los de Tobby', () => {
  const item = { _id: 'a', options: { color: { color: TobbyYellow }, teamColor: { fields: ['color'] } } } as unknown as AnnotationDocument;
  const other = Object.values(TrackRoleColors)[0];
  const [own] = withChosenColors([item], [{ id: 'a', path: 'color', value: { color: other } }]).slice(1);
  expect(own).toEqual({ id: 'a', path: 'teamColor', value: { fields: [] } });
  // Cambiar solo la transparencia no es elegir otro color.
  expect(withChosenColors([item], [{ id: 'a', path: 'color', value: { color: `${TobbyYellow}80` } }])).toHaveLength(1);
});

it('elegir el color de la línea de fuera de juego apaga el automático, que lo tapaba', () => {
  const line = (id: string, subType: string) => ({ _id: id, parentId: 'fdj', innerType: 'line', options: { color: { color: TobbyYellow }, metadata: { type: 'offside', subType } } });
  const items = [{ _id: 'fdj', innerType: 'offside', options: { automaticColor: { checked: true } } }, line('a', 'attack'), line('d', 'defense')] as unknown as AnnotationDocument[];
  const pick = (id: string, color: string) => withChosenColors(items, [{ id, path: 'color', value: { color } }]).slice(1);
  expect(pick('a', '#ff00ff')).toEqual([{ id: 'fdj', path: 'automaticColor', value: { checked: false } }]);
  // La defensa nunca fue automática, y cambiar solo la transparencia no elige otro color.
  expect(pick('d', '#ff00ff')).toEqual([]);
  expect(pick('a', `${TobbyYellow}80`)).toEqual([]);
});
