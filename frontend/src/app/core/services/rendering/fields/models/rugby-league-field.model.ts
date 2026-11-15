import { AddFieldPath, BaseFieldModel, CreateFieldPath } from '../base-field-model';
import { FieldSizes } from '../field-sizes';

const fieldSize = FieldSizes['rugby-league'];

// Rugby league: medidas reglamentarias en metros, normalizadas al largo.
export class RugbyLeagueFieldModel extends BaseFieldModel {
  protected lengthFixed = 0;
  protected lengthInGoal = 0;
  protected line10 = 0;
  protected widthHalfCross = 0;

  constructor(fieldLength: number = fieldSize.default[0]) {
    super('rugby-league', fieldLength, fieldSize.default[1]);
  }

  protected computeField(): void {
    // Fixed dimensions.
    this.lengthFixed = 100.0 / this.fieldLength;
    this.lengthInGoal = (this.length - this.lengthFixed) * 0.5;
    this.line10 = 10.0 / this.fieldLength;
    this.widthHalfCross = 2.5 / this.fieldLength;
    // Orden fijo por deporte (para calibrar camaras mas adelante).
    const keypointsArray = [[0.0, 0.0], [this.lengthInGoal, 0.0], [this.lengthInGoal + this.line10, 0.0], [this.lengthInGoal + 2 * this.line10, 0.0], [this.lengthInGoal + 3 * this.line10, 0.0], [this.lengthInGoal + 4 * this.line10, 0.0], [this.lengthInGoal + 5 * this.line10, 0.0], [this.lengthInGoal + 6 * this.line10, 0.0], [this.lengthInGoal + 7 * this.line10, 0.0], [this.lengthInGoal + 8 * this.line10, 0.0], [this.lengthInGoal + 9 * this.line10, 0.0], [this.lengthInGoal + 10 * this.line10, 0.0], [this.length, 0.0], [this.length, this.width], [this.lengthInGoal + 10 * this.line10, this.width], [this.lengthInGoal + 9 * this.line10, this.width], [this.lengthInGoal + 8 * this.line10, this.width], [this.lengthInGoal + 7 * this.line10, this.width], [this.lengthInGoal + 6 * this.line10, this.width], [this.lengthInGoal + 5 * this.line10, this.width], [this.lengthInGoal + 4 * this.line10, this.width], [this.lengthInGoal + 3 * this.line10, this.width], [this.lengthInGoal + 2 * this.line10, this.width], [this.lengthInGoal + this.line10, this.width], [this.lengthInGoal, this.width], [0.0, this.width], [this.lengthInGoal + this.line10, this.line10], [this.lengthInGoal + 2 * this.line10, this.line10], [this.lengthInGoal + 3 * this.line10, this.line10], [this.lengthInGoal + 4 * this.line10, this.line10], [this.lengthInGoal + 5 * this.line10, this.line10], [this.lengthInGoal + 6 * this.line10, this.line10], [this.lengthInGoal + 7 * this.line10, this.line10], [this.lengthInGoal + 8 * this.line10, this.line10], [this.lengthInGoal + 9 * this.line10, this.line10], [this.lengthInGoal + 9 * this.line10, this.width - this.line10], [this.lengthInGoal + 8 * this.line10, this.width - this.line10], [this.lengthInGoal + 7 * this.line10, this.width - this.line10], [this.lengthInGoal + 6 * this.line10, this.width - this.line10], [this.lengthInGoal + 5 * this.line10, this.width - this.line10], [this.lengthInGoal + 4 * this.line10, this.width - this.line10], [this.lengthInGoal + 3 * this.line10, this.width - this.line10], [this.lengthInGoal + 2 * this.line10, this.width - this.line10], [this.lengthInGoal + this.line10, this.width - this.line10], [this.lengthInGoal + this.line10, 2 * this.line10], [this.lengthInGoal + 2 * this.line10, 2 * this.line10], [this.lengthInGoal + 3 * this.line10, 2 * this.line10], [this.lengthInGoal + 4 * this.line10, 2 * this.line10], [this.lengthInGoal + 5 * this.line10, 2 * this.line10], [this.lengthInGoal + 6 * this.line10, 2 * this.line10], [this.lengthInGoal + 7 * this.line10, 2 * this.line10], [this.lengthInGoal + 8 * this.line10, 2 * this.line10], [this.lengthInGoal + 9 * this.line10, 2 * this.line10], [this.lengthInGoal + 9 * this.line10, this.width - 2 * this.line10], [this.lengthInGoal + 8 * this.line10, this.width - 2 * this.line10], [this.lengthInGoal + 7 * this.line10, this.width - 2 * this.line10], [this.lengthInGoal + 6 * this.line10, this.width - 2 * this.line10], [this.lengthInGoal + 5 * this.line10, this.width - 2 * this.line10], [this.lengthInGoal + 4 * this.line10, this.width - 2 * this.line10], [this.lengthInGoal + 3 * this.line10, this.width - 2 * this.line10], [this.lengthInGoal + 2 * this.line10, this.width - 2 * this.line10], [this.lengthInGoal + this.line10, this.width - 2 * this.line10]];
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
    exteriorLines.lineTo(keypoints[12].x, keypoints[12].y);
    exteriorLines.lineTo(keypoints[13].x, keypoints[13].y);
    exteriorLines.lineTo(keypoints[25].x, keypoints[25].y);
    exteriorLines.lineTo(keypoints[0].x, keypoints[0].y);
    renderMesh('exterior-lines', exteriorLines);
    // Vertical lines.
    let j = 24;
    for (let i = 1; i <= 11; i += 1, j -= 1) {
      const iKeypoint = keypoints[i];
      const jKeypoint = keypoints[j];
      const verticalLine = createMesh();
      verticalLine.moveTo(iKeypoint.x, iKeypoint.y);
      verticalLine.lineTo(jKeypoint.x, jKeypoint.y);
      renderMesh(`vertical-line-${i}`, verticalLine);
    }
    // Crosses.
    for (let i = 26; i <= 61; i += 1) {
      const keypoint = keypoints[i];
      const cross = createMesh();
      cross.moveTo(keypoint.x - this.widthHalfCross, keypoint.y);
      cross.lineTo(keypoint.x + this.widthHalfCross, keypoint.y);
      renderMesh(`cross-${i}`, cross);
    }
  }
}
