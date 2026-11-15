import { AddFieldPath, BaseFieldModel, CreateFieldPath } from '../base-field-model';
import { FieldSizes } from '../field-sizes';

const fieldSize = FieldSizes['padel'];

// Pádel: medidas reglamentarias en metros, normalizadas al largo.
export class PadelFieldModel extends BaseFieldModel {
  protected distanceServiceLineNet = 0;

  constructor() {
    super('padel', fieldSize.default[0], fieldSize.default[1]);
  }

  protected computeField(): void {
    // Fixed dimensions.
    this.distanceServiceLineNet = 7.0 / this.fieldLength;
    // Orden fijo por deporte (para calibrar camaras mas adelante).
    const keypointsArray = [[0.0, 0.0], [this.lengthHalf - this.distanceServiceLineNet, 0.0], [this.lengthHalf, 0.0], [this.lengthHalf + this.distanceServiceLineNet, 0.0], [this.length, 0.0], [this.length, this.widthHalf], [this.length, this.width], [this.lengthHalf + this.distanceServiceLineNet, this.width], [this.lengthHalf, this.width], [this.lengthHalf - this.distanceServiceLineNet, this.width], [0.0, this.width], [0.0, this.widthHalf], [this.lengthHalf - this.distanceServiceLineNet, this.widthHalf], [this.lengthHalf, this.widthHalf], [this.lengthHalf + this.distanceServiceLineNet, this.widthHalf]];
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
    exteriorLines.lineTo(keypoints[6].x, keypoints[6].y);
    exteriorLines.lineTo(keypoints[10].x, keypoints[10].y);
    exteriorLines.lineTo(keypoints[0].x, keypoints[0].y);
    renderMesh('exterior-lines', exteriorLines);
    // Vertical lines.
    const verticalLineLeft = createMesh();
    verticalLineLeft.moveTo(keypoints[1].x, keypoints[1].y);
    verticalLineLeft.lineTo(keypoints[9].x, keypoints[9].y);
    renderMesh('vertical-line-left', verticalLineLeft);
    const verticalLineRight = createMesh();
    verticalLineRight.moveTo(keypoints[3].x, keypoints[3].y);
    verticalLineRight.lineTo(keypoints[7].x, keypoints[7].y);
    renderMesh('vertical-line-right', verticalLineRight);
    const verticalLineNet = createMesh();
    verticalLineNet.moveTo(keypoints[2].x, keypoints[2].y);
    verticalLineNet.lineTo(keypoints[8].x, keypoints[8].y);
    renderMesh('vertical-line-net', verticalLineNet);
    // Horizontal line.
    const horizontalLine = createMesh();
    horizontalLine.moveTo(keypoints[12].x, keypoints[12].y);
    horizontalLine.lineTo(keypoints[14].x, keypoints[14].y);
    renderMesh('vertical-line-net', horizontalLine);
  }
}
