import { BasketballFieldModel } from './basketball-field.model';
import { FieldSizes } from '../field-sizes';

const fieldSize = FieldSizes['basketball-ncaa'];

// Baloncesto (NCAA): medidas reglamentarias en metros, normalizadas al largo.
export class BasketballNcaaFieldModel extends BasketballFieldModel {
  constructor() {
    super('basketball-ncaa', fieldSize.default[0], fieldSize.default[1]);
  }

  protected computeDimensions(): void {
    this.circleRadius = 1.83 / this.fieldLength;
    this.threePointLine = 6.75 / this.fieldLength;
    this.basketToSide = 1.6 / this.fieldLength;
  }

  protected keypointsInMeters(): number[][] {
    return [[0.0, 0.0], [8.534, 0.0], [14.325, 0.0], [20.116, 0.0], [28.65, 0.0], [28.65, 1.02], [28.65, 5.8], [28.65, 9.44], [28.65, 14.22], [28.65, 15.24], [20.116, 15.24], [14.325, 15.24], [8.534, 15.24], [0.0, 15.24], [0.0, 14.22], [0.0, 9.44], [0.0, 5.8], [0.0, 1.02], [3.0, 1.02], [3.0, 14.22], [25.65, 1.02], [25.65, 14.22], [5.79, 5.8], [5.79, 9.44], [22.86, 5.8], [22.86, 9.44], [14.325, 5.79], [14.325, 9.45]];
  }

  protected override hasInnerFreeThrowSemiCircles(): boolean {
    return true;
  }
}
