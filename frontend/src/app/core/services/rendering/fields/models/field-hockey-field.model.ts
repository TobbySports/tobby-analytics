import { AddFieldPath, BaseFieldModel, CreateFieldPath } from '../base-field-model';
import { FieldSizes } from '../field-sizes';

const fieldSize = FieldSizes['field-hockey'];

// Hockey sobre césped: medidas reglamentarias en metros, normalizadas al largo.
export class FieldHockeyFieldModel extends BaseFieldModel {
  protected exteriorAreaRadius = 0;
  protected goalSize = 0;
  protected interiorAreaRadius = 0;

  constructor() {
    super('field-hockey', fieldSize.default[0], fieldSize.default[1]);
  }

  protected computeField(): void {
    // Fixed dimensions.
    this.goalSize = 3.66 / this.fieldLength;
    this.interiorAreaRadius = 14.63 / this.fieldLength;
    this.exteriorAreaRadius = this.interiorAreaRadius + 4.57 / this.fieldLength;
    // Orden fijo por deporte (para calibrar camaras mas adelante).
    const keypointsArray = [[0.0, 0.0], [22.9, 0.0], [45.72, 0.0], [68.54, 0.0], [91.44, 0.0], [91.44, 6.4], [91.44, 10.97], [91.44, 43.83], [91.44, 48.4], [91.44, 54.86], [68.54, 54.86], [45.72, 54.86], [22.9, 54.86], [0.0, 54.86], [0.0, 48.4], [0.0, 43.83], [0.0, 10.97], [0.0, 6.4], [6.47, 27.43], [84.97, 27.43], [22.9, 27.43], [45.72, 27.43], [68.54, 27.43], [0.0, 25.6], [0.0, 29.26], [91.44, 25.6], [91.44, 29.26]];
    this.keypointsArray = keypointsArray.map(v => ({
      x: v[0] / this.fieldLength,
      y: v[1] / this.fieldLength
    }));
  }

  protected drawField(createMesh: CreateFieldPath, renderMesh: AddFieldPath): void {
    const keypoints = this.keypointsArray;
    // Exterior.
    const exteriorLines = createMesh();
    exteriorLines.moveTo(keypoints[0].x, keypoints[0].y);
    exteriorLines.lineTo(keypoints[4].x, keypoints[4].y);
    exteriorLines.lineTo(keypoints[9].x, keypoints[9].y);
    exteriorLines.lineTo(keypoints[13].x, keypoints[13].y);
    exteriorLines.lineTo(keypoints[0].x, keypoints[0].y);
    renderMesh('exterior-lines', exteriorLines);
    // Vertical lines.
    const verticalLineLeft = createMesh();
    verticalLineLeft.moveTo(keypoints[1].x, keypoints[1].y);
    verticalLineLeft.lineTo(keypoints[12].x, keypoints[12].y);
    renderMesh('vertical-line-left', verticalLineLeft);
    const verticalLineCenter = createMesh();
    verticalLineCenter.moveTo(keypoints[2].x, keypoints[2].y);
    verticalLineCenter.lineTo(keypoints[11].x, keypoints[11].y);
    renderMesh('vertical-line-center', verticalLineCenter);
    const verticalLineRight = createMesh();
    verticalLineRight.moveTo(keypoints[3].x, keypoints[3].y);
    verticalLineRight.lineTo(keypoints[10].x, keypoints[10].y);
    renderMesh('vertical-line-right', verticalLineRight);
    // Interior areas.
    const quarterCircleInteriorAreaTopLeft = createMesh();
    quarterCircleInteriorAreaTopLeft.arc(keypoints[23].x, keypoints[23].y, this.interiorAreaRadius, -Math.PI * 0.5, 0.0, false);
    renderMesh('quarter-circle-interior-area-top-left', quarterCircleInteriorAreaTopLeft);
    const quarterCircleInteriorAreaBottomLeft = createMesh();
    quarterCircleInteriorAreaBottomLeft.arc(keypoints[24].x, keypoints[24].y, this.interiorAreaRadius, 0.0, Math.PI * 0.5, false);
    renderMesh('quarter-circle-interior-area-bottom-left', quarterCircleInteriorAreaBottomLeft);
    const lineQuarterCircleInteriorAreasLeft = createMesh();
    lineQuarterCircleInteriorAreasLeft.moveTo(this.interiorAreaRadius, keypoints[23].y);
    lineQuarterCircleInteriorAreasLeft.lineTo(this.interiorAreaRadius, keypoints[24].y);
    renderMesh('line-quarter-circle-interior-areas-left', lineQuarterCircleInteriorAreasLeft);
    const quarterCircleAreaInteriorTopRight = createMesh();
    quarterCircleAreaInteriorTopRight.arc(keypoints[25].x, keypoints[25].y, this.interiorAreaRadius, -Math.PI, -Math.PI * 0.5, false);
    renderMesh('quarter-circle-interior-area-top-right', quarterCircleAreaInteriorTopRight);
    const quarterCircleInteriorAreaBottomRight = createMesh();
    quarterCircleInteriorAreaBottomRight.arc(keypoints[26].x, keypoints[26].y, this.interiorAreaRadius, Math.PI * 0.5, -Math.PI, false);
    renderMesh('quarter-circle-interior-area-bottom-right', quarterCircleInteriorAreaBottomRight);
    const lineQuarterCircleInteriorAreasRight = createMesh();
    lineQuarterCircleInteriorAreasRight.moveTo(this.length - this.interiorAreaRadius, keypoints[25].y);
    lineQuarterCircleInteriorAreasRight.lineTo(this.length - this.interiorAreaRadius, keypoints[26].y);
    renderMesh('line-quarter-circle-interior-areas-right', lineQuarterCircleInteriorAreasRight);
    // Exterior areas.
    const quarterCircleExteriorAreaTopLeft = createMesh();
    quarterCircleExteriorAreaTopLeft.arc(keypoints[23].x, keypoints[23].y, this.exteriorAreaRadius, -Math.PI * 0.5, 0.0, false);
    renderMesh('quarter-circle-exterior-area-top-left', quarterCircleExteriorAreaTopLeft, 'dashed');
    const quarterCircleExteriorAreaBottomLeft = createMesh();
    quarterCircleExteriorAreaBottomLeft.arc(keypoints[24].x, keypoints[24].y, this.exteriorAreaRadius, 0.0, Math.PI * 0.5, false);
    renderMesh('quarter-circle-exterior-area-bottom-left', quarterCircleExteriorAreaBottomLeft, 'dashed');
    const lineQuarterCircleExteriorAreasLeft = createMesh();
    lineQuarterCircleExteriorAreasLeft.moveTo(this.exteriorAreaRadius, keypoints[23].y);
    lineQuarterCircleExteriorAreasLeft.lineTo(this.exteriorAreaRadius, keypoints[24].y);
    renderMesh('line-quarter-circle-exterior-areas-left', lineQuarterCircleExteriorAreasLeft, 'dashed');
    const quarterCircleExteriorAreaTopRight = createMesh();
    quarterCircleExteriorAreaTopRight.arc(keypoints[25].x, keypoints[25].y, this.exteriorAreaRadius, -Math.PI, -Math.PI * 0.5, false);
    renderMesh('quarter-circle-exterior-area-top-right', quarterCircleExteriorAreaTopRight, 'dashed');
    const quarterCircleExteriorAreaBottomRight = createMesh();
    quarterCircleExteriorAreaBottomRight.arc(keypoints[26].x, keypoints[26].y, this.exteriorAreaRadius, Math.PI * 0.5, -Math.PI, false);
    renderMesh('quarter-circle-exterior-area-bottom-right', quarterCircleExteriorAreaBottomRight, 'dashed');
    const lineQuarterCircleExteriorAreasRight = createMesh();
    lineQuarterCircleExteriorAreasRight.moveTo(this.length - this.exteriorAreaRadius, keypoints[25].y);
    lineQuarterCircleExteriorAreasRight.lineTo(this.length - this.exteriorAreaRadius, keypoints[26].y);
    renderMesh('line-quarter-circle-exterior-areas-right', lineQuarterCircleExteriorAreasRight, 'dashed');
  }
}
