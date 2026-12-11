import { AddFieldPath, CreateFieldPath } from '../base-field-model';
import { BasketballFieldModel } from './basketball-field.model';
import { FieldSizes } from '../field-sizes';

const fieldSize = FieldSizes['basketball-nba'];

// Baloncesto (NBA): medidas reglamentarias en metros, normalizadas al largo.
export class BasketballNbaFieldModel extends BasketballFieldModel {
  constructor() {
    super('basketball-nba', fieldSize.default[0], fieldSize.default[1]);
  }

  protected computeDimensions(): void {
    this.circleRadius = 1.83 / this.fieldLength;
    this.threePointLine = 7.24 / this.fieldLength;
    this.basketToSide = 1.6 / this.fieldLength;
  }

  protected keypointsInMeters(): number[][] {
    return [[0.0, 0.0], [8.534, 0.0], [14.325, 0.0], [20.116, 0.0], [28.65, 0.0], [28.65, 0.914], [28.65, 5.1816], [28.65, 10.05], [28.65, 14.326], [28.65, 15.24], [20.116, 15.24], [14.325, 15.24], [8.534, 15.24], [0.0, 15.24], [0.0, 14.326], [0.0, 10.05], [0.0, 5.1816], [0.0, 0.914], [4.26, 0.914], [4.26, 14.326], [24.39, 0.914], [24.39, 14.326], [5.79, 5.1816], [5.79, 10.05], [22.86, 5.1816], [22.86, 10.05], [14.325, 5.79], [14.325, 9.45]];
  }

  protected override hasInnerFreeThrowSemiCircles(): boolean {
    return true;
  }

  protected override drawInnerSmallBoxes(createMesh: CreateFieldPath, renderMesh: AddFieldPath): void {
    const keypointsMap = this.keypointsMap;
    const keypointFreeThrowLeft = keypointsMap['freeThrowLeft'];
    const keypointFreeThrowRight = keypointsMap['freeThrowRight'];
    const innerSmallBoxTopLeft = createMesh();
    innerSmallBoxTopLeft.moveTo(0.0, keypointFreeThrowLeft[1] - this.circleRadius);
    innerSmallBoxTopLeft.lineTo(keypointFreeThrowLeft[0], keypointFreeThrowLeft[1] - this.circleRadius);
    renderMesh('inner-small-box-top-left', innerSmallBoxTopLeft);
    const innerSmallBoxBottomLeft = createMesh();
    innerSmallBoxBottomLeft.moveTo(0.0, keypointFreeThrowLeft[1] + this.circleRadius);
    innerSmallBoxBottomLeft.lineTo(keypointFreeThrowLeft[0], keypointFreeThrowLeft[1] + this.circleRadius);
    renderMesh('inner-small-box-bottom-left', innerSmallBoxBottomLeft);
    const innerSmallBoxTopRight = createMesh();
    innerSmallBoxTopRight.moveTo(1.0, keypointFreeThrowRight[1] - this.circleRadius);
    innerSmallBoxTopRight.lineTo(keypointFreeThrowRight[0], keypointFreeThrowRight[1] - this.circleRadius);
    renderMesh('inner-small-box-top-right', innerSmallBoxTopRight);
    const innerSmallBoxBottomRight = createMesh();
    innerSmallBoxBottomRight.moveTo(1.0, keypointFreeThrowRight[1] + this.circleRadius);
    innerSmallBoxBottomRight.lineTo(keypointFreeThrowRight[0], keypointFreeThrowRight[1] + this.circleRadius);
    renderMesh('inner-small-box-bottom-right', innerSmallBoxBottomRight);
  }
}
