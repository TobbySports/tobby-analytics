import { describe, expect, it } from 'vitest';
import { buildMergedCodeName } from './coding-merge-sequences.utils';

describe('nombre del código fusionado', () => {
  it('junta los nombres si entran', () => {
    expect(buildMergedCodeName(['Pase', 'Tiro'])).toBe('Pase + Tiro');
  });

  it('abrevia lo distinto cuando comparten palabras (como Metrica)', () => {
    expect(buildMergedCodeName(['Ataque Pase', 'Ataque Tiro'])).toBe('Ataque: P + T');
  });

  it('si un nombre es todo palabras en común no queda vacío («Gol copia» con «Gol»)', () => {
    expect(buildMergedCodeName(['Gol copia', 'Gol'])).toBe('Gol copia + Gol');
    expect(buildMergedCodeName(['Gol', 'Gol en contra'])).toBe('Gol + Gol en contra');
  });

  it('nombres largos sin nada en común: iniciales cortadas con «+ ...»', () => {
    const name = buildMergedCodeName(['Recuperación alta de balón', 'Transición ofensiva rápida', 'Finalización desde fuera del área']);
    expect(name.length).toBeLessThanOrEqual(40);
    expect(name).toBe('RADB + TOR + FDFDÁ');
  });
});
