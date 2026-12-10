import { AddFieldPath, CreateFieldPath } from '../base-field-model';
import { FieldSizes } from '../field-sizes';
import { IceHockeyFieldModel } from './ice-hockey-field.model';

const fieldSize = FieldSizes['ice-hockey-iihf'];

// Hockey sobre hielo (IIHF): medidas reglamentarias en metros, normalizadas al largo.
export class IceHockeyIihfFieldModel extends IceHockeyFieldModel {
  constructor() {
    super('ice-hockey-iihf', fieldSize.default[0], fieldSize.default[1]);
  }

  protected computeDimensions(): void {
    this.halfCenterBlock = 8.83 / this.fieldLength;
    this.lengthBehindGoal = 4.0 / this.fieldLength;
    this.distanceCenterToMiddle = 6.7 / this.fieldLength;
    this.distanceCenterToGoal = 6.09 / this.fieldLength;
    this.distanceGoalLineToSide = 1.3 / this.fieldLength;
    this.radiusArea = 1.83 / this.fieldLength;
    this.radiusCircleInner = 0.3 / this.fieldLength;
    this.radiusCircle = 4.57 / this.fieldLength;
    this.radiusCorner = 8.5 / this.fieldLength;
    this.radiusScorekeeper = 3.0 / this.fieldLength;
    this.widthArea = 3.5 / this.fieldLength;
    this.pieceCircle = 0.45 / this.fieldLength;
    this.distanceCenterToPieceCircle = 1.75 * 0.5 / this.fieldLength; // 5'9" between pieces
  }

  protected drawGoalAreas(createMesh: CreateFieldPath, renderMesh: AddFieldPath): void {
    const keypointsMap = this.keypointsMap;
    const goalAreaLeft = createMesh();
    goalAreaLeft.arc(...keypointsMap['goalLeft'], this.radiusArea, -Math.PI * 0.5, Math.PI * 0.5, false);
    renderMesh('goal-area-left', goalAreaLeft);
    const goalAreaRight = createMesh();
    goalAreaRight.arc(...keypointsMap['goalRight'], this.radiusArea, Math.PI * 0.5, -Math.PI * 0.5, false);
    renderMesh('goal-area-Right', goalAreaRight);
  }
}
