import { describe, expect, it } from 'vitest';
import { playerFieldFactor, scaleSizesToField } from './visualization.service';

// Como la referencia (updatePayloadByFactor): al insertar una visualización 3D sus tamaños
// pasan de unidades del lienzo a unidades de cancha con el factor 2D→3D del centro del video.
describe('tamaños de visualizaciones 3D', () => {
  it('escala radio, alto, letra, forma y ancho de línea con el factor', () => {
    const ring = { radius: { value: 0.04 }, height: { value: 0.01 }, width: { value: 0.3 } };
    scaleSizesToField('ring', ring, 0.5);
    expect(ring.radius.value).toBeCloseTo(0.02);
    expect(ring.height.value).toBeCloseTo(0.005);
    // El ancho del aro no es un tamaño en la referencia.
    expect(ring.width.value).toBe(0.3);

    const text = { fontSize: { value: 0.155 } };
    scaleSizesToField('text', text, 0.2);
    expect(text.fontSize.value).toBeCloseTo(0.031);

    const shape = { size: { x: { value: 0.13 }, y: { value: 0.03 } }, borderRadius: { value: 0.16 }, strokeWidth: { value: 0.2 } };
    scaleSizesToField('shape-planar', shape, 2);
    expect(shape.size.x.value).toBeCloseTo(0.26);
    expect(shape.size.y.value).toBeCloseTo(0.06);
    // El rectángulo guarda la raíz del radio: al doble de tamaño, el doble de radio.
    expect(shape.borderRadius.value ** 2).toBeCloseTo(0.16 ** 2 * 2);
    const hexagon = { size: { x: { value: 0.1 }, y: { value: 0.1 } }, borderRadius: { value: 0.02 }, shapeType: { selected: 'hexagon' } };
    scaleSizesToField('shape-planar', hexagon, 2);
    expect(hexagon.borderRadius.value).toBeCloseTo(0.04);
    // El borde no se escala.
    expect(shape.strokeWidth.value).toBe(0.2);

    const line = { widthMultiplier: { value: 0.6 } };
    scaleSizesToField('line', line, 0.5);
    expect(line.widthMultiplier.value).toBeCloseTo(0.3);
  });

  it('las marcas del suelo salen a la medida del jugador', () => {
    // Un preset tan ancho como alto es el jugador mide 1,8 m en cualquier cancha.
    for (const length of [105, 100]) expect(0.07 * playerFieldFactor(length) * length).toBeCloseTo(1.8);
  });

  it('también escala el tamaño de los destellos de las transiciones', () => {
    const options = {
      radius: { value: 1 },
      transitionsIn: { values: [{ id: 'sprite', targetParams: [{ data: { options: { sizeAll: { value: 0.05 } } } }] }, { id: 'fade', targetParams: [] }] },
    };
    scaleSizesToField('halo', options, 0.5);
    expect(options.transitionsIn.values[0].targetParams[0].data!.options.sizeAll.value).toBeCloseTo(0.025);
    expect(options.radius.value).toBeCloseTo(0.5);
  });
});
