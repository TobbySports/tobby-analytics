import { AddFieldPath, BaseFieldModel, CreateFieldPath } from '../base-field-model';
import { FieldSizes } from '../field-sizes';

const fieldSize = FieldSizes['futsal'];

// Fútbol sala: medidas reglamentarias en metros, normalizadas al largo.
export class FutsalFieldModel extends BaseFieldModel {
  protected distanceAreaToSide = 0;
  protected distanceSubstitutionLine = 0;
  protected pointFirstPenalty = 0;
  protected pointSecondPenalty = 0;
  protected radiusArea = 0;
  protected radiusCenter = 0;
  protected widthGoal = 0;
  protected widthSecondPenalty = 0;
  protected widthSubstitution = 0;

  constructor(fieldLength: number = fieldSize.default[0], fieldWidth: number = fieldSize.default[1]) {
    super('futsal', fieldLength, fieldWidth);
  }

  protected computeField(): void {
    // Fixed dimensions.
    this.pointFirstPenalty = 6.0 / this.fieldLength;
    this.pointSecondPenalty = 10.0 / this.fieldLength;
    this.radiusArea = 6.0 / this.fieldLength;
    this.widthGoal = 3.0 / this.fieldLength;
    this.widthSecondPenalty = 0.5 / this.fieldLength;
    this.widthSubstitution = 0.5 / this.fieldLength;
    this.distanceSubstitutionLine = 5.0 / this.fieldLength;
    this.radiusCenter = 3.0 / this.fieldLength;
    this.distanceAreaToSide = (this.width - (2.0 * this.radiusArea + this.widthGoal)) / 2.0;
    // Orden fijo por deporte (para calibrar camaras mas adelante).
    const keypointsArray = [[0.0, 0.0], [this.pointSecondPenalty, 0.0], [this.lengthHalf, 0.0], [this.length - this.pointSecondPenalty, 0.0], [this.length, 0.0], [this.length, this.distanceAreaToSide], [this.length, this.distanceAreaToSide + this.radiusArea], [this.length, this.distanceAreaToSide + this.radiusArea + this.widthGoal], [this.length, this.width - this.distanceAreaToSide], [this.length, this.width], [this.lengthHalf + this.distanceSubstitutionLine * 2.0, this.width], [this.lengthHalf + this.distanceSubstitutionLine, this.width], [this.lengthHalf, this.width], [this.lengthHalf - this.distanceSubstitutionLine, this.width], [this.lengthHalf - this.distanceSubstitutionLine * 2.0, this.width], [0.0, this.width], [0.0, this.width - this.distanceAreaToSide], [0.0, this.distanceAreaToSide + this.radiusArea + this.widthGoal], [0.0, this.distanceAreaToSide + this.radiusArea], [0.0, this.distanceAreaToSide], [this.lengthHalf, this.widthHalf - this.radiusCenter], [this.lengthHalf, this.widthHalf + this.radiusCenter], [this.lengthHalf - this.radiusCenter, this.widthHalf], [this.lengthHalf + this.radiusCenter, this.widthHalf], [this.pointFirstPenalty, this.widthHalf], [this.pointSecondPenalty, this.widthHalf], [this.length - this.pointSecondPenalty, this.widthHalf], [this.length - this.pointFirstPenalty, this.widthHalf]];
    this.keypointsArray = keypointsArray.map(v => ({
      x: v[0],
      y: v[1]
    }));
    // Center.
    this.keypointsMap['center'] = [this.lengthHalf, this.widthHalf];
  }

  protected drawField(createMesh: CreateFieldPath, renderMesh: AddFieldPath): void {
    const keypointsMap = this.keypointsMap;
    const keypoints = this.keypointsArray;
    // Exterior lines.
    const exteriorLines = createMesh();
    exteriorLines.moveTo(keypoints[0].x, keypoints[0].y);
    exteriorLines.lineTo(keypoints[4].x, keypoints[4].y);
    exteriorLines.lineTo(keypoints[9].x, keypoints[9].y);
    exteriorLines.lineTo(keypoints[15].x, keypoints[15].y);
    exteriorLines.lineTo(keypoints[0].x, keypoints[0].y);
    renderMesh('exterior-lines', exteriorLines);
    // Center circle.
    const centerCircle = createMesh();
    centerCircle.arc(...keypointsMap['center'], this.radiusCenter, 0.0, 2.0 * Math.PI, false);
    renderMesh('center-circle', centerCircle);
    // Center lines.
    const centerLineTop = createMesh();
    centerLineTop.moveTo(keypoints[2].x, keypoints[2].y);
    centerLineTop.lineTo(keypoints[20].x, keypoints[20].y);
    renderMesh('center-line-top', centerLineTop);
    const centerLineBottom = createMesh();
    centerLineBottom.moveTo(keypoints[21].x, keypoints[21].y);
    centerLineBottom.lineTo(keypoints[12].x, keypoints[12].y);
    renderMesh('center-line-bottom', centerLineBottom);
    // Area lines.
    const areaTopLeft = createMesh();
    areaTopLeft.arc(keypoints[18].x, keypoints[18].y, this.radiusArea, -Math.PI * 0.5, 0.0, false);
    renderMesh('area-top-left', areaTopLeft);
    const areaBottomLeft = createMesh();
    areaBottomLeft.arc(keypoints[17].x, keypoints[17].y, this.radiusArea, 0.0, Math.PI * 0.5, false);
    renderMesh('area-bottom-left', areaBottomLeft);
    const areaMiddleLeft = createMesh();
    areaMiddleLeft.moveTo(keypoints[17].x + this.radiusArea, keypoints[17].y);
    areaMiddleLeft.lineTo(keypoints[18].x + this.radiusArea, keypoints[18].y);
    renderMesh('area-middle-left', areaMiddleLeft);
    const areaTopRight = createMesh();
    areaTopRight.arc(keypoints[6].x, keypoints[6].y, this.radiusArea, -Math.PI, -Math.PI * 0.5, false);
    renderMesh('area-top-right', areaTopRight);
    const areaBottomRight = createMesh();
    areaBottomRight.arc(keypoints[7].x, keypoints[7].y, this.radiusArea, Math.PI * 0.5, -Math.PI, false);
    renderMesh('area-bottom-right', areaBottomRight);
    const areaMiddleRight = createMesh();
    areaMiddleRight.moveTo(keypoints[6].x - this.radiusArea, keypoints[6].y);
    areaMiddleRight.lineTo(keypoints[7].x - this.radiusArea, keypoints[7].y);
    renderMesh('area-middle-right', areaMiddleRight);
    // Second penalty lines.
    const lineSecondPenaltyLeft = createMesh();
    lineSecondPenaltyLeft.moveTo(keypoints[25].x, keypoints[25].y - this.widthSecondPenalty);
    lineSecondPenaltyLeft.lineTo(keypoints[25].x, keypoints[25].y + this.widthSecondPenalty);
    renderMesh('line-second-penalty-left', lineSecondPenaltyLeft);
    const lineSecondPenaltyRight = createMesh();
    lineSecondPenaltyRight.moveTo(keypoints[26].x, keypoints[26].y - this.widthSecondPenalty);
    lineSecondPenaltyRight.lineTo(keypoints[26].x, keypoints[26].y + this.widthSecondPenalty);
    renderMesh('line-second-penalty-right', lineSecondPenaltyRight);
    // Substitution lines.
    const substitutionFromLeft = createMesh();
    substitutionFromLeft.moveTo(keypoints[13].x, keypoints[13].y - this.widthSubstitution);
    substitutionFromLeft.lineTo(keypoints[13].x, keypoints[13].y + this.widthSubstitution);
    renderMesh('substitution-from-left', substitutionFromLeft);
    const substitutionToLeft = createMesh();
    substitutionToLeft.moveTo(keypoints[14].x, keypoints[14].y - this.widthSubstitution);
    substitutionToLeft.lineTo(keypoints[14].x, keypoints[14].y + this.widthSubstitution);
    renderMesh('substitution-to-left', substitutionToLeft);
    const substitutionFromRight = createMesh();
    substitutionFromRight.moveTo(keypoints[11].x, keypoints[11].y - this.widthSubstitution);
    substitutionFromRight.lineTo(keypoints[11].x, keypoints[11].y + this.widthSubstitution);
    renderMesh('substitution-from-right', substitutionFromRight);
    const substitutionToRight = createMesh();
    substitutionToRight.moveTo(keypoints[10].x, keypoints[10].y - this.widthSubstitution);
    substitutionToRight.lineTo(keypoints[10].x, keypoints[10].y + this.widthSubstitution);
    renderMesh('substitution-to-right', substitutionToRight);
  }
}
