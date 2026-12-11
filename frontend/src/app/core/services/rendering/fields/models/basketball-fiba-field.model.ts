import { BasketballFieldModel } from './basketball-field.model';
import { FieldSizes } from '../field-sizes';

const fieldSize = FieldSizes['basketball-fiba'];

// Baloncesto (FIBA): medidas reglamentarias en metros, normalizadas al largo.
export class BasketballFibaFieldModel extends BasketballFieldModel {
  constructor() {
    super('basketball-fiba', fieldSize.default[0], fieldSize.default[1]);
  }

  protected computeDimensions(): void {
    this.circleRadius = 1.8 / this.fieldLength;
    this.threePointLine = 6.75 / this.fieldLength;
    this.basketToSide = 1.575 / this.fieldLength;
  }

  protected keypointsInMeters(): number[][] {
    return [[0.0, 0.0], [8.325, 0.0], [14.0, 0.0], [19.675, 0.0], [28.0, 0.0], [28.0, 0.9], [28.0, 5.05], [28.0, 9.95], [28.0, 14.1], [28.0, 15.0], [19.675, 15.0], [14.0, 15.0], [8.325, 15.0], [0.0, 15.0], [0.0, 14.1], [0.0, 9.95], [0.0, 5.05], [0.0, 0.9], [3.0, 0.9], [3.0, 14.1], [25.0, 0.9], [25.0, 14.1], [5.8, 5.05], [5.8, 9.95], [22.2, 5.05], [22.2, 9.95], [14.0, 5.7], [14.0, 9.3]];
  }
}
