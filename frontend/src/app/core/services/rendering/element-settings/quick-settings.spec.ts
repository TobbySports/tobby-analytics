import { describe, expect, it } from 'vitest';
import { AnnotationType } from '../../../models/rendering/annotation-type.model';
import type { AnnotationDocument } from '../../database/annotation-database';
import { quickColors, quickRadius, quickShape, quickSize, quickThickness, type QuickChange } from './quick-settings';

const scale = { fieldLengthM: 105, videoHeight: 720 };

function item(innerType: string, options: Record<string, unknown>): AnnotationDocument {
  return { _id: 'a', name: innerType, type: AnnotationType.Video, innerType, parentId: null, options } as unknown as AnnotationDocument;
}

const only = (changes: QuickChange[]) => (changes[0].value as { value: number }).value;

describe('propiedades rápidas: nada desaparece al mínimo', () => {
  const ring = item('ring', { width: { value: 0.9 }, radius: { value: 0.2 }, color: { color: '#ffe60a' }, segments: { value: 0 }, gap: { value: 0 } });

  it('el grosor de un anillo no baja de lo que se ve', () => {
    const thickness = quickThickness([ring], [ring], scale)!;
    expect(thickness.min).toBeGreaterThanOrEqual(1);
    // 0,1 × radio × alto del vídeo = píxeles por unidad de ancho.
    expect(only(thickness.change(0)) * 0.1 * 0.2 * 720).toBeCloseTo(1, 3);
    expect(only(thickness.change(5)) * 0.1 * 0.2 * 720).toBeCloseTo(5, 3);
  });

  it('una figura puede quedarse sin borde si tiene relleno, no si es transparente', () => {
    const polygon = (fill: string) => item('polygon', { widthMultiplier: { value: 1 }, color: { color: '#ffffff' }, fillColor: { color: fill } });
    const [filled, hollow] = [polygon('rgba(255, 0, 0, 0.5)'), polygon('rgba(255, 0, 0, 0)')];
    expect(quickThickness([filled], [filled], scale)!.min).toBe(0);
    expect(quickThickness([hollow], [hollow], scale)!.min).toBeGreaterThanOrEqual(1);
  });

  it('el radio y el tamaño tampoco llegan a un punto', () => {
    const radius = quickRadius([ring], [ring], scale)!;
    expect(only(radius.change(0)) * 720).toBeCloseTo(6, 3);
    const text = item('text', { scale: { x: { value: 1 }, y: { value: 1 } }, scaleAll: { value: 1 } });
    const size = quickSize([text])!;
    expect(size.min).toBe(25);
    expect(only(size.change(1))).toBeCloseTo(0.25);
    expect(only(size.change(200))).toBeCloseTo(2);
  });

  it('cambiar la forma de la línea no toca el grosor ni el radio', () => {
    for (const shape of ['dashed', 'glow'] as const) expect(quickShape([ring])!.choose(shape).map((v) => v.path)).not.toContain('width');
  });

  it('no ofrece el color de un borde que no se ve', () => {
    const shape = (width: number) => item('shape-planar', { color: { color: '#2fd27a' }, strokeColor: { color: '#ffffff' }, strokeWidth: { value: width } });
    expect(quickColors([shape(0)]).map((v) => v.label)).toEqual(['Relleno']);
    expect(quickColors([shape(0.02)]).map((v) => v.label)).toEqual(['Relleno', 'Borde']);
  });
});
