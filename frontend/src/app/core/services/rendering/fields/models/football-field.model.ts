import { AddFieldPath, BaseFieldModel, CreateFieldPath, vectorAngle } from '../base-field-model';
import type { FieldDrawing } from '../field-geometry';
import { FieldSizes } from '../field-sizes';

const fieldSize = FieldSizes['football'];

// Fútbol: medidas reglamentarias en metros, normalizadas al largo.
//  A_____________AB____________B
//  |             |             |
//  |___          |          ___|
//  |_  |         |         |  _|
// .| | |.       ,|.       .| | |.
// || | | )     ( | )     ( | | ||
// '|_| |'       `|'       `| |_|'
//  |___|         |         |___|
//  |             |             |
//  |_____________|_____________|
//  D            CD             C
export class FootballFieldModel extends BaseFieldModel {
  protected circleRadius = 0;
  protected semiCircleAngleAdA = 0;
  protected semiCircleAngleAdD = 0;
  protected semiCircleAngleBcB = 0;
  protected semiCircleAngleBcC = 0;

  constructor(fieldLength: number = fieldSize.default[0], fieldWidth: number = fieldSize.default[1]) {
    super('football', fieldLength, fieldWidth);
  }

  protected computeField(): void {
    const fieldLength = this.fieldLength;
    const keypoints = this.keypointsMap;
    // Dimensions. ------------------------------------------------------------
    const circleRadius = 9.15 / fieldLength;
    const exteriorAreaLength = 16.5 / fieldLength;
    const exteriorAreaWidth = 40.3 / fieldLength;
    const exteriorAreaWidthHalf = exteriorAreaWidth * 0.5;
    const interiorAreaLength = 5.5 / fieldLength;
    const interiorAreaWidth = 18.3 / fieldLength;
    const interiorAreaWidthHalf = interiorAreaWidth * 0.5;
    const penaltyLength = 11.0 / fieldLength;
    const exteriorAreaPenaltyDist = exteriorAreaLength - penaltyLength;
    const semiCircleArcLength = Math.sqrt(circleRadius ** 2 - exteriorAreaPenaltyDist ** 2);
    // Points. ----------------------------------------------------------------
    // Exterior points.
    keypoints['cornerA'] = [0.0, 0.0];
    keypoints['cornerB'] = [this.length, 0.0];
    keypoints['cornerC'] = [this.length, this.width];
    keypoints['cornerD'] = [0.0, this.width];
    // Center points.
    keypoints['middleAB'] = [this.lengthHalf, 0.0];
    keypoints['middleCD'] = [this.lengthHalf, this.width];
    keypoints['center'] = [this.lengthHalf, this.widthHalf];
    keypoints['centerA'] = [this.lengthHalf - circleRadius, this.widthHalf];
    keypoints['centerB'] = [this.lengthHalf + circleRadius, this.widthHalf];
    keypoints['centerC'] = [this.lengthHalf, this.widthHalf - circleRadius];
    keypoints['centerD'] = [this.lengthHalf, this.widthHalf + circleRadius];
    // Exterior area AD.
    keypoints['exteriorAreaAdA'] = [0.0, this.widthHalf - exteriorAreaWidthHalf];
    keypoints['exteriorAreaAdB'] = [exteriorAreaLength, this.widthHalf - exteriorAreaWidthHalf];
    keypoints['exteriorAreaAdC'] = [exteriorAreaLength, this.widthHalf + exteriorAreaWidthHalf];
    keypoints['exteriorAreaAdD'] = [0.0, this.widthHalf + exteriorAreaWidthHalf];
    // Interior area AD.
    keypoints['interiorAreaAdA'] = [0.0, this.widthHalf - interiorAreaWidthHalf];
    keypoints['interiorAreaAdB'] = [interiorAreaLength, this.widthHalf - interiorAreaWidthHalf];
    keypoints['interiorAreaAdC'] = [interiorAreaLength, this.widthHalf + interiorAreaWidthHalf];
    keypoints['interiorAreaAdD'] = [0.0, this.widthHalf + interiorAreaWidthHalf];
    // Exterior area BC.
    keypoints['exteriorAreaBcA'] = [this.length, this.widthHalf - exteriorAreaWidthHalf];
    keypoints['exteriorAreaBcB'] = [this.length - exteriorAreaLength, this.widthHalf - exteriorAreaWidthHalf];
    keypoints['exteriorAreaBcC'] = [this.length - exteriorAreaLength, this.widthHalf + exteriorAreaWidthHalf];
    keypoints['exteriorAreaBcD'] = [this.length, this.widthHalf + exteriorAreaWidthHalf];
    // Interior area BC.
    keypoints['interiorAreaBcA'] = [this.length, this.widthHalf - interiorAreaWidthHalf];
    keypoints['interiorAreaBcB'] = [this.length - interiorAreaLength, this.widthHalf - interiorAreaWidthHalf];
    keypoints['interiorAreaBcC'] = [this.length - interiorAreaLength, this.widthHalf + interiorAreaWidthHalf];
    keypoints['interiorAreaBcD'] = [this.length, this.widthHalf + interiorAreaWidthHalf];
    // Penalty points.
    keypoints['penaltyAd'] = [penaltyLength, this.widthHalf];
    keypoints['penaltyBc'] = [this.length - penaltyLength, this.widthHalf];
    // Semi-circle points.
    keypoints['semiCircleAdA'] = [exteriorAreaLength, this.widthHalf - semiCircleArcLength];
    keypoints['semiCircleAdD'] = [exteriorAreaLength, this.widthHalf + semiCircleArcLength];
    const semiCircleDiffAdA = [keypoints['semiCircleAdA'][0] - keypoints['penaltyAd'][0], keypoints['semiCircleAdA'][1] - keypoints['penaltyAd'][1]];
    const semiCircleDiffAdD = [keypoints['semiCircleAdD'][0] - keypoints['penaltyAd'][0], keypoints['semiCircleAdD'][1] - keypoints['penaltyAd'][1]];
    keypoints['semiCircleBcB'] = [this.length - exteriorAreaLength, this.widthHalf - semiCircleArcLength];
    keypoints['semiCircleBcC'] = [this.length - exteriorAreaLength, this.widthHalf + semiCircleArcLength];
    const semiCircleDiffBcB = [keypoints['semiCircleBcB'][0] - keypoints['penaltyBc'][0], keypoints['semiCircleBcB'][1] - keypoints['penaltyBc'][1]];
    const semiCircleDiffBcC = [keypoints['semiCircleBcC'][0] - keypoints['penaltyBc'][0], keypoints['semiCircleBcC'][1] - keypoints['penaltyBc'][1]];
    // Extended exterior points.
    keypoints['exteriorAreaExtendedAdA'] = [exteriorAreaLength, 0.0];
    keypoints['centerExtendedAdA'] = [this.lengthHalf - circleRadius, 0.0];
    keypoints['centerExtendedBcB'] = [this.lengthHalf + circleRadius, 0.0];
    keypoints['exteriorAreaExtendedBcB'] = [this.length - exteriorAreaLength, 0.0];
    keypoints['exteriorAreaExtendedBcC'] = [this.length - exteriorAreaLength, this.width];
    keypoints['centerExtendedAdD'] = [this.lengthHalf + circleRadius, this.width];
    keypoints['centerExtendedBcC'] = [this.lengthHalf - circleRadius, this.width];
    keypoints['exteriorAreaExtendedAdD'] = [exteriorAreaLength, this.width];
    // Store some params needed for rendering.
    this.circleRadius = circleRadius;
    this.semiCircleAngleAdA = vectorAngle(...(semiCircleDiffAdA as [number, number]));
    this.semiCircleAngleAdD = vectorAngle(...(semiCircleDiffAdD as [number, number]));
    // Invert diffs to be drawn properly.
    this.semiCircleAngleBcB = vectorAngle(...(semiCircleDiffBcC as [number, number]));
    this.semiCircleAngleBcC = vectorAngle(...(semiCircleDiffBcB as [number, number]));
    // Orden fijo por deporte (para calibrar camaras mas adelante).
    const keypointsArray = [keypoints['cornerA'], keypoints['cornerB'], keypoints['cornerC'], keypoints['cornerD'], keypoints['exteriorAreaAdA'], keypoints['exteriorAreaAdB'], keypoints['exteriorAreaAdC'], keypoints['exteriorAreaAdD'], keypoints['interiorAreaAdA'], keypoints['interiorAreaAdB'], keypoints['interiorAreaAdC'], keypoints['interiorAreaAdD'], keypoints['exteriorAreaBcA'], keypoints['exteriorAreaBcB'], keypoints['exteriorAreaBcC'], keypoints['exteriorAreaBcD'], keypoints['interiorAreaBcA'], keypoints['interiorAreaBcB'], keypoints['interiorAreaBcC'], keypoints['interiorAreaBcD'], keypoints['middleAB'], keypoints['centerC'], keypoints['centerD'], keypoints['middleCD'], keypoints['centerA'], keypoints['centerB'], keypoints['semiCircleAdA'], keypoints['semiCircleAdD'], keypoints['semiCircleBcB'], keypoints['semiCircleBcC'], keypoints['penaltyAd'], keypoints['penaltyBc'], keypoints['exteriorAreaExtendedAdA'], keypoints['centerExtendedAdA'], keypoints['centerExtendedBcB'], keypoints['exteriorAreaExtendedBcB'], keypoints['exteriorAreaExtendedBcC'], keypoints['centerExtendedAdD'], keypoints['centerExtendedBcC'], keypoints['exteriorAreaExtendedAdD']];
    this.keypointsArray = keypointsArray.map(v => ({
      x: v[0],
      y: v[1]
    }));
  }

  protected drawField(createMesh: CreateFieldPath, renderMesh: AddFieldPath): void {
    const keypoints = this.keypointsMap;
    // Exterior lines.
    const exteriorLines = createMesh();
    exteriorLines.moveTo(...keypoints['cornerA']);
    exteriorLines.lineTo(...keypoints['cornerB']);
    exteriorLines.lineTo(...keypoints['cornerC']);
    exteriorLines.lineTo(...keypoints['cornerD']);
    exteriorLines.lineTo(...keypoints['cornerA']);
    renderMesh('exterior-lines', exteriorLines);
    // Middle line.
    const middleLine = createMesh();
    middleLine.moveTo(...keypoints['middleAB']);
    middleLine.lineTo(...keypoints['middleCD']);
    renderMesh('middle-line', middleLine);
    // Center circle.
    const keypointCenter = keypoints['center'];
    const centerCircle = createMesh();
    centerCircle.arc(keypointCenter[0], keypointCenter[1], this.circleRadius, 0.0, 2 * Math.PI, false);
    renderMesh('center-circle', centerCircle);
    // Exterior area AD.
    const exteriorAreaAd = createMesh();
    exteriorAreaAd.moveTo(...keypoints['exteriorAreaAdA']);
    exteriorAreaAd.lineTo(...keypoints['exteriorAreaAdB']);
    exteriorAreaAd.lineTo(...keypoints['exteriorAreaAdC']);
    exteriorAreaAd.lineTo(...keypoints['exteriorAreaAdD']);
    renderMesh('exterior-area-ad', exteriorAreaAd);
    // Interior area AD.
    const interiorAreaAd = createMesh();
    interiorAreaAd.moveTo(...keypoints['interiorAreaAdA']);
    interiorAreaAd.lineTo(...keypoints['interiorAreaAdB']);
    interiorAreaAd.lineTo(...keypoints['interiorAreaAdC']);
    interiorAreaAd.lineTo(...keypoints['interiorAreaAdD']);
    renderMesh('interior-area-ad', interiorAreaAd);
    // Exterior area BC.
    const exteriorAreaBc = createMesh();
    exteriorAreaBc.moveTo(...keypoints['exteriorAreaBcA']);
    exteriorAreaBc.lineTo(...keypoints['exteriorAreaBcB']);
    exteriorAreaBc.lineTo(...keypoints['exteriorAreaBcC']);
    exteriorAreaBc.lineTo(...keypoints['exteriorAreaBcD']);
    renderMesh('exterior-area-bc', exteriorAreaBc);
    // Interior area BC.
    const interiorAreaBc = createMesh();
    interiorAreaBc.moveTo(...keypoints['interiorAreaBcA']);
    interiorAreaBc.lineTo(...keypoints['interiorAreaBcB']);
    interiorAreaBc.lineTo(...keypoints['interiorAreaBcC']);
    interiorAreaBc.lineTo(...keypoints['interiorAreaBcD']);
    renderMesh('interior-area-bc', interiorAreaBc);
    // Semi-circle AD.
    const keypointPenaltyAd = keypoints['penaltyAd'];
    const semiCircleAd = createMesh();
    semiCircleAd.arc(keypointPenaltyAd[0], keypointPenaltyAd[1], this.circleRadius, this.semiCircleAngleAdA, this.semiCircleAngleAdD, false);
    renderMesh('semi-circle-ad', semiCircleAd);
    // Semi-circle BC.
    const keypointPenaltyBc = keypoints['penaltyBc'];
    const semiCircleBc = createMesh();
    semiCircleBc.arc(keypointPenaltyBc[0], keypointPenaltyBc[1], this.circleRadius, this.semiCircleAngleBcB, this.semiCircleAngleBcC, false);
    renderMesh('semi-circle-bc', semiCircleBc);
  }

  /** Los dos puntos de penal. */
  protected override drawExtras(drawing: FieldDrawing): void {
    const keypoints = this.keypointsMap;
    drawing.points.push({ name: 'penalty-ad', x: keypoints['penaltyAd'][0], y: keypoints['penaltyAd'][1] });
    drawing.points.push({ name: 'penalty-bc', x: keypoints['penaltyBc'][0], y: keypoints['penaltyBc'][1] });
  }
}
