import { AddFieldPath, BaseFieldModel, CreateFieldPath, degreesToRadians } from '../base-field-model';
import { FieldSizes } from '../field-sizes';

const fieldSize = FieldSizes['baseball'];

// Béisbol: medidas reglamentarias en metros, normalizadas al largo.
export class BaseballFieldModel extends BaseFieldModel {
  protected radiusBases = 0;
  protected radiusIn = 0;
  protected radiusInExtraAngle = 0;
  protected radiusMound = 0;
  protected radiusOut = 0;
  protected radiusOutExtraAngle = 0;
  protected side = 0;
  protected startingGrass = 0;

  constructor(fieldLength: number = fieldSize.default[0], fieldWidth: number = fieldSize.default[1]) {
    super('baseball', fieldLength, fieldWidth, 1, 1, true);
  }

  protected computeField(): void {
    // Fixed dimensions.
    this.side = 27.43 / this.fieldLength;
    this.radiusMound = 2.7 / this.fieldLength;
    this.radiusBases = 3.96 / this.fieldLength;
    this.radiusIn = 28.9 / this.fieldLength;
    this.radiusOut = 1.0 - this.side * 0.5;
    this.radiusInExtraAngle = degreesToRadians(28.0);
    this.radiusOutExtraAngle = degreesToRadians(7.0);
    this.startingGrass = this.side * 0.5 + 25.66 / this.fieldLength;
    // Orden fijo por deporte (para calibrar camaras mas adelante).
    const keypointsArray = [[this.length, this.width], [this.length - this.side, this.width], [this.length - this.side, this.width - this.side], [this.length, this.width - this.side], [this.length - this.side / 2.0, this.width - this.side / 2.0], [this.length - this.startingGrass, this.width], [this.length, this.width - this.startingGrass], [this.length - this.side / 2.0 - this.radiusIn, this.width - this.side / 2.0], [this.length - this.side / 2.0, this.width - this.side / 2.0 - this.radiusIn], [0.0, this.width], [this.length, 0.0]];
    this.keypointsArray = keypointsArray.map(v => ({
      x: v[0],
      y: v[1]
    }));
  }

  protected drawField(createMesh: CreateFieldPath, renderMesh: AddFieldPath): void {
    const keypoints = this.keypointsArray;
    // Long lines.
    const longLine0 = createMesh();
    longLine0.moveTo(keypoints[0].x, keypoints[0].y);
    longLine0.lineTo(keypoints[9].x, keypoints[9].y);
    renderMesh('long-line-0', longLine0);
    const longLine1 = createMesh();
    longLine1.moveTo(keypoints[0].x, keypoints[0].y);
    longLine1.lineTo(keypoints[10].x, keypoints[10].y);
    renderMesh('long-line-1', longLine1);
    // Base lines.
    const lineBase01 = createMesh();
    lineBase01.moveTo(keypoints[0].x - this.radiusBases, keypoints[0].y);
    lineBase01.lineTo(keypoints[1].x + this.radiusBases, keypoints[1].y);
    renderMesh('line-base-0-1', lineBase01);
    const lineBase12 = createMesh();
    lineBase12.moveTo(keypoints[1].x, keypoints[1].y - this.radiusBases);
    lineBase12.lineTo(keypoints[2].x, keypoints[2].y + this.radiusBases);
    renderMesh('line-base-1-2', lineBase12);
    const lineBase23 = createMesh();
    lineBase23.moveTo(keypoints[2].x + this.radiusBases, keypoints[2].y);
    lineBase23.lineTo(keypoints[3].x - this.radiusBases, keypoints[3].y);
    renderMesh('line-base-2-3', lineBase23);
    const lineBase30 = createMesh();
    lineBase30.moveTo(keypoints[3].x, keypoints[3].y + this.radiusBases);
    lineBase30.lineTo(keypoints[0].x, keypoints[0].y - this.radiusBases);
    renderMesh('line-base-3-0', lineBase30);
    // Quarter circles of the bases.
    const quarterCircleBase0 = createMesh();
    quarterCircleBase0.arc(keypoints[0].x, keypoints[0].y, this.radiusBases, -Math.PI, -Math.PI * 0.5, false);
    renderMesh('quarter-circle-base-0', quarterCircleBase0);
    const quarterCircleBase1 = createMesh();
    quarterCircleBase1.arc(keypoints[1].x, keypoints[1].y, this.radiusBases, -Math.PI * 0.5, 0.0, false);
    renderMesh('quarter-circle-base-1', quarterCircleBase1);
    const quarterCircleBase2 = createMesh();
    quarterCircleBase2.arc(keypoints[2].x, keypoints[2].y, this.radiusBases, 0.0, Math.PI * 0.5, false);
    renderMesh('quarter-circle-base-2', quarterCircleBase2);
    const quarterCircleBase3 = createMesh();
    quarterCircleBase3.arc(keypoints[3].x, keypoints[3].y, this.radiusBases, Math.PI * 0.5, -Math.PI, false);
    renderMesh('quarter-circle-base-3', quarterCircleBase3);
    // Center circle.
    const centralCircle = createMesh();
    centralCircle.arc(keypoints[4].x, keypoints[4].y, this.radiusMound, 0.0, 2.0 * Math.PI, false);
    renderMesh('center-circle', centralCircle);
    // Inner partial circle.
    const innerCircle = createMesh();
    innerCircle.arc(keypoints[4].x, keypoints[4].y, this.radiusIn, -Math.PI - this.radiusInExtraAngle, -Math.PI * 0.5 + this.radiusInExtraAngle, false);
    renderMesh('inner-circle', innerCircle);
    // Outer partial circle.
    const outerCircle = createMesh();
    outerCircle.arc(keypoints[4].x, keypoints[4].y, this.radiusOut, -Math.PI - this.radiusOutExtraAngle, -Math.PI * 0.5 + this.radiusOutExtraAngle, false);
    renderMesh('outer-circle', outerCircle);
  }
}
