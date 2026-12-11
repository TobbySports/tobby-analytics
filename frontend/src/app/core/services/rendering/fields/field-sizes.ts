import type { FieldType } from '../../../models/generated/FieldType';
import type { FieldSize } from '../../../models/generated/FieldSize';

// Medidas reglamentarias en metros [largo, ancho] (las mismas que
// `FieldType::size` en shared-types, Rust). Con min/max distintos el usuario
// puede ajustar el tamano dentro de ese rango.
export const FieldSizes: Readonly<Record<FieldType, FieldSize>> = {
  football: { default: [105.0, 68.0], min: [90.0, 45.0], max: [120.0, 90.0] },
  'custom-grid': { default: [10.0, 10.0], min: [1.0, 1.0], max: [150.0, 150.0] },
};

/** Orden en que se muestran en los menus, con su nombre en espanol. */
export const FieldLabels: ReadonlyArray<{ type: FieldType; label: string }> = [
  { type: 'football', label: 'Fútbol' },
  { type: 'custom-grid', label: 'Cuadrícula personalizada' },
];
