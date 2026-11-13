import { AddFieldPath, BaseFieldModel, CreateFieldPath, vectorAngle } from '../base-field-model';
import { FieldSizes } from '../field-sizes';

const fieldSize = FieldSizes['handball'];

// Balonmano: medidas reglamentarias en metros, normalizadas al largo.
export class HandballFieldModel extends BaseFieldModel {
  protected distanceAreaToSide = 0;
  protected distanceLine9mToSide = 0;
  protected distanceSubstitutionLine = 0;
  protected intersectionLine9mBottomLeft = 0;
  protected intersectionLine9mBottomRight = 0;
  protected intersectionLine9mTopLeft = 0;
  protected intersectionLine9mTopRight = 0;
  protected line4m = 0;
  protected line6m = 0;
  protected line7m = 0;
  protected line9m = 0;
  protected radiusCenter = 0;
  protected widthGoal = 0;
  protected widthLine4m = 0;
  protected widthLine7m = 0;
  protected widthSubstitution = 0;

  constructor() {
    super('handball', fieldSize.default[0], fieldSize.default[1]);
  }

  protected computeField(): void {
    // Fixed dimensions.
    this.line4m = 4.0 / this.fieldLength;
    this.line7m = 7.0 / this.fieldLength;
    this.line9m = 9.0 / this.fieldLength;
    this.line6m = 6.0 / this.fieldLength;
    this.widthGoal = 3.0 / this.fieldLength;
    this.widthLine4m = 0.25 / this.fieldLength;
    this.widthLine7m = 0.5 / this.fieldLength;
    this.widthSubstitution = 0.5 / this.fieldLength;
    this.distanceSubstitutionLine = 4.5 / this.fieldLength;
    this.distanceLine9mToSide = 2.96 / this.fieldLength;
    this.distanceAreaToSide = (this.width - (2.0 * this.line6m + this.widthGoal)) / 2.0;
    this.radiusCenter = 3.0 / this.fieldLength;
    // Orden fijo por deporte (para calibrar camaras mas adelante).
    const keypointsArray = [[0.0, 0.0], [this.line9m, 0.0], [this.lengthHalf, 0.0], [this.length - this.line9m, 0.0], [this.length, 0.0], [this.length, this.distanceAreaToSide], [this.length, this.distanceAreaToSide + this.line6m], [this.length, this.distanceAreaToSide + this.line6m + this.widthGoal], [this.length, this.width - this.distanceAreaToSide], [this.length, this.width], [this.length - this.line9m, this.width], [this.lengthHalf + this.distanceSubstitutionLine, this.width], [this.lengthHalf, this.width], [this.lengthHalf - this.distanceSubstitutionLine, this.width], [this.line9m, this.width], [0.0, this.width], [0.0, this.width - this.distanceAreaToSide], [0.0, this.distanceAreaToSide + this.line6m + this.widthGoal], [0.0, this.distanceAreaToSide + this.line6m], [0.0, this.distanceAreaToSide], [this.lengthHalf, this.widthHalf - this.radiusCenter], [this.lengthHalf, this.widthHalf + this.radiusCenter], [this.lengthHalf - this.radiusCenter, this.widthHalf], [this.lengthHalf + this.radiusCenter, this.widthHalf], [this.line4m, this.widthHalf], [this.line7m, this.widthHalf], [this.length - this.line7m, this.widthHalf], [this.length - this.line4m, this.widthHalf], [this.distanceLine9mToSide, 0.0], [this.distanceLine9mToSide, this.width], [this.length - this.distanceLine9mToSide, 0.0], [this.length - this.distanceLine9mToSide, this.width]];
    this.keypointsArray = keypointsArray.map(v => ({
      x: v[0],
      y: v[1]
    }));
    // Center.
    this.keypointsMap['center'] = [this.lengthHalf, this.widthHalf];
    const goalLine9mDiffTopLeft = [this.keypointsArray[28].x - this.keypointsArray[18].x, this.keypointsArray[28].y - this.keypointsArray[18].y];
    this.intersectionLine9mTopLeft = vectorAngle(...(goalLine9mDiffTopLeft as [number, number]));
    const goalLine9mDiffBottomLeft = [this.keypointsArray[29].x - this.keypointsArray[17].x, this.keypointsArray[29].y - this.keypointsArray[17].y];
    this.intersectionLine9mBottomLeft = vectorAngle(...(goalLine9mDiffBottomLeft as [number, number]));
    const goalLine9mDiffTopRight = [this.keypointsArray[30].x - this.keypointsArray[6].x, this.keypointsArray[30].y - this.keypointsArray[6].y];
    this.intersectionLine9mTopRight = vectorAngle(...(goalLine9mDiffTopRight as [number, number]));
    const goalLine9mDiffBottomRight = [this.keypointsArray[31].x - this.keypointsArray[7].x, this.keypointsArray[31].y - this.keypointsArray[7].y];
    this.intersectionLine9mBottomRight = vectorAngle(...(goalLine9mDiffBottomRight as [number, number]));
  }

  protected drawField(createMesh: CreateFieldPath, renderMesh: AddFieldPath): void {
    const keypoints = this.keypointsArray;
    const keypointsMap = this.keypointsMap;
    // Exterior lines.
    const exteriorLines = createMesh();
    exteriorLines.moveTo(keypoints[0].x, keypoints[0].y);
    exteriorLines.lineTo(keypoints[4].x, keypoints[4].y);
    exteriorLines.lineTo(keypoints[9].x, keypoints[9].y);
    exteriorLines.lineTo(keypoints[15].x, keypoints[15].y);
    exteriorLines.lineTo(keypoints[0].x, keypoints[0].y);
    renderMesh('exterior-lines', exteriorLines);
    // Center.
    const centerLine = createMesh();
    centerLine.moveTo(keypoints[2].x, keypoints[2].y);
    centerLine.lineTo(keypoints[12].x, keypoints[12].y);
    renderMesh('center-line', centerLine);
    const centerCircle = createMesh();
    centerCircle.arc(...keypointsMap['center'], this.radiusCenter, 0.0, 2.0 * Math.PI, false);
    renderMesh('center-circle', centerCircle);
    // 6m. lines.
    const line6mTopLeft = createMesh();
    line6mTopLeft.arc(keypoints[18].x, keypoints[18].y, this.line6m, -Math.PI * 0.5, 0.0, false);
    renderMesh('line-6m-top-left', line6mTopLeft);
    const line6mBottomLeft = createMesh();
    line6mBottomLeft.arc(keypoints[17].x, keypoints[17].y, this.line6m, 0.0, Math.PI * 0.5, false);
    renderMesh('line-6m-bottom-left', line6mBottomLeft);
    const line6mMiddleLeft = createMesh();
    line6mMiddleLeft.moveTo(keypoints[17].x + this.line6m, keypoints[17].y);
    line6mMiddleLeft.lineTo(keypoints[18].x + this.line6m, keypoints[18].y);
    renderMesh('line-6m-middle-left', line6mMiddleLeft);
    const line6mTopRight = createMesh();
    line6mTopRight.arc(keypoints[6].x, keypoints[6].y, this.line6m, -Math.PI, -Math.PI * 0.5, false);
    renderMesh('line-6m-top-right', line6mTopRight);
    const line6mBottomRight = createMesh();
    line6mBottomRight.arc(keypoints[7].x, keypoints[7].y, this.line6m, Math.PI * 0.5, -Math.PI, false);
    renderMesh('line-6m-bottom-right', line6mBottomRight);
    const line6mMiddleRight = createMesh();
    line6mMiddleRight.moveTo(keypoints[6].x - this.line6m, keypoints[6].y);
    line6mMiddleRight.lineTo(keypoints[7].x - this.line6m, keypoints[7].y);
    renderMesh('line-6m-middle-right', line6mMiddleRight);
    // 9m lines.
    const line9mTopLeft = createMesh();
    line9mTopLeft.arc(keypoints[18].x, keypoints[18].y, this.line9m, this.intersectionLine9mTopLeft, 0.0, false);
    renderMesh('line-9m-top-left', line9mTopLeft, 'dashed');
    const line9mBottomLeft = createMesh();
    line9mBottomLeft.arc(keypoints[17].x, keypoints[17].y, this.line9m, 0.0, this.intersectionLine9mBottomLeft, false);
    renderMesh('line-9m-bottom-left', line9mBottomLeft, 'dashed');
    const line9mMiddleLeft = createMesh();
    line9mMiddleLeft.moveTo(keypoints[17].x + this.line9m, keypoints[17].y);
    line9mMiddleLeft.lineTo(keypoints[18].x + this.line9m, keypoints[18].y);
    renderMesh('line-9m-middle-left', line9mMiddleLeft, 'dashed');
    const line9mTopRight = createMesh();
    line9mTopRight.arc(keypoints[6].x, keypoints[6].y, this.line9m, Math.PI, this.intersectionLine9mTopRight, false);
    renderMesh('line-9m-top-right', line9mTopRight, 'dashed');
    const line9mBottomRight = createMesh();
    line9mBottomRight.arc(keypoints[7].x, keypoints[7].y, this.line9m, this.intersectionLine9mBottomRight, -Math.PI, false);
    renderMesh('line-9m-bottom-right', line9mBottomRight, 'dashed');
    const line9mMiddleRight = createMesh();
    line9mMiddleRight.moveTo(keypoints[6].x - this.line9m, keypoints[6].y);
    line9mMiddleRight.lineTo(keypoints[7].x - this.line9m, keypoints[7].y);
    renderMesh('line-9m-middle-right', line9mMiddleRight, 'dashed');
    // 4m. lines.
    const line4mLeft = createMesh();
    line4mLeft.moveTo(keypoints[24].x, keypoints[24].y - this.widthLine4m);
    line4mLeft.lineTo(keypoints[24].x, keypoints[24].y + this.widthLine4m);
    renderMesh('line-4m-left', line4mLeft);
    const line4mRight = createMesh();
    line4mRight.moveTo(keypoints[27].x, keypoints[27].y - this.widthLine4m);
    line4mRight.lineTo(keypoints[27].x, keypoints[27].y + this.widthLine4m);
    renderMesh('line-4m-right', line4mRight);
    // 7m lines.
    const line7mLeft = createMesh();
    line7mLeft.moveTo(keypoints[25].x, keypoints[25].y - this.widthLine7m);
    line7mLeft.lineTo(keypoints[25].x, keypoints[25].y + this.widthLine7m);
    renderMesh('line-7m-left', line7mLeft);
    const line7mRight = createMesh();
    line7mRight.moveTo(keypoints[26].x, keypoints[26].y - this.widthLine7m);
    line7mRight.lineTo(keypoints[26].x, keypoints[26].y + this.widthLine7m);
    renderMesh('line-7m-right', line7mRight);
    // Substitution lines.
    const substitutionLeft = createMesh();
    substitutionLeft.moveTo(keypoints[13].x, keypoints[13].y - this.widthSubstitution);
    substitutionLeft.lineTo(keypoints[13].x, keypoints[13].y + this.widthSubstitution);
    renderMesh('substitution-left', substitutionLeft);
    const substitutionRight = createMesh();
    substitutionRight.moveTo(keypoints[11].x, keypoints[11].y - this.widthSubstitution);
    substitutionRight.lineTo(keypoints[11].x, keypoints[11].y + this.widthSubstitution);
    renderMesh('substitution-right', substitutionRight);
  }
}
