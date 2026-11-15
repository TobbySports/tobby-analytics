import { AddFieldPath, BaseFieldModel, CreateFieldPath } from '../base-field-model';
import { FieldSizes } from '../field-sizes';

const fieldSize = FieldSizes['tennis'];

// Tenis: medidas reglamentarias en metros, normalizadas al largo.
export class TennisFieldModel extends BaseFieldModel {
  protected distanceBaselineServiceLine = 0;
  protected distanceDoublesSideline = 0;
  protected distanceNetOut = 0;

  constructor() {
    super('tennis', fieldSize.default[0], fieldSize.default[1]);
  }

  protected computeField(): void {
    // Fixed dimensions.
    this.distanceBaselineServiceLine = 5.48 / this.fieldLength;
    this.distanceDoublesSideline = 1.37 / this.fieldLength;
    this.distanceNetOut = 0.91 / this.fieldLength;
    // Orden fijo por deporte (para calibrar camaras mas adelante).
    const keypointsArray = [[0.0, 0.0], [this.distanceBaselineServiceLine, 0.0], [this.lengthHalf, 0.0], [this.length - this.distanceBaselineServiceLine, 0.0], [this.length, 0.0], [this.length, this.distanceDoublesSideline], [this.length, this.widthHalf], [this.length, this.width - this.distanceDoublesSideline], [this.length, this.width], [this.length - this.distanceBaselineServiceLine, this.width], [this.lengthHalf, this.width], [this.distanceBaselineServiceLine, this.width], [0.0, this.width], [0.0, this.width - this.distanceDoublesSideline], [0.0, this.widthHalf], [0.0, this.distanceDoublesSideline], [this.distanceBaselineServiceLine, this.distanceDoublesSideline], [this.lengthHalf, this.distanceDoublesSideline], [this.length - this.distanceBaselineServiceLine, this.distanceDoublesSideline], [this.length - this.distanceBaselineServiceLine, this.width - this.distanceDoublesSideline], [this.lengthHalf, this.width - this.distanceDoublesSideline], [this.distanceBaselineServiceLine, this.width - this.distanceDoublesSideline], [this.distanceBaselineServiceLine, this.widthHalf], [this.lengthHalf, this.widthHalf], [this.length - this.distanceBaselineServiceLine, this.widthHalf]];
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
    // Interior lines.
    const horizontalLineTop = createMesh();
    horizontalLineTop.moveTo(keypoints[15].x, keypoints[15].y);
    horizontalLineTop.lineTo(keypoints[5].x, keypoints[5].y);
    renderMesh('horizontal-line-top', horizontalLineTop);
    const horizontalLineBottom = createMesh();
    horizontalLineBottom.moveTo(keypoints[13].x, keypoints[13].y);
    horizontalLineBottom.lineTo(keypoints[7].x, keypoints[7].y);
    renderMesh('horizontal-line-bottom', horizontalLineBottom);
    const horizontalLineMiddle = createMesh();
    horizontalLineMiddle.moveTo(keypoints[22].x, keypoints[22].y);
    horizontalLineMiddle.lineTo(keypoints[24].x, keypoints[24].y);
    renderMesh('horizontal-line-middle', horizontalLineMiddle);
    const verticalLineLeft = createMesh();
    verticalLineLeft.moveTo(keypoints[16].x, keypoints[16].y);
    verticalLineLeft.lineTo(keypoints[21].x, keypoints[21].y);
    renderMesh('vertical-line-left', verticalLineLeft);
    const verticalLineRight = createMesh();
    verticalLineRight.moveTo(keypoints[18].x, keypoints[18].y);
    verticalLineRight.lineTo(keypoints[19].x, keypoints[19].y);
    renderMesh('vertical-line-right', verticalLineRight);
    const verticalLineNet = createMesh();
    verticalLineNet.moveTo(keypoints[2].x, keypoints[2].y - this.distanceNetOut);
    verticalLineNet.lineTo(keypoints[10].x, keypoints[10].y + this.distanceNetOut);
    renderMesh('vertical-line-net', verticalLineNet);
  }
}
