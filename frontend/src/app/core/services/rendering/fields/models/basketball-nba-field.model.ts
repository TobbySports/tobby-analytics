import { AddFieldPath, BaseFieldModel, CreateFieldPath, vectorAngle } from '../base-field-model';
import { FieldSizes } from '../field-sizes';

const fieldSize = FieldSizes['basketball-nba'];

// Baloncesto (NBA): medidas reglamentarias en metros, normalizadas al largo.
export class BasketballNbaFieldModel extends BaseFieldModel {
  protected basketToSide = 0;
  protected circleRadius = 0;
  protected threePointLine = 0;
  protected threePointLineAngleBottomLeft = 0;
  protected threePointLineAngleBottomRight = 0;
  protected threePointLineAngleTopLeft = 0;
  protected threePointLineAngleTopRight = 0;

  constructor() {
    super('basketball-nba', fieldSize.default[0], fieldSize.default[1]);
  }

  protected computeField(): void {
    // Fixed dimensions.
    this.circleRadius = 1.83 / this.fieldLength;
    this.threePointLine = 7.24 / this.fieldLength;
    this.basketToSide = 1.6 / this.fieldLength;
    // Orden fijo por deporte (para calibrar camaras mas adelante).
    const keypointsArray = [[0.0, 0.0], [8.534, 0.0], [14.325, 0.0], [20.116, 0.0], [28.65, 0.0], [28.65, 0.914], [28.65, 5.1816], [28.65, 10.05], [28.65, 14.326], [28.65, 15.24], [20.116, 15.24], [14.325, 15.24], [8.534, 15.24], [0.0, 15.24], [0.0, 14.326], [0.0, 10.05], [0.0, 5.1816], [0.0, 0.914], [4.26, 0.914], [4.26, 14.326], [24.39, 0.914], [24.39, 14.326], [5.79, 5.1816], [5.79, 10.05], [22.86, 5.1816], [22.86, 10.05], [14.325, 5.79], [14.325, 9.45]];
    this.keypointsArray = keypointsArray.map(v => ({
      x: v[0] / this.fieldLength,
      y: v[1] / this.fieldLength
    }));
    const keypointsMap = this.keypointsMap;
    // Center.
    keypointsMap['center'] = [this.lengthHalf, this.widthHalf];
    // Baskets.
    keypointsMap['basketLeft'] = [this.basketToSide, this.widthHalf];
    keypointsMap['basketRight'] = [this.length - this.basketToSide, this.widthHalf];
    // Free throws.
    keypointsMap['freeThrowLeft'] = [this.keypointsArray[22].x, this.widthHalf];
    keypointsMap['freeThrowRight'] = [this.keypointsArray[24].x, this.widthHalf];
    // Three-point lines.
    const threePointLineDiffTopLeft = [this.keypointsArray[18].x - keypointsMap['basketLeft'][0], this.keypointsArray[18].y - keypointsMap['basketLeft'][1]];
    const threePointLineDiffBottomLeft = [this.keypointsArray[19].x - keypointsMap['basketLeft'][0], this.keypointsArray[19].y - keypointsMap['basketLeft'][1]];
    const threePointLineDiffTopRight = [this.keypointsArray[20].x - keypointsMap['basketRight'][0], this.keypointsArray[20].y - keypointsMap['basketRight'][1]];
    const threePointLineDiffBottomRight = [this.keypointsArray[21].x - keypointsMap['basketRight'][0], this.keypointsArray[21].y - keypointsMap['basketRight'][1]];
    // Store some params needed for rendering.
    this.threePointLineAngleTopLeft = vectorAngle(...(threePointLineDiffTopLeft as [number, number]));
    this.threePointLineAngleBottomLeft = vectorAngle(...(threePointLineDiffBottomLeft as [number, number]));
    // Invert diffs to be drawn properly.
    this.threePointLineAngleTopRight = vectorAngle(...(threePointLineDiffBottomRight as [number, number]));
    this.threePointLineAngleBottomRight = vectorAngle(...(threePointLineDiffTopRight as [number, number]));
  }

  protected drawField(createMesh: CreateFieldPath, renderMesh: AddFieldPath): void {
    const keypointsMap = this.keypointsMap;
    const keypoints = this.keypointsArray;
    // Exterior.
    const exteriorLines = createMesh();
    exteriorLines.moveTo(keypoints[0].x, keypoints[0].y);
    exteriorLines.lineTo(keypoints[4].x, keypoints[4].y);
    exteriorLines.lineTo(keypoints[9].x, keypoints[9].y);
    exteriorLines.lineTo(keypoints[13].x, keypoints[13].y);
    exteriorLines.lineTo(keypoints[0].x, keypoints[0].y);
    renderMesh('exterior-lines', exteriorLines);
    // Small boxes.
    const smallBoxLeft = createMesh();
    smallBoxLeft.moveTo(keypoints[16].x, keypoints[16].y);
    smallBoxLeft.lineTo(keypoints[22].x, keypoints[22].y);
    smallBoxLeft.lineTo(keypoints[23].x, keypoints[23].y);
    smallBoxLeft.lineTo(keypoints[15].x, keypoints[15].y);
    renderMesh('small-box-left', smallBoxLeft);
    const smallBoxRight = createMesh();
    smallBoxRight.moveTo(keypoints[6].x, keypoints[6].y);
    smallBoxRight.lineTo(keypoints[24].x, keypoints[24].y);
    smallBoxRight.lineTo(keypoints[25].x, keypoints[25].y);
    smallBoxRight.lineTo(keypoints[7].x, keypoints[7].y);
    renderMesh('small-box-right', smallBoxRight);
    // Inner small boxes.
    const keypointFreeThrowLeft = keypointsMap['freeThrowLeft'];
    const innerSmallBoxTopLeft = createMesh();
    innerSmallBoxTopLeft.moveTo(0.0, keypointFreeThrowLeft[1] - this.circleRadius);
    innerSmallBoxTopLeft.lineTo(keypointFreeThrowLeft[0], keypointFreeThrowLeft[1] - this.circleRadius);
    renderMesh('inner-small-box-top-left', innerSmallBoxTopLeft);
    const innerSmallBoxBottomLeft = createMesh();
    innerSmallBoxBottomLeft.moveTo(0.0, keypointFreeThrowLeft[1] + this.circleRadius);
    innerSmallBoxBottomLeft.lineTo(keypointFreeThrowLeft[0], keypointFreeThrowLeft[1] + this.circleRadius);
    renderMesh('inner-small-box-bottom-left', innerSmallBoxBottomLeft);
    const keypointFreeThrowRight = keypointsMap['freeThrowRight'];
    const innerSmallBoxTopRight = createMesh();
    innerSmallBoxTopRight.moveTo(1.0, keypointFreeThrowRight[1] - this.circleRadius);
    innerSmallBoxTopRight.lineTo(keypointFreeThrowRight[0], keypointFreeThrowRight[1] - this.circleRadius);
    renderMesh('inner-small-box-top-right', innerSmallBoxTopRight);
    const innerSmallBoxBottomRight = createMesh();
    innerSmallBoxBottomRight.moveTo(1.0, keypointFreeThrowRight[1] + this.circleRadius);
    innerSmallBoxBottomRight.lineTo(keypointFreeThrowRight[0], keypointFreeThrowRight[1] + this.circleRadius);
    renderMesh('inner-small-box-bottom-right', innerSmallBoxBottomRight);
    // Center circle.
    const keypointCenter = keypointsMap['center'];
    const centerCircle = createMesh();
    centerCircle.arc(...keypointCenter, this.circleRadius, 0.0, 2.0 * Math.PI, false);
    renderMesh('center-circle', centerCircle);
    // Middle line.
    const middleLine = createMesh();
    middleLine.moveTo(keypoints[2].x, keypoints[2].y);
    middleLine.lineTo(keypoints[11].x, keypoints[11].y);
    renderMesh('middle-line', middleLine);
    // Three point line boxes.
    const threePointLineBoxTopLeft = createMesh();
    threePointLineBoxTopLeft.moveTo(keypoints[17].x, keypoints[17].y);
    threePointLineBoxTopLeft.lineTo(keypoints[18].x, keypoints[18].y);
    renderMesh('three-point-line-box-top-left', threePointLineBoxTopLeft);
    const threePointLineBoxBottomLeft = createMesh();
    threePointLineBoxBottomLeft.moveTo(keypoints[14].x, keypoints[14].y);
    threePointLineBoxBottomLeft.lineTo(keypoints[19].x, keypoints[19].y);
    renderMesh('three-point-line-box-bottom-left', threePointLineBoxBottomLeft);
    const threePointLineBoxTopRight = createMesh();
    threePointLineBoxTopRight.moveTo(keypoints[20].x, keypoints[20].y);
    threePointLineBoxTopRight.lineTo(keypoints[5].x, keypoints[5].y);
    renderMesh('three-point-line-box-top-right', threePointLineBoxTopRight);
    const threePointLineBoxBottomRight = createMesh();
    threePointLineBoxBottomRight.moveTo(keypoints[21].x, keypoints[21].y);
    threePointLineBoxBottomRight.lineTo(keypoints[8].x, keypoints[8].y);
    renderMesh('three-point-line-box-bottom-right', threePointLineBoxBottomRight);
    // Three point lines.
    const keypointBasketLeft = keypointsMap['basketLeft'];
    const threePointLineLeft = createMesh();
    threePointLineLeft.arc(...keypointBasketLeft, this.threePointLine, this.threePointLineAngleTopLeft, this.threePointLineAngleBottomLeft, false);
    renderMesh('three-point-line-left', threePointLineLeft);
    const keypointBasketRight = keypointsMap['basketRight'];
    const threePointLineRight = createMesh();
    threePointLineRight.arc(...keypointBasketRight, this.threePointLine, this.threePointLineAngleTopRight, this.threePointLineAngleBottomRight, false);
    renderMesh('three-point-line-right', threePointLineRight);
    // Free throw semi-circles.
    const freeThrowSemiCircleOutLeft = createMesh();
    freeThrowSemiCircleOutLeft.arc(...keypointFreeThrowLeft, this.circleRadius, -Math.PI * 0.5, Math.PI * 0.5, false);
    renderMesh('free-throw-semi-circle-out-left', freeThrowSemiCircleOutLeft);
    const freeThrowSemiCircleOutRight = createMesh();
    freeThrowSemiCircleOutRight.arc(...keypointFreeThrowRight, this.circleRadius, Math.PI * 0.5, -Math.PI * 0.5, false);
    renderMesh('free-throw-semi-circle-out-right', freeThrowSemiCircleOutRight);
    const freeThrowSemiCircleInLeft = createMesh();
    freeThrowSemiCircleInLeft.arc(...keypointFreeThrowLeft, this.circleRadius, Math.PI * 0.5, -Math.PI * 0.5, false);
    renderMesh('free-throw-semi-circle-in-left', freeThrowSemiCircleInLeft, 'dashed');
    const freeThrowSemiCircleInRight = createMesh();
    freeThrowSemiCircleInRight.arc(...keypointFreeThrowRight, this.circleRadius, -Math.PI * 0.5, Math.PI * 0.5, false);
    renderMesh('free-throw-semi-circle-in-right', freeThrowSemiCircleInRight, 'dashed');
  }
}
