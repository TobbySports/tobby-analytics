import type { FieldType } from '../../../models/generated/FieldType';
import type { BaseFieldModel } from './base-field-model';
import { CustomGridFieldModel } from './models/custom-grid-field.model';
import { FootballFieldModel } from './models/football-field.model';

/**
 * Modelo de cancha. Tobby trabaja sólo con fútbol (más la cuadrícula libre para
 * ejercicios); un proyecto antiguo con otro deporte se dibuja como fútbol.
 */
export function getFieldModel(fieldType: FieldType, fieldLength?: number, fieldWidth?: number, fieldRows?: number, fieldColumns?: number): BaseFieldModel {
  if (fieldType === 'custom-grid') {
    return new CustomGridFieldModel(fieldLength, fieldWidth, fieldRows, fieldColumns);
  }
  return new FootballFieldModel(fieldLength, fieldWidth);
}
