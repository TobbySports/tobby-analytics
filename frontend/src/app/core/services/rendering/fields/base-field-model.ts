import type { FieldType } from '../../../models/generated/FieldType';
import { FieldDrawing, FieldLineStyle, FieldPath } from './field-geometry';
import { FieldSizes } from './field-sizes';

export type FieldKeypoint = [number, number];
export type CreateFieldPath = () => FieldPath;
export type AddFieldPath = (name: string, path: FieldPath, style?: FieldLineStyle) => void;

//  ____________LARGO_____________
// |                              |
// |                              | A
// |                              | N
// |                              | C
// |                              | H
// |                              | O
// |______________________________|
//
// Coordenadas normalizadas: el largo mide 1 y el ancho `ancho/largo`; el
// origen es la esquina de arriba a la izquierda y la Y crece hacia abajo.

/**
 * Modelo de una cancha: calcula sus puntos clave (esquinas, areas, centro...)
 * a partir de las medidas reglamentarias y dibuja sus lineas. Cada deporte
 * implementa `computeField` y `drawField`.
 */
export abstract class BaseFieldModel {
  length = 1.0;
  width = 1.0;
  lengthHalf = 0.5;
  widthHalf = 0.5;
  private _fieldLength: number;
  private _fieldWidth: number;
  private _fieldRows: number;
  private _fieldColumns: number;
  private _fieldAspectRatio = 1;
  private _fieldAspectRatioInv = 1;
  private _keypointsMap: Record<string, FieldKeypoint> = {};
  private _keypointsArray: { x: number; y: number }[] = [];
  private _drawing: FieldDrawing | null = null;

  constructor(
    private readonly _fieldType: FieldType,
    fieldLength: number,
    fieldWidth: number,
    fieldRows = 1,
    fieldColumns = 1,
    private readonly _fieldSquared = false,
  ) {
    this._fieldLength = fieldLength;
    this._fieldWidth = fieldWidth;
    this._fieldRows = fieldRows;
    this._fieldColumns = fieldColumns;
    this._updateNormalizedSize();
  }

  get fieldType(): FieldType {
    return this._fieldType;
  }
  /** Largo real en metros. */
  get fieldLength(): number {
    return this._fieldLength;
  }
  /** Ancho real en metros. */
  get fieldWidth(): number {
    return this._fieldWidth;
  }
  get minFieldLength(): number {
    return FieldSizes[this._fieldType].min[0];
  }
  get maxFieldLength(): number {
    return FieldSizes[this._fieldType].max[0];
  }
  get minFieldWidth(): number {
    return FieldSizes[this._fieldType].min[1];
  }
  get maxFieldWidth(): number {
    return FieldSizes[this._fieldType].max[1];
  }
  get fieldRows(): number {
    return this._fieldRows;
  }
  get fieldColumns(): number {
    return this._fieldColumns;
  }
  /** Canchas cuadradas (beisbol): no se estiran a lo ancho. */
  get fieldSquared(): boolean {
    return this._fieldSquared;
  }
  get fieldAspectRatio(): number {
    return this._fieldAspectRatio;
  }
  get fieldAspectRatioInv(): number {
    return this._fieldAspectRatioInv;
  }
  get nModelKeypoints(): number {
    return this._keypointsArray.length;
  }
  get keypointsMap(): Record<string, FieldKeypoint> {
    return this._keypointsMap;
  }
  /** Puntos clave en un orden fijo por deporte (para calibrar camaras). */
  get keypointsArray(): { x: number; y: number }[] {
    return this._keypointsArray;
  }
  set keypointsArray(value: { x: number; y: number }[]) {
    this._keypointsArray = value;
  }

  /** Cambia las medidas (o la grilla); el dibujo se recalcula al pedirlo. */
  setSize(fieldLength: number, fieldWidth: number, fieldRows = this._fieldRows, fieldColumns = this._fieldColumns): void {
    this._fieldLength = fieldLength;
    this._fieldWidth = fieldWidth;
    this._fieldRows = fieldRows;
    this._fieldColumns = fieldColumns;
    this._updateNormalizedSize();
    this._drawing = null;
  }

  /** Puntos clave, trazos, puntos y textos de la cancha (se cachea). */
  getDrawing(): FieldDrawing {
    if (this._drawing) {
      return this._drawing;
    }
    this._keypointsMap = {};
    this._keypointsArray = [];
    this.computeField();
    const drawing: FieldDrawing = { length: this.length, width: this.width, paths: [], points: [], labels: [] };
    this.drawField(
      () => new FieldPath(),
      (name, path, style = 'line') => drawing.paths.push({ name, style, path }),
    );
    this.drawExtras(drawing);
    this._drawing = drawing;
    return drawing;
  }

  /** Calcula `keypointsMap` / `keypointsArray` y los parametros del dibujo. */
  protected abstract computeField(): void;

  /** Dibuja las lineas con los puntos ya calculados. */
  protected abstract drawField(createPath: CreateFieldPath, addPath: AddFieldPath): void;

  /** Puntos (penales) y textos (yardas) ademas de las lineas. */
  protected drawExtras(_drawing: FieldDrawing): void {}

  private _updateNormalizedSize(): void {
    this._fieldAspectRatio = this._fieldLength / this._fieldWidth;
    this._fieldAspectRatioInv = 1.0 / this._fieldAspectRatio;
    this.length = 1.0;
    this.width = this._fieldAspectRatioInv;
    this.lengthHalf = 0.5;
    this.widthHalf = this._fieldAspectRatioInv * 0.5;
  }
}

/** Angulo de un vector (como `Vector2.angle()` de three.js: 0..2PI). */
export function vectorAngle(x: number, y: number): number {
  const angle = Math.atan2(-y, -x) + Math.PI;
  return angle;
}

export function degreesToRadians(degrees: number): number {
  return (degrees * Math.PI) / 180;
}
