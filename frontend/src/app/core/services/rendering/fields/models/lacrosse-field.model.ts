import { AddFieldPath, BaseFieldModel, CreateFieldPath } from '../base-field-model';
import { FieldSizes } from '../field-sizes';

const fieldSize = FieldSizes['lacrosse'];

// Lacrosse: medidas reglamentarias en metros, normalizadas al largo.
export class LacrosseFieldModel extends BaseFieldModel {
  protected distanceBackGoalLine = 0;
  protected distanceBackRestrainingLine = 0;
  protected distanceRestrainingLineMidfield = 0;
  protected radiusGoal = 0;
  protected wingSpace = 0;

  constructor() {
    super('lacrosse', fieldSize.default[0], fieldSize.default[1]);
  }

  protected computeField(): void {
    // Fixed dimensions.
    this.distanceBackRestrainingLine = 32.0 / this.fieldLength;
    this.distanceBackGoalLine = 13.72 / this.fieldLength;
    this.distanceRestrainingLineMidfield = 18.29 / this.fieldLength;
    this.wingSpace = 9.14 / this.fieldLength;
    this.radiusGoal = 2.75 / this.fieldLength;
    // Orden fijo por deporte (para calibrar camaras mas adelante).
    const keypointsArray = [[0.0, 0.0], [this.lengthHalf - this.distanceRestrainingLineMidfield, 0.0], [this.lengthHalf, 0.0], [this.lengthHalf + this.distanceRestrainingLineMidfield, 0.0], [this.length, 0.0], [this.length, this.wingSpace], [this.length, this.widthHalf], [this.length, this.width - this.wingSpace], [this.length, this.width], [this.lengthHalf + this.distanceRestrainingLineMidfield, this.width], [this.lengthHalf, this.width], [this.lengthHalf - this.distanceRestrainingLineMidfield, this.width], [0.0, this.width], [0.0, this.width - this.wingSpace], [0.0, this.widthHalf], [0.0, this.wingSpace], [this.lengthHalf - this.distanceRestrainingLineMidfield, this.wingSpace], [this.lengthHalf, this.wingSpace], [this.lengthHalf + this.distanceRestrainingLineMidfield, this.wingSpace], [this.lengthHalf + this.distanceRestrainingLineMidfield, this.width - this.wingSpace], [this.lengthHalf, this.width - this.wingSpace], [this.lengthHalf - this.distanceRestrainingLineMidfield, this.width - this.wingSpace], [this.distanceBackGoalLine, this.widthHalf], [this.lengthHalf - this.distanceRestrainingLineMidfield, this.widthHalf], [this.lengthHalf, this.widthHalf], [this.lengthHalf + this.distanceRestrainingLineMidfield, this.widthHalf], [this.length - this.distanceBackGoalLine, this.widthHalf]];
    this.keypointsArray = keypointsArray.map(v => ({
      x: v[0],
      y: v[1]
    }));
  }

  protected drawField(createMesh: CreateFieldPath, renderMesh: AddFieldPath): void {
    const keypoints = this.keypointsArray;
    // Exterior lines.
    const exteriorLines = createMesh();
    exteriorLines.moveTo(keypoints[0].x, keypoints[0].y);
    exteriorLines.lineTo(keypoints[4].x, keypoints[4].y);
    exteriorLines.lineTo(keypoints[8].x, keypoints[8].y);
    exteriorLines.lineTo(keypoints[12].x, keypoints[12].y);
    exteriorLines.lineTo(keypoints[0].x, keypoints[0].y);
    renderMesh('exterior-lines', exteriorLines);
    // Vertical lines.
    const verticalLineLeft = createMesh();
    verticalLineLeft.moveTo(keypoints[1].x, keypoints[1].y);
    verticalLineLeft.lineTo(keypoints[11].x, keypoints[11].y);
    renderMesh('vertical-line-left', verticalLineLeft);
    const verticalLineRight = createMesh();
    verticalLineRight.moveTo(keypoints[3].x, keypoints[3].y);
    verticalLineRight.lineTo(keypoints[9].x, keypoints[9].y);
    renderMesh('vertical-line-right', verticalLineRight);
    const verticalLineCenter = createMesh();
    verticalLineCenter.moveTo(keypoints[2].x, keypoints[2].y);
    verticalLineCenter.lineTo(keypoints[10].x, keypoints[10].y);
    renderMesh('vertical-line-center', verticalLineCenter);
    // Horizontal lines.
    const horizontalLineTopLeft = createMesh();
    horizontalLineTopLeft.moveTo(keypoints[15].x, keypoints[15].y);
    horizontalLineTopLeft.lineTo(keypoints[16].x, keypoints[16].y);
    renderMesh('horizontal-line-top-left', horizontalLineTopLeft);
    const horizontalLineTopRight = createMesh();
    horizontalLineTopRight.moveTo(keypoints[18].x, keypoints[18].y);
    horizontalLineTopRight.lineTo(keypoints[5].x, keypoints[5].y);
    renderMesh('horizontal-line-top-right', horizontalLineTopRight);
    const horizontalLineTopCenter = createMesh();
    horizontalLineTopCenter.moveTo(keypoints[17].x - this.wingSpace, keypoints[17].y);
    horizontalLineTopCenter.lineTo(keypoints[17].x + this.wingSpace, keypoints[17].y);
    renderMesh('horizontal-line-top-center', horizontalLineTopCenter);
    const horizontalLineBottomLeft = createMesh();
    horizontalLineBottomLeft.moveTo(keypoints[13].x, keypoints[13].y);
    horizontalLineBottomLeft.lineTo(keypoints[21].x, keypoints[21].y);
    renderMesh('horizontal-line-bottom-left', horizontalLineBottomLeft);
    const horizontalLineBottomRight = createMesh();
    horizontalLineBottomRight.moveTo(keypoints[19].x, keypoints[19].y);
    horizontalLineBottomRight.lineTo(keypoints[7].x, keypoints[7].y);
    renderMesh('horizontal-line-bottom-right', horizontalLineBottomRight);
    const horizontalLineBottomCenter = createMesh();
    horizontalLineBottomCenter.moveTo(keypoints[20].x - this.wingSpace, keypoints[20].y);
    horizontalLineBottomCenter.lineTo(keypoints[20].x + this.wingSpace, keypoints[20].y);
    renderMesh('horizontal-line-bottom-center', horizontalLineBottomCenter);
    // Goal circles.
    const goalLeft = createMesh();
    goalLeft.arc(keypoints[22].x, keypoints[22].y, this.radiusGoal, 0.0, 2.0 * Math.PI, false);
    renderMesh('goal-left', goalLeft);
    const goalRight = createMesh();
    goalRight.arc(keypoints[26].x, keypoints[26].y, this.radiusGoal, 0.0, 2.0 * Math.PI, false);
    renderMesh('goal-right', goalRight);
  }
}
