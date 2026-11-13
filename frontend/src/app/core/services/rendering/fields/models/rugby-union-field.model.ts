import { AddFieldPath, BaseFieldModel, CreateFieldPath } from '../base-field-model';
import { FieldSizes } from '../field-sizes';

const fieldSize = FieldSizes['rugby-union'];

// Rugby union: medidas reglamentarias en metros, normalizadas al largo.
export class RugbyUnionFieldModel extends BaseFieldModel {
  protected cross15 = 0;
  protected cross5 = 0;
  protected lengthFixed = 0;
  protected lengthInGoal = 0;
  protected line10 = 0;
  protected line22 = 0;
  protected widthCross = 0;
  protected widthHalfCross = 0;

  constructor(fieldLength: number = fieldSize.default[0], fieldWidth: number = fieldSize.default[1]) {
    super('rugby-union', fieldLength, fieldWidth);
  }

  protected computeField(): void {
    // Fixed dimensions.
    this.lengthFixed = 100.0 / this.fieldLength;
    this.lengthInGoal = (this.length - this.lengthFixed) / 2;
    this.line22 = 22.0 / this.fieldLength;
    this.line10 = 10.0 / this.fieldLength;
    this.cross5 = 5.0 / this.fieldLength;
    this.cross15 = 15.0 / this.fieldLength;
    this.widthCross = 5.0 / this.fieldLength;
    this.widthHalfCross = this.widthCross * 0.5;
    // Orden fijo por deporte (para calibrar camaras mas adelante).
    const keypointsArray = [[0.0, 0.0], [this.lengthInGoal, 0.0], [this.lengthInGoal + this.line22, 0.0], [this.lengthHalf, 0.0], [this.length - (this.lengthInGoal + this.line22), 0.0], [this.length - this.lengthInGoal, 0.0], [this.length, 0.0], [this.length, this.width], [this.length - this.lengthInGoal, this.width], [this.length - (this.lengthInGoal + this.line22), this.width], [this.lengthHalf, this.width], [this.lengthInGoal + this.line22, this.width], [this.lengthInGoal, this.width], [0.0, this.width], [this.lengthInGoal + this.cross5, this.cross5], [this.lengthInGoal + this.line22, this.cross5], [this.lengthHalf - this.line10, this.cross5], [this.lengthHalf, this.cross5], [this.lengthHalf + this.line10, this.cross5], [this.length - (this.line22 + this.lengthInGoal), this.cross5], [this.length - (this.cross5 + this.lengthInGoal), this.cross5], [this.length - (this.cross5 + this.lengthInGoal), this.width - this.cross5], [this.length - (this.line22 + this.lengthInGoal), this.width - this.cross5], [this.lengthHalf + this.line10, this.width - this.cross5], [this.lengthHalf, this.width - this.cross5], [this.lengthHalf - this.line10, this.width - this.cross5], [this.lengthInGoal + this.line22, this.width - this.cross5], [this.lengthInGoal + this.cross5, this.width - this.cross5], [this.cross5 + this.lengthInGoal, this.cross15], [this.line22 + this.lengthInGoal, this.cross15], [this.lengthHalf - this.line10, this.cross15], [this.lengthHalf, this.cross15], [this.lengthHalf + this.line10, this.cross15], [this.length - (this.line22 + this.lengthInGoal), this.cross15], [this.length - (this.cross5 + this.lengthInGoal), this.cross15], [this.length - (this.cross5 + this.lengthInGoal), this.width - this.cross15], [this.length - (this.line22 + this.lengthInGoal), this.width - this.cross15], [this.lengthHalf + this.line10, this.width - this.cross15], [this.lengthHalf, this.width - this.cross15], [this.lengthHalf - this.line10, this.width - this.cross15], [this.lengthInGoal + this.line22, this.width - this.cross15], [this.lengthInGoal + this.cross5, this.width - this.cross15]];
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
    exteriorLines.lineTo(keypoints[6].x, keypoints[6].y);
    exteriorLines.lineTo(keypoints[7].x, keypoints[7].y);
    exteriorLines.lineTo(keypoints[13].x, keypoints[13].y);
    exteriorLines.lineTo(keypoints[0].x, keypoints[0].y);
    renderMesh('exterior-lines', exteriorLines);
    // Vertical lines.
    let j = 12;
    for (let i = 1; i <= 5; i += 1, j -= 1) {
      const iKeypoint = keypoints[i];
      const jKeypoint = keypoints[j];
      const verticalLine = createMesh();
      verticalLine.moveTo(iKeypoint.x, iKeypoint.y);
      verticalLine.lineTo(jKeypoint.x, jKeypoint.y);
      renderMesh(`vertical-line-${i}`, verticalLine);
    }
    // Crosses.
    const leftCrosses = [14, 27, 28, 41];
    const rightCrosses = [20, 21, 34, 35];
    for (let i = 14; i <= 41; i += 1) {
      const keypoint = keypoints[i];
      let xOffsetFrom = -this.widthHalfCross;
      let xOffsetTo = this.widthHalfCross;
      if (leftCrosses.includes(i)) {
        xOffsetFrom = 0.0;
        xOffsetTo = this.widthCross;
      } else if (rightCrosses.includes(i)) {
        xOffsetFrom = -this.widthCross;
        xOffsetTo = 0.0;
      }
      const crossHorizontal = createMesh();
      crossHorizontal.moveTo(keypoint.x + xOffsetFrom, keypoint.y);
      crossHorizontal.lineTo(keypoint.x + xOffsetTo, keypoint.y);
      renderMesh(`cross-horizontal-${i}`, crossHorizontal);
      const crossVertical = createMesh();
      crossVertical.moveTo(keypoint.x, keypoint.y - this.widthHalfCross);
      crossVertical.lineTo(keypoint.x, keypoint.y + this.widthHalfCross);
      renderMesh(`cross-vertical-${i}`, crossVertical);
    }
    // Vertical dashed lines.
    const verticalLeft0 = createMesh();
    verticalLeft0.moveTo(keypoints[28].x, keypoints[28].y + 2.5 * this.widthCross);
    verticalLeft0.lineTo(keypoints[28].x, keypoints[28].y + 3.5 * this.widthCross);
    renderMesh('vertical-left-0', verticalLeft0);
    const verticalLeft1 = createMesh();
    verticalLeft1.moveTo(keypoints[41].x, keypoints[41].y - 2.5 * this.widthCross);
    verticalLeft1.lineTo(keypoints[41].x, keypoints[41].y - 3.5 * this.widthCross);
    renderMesh('vertical-left-1', verticalLeft1);
    const verticalRight0 = createMesh();
    verticalRight0.moveTo(keypoints[34].x, keypoints[34].y + 2.5 * this.widthCross);
    verticalRight0.lineTo(keypoints[34].x, keypoints[34].y + 3.5 * this.widthCross);
    renderMesh('vertical-right-0', verticalRight0);
    const verticalRight1 = createMesh();
    verticalRight1.moveTo(keypoints[35].x, keypoints[35].y - 2.5 * this.widthCross);
    verticalRight1.lineTo(keypoints[35].x, keypoints[35].y - 3.5 * this.widthCross);
    renderMesh('vertical-right-1', verticalRight1);
    const verticalLine10Left0 = createMesh();
    verticalLine10Left0.moveTo(keypoints[30].x, keypoints[30].y + 1.5 * this.widthCross);
    verticalLine10Left0.lineTo(keypoints[30].x, keypoints[30].y + 2.5 * this.widthCross);
    renderMesh('vertical-line-10-left-0', verticalLine10Left0);
    const verticalLine10Left1 = createMesh();
    verticalLine10Left1.moveTo(keypoints[30].x, this.widthHalf - this.widthHalfCross);
    verticalLine10Left1.lineTo(keypoints[30].x, this.widthHalf + this.widthHalfCross);
    renderMesh('vertical-line-10-left-1', verticalLine10Left1);
    const verticalLine10Left2 = createMesh();
    verticalLine10Left2.moveTo(keypoints[39].x, keypoints[39].y - 1.5 * this.widthCross);
    verticalLine10Left2.lineTo(keypoints[39].x, keypoints[39].y - 2.5 * this.widthCross);
    renderMesh('vertical-line-10-left-2', verticalLine10Left2);
    const verticalLine10Right0 = createMesh();
    verticalLine10Right0.moveTo(keypoints[32].x, keypoints[32].y + 1.5 * this.widthCross);
    verticalLine10Right0.lineTo(keypoints[32].x, keypoints[32].y + 2.5 * this.widthCross);
    renderMesh('vertical-line-10-right-0', verticalLine10Right0);
    const verticalLine10Right1 = createMesh();
    verticalLine10Right1.moveTo(keypoints[32].x, this.widthHalf - this.widthHalfCross);
    verticalLine10Right1.lineTo(keypoints[32].x, this.widthHalf + this.widthHalfCross);
    renderMesh('vertical-line-10-right-1', verticalLine10Right1);
    const verticalLine10Right2 = createMesh();
    verticalLine10Right2.moveTo(keypoints[37].x, keypoints[37].y - 1.5 * this.widthCross);
    verticalLine10Right2.lineTo(keypoints[37].x, keypoints[37].y - 2.5 * this.widthCross);
    renderMesh('vertical-line-10-right-2', verticalLine10Right2);
  }
}
