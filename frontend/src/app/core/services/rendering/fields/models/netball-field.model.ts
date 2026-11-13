import { AddFieldPath, BaseFieldModel, CreateFieldPath } from '../base-field-model';
import { FieldSizes } from '../field-sizes';

const fieldSize = FieldSizes['netball'];

// Netball: medidas reglamentarias en metros, normalizadas al largo.
export class NetballFieldModel extends BaseFieldModel {
  protected radiusArea = 0;
  protected radiusCenter = 0;
  protected verticalSplitSize = 0;

  constructor() {
    super('netball', fieldSize.default[0], fieldSize.default[1]);
  }

  protected computeField(): void {
    // Fixed dimensions.
    this.verticalSplitSize = 10.167 / this.fieldLength;
    this.radiusArea = 4.9 / this.fieldLength;
    this.radiusCenter = 0.9 / this.fieldLength;
    // Orden fijo por deporte (para calibrar camaras mas adelante).
    const keypointsArray = [[0.0, 0.0], [this.verticalSplitSize, 0.0], [2.0 * this.verticalSplitSize, 0.0], [this.length, 0.0], [this.length, this.widthHalf - this.radiusArea], [this.length, this.widthHalf], [this.length, this.widthHalf + this.radiusArea], [this.length, this.width], [2.0 * this.verticalSplitSize, this.width], [this.verticalSplitSize, this.width], [0, this.width], [0, this.widthHalf + this.radiusArea], [0, this.widthHalf], [0, this.widthHalf - this.radiusArea], [this.radiusArea, this.widthHalf], [this.verticalSplitSize, this.widthHalf], [this.lengthHalf, this.widthHalf], [2.0 * this.verticalSplitSize, this.widthHalf], [this.length - this.radiusArea, this.widthHalf]];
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
    exteriorLines.lineTo(keypoints[3].x, keypoints[3].y);
    exteriorLines.lineTo(keypoints[7].x, keypoints[7].y);
    exteriorLines.lineTo(keypoints[10].x, keypoints[10].y);
    exteriorLines.lineTo(keypoints[0].x, keypoints[0].y);
    renderMesh('exterior-lines', exteriorLines);
    // Vertical lines.
    const verticalLineLeft = createMesh();
    verticalLineLeft.moveTo(keypoints[1].x, keypoints[1].y);
    verticalLineLeft.lineTo(keypoints[9].x, keypoints[9].y);
    renderMesh('vertical-line-left', verticalLineLeft);
    const verticalLineRight = createMesh();
    verticalLineRight.moveTo(keypoints[2].x, keypoints[2].y);
    verticalLineRight.lineTo(keypoints[8].x, keypoints[8].y);
    renderMesh('vertical-line-right', verticalLineRight);
    // Center circle.
    const centerCircle = createMesh();
    centerCircle.arc(keypoints[16].x, keypoints[16].y, this.radiusCenter, 0.0, 2.0 * Math.PI, false);
    renderMesh('center-circle', centerCircle);
    // Area lines.
    const areaLeft = createMesh();
    areaLeft.arc(keypoints[12].x, keypoints[12].y, this.radiusArea, -Math.PI * 0.5, Math.PI * 0.5, false);
    renderMesh('area-left', areaLeft);
    const areaRight = createMesh();
    areaRight.arc(keypoints[5].x, keypoints[5].y, this.radiusArea, Math.PI * 0.5, -Math.PI * 0.5, false);
    renderMesh('area-right', areaRight);
  }
}
