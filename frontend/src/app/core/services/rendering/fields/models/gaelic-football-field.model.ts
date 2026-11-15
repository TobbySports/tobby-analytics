import { AddFieldPath, BaseFieldModel, CreateFieldPath } from '../base-field-model';
import { FieldSizes } from '../field-sizes';

const fieldSize = FieldSizes['gaelic-football'];

// Fútbol gaélico: medidas reglamentarias en metros, normalizadas al largo.
export class GaelicFootballFieldModel extends BaseFieldModel {
  protected lengthInBox = 0;
  protected lengthPenalty = 0;
  protected line13 = 0;
  protected line20 = 0;
  protected line45 = 0;
  protected line65 = 0;
  protected radiusArea = 0;
  protected widthCenter = 0;
  protected widthInBox = 0;
  protected widthOutBox = 0;

  constructor(fieldLength: number = fieldSize.default[0], fieldWidth: number = fieldSize.default[1]) {
    super('gaelic-football', fieldLength, fieldWidth);
  }

  protected computeField(): void {
    // Fixed dimensions.
    this.line13 = 13.0 / this.fieldLength;
    this.line20 = 20.0 / this.fieldLength;
    this.line45 = 45.0 / this.fieldLength;
    this.line65 = 65.0 / this.fieldLength;
    this.widthCenter = 10.0 / this.fieldLength;
    this.widthOutBox = 19.0 / this.fieldLength;
    this.widthInBox = 14.0 / this.fieldLength;
    this.lengthInBox = 4.5 / this.fieldLength;
    this.radiusArea = 13.0 / this.fieldLength;
    this.lengthPenalty = 11.0 / this.fieldLength;
    // Orden fijo por deporte (para calibrar camaras mas adelante).
    const keypointsArray = [[0.0, 0.0], [this.line13, 0.0], [this.line20, 0.0], [this.line45, 0.0], [this.line65, 0.0], [this.length - this.line65, 0.0], [this.length - this.line45, 0.0], [this.length - this.line20, 0.0], [this.length - this.line13, 0.0], [this.length, 0.0], [this.length, this.widthHalf - this.widthOutBox / 2.0], [this.length, this.widthHalf - this.widthInBox / 2.0], [this.length, this.widthHalf + this.widthInBox / 2.0], [this.length, this.widthHalf + this.widthOutBox / 2.0], [this.length, this.width], [this.length - this.line13, this.width], [this.length - this.line20, this.width], [this.length - this.line45, this.width], [this.length - this.line65, this.width], [this.line65, this.width], [this.line45, this.width], [this.line20, this.width], [this.line13, this.width], [0.0, this.width], [0.0, this.widthHalf + this.widthOutBox / 2.0], [0.0, this.widthHalf + this.widthInBox / 2.0], [0.0, this.widthHalf - this.widthInBox / 2.0], [0.0, this.widthHalf - this.widthOutBox / 2.0], [this.line13, this.widthHalf - this.widthOutBox / 2.0], [this.line13, this.widthHalf + this.widthOutBox / 2.0], [this.lengthInBox, this.widthHalf - this.widthInBox / 2.0], [this.lengthInBox, this.widthHalf + this.widthInBox / 2.0], [this.length - this.line13, this.widthHalf - this.widthOutBox / 2.0], [this.length - this.line13, this.widthHalf + this.widthOutBox / 2.0], [this.length - this.lengthInBox, this.widthHalf - this.widthInBox / 2.0], [this.length - this.lengthInBox, this.widthHalf + this.widthInBox / 2.0], [this.line20, this.widthHalf - this.radiusArea], [this.line20, this.widthHalf + this.radiusArea], [this.length - this.line20, this.widthHalf - this.radiusArea], [this.length - this.line20, this.widthHalf + this.radiusArea], [this.lengthPenalty, this.widthHalf], [this.line20, this.widthHalf], [this.line45, this.widthHalf], [this.line65, this.widthHalf], [this.length - this.line65, this.widthHalf], [this.length - this.line45, this.widthHalf], [this.length - this.line20, this.widthHalf], [this.length - this.lengthPenalty, this.widthHalf]];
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
    exteriorLines.lineTo(keypoints[9].x, keypoints[9].y);
    exteriorLines.lineTo(keypoints[14].x, keypoints[14].y);
    exteriorLines.lineTo(keypoints[23].x, keypoints[23].y);
    exteriorLines.lineTo(keypoints[0].x, keypoints[0].y);
    renderMesh('exterior-lines', exteriorLines);
    // Vertical lines.
    const verticalLine13Left = createMesh();
    verticalLine13Left.moveTo(keypoints[1].x, keypoints[1].y);
    verticalLine13Left.lineTo(keypoints[22].x, keypoints[22].y);
    renderMesh('vertical-line-13-left', verticalLine13Left);
    const verticalLine20Left = createMesh();
    verticalLine20Left.moveTo(keypoints[2].x, keypoints[2].y);
    verticalLine20Left.lineTo(keypoints[21].x, keypoints[21].y);
    renderMesh('vertical-line-20-left', verticalLine20Left);
    const verticalLine45Left = createMesh();
    verticalLine45Left.moveTo(keypoints[3].x, keypoints[3].y);
    verticalLine45Left.lineTo(keypoints[20].x, keypoints[20].y);
    renderMesh('vertical-line-45-left', verticalLine45Left);
    const verticalLine65Left = createMesh();
    verticalLine65Left.moveTo(keypoints[4].x, keypoints[4].y);
    verticalLine65Left.lineTo(keypoints[19].x, keypoints[19].y);
    renderMesh('vertical-line-65-left', verticalLine65Left);
    const verticalLineCenter = createMesh();
    verticalLineCenter.moveTo(keypoints[43].x, keypoints[43].y - this.widthCenter);
    verticalLineCenter.lineTo(keypoints[43].x, keypoints[43].y + this.widthCenter);
    renderMesh('vertical-line-center', verticalLineCenter);
    const verticalLine65Right = createMesh();
    verticalLine65Right.moveTo(keypoints[5].x, keypoints[5].y);
    verticalLine65Right.lineTo(keypoints[18].x, keypoints[18].y);
    renderMesh('vertical-line-65-right', verticalLine65Right);
    const verticalLine45Right = createMesh();
    verticalLine45Right.moveTo(keypoints[6].x, keypoints[6].y);
    verticalLine45Right.lineTo(keypoints[17].x, keypoints[17].y);
    renderMesh('vertical-line-45-right', verticalLine45Right);
    const verticalLine20Right = createMesh();
    verticalLine20Right.moveTo(keypoints[7].x, keypoints[7].y);
    verticalLine20Right.lineTo(keypoints[16].x, keypoints[16].y);
    renderMesh('vertical-line-20-right', verticalLine20Right);
    const verticalLine13Right = createMesh();
    verticalLine13Right.moveTo(keypoints[8].x, keypoints[8].y);
    verticalLine13Right.lineTo(keypoints[15].x, keypoints[15].y);
    renderMesh('vertical-line-13-right', verticalLine13Right);
    // Outer boxes.
    const outerBoxLineTopLeft = createMesh();
    outerBoxLineTopLeft.moveTo(keypoints[27].x, keypoints[27].y);
    outerBoxLineTopLeft.lineTo(keypoints[28].x, keypoints[28].y);
    renderMesh('outer-box-line-top-left', outerBoxLineTopLeft);
    const outerBoxLineBottomLeft = createMesh();
    outerBoxLineBottomLeft.moveTo(keypoints[24].x, keypoints[24].y);
    outerBoxLineBottomLeft.lineTo(keypoints[29].x, keypoints[29].y);
    renderMesh('outer-box-line-bottom-left', outerBoxLineBottomLeft);
    const outerBoxLineTopRight = createMesh();
    outerBoxLineTopRight.moveTo(keypoints[32].x, keypoints[32].y);
    outerBoxLineTopRight.lineTo(keypoints[10].x, keypoints[10].y);
    renderMesh('outer-box-line-top-right', outerBoxLineTopRight);
    const outerBoxLineBottomRight = createMesh();
    outerBoxLineBottomRight.moveTo(keypoints[33].x, keypoints[33].y);
    outerBoxLineBottomRight.lineTo(keypoints[13].x, keypoints[13].y);
    renderMesh('outer-box-line-bottom-right', outerBoxLineBottomRight);
    // Inner boxes.
    const innerBoxLeft = createMesh();
    innerBoxLeft.moveTo(keypoints[26].x, keypoints[26].y);
    innerBoxLeft.lineTo(keypoints[30].x, keypoints[30].y);
    innerBoxLeft.lineTo(keypoints[31].x, keypoints[31].y);
    innerBoxLeft.lineTo(keypoints[25].x, keypoints[25].y);
    renderMesh('inner-box-left', innerBoxLeft);
    const innerBoxRight = createMesh();
    innerBoxRight.moveTo(keypoints[11].x, keypoints[11].y);
    innerBoxRight.lineTo(keypoints[34].x, keypoints[34].y);
    innerBoxRight.lineTo(keypoints[35].x, keypoints[35].y);
    innerBoxRight.lineTo(keypoints[12].x, keypoints[12].y);
    renderMesh('inner-box-right', innerBoxRight);
    // Area lines.
    const areaLeft = createMesh();
    areaLeft.arc(keypoints[41].x, keypoints[41].y, this.radiusArea, -Math.PI * 0.5, Math.PI * 0.5, false);
    renderMesh('area-left', areaLeft);
    const areaRight = createMesh();
    areaRight.arc(keypoints[46].x, keypoints[46].y, this.radiusArea, Math.PI * 0.5, -Math.PI * 0.5, false);
    renderMesh('area-right', areaRight);
  }
}
