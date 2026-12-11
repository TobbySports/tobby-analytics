import { AddFieldPath, CreateFieldPath } from '../base-field-model';
import { FieldSizes } from '../field-sizes';
import { IceHockeyFieldModel } from './ice-hockey-field.model';

const fieldSize = FieldSizes['ice-hockey-nhl'];

// Hockey sobre hielo (NHL): medidas reglamentarias en metros, normalizadas al largo.
export class IceHockeyNhlFieldModel extends IceHockeyFieldModel {
  protected angleLeftArea = 0;
  protected angleRightArea = 0;
  protected distanceCenterToFaceoff = 0;
  protected lengthArea = 0;
  protected trapezoidBigSide = 0;
  protected trapezoidSmallSide = 0;

  constructor() {
    super('ice-hockey-nhl', fieldSize.default[0], fieldSize.default[1]);
  }

  protected computeDimensions(): void {
    this.halfCenterBlock = 7.62 / this.fieldLength;
    this.lengthBehindGoal = 3.35 / this.fieldLength;
    this.distanceCenterToMiddle = 6.7 / this.fieldLength;
    this.distanceCenterToGoal = 6.09 / this.fieldLength;
    this.distanceCenterToFaceoff = this.halfCenterBlock - 1.52 / this.fieldLength;
    this.distanceGoalLineToSide = 1.8 / this.fieldLength;
    this.radiusArea = 1.83 / this.fieldLength;
    this.radiusCircleInner = 0.3 / this.fieldLength;
    this.radiusCircle = 4.57 / this.fieldLength;
    this.radiusCorner = 8.5 / this.fieldLength;
    this.radiusScorekeeper = 3.0 / this.fieldLength;
    this.widthArea = 2.43 / this.fieldLength;
    this.lengthArea = 1.362 / this.fieldLength;
    this.pieceCircle = 0.45 / this.fieldLength;
    this.distanceCenterToPieceCircle = 1.75 * 0.5 / this.fieldLength; // 5'9" between pieces
    this.trapezoidBigSide = 8.5344 / this.fieldLength;
    this.trapezoidSmallSide = 5.48 / this.fieldLength;
    this.angleLeftArea = Math.PI * 0.23;
    this.angleRightArea = Math.PI * 0.77;
  }

  protected override extraKeypoints(): number[][] {
    return [[this.lengthBehindGoal + this.lengthArea, this.widthHalf - this.widthArea * 0.5], [this.lengthBehindGoal + this.lengthArea, this.widthHalf + this.widthArea * 0.5], [this.length - (this.lengthBehindGoal + this.lengthArea), this.widthHalf - this.widthArea * 0.5], [this.length - (this.lengthBehindGoal + this.lengthArea), this.widthHalf + this.widthArea * 0.5], [0.0, this.widthHalf - this.trapezoidBigSide * 0.5], [this.lengthBehindGoal, this.widthHalf - this.trapezoidSmallSide * 0.5], [this.lengthBehindGoal, this.widthHalf + this.trapezoidSmallSide * 0.5], [0.0, this.widthHalf + this.trapezoidBigSide * 0.5], [this.length, this.widthHalf - this.trapezoidBigSide * 0.5], [this.length - this.lengthBehindGoal, this.widthHalf - this.trapezoidSmallSide * 0.5], [this.length - this.lengthBehindGoal, this.widthHalf + this.trapezoidSmallSide * 0.5], [this.length, this.widthHalf + this.trapezoidBigSide * 0.5]];
  }

  protected override faceoffDistance(): number {
    return this.distanceCenterToFaceoff;
  }

  protected drawGoalAreas(createMesh: CreateFieldPath, renderMesh: AddFieldPath): void {
    const keypointsMap = this.keypointsMap;
    const keypoints = this.keypointsArray;
    const keypointGoalLeft = keypointsMap['goalLeft'];
    const goalAreaCircleLeft = createMesh();
    goalAreaCircleLeft.arc(...keypointGoalLeft, this.radiusArea, -this.angleLeftArea, this.angleLeftArea, false);
    renderMesh('goal-area-circle-left', goalAreaCircleLeft);
    const goalAreaLineALeft = createMesh();
    goalAreaLineALeft.moveTo(keypointGoalLeft[0], keypointGoalLeft[1] - this.widthArea * 0.5);
    goalAreaLineALeft.lineTo(keypointGoalLeft[0] + this.lengthArea, keypointGoalLeft[1] - this.widthArea * 0.5);
    renderMesh('goal-area-line-a-left', goalAreaLineALeft);
    const goalAreaLineBLeft = createMesh();
    goalAreaLineBLeft.moveTo(keypointGoalLeft[0], keypointGoalLeft[1] + this.widthArea * 0.5);
    goalAreaLineBLeft.lineTo(keypointGoalLeft[0] + this.lengthArea, keypointGoalLeft[1] + this.widthArea * 0.5);
    renderMesh('goal-area-line-b-left', goalAreaLineBLeft);
    const keypointGoalRight = keypointsMap['goalRight'];
    const goalAreaRight = createMesh();
    goalAreaRight.arc(...keypointGoalRight, this.radiusArea, this.angleRightArea, -this.angleRightArea, false);
    renderMesh('goal-area-right', goalAreaRight);
    const goalAreaLineARight = createMesh();
    goalAreaLineARight.moveTo(keypointGoalRight[0], keypointGoalRight[1] - this.widthArea * 0.5);
    goalAreaLineARight.lineTo(keypointGoalRight[0] - this.lengthArea, keypointGoalRight[1] - this.widthArea * 0.5);
    renderMesh('goal-area-line-a-right', goalAreaLineARight);
    const goalAreaLineBRight = createMesh();
    goalAreaLineBRight.moveTo(keypointGoalRight[0], keypointGoalRight[1] + this.widthArea * 0.5);
    goalAreaLineBRight.lineTo(keypointGoalRight[0] - this.lengthArea, keypointGoalRight[1] + this.widthArea * 0.5);
    renderMesh('goal-area-line-b-right', goalAreaLineBRight);
    // Trapezoid lines.
    const trapezoidLineALeft = createMesh();
    trapezoidLineALeft.moveTo(keypoints[46].x, keypoints[46].y);
    trapezoidLineALeft.lineTo(keypoints[47].x, keypoints[47].y);
    renderMesh('trapezoid-line-a-left', trapezoidLineALeft);
    const trapezoidLineBLeft = createMesh();
    trapezoidLineBLeft.moveTo(keypoints[48].x, keypoints[48].y);
    trapezoidLineBLeft.lineTo(keypoints[49].x, keypoints[49].y);
    renderMesh('trapezoid-line-b-left', trapezoidLineBLeft);
    const trapezoidLineARight = createMesh();
    trapezoidLineARight.moveTo(keypoints[50].x, keypoints[50].y);
    trapezoidLineARight.lineTo(keypoints[51].x, keypoints[51].y);
    renderMesh('trapezoid-line-a-right', trapezoidLineARight);
    const trapezoidLineBRight = createMesh();
    trapezoidLineBRight.moveTo(keypoints[52].x, keypoints[52].y);
    trapezoidLineBRight.lineTo(keypoints[53].x, keypoints[53].y);
    renderMesh('trapezoid-line-b-right', trapezoidLineBRight);
  }
}
