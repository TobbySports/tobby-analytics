import { AddFieldPath, BaseFieldModel, CreateFieldPath } from '../base-field-model';
import { FieldSizes } from '../field-sizes';

const fieldSize = FieldSizes['ice-hockey-nhl'];

// Hockey sobre hielo (NHL): medidas reglamentarias en metros, normalizadas al largo.
export class IceHockeyNhlFieldModel extends BaseFieldModel {
  protected angleLeftArea = 0;
  protected angleRightArea = 0;
  protected distanceCenterToFaceoff = 0;
  protected distanceCenterToGoal = 0;
  protected distanceCenterToMiddle = 0;
  protected distanceCenterToPieceCircle = 0;
  protected distanceGoalLineToSide = 0;
  protected halfCenterBlock = 0;
  protected lengthArea = 0;
  protected lengthBehindGoal = 0;
  protected pieceCircle = 0;
  protected radiusArea = 0;
  protected radiusCircle = 0;
  protected radiusCircleInner = 0;
  protected radiusCorner = 0;
  protected radiusScorekeeper = 0;
  protected trapezoidBigSide = 0;
  protected trapezoidSmallSide = 0;
  protected widthArea = 0;

  constructor() {
    super('ice-hockey-nhl', fieldSize.default[0], fieldSize.default[1]);
  }

  protected computeField(): void {
    // Fixed dimensions.
    this.halfCenterBlock = 7.62 / this.fieldLength;
    this.lengthBehindGoal = 3.35 / this.fieldLength;
    this.distanceCenterToMiddle = 6.7 / this.fieldLength;
    this.distanceCenterToGoal = 6.09 / this.fieldLength;
    this.distanceCenterToFaceoff = this.halfCenterBlock - 1.52 / this.fieldLength;
    this.distanceGoalLineToSide = 1.8 / this.fieldLength;
    this.radiusArea = 1.83 / this.fieldLength;
    this.radiusCircleInner = 0.3 / this.fieldLength;
    this.radiusCircle = 4.57 / this.fieldLength;
    this.radiusCorner = 8.5 / this.fieldLength;
    this.radiusScorekeeper = 3.0 / this.fieldLength;
    this.widthArea = 2.43 / this.fieldLength;
    this.lengthArea = 1.362 / this.fieldLength;
    this.pieceCircle = 0.45 / this.fieldLength;
    this.distanceCenterToPieceCircle = 1.75 * 0.5 / this.fieldLength; // 5'9" between pieces
    this.trapezoidBigSide = 8.5344 / this.fieldLength;
    this.trapezoidSmallSide = 5.48 / this.fieldLength;
    this.angleLeftArea = Math.PI * 0.23;
    this.angleRightArea = Math.PI * 0.77;
    // Orden fijo por deporte (para calibrar camaras mas adelante).
    const keypointsArray = [[0.0, 0.0], [this.lengthHalf - this.halfCenterBlock, 0.0], [this.lengthHalf, 0.0], [this.lengthHalf + this.halfCenterBlock, 0.0], [this.length, 0.0], [this.length - this.lengthBehindGoal, this.widthHalf - this.widthArea * 0.5], [this.length - this.lengthBehindGoal, this.widthHalf + this.widthArea * 0.5], [this.length, this.width], [this.lengthHalf + this.halfCenterBlock, this.width], [this.lengthHalf, this.width], [this.lengthHalf - this.halfCenterBlock, this.width], [0.0, this.width], [this.lengthBehindGoal, this.widthHalf + this.widthArea * 0.5], [this.lengthBehindGoal, this.widthHalf - this.widthArea * 0.5], [this.lengthBehindGoal + this.distanceCenterToGoal, this.widthHalf - this.distanceCenterToMiddle], [this.length - this.lengthBehindGoal - this.distanceCenterToGoal, this.widthHalf - this.distanceCenterToMiddle], [this.lengthBehindGoal + this.distanceCenterToGoal, this.widthHalf + this.distanceCenterToMiddle], [this.length - this.lengthBehindGoal - this.distanceCenterToGoal, this.widthHalf + this.distanceCenterToMiddle], [this.lengthHalf, (this.width - 2.0 * this.radiusCircle) / 2.0], [this.lengthHalf, this.width - (this.width - 2.0 * this.radiusCircle) / 2.0],
    // Top-left keypoints around circle.
    [this.lengthBehindGoal + this.distanceCenterToGoal, this.widthHalf - this.distanceCenterToMiddle - this.radiusCircle], [this.lengthBehindGoal + this.distanceCenterToGoal + this.radiusCircle, this.widthHalf - this.distanceCenterToMiddle], [this.lengthBehindGoal + this.distanceCenterToGoal, this.widthHalf - this.distanceCenterToMiddle + this.radiusCircle], [this.lengthBehindGoal + this.distanceCenterToGoal - this.radiusCircle, this.widthHalf - this.distanceCenterToMiddle],
    // Top-right keypoints around circle.
    [this.length - this.lengthBehindGoal - this.distanceCenterToGoal, this.widthHalf - this.distanceCenterToMiddle - this.radiusCircle], [this.length - this.lengthBehindGoal - this.distanceCenterToGoal + this.radiusCircle, this.widthHalf - this.distanceCenterToMiddle], [this.length - this.lengthBehindGoal - this.distanceCenterToGoal, this.widthHalf - this.distanceCenterToMiddle + this.radiusCircle], [this.length - this.lengthBehindGoal - this.distanceCenterToGoal - this.radiusCircle, this.widthHalf - this.distanceCenterToMiddle],
    // Bottom-left keypoints around circle.
    [this.lengthBehindGoal + this.distanceCenterToGoal, this.widthHalf + this.distanceCenterToMiddle - this.radiusCircle], [this.lengthBehindGoal + this.distanceCenterToGoal + this.radiusCircle, this.widthHalf + this.distanceCenterToMiddle], [this.lengthBehindGoal + this.distanceCenterToGoal, this.widthHalf + this.distanceCenterToMiddle + this.radiusCircle], [this.lengthBehindGoal + this.distanceCenterToGoal - this.radiusCircle, this.widthHalf + this.distanceCenterToMiddle],
    // Bottom-right keypoints around circle.
    [this.length - this.lengthBehindGoal - this.distanceCenterToGoal, this.widthHalf + this.distanceCenterToMiddle - this.radiusCircle], [this.length - this.lengthBehindGoal - this.distanceCenterToGoal + this.radiusCircle, this.widthHalf + this.distanceCenterToMiddle], [this.length - this.lengthBehindGoal - this.distanceCenterToGoal, this.widthHalf + this.distanceCenterToMiddle + this.radiusCircle], [this.length - this.lengthBehindGoal - this.distanceCenterToGoal - this.radiusCircle, this.widthHalf + this.distanceCenterToMiddle], [this.lengthHalf - this.halfCenterBlock, this.widthHalf], [this.lengthHalf + this.halfCenterBlock, this.widthHalf], [this.lengthBehindGoal, this.distanceGoalLineToSide], [this.length - this.lengthBehindGoal, this.distanceGoalLineToSide], [this.length - this.lengthBehindGoal, this.width - this.distanceGoalLineToSide], [this.lengthBehindGoal, this.width - this.distanceGoalLineToSide], [this.lengthBehindGoal + this.lengthArea, this.widthHalf - this.widthArea * 0.5], [this.lengthBehindGoal + this.lengthArea, this.widthHalf + this.widthArea * 0.5], [this.length - (this.lengthBehindGoal + this.lengthArea), this.widthHalf - this.widthArea * 0.5], [this.length - (this.lengthBehindGoal + this.lengthArea), this.widthHalf + this.widthArea * 0.5], [0.0, this.widthHalf - this.trapezoidBigSide * 0.5], [this.lengthBehindGoal, this.widthHalf - this.trapezoidSmallSide * 0.5], [this.lengthBehindGoal, this.widthHalf + this.trapezoidSmallSide * 0.5], [0.0, this.widthHalf + this.trapezoidBigSide * 0.5], [this.length, this.widthHalf - this.trapezoidBigSide * 0.5], [this.length - this.lengthBehindGoal, this.widthHalf - this.trapezoidSmallSide * 0.5], [this.length - this.lengthBehindGoal, this.widthHalf + this.trapezoidSmallSide * 0.5], [this.length, this.widthHalf + this.trapezoidBigSide * 0.5]];
    this.keypointsArray = keypointsArray.map(v => ({
      x: v[0],
      y: v[1]
    }));
    const keypointsMap = this.keypointsMap;
    // Center.
    keypointsMap['center'] = [this.lengthHalf, this.widthHalf];
    keypointsMap['scorekeeper'] = [this.lengthHalf, this.width];
    // Goals.
    keypointsMap['goalLeft'] = [this.lengthBehindGoal, this.widthHalf];
    keypointsMap['goalRight'] = [this.length - this.lengthBehindGoal, this.widthHalf];
    // Faceoff spots.
    keypointsMap['faceoff0'] = [this.lengthHalf - this.distanceCenterToFaceoff, this.widthHalf - this.distanceCenterToMiddle];
    keypointsMap['faceoff1'] = [this.lengthHalf + this.distanceCenterToFaceoff, this.widthHalf - this.distanceCenterToMiddle];
    keypointsMap['faceoff2'] = [this.lengthHalf + this.distanceCenterToFaceoff, this.widthHalf + this.distanceCenterToMiddle];
    keypointsMap['faceoff3'] = [this.lengthHalf - this.distanceCenterToFaceoff, this.widthHalf + this.distanceCenterToMiddle];
    // Corners.
    keypointsMap['cornerTopLeft'] = [keypointsArray[0][0] + this.radiusCorner, keypointsArray[0][1] + this.radiusCorner];
    keypointsMap['cornerTopLeftFrom'] = [keypointsMap['cornerTopLeft'][0] - this.radiusCorner, keypointsMap['cornerTopLeft'][1]];
    keypointsMap['cornerTopLeftTo'] = [keypointsMap['cornerTopLeft'][0], keypointsMap['cornerTopLeft'][1] - this.radiusCorner];
    keypointsMap['cornerTopRight'] = [keypointsArray[4][0] - this.radiusCorner, keypointsArray[4][1] + this.radiusCorner];
    keypointsMap['cornerTopRightFrom'] = [keypointsMap['cornerTopRight'][0], keypointsMap['cornerTopRight'][1] - this.radiusCorner];
    keypointsMap['cornerTopRightTo'] = [keypointsMap['cornerTopRight'][0] + this.radiusCorner, keypointsMap['cornerTopRight'][1]];
    keypointsMap['cornerBottomRight'] = [keypointsArray[7][0] - this.radiusCorner, keypointsArray[7][1] - this.radiusCorner];
    keypointsMap['cornerBottomRightFrom'] = [keypointsMap['cornerBottomRight'][0] + this.radiusCorner, keypointsMap['cornerBottomRight'][1]];
    keypointsMap['cornerBottomRightTo'] = [keypointsMap['cornerBottomRight'][0], keypointsMap['cornerBottomRight'][1] + this.radiusCorner];
    keypointsMap['cornerBottomLeft'] = [keypointsArray[11][0] + this.radiusCorner, keypointsArray[11][1] - this.radiusCorner];
    keypointsMap['cornerBottomLeftFrom'] = [keypointsMap['cornerBottomLeft'][0], keypointsMap['cornerBottomLeft'][1] + this.radiusCorner];
    keypointsMap['cornerBottomLeftTo'] = [keypointsMap['cornerBottomLeft'][0] - this.radiusCorner, keypointsMap['cornerBottomLeft'][1]];
  }

  protected drawField(createMesh: CreateFieldPath, renderMesh: AddFieldPath): void {
    const keypointsMap = this.keypointsMap;
    const keypoints = this.keypointsArray;
    // Exterior lines.
    const exteriorLineTop = createMesh();
    exteriorLineTop.moveTo(...keypointsMap['cornerTopLeftTo']);
    exteriorLineTop.lineTo(...keypointsMap['cornerTopRightFrom']);
    renderMesh('exterior-line-top', exteriorLineTop);
    const exteriorLineRight = createMesh();
    exteriorLineRight.moveTo(...keypointsMap['cornerTopRightTo']);
    exteriorLineRight.lineTo(...keypointsMap['cornerBottomRightFrom']);
    renderMesh('exterior-line-right', exteriorLineRight);
    const exteriorLineBottom = createMesh();
    exteriorLineBottom.moveTo(...keypointsMap['cornerBottomRightTo']);
    exteriorLineBottom.lineTo(...keypointsMap['cornerBottomLeftFrom']);
    renderMesh('exterior-line-bottom', exteriorLineBottom);
    const exteriorLineLeft = createMesh();
    exteriorLineLeft.moveTo(...keypointsMap['cornerBottomLeftTo']);
    exteriorLineLeft.lineTo(...keypointsMap['cornerTopLeftFrom']);
    renderMesh('exterior-line-left', exteriorLineLeft);
    // Corners.
    const cornerTopLeft = createMesh();
    cornerTopLeft.arc(...keypointsMap['cornerTopLeft'], this.radiusCorner, -Math.PI, -Math.PI * 0.5, false);
    renderMesh('corner-top-left', cornerTopLeft);
    const cornerTopRight = createMesh();
    cornerTopRight.arc(...keypointsMap['cornerTopRight'], this.radiusCorner, -Math.PI * 0.5, 0.0, false);
    renderMesh('corner-top-right', cornerTopRight);
    const cornerBottomRight = createMesh();
    cornerBottomRight.arc(...keypointsMap['cornerBottomRight'], this.radiusCorner, 0.0, Math.PI * 0.5, false);
    renderMesh('corner-bottom-right', cornerBottomRight);
    const cornerBottomLeft = createMesh();
    cornerBottomLeft.arc(...keypointsMap['cornerBottomLeft'], this.radiusCorner, Math.PI * 0.5, -Math.PI, false);
    renderMesh('corner-bottom-left', cornerBottomLeft);
    // Vertical lines.
    const goalLineLeft = createMesh();
    goalLineLeft.moveTo(keypoints[38].x, keypoints[38].y);
    goalLineLeft.lineTo(keypoints[41].x, keypoints[41].y);
    renderMesh('goal-line-left', goalLineLeft);
    const verticalLineLeft = createMesh();
    verticalLineLeft.moveTo(keypoints[1].x, keypoints[1].y);
    verticalLineLeft.lineTo(keypoints[10].x, keypoints[10].y);
    renderMesh('vertical-line-left', verticalLineLeft);
    const centerLine = createMesh();
    centerLine.moveTo(keypoints[2].x, keypoints[2].y);
    centerLine.lineTo(keypoints[9].x, keypoints[9].y);
    renderMesh('center-line', centerLine);
    const verticalLineRight = createMesh();
    verticalLineRight.moveTo(keypoints[3].x, keypoints[3].y);
    verticalLineRight.lineTo(keypoints[8].x, keypoints[8].y);
    renderMesh('vertical-line-right', verticalLineRight);
    const goalLineRight = createMesh();
    goalLineRight.moveTo(keypoints[39].x, keypoints[39].y);
    goalLineRight.lineTo(keypoints[40].x, keypoints[40].y);
    renderMesh('goal-line-right', goalLineRight);
    // Circles.
    const circleCenter = createMesh();
    circleCenter.arc(...keypointsMap['center'], this.radiusCircle, 0.0, 2.0 * Math.PI, false);
    renderMesh('circle-center', circleCenter);
    const circleTopLeft = createMesh();
    circleTopLeft.arc(keypoints[14].x, keypoints[14].y, this.radiusCircle, 0.0, 2.0 * Math.PI, false);
    renderMesh('circle-top-left', circleTopLeft);
    const circleTopRight = createMesh();
    circleTopRight.arc(keypoints[15].x, keypoints[15].y, this.radiusCircle, 0.0, 2.0 * Math.PI, false);
    renderMesh('circle-top-right', circleTopRight);
    const circleBottomRight = createMesh();
    circleBottomRight.arc(keypoints[17].x, keypoints[17].y, this.radiusCircle, 0.0, 2.0 * Math.PI, false);
    renderMesh('circle-bottom-right', circleBottomRight);
    const circleBottomLeft = createMesh();
    circleBottomLeft.arc(keypoints[16].x, keypoints[16].y, this.radiusCircle, 0.0, 2.0 * Math.PI, false);
    renderMesh('circle-bottom-left', circleBottomLeft);
    // Inner circles.
    const innerCircleCenter = createMesh();
    innerCircleCenter.arc(...keypointsMap['center'], this.radiusCircleInner * 0.5, 0.0, 2.0 * Math.PI, false);
    renderMesh('inner-circle-center', innerCircleCenter);
    const innerCircleTopLeft = createMesh();
    innerCircleTopLeft.arc(keypoints[14].x, keypoints[14].y, this.radiusCircleInner, 0.0, 2.0 * Math.PI, false);
    renderMesh('inner-circle-top-left', innerCircleTopLeft);
    const innerCircleTopRight = createMesh();
    innerCircleTopRight.arc(keypoints[15].x, keypoints[15].y, this.radiusCircleInner, 0.0, 2.0 * Math.PI, false);
    renderMesh('inner-circle-top-right', innerCircleTopRight);
    const innerCircleBottomRight = createMesh();
    innerCircleBottomRight.arc(keypoints[17].x, keypoints[17].y, this.radiusCircleInner, 0.0, 2.0 * Math.PI, false);
    renderMesh('inner-circle-bottom-right', innerCircleBottomRight);
    const innerCircleBottomLeft = createMesh();
    innerCircleBottomLeft.arc(keypoints[16].x, keypoints[16].y, this.radiusCircleInner, 0.0, 2.0 * Math.PI, false);
    renderMesh('inner-circle-bottom-left', innerCircleBottomLeft);
    // Circle pieces top-left.
    const circlePieceTopLeftA = createMesh();
    circlePieceTopLeftA.moveTo(keypoints[14].x - this.distanceCenterToPieceCircle, keypoints[14].y - this.radiusCircle);
    circlePieceTopLeftA.lineTo(keypoints[14].x - this.distanceCenterToPieceCircle, keypoints[14].y - this.radiusCircle - this.pieceCircle);
    renderMesh('circle-piece-top-left-a', circlePieceTopLeftA);
    const circlePieceTopLeftB = createMesh();
    circlePieceTopLeftB.moveTo(keypoints[14].x + this.distanceCenterToPieceCircle, keypoints[14].y - this.radiusCircle);
    circlePieceTopLeftB.lineTo(keypoints[14].x + this.distanceCenterToPieceCircle, keypoints[14].y - this.radiusCircle - this.pieceCircle);
    renderMesh('circle-piece-top-left-b', circlePieceTopLeftB);
    const circlePieceTopLeftC = createMesh();
    circlePieceTopLeftC.moveTo(keypoints[14].x - this.distanceCenterToPieceCircle, keypoints[14].y + this.radiusCircle);
    circlePieceTopLeftC.lineTo(keypoints[14].x - this.distanceCenterToPieceCircle, keypoints[14].y + this.radiusCircle + this.pieceCircle);
    renderMesh('circle-piece-top-left-c', circlePieceTopLeftC);
    const circlePieceTopLeftD = createMesh();
    circlePieceTopLeftD.moveTo(keypoints[14].x + this.distanceCenterToPieceCircle, keypoints[14].y + this.radiusCircle);
    circlePieceTopLeftD.lineTo(keypoints[14].x + this.distanceCenterToPieceCircle, keypoints[14].y + this.radiusCircle + this.pieceCircle);
    renderMesh('circle-piece-top-left-d', circlePieceTopLeftD);
    // Circle pieces top-right.
    const circlePieceTopRightA = createMesh();
    circlePieceTopRightA.moveTo(keypoints[15].x - this.distanceCenterToPieceCircle, keypoints[15].y - this.radiusCircle);
    circlePieceTopRightA.lineTo(keypoints[15].x - this.distanceCenterToPieceCircle, keypoints[15].y - this.radiusCircle - this.pieceCircle);
    renderMesh('circle-piece-top-right-a', circlePieceTopRightA);
    const circlePieceTopRightB = createMesh();
    circlePieceTopRightB.moveTo(keypoints[15].x + this.distanceCenterToPieceCircle, keypoints[15].y - this.radiusCircle);
    circlePieceTopRightB.lineTo(keypoints[15].x + this.distanceCenterToPieceCircle, keypoints[15].y - this.radiusCircle - this.pieceCircle);
    renderMesh('circle-piece-top-right-b', circlePieceTopRightB);
    const circlePieceTopRightC = createMesh();
    circlePieceTopRightC.moveTo(keypoints[15].x - this.distanceCenterToPieceCircle, keypoints[15].y + this.radiusCircle);
    circlePieceTopRightC.lineTo(keypoints[15].x - this.distanceCenterToPieceCircle, keypoints[15].y + this.radiusCircle + this.pieceCircle);
    renderMesh('circle-piece-top-right-c', circlePieceTopRightC);
    const circlePieceTopRightD = createMesh();
    circlePieceTopRightD.moveTo(keypoints[15].x + this.distanceCenterToPieceCircle, keypoints[15].y + this.radiusCircle);
    circlePieceTopRightD.lineTo(keypoints[15].x + this.distanceCenterToPieceCircle, keypoints[15].y + this.radiusCircle + this.pieceCircle);
    renderMesh('circle-piece-top-right-d', circlePieceTopRightD);
    // Circle pieces bottom-left.
    const circlePieceBottomLeftA = createMesh();
    circlePieceBottomLeftA.moveTo(keypoints[16].x - this.distanceCenterToPieceCircle, keypoints[16].y - this.radiusCircle);
    circlePieceBottomLeftA.lineTo(keypoints[16].x - this.distanceCenterToPieceCircle, keypoints[16].y - this.radiusCircle - this.pieceCircle);
    renderMesh('circle-piece-bottom-left-a', circlePieceBottomLeftA);
    const circlePieceBottomLeftB = createMesh();
    circlePieceBottomLeftB.moveTo(keypoints[16].x + this.distanceCenterToPieceCircle, keypoints[16].y - this.radiusCircle);
    circlePieceBottomLeftB.lineTo(keypoints[16].x + this.distanceCenterToPieceCircle, keypoints[16].y - this.radiusCircle - this.pieceCircle);
    renderMesh('circle-piece-bottom-left-b', circlePieceBottomLeftB);
    const circlePieceBottomLeftC = createMesh();
    circlePieceBottomLeftC.moveTo(keypoints[16].x - this.distanceCenterToPieceCircle, keypoints[16].y + this.radiusCircle);
    circlePieceBottomLeftC.lineTo(keypoints[16].x - this.distanceCenterToPieceCircle, keypoints[16].y + this.radiusCircle + this.pieceCircle);
    renderMesh('circle-piece-bottom-left-c', circlePieceBottomLeftC);
    const circlePieceBottomLeftD = createMesh();
    circlePieceBottomLeftD.moveTo(keypoints[16].x + this.distanceCenterToPieceCircle, keypoints[16].y + this.radiusCircle);
    circlePieceBottomLeftD.lineTo(keypoints[16].x + this.distanceCenterToPieceCircle, keypoints[16].y + this.radiusCircle + this.pieceCircle);
    renderMesh('circle-piece-bottom-left-d', circlePieceBottomLeftD);
    // Circle pieces bottom-right.
    const circlePieceBottomRightA = createMesh();
    circlePieceBottomRightA.moveTo(keypoints[17].x - this.distanceCenterToPieceCircle, keypoints[17].y - this.radiusCircle);
    circlePieceBottomRightA.lineTo(keypoints[17].x - this.distanceCenterToPieceCircle, keypoints[17].y - this.radiusCircle - this.pieceCircle);
    renderMesh('circle-piece-bottom-right-a', circlePieceBottomRightA);
    const circlePieceBottomRightB = createMesh();
    circlePieceBottomRightB.moveTo(keypoints[17].x + this.distanceCenterToPieceCircle, keypoints[17].y - this.radiusCircle);
    circlePieceBottomRightB.lineTo(keypoints[17].x + this.distanceCenterToPieceCircle, keypoints[17].y - this.radiusCircle - this.pieceCircle);
    renderMesh('circle-piece-bottom-right-b', circlePieceBottomRightB);
    const circlePieceBottomRightC = createMesh();
    circlePieceBottomRightC.moveTo(keypoints[17].x - this.distanceCenterToPieceCircle, keypoints[17].y + this.radiusCircle);
    circlePieceBottomRightC.lineTo(keypoints[17].x - this.distanceCenterToPieceCircle, keypoints[17].y + this.radiusCircle + this.pieceCircle);
    renderMesh('circle-piece-bottom-right-c', circlePieceBottomRightC);
    const circlePieceBottomRightD = createMesh();
    circlePieceBottomRightD.moveTo(keypoints[17].x + this.distanceCenterToPieceCircle, keypoints[17].y + this.radiusCircle);
    circlePieceBottomRightD.lineTo(keypoints[17].x + this.distanceCenterToPieceCircle, keypoints[17].y + this.radiusCircle + this.pieceCircle);
    renderMesh('circle-piece-bottom-right-d', circlePieceBottomRightD);
    // Faceoff spots.
    const faceoffCircle0 = createMesh();
    faceoffCircle0.arc(...keypointsMap['faceoff0'], this.radiusCircleInner * 0.5, 0.0, 2.0 * Math.PI, false);
    renderMesh('faceoff-circle-0', faceoffCircle0);
    const faceoffCircle1 = createMesh();
    faceoffCircle1.arc(...keypointsMap['faceoff1'], this.radiusCircleInner * 0.5, 0.0, 2.0 * Math.PI, false);
    renderMesh('faceoff-circle-1', faceoffCircle1);
    const faceoffCircle2 = createMesh();
    faceoffCircle2.arc(...keypointsMap['faceoff2'], this.radiusCircleInner * 0.5, 0.0, 2.0 * Math.PI, false);
    renderMesh('faceoff-circle-2', faceoffCircle2);
    const faceoffCircle3 = createMesh();
    faceoffCircle3.arc(...keypointsMap['faceoff3'], this.radiusCircleInner * 0.5, 0.0, 2.0 * Math.PI, false);
    renderMesh('faceoff-circle-3', faceoffCircle3);
    // Goal areas.
    const keypointGoalLeft = keypointsMap['goalLeft'];
    const goalAreaCircleLeft = createMesh();
    goalAreaCircleLeft.arc(...keypointGoalLeft, this.radiusArea, -this.angleLeftArea, this.angleLeftArea, false);
    renderMesh('goal-area-circle-left', goalAreaCircleLeft);
    const goalAreaLineALeft = createMesh();
    goalAreaLineALeft.moveTo(keypointGoalLeft[0], keypointGoalLeft[1] - this.widthArea * 0.5);
    goalAreaLineALeft.lineTo(keypointGoalLeft[0] + this.lengthArea, keypointGoalLeft[1] - this.widthArea * 0.5);
    renderMesh('goal-area-line-a-left', goalAreaLineALeft);
    const goalAreaLineBLeft = createMesh();
    goalAreaLineBLeft.moveTo(keypointGoalLeft[0], keypointGoalLeft[1] + this.widthArea * 0.5);
    goalAreaLineBLeft.lineTo(keypointGoalLeft[0] + this.lengthArea, keypointGoalLeft[1] + this.widthArea * 0.5);
    renderMesh('goal-area-line-b-left', goalAreaLineBLeft);
    const keypointGoalRight = keypointsMap['goalRight'];
    const goalAreaRight = createMesh();
    goalAreaRight.arc(...keypointGoalRight, this.radiusArea, this.angleRightArea, -this.angleRightArea, false);
    renderMesh('goal-area-right', goalAreaRight);
    const goalAreaLineARight = createMesh();
    goalAreaLineARight.moveTo(keypointGoalRight[0], keypointGoalRight[1] - this.widthArea * 0.5);
    goalAreaLineARight.lineTo(keypointGoalRight[0] - this.lengthArea, keypointGoalRight[1] - this.widthArea * 0.5);
    renderMesh('goal-area-line-a-right', goalAreaLineARight);
    const goalAreaLineBRight = createMesh();
    goalAreaLineBRight.moveTo(keypointGoalRight[0], keypointGoalRight[1] + this.widthArea * 0.5);
    goalAreaLineBRight.lineTo(keypointGoalRight[0] - this.lengthArea, keypointGoalRight[1] + this.widthArea * 0.5);
    renderMesh('goal-area-line-b-right', goalAreaLineBRight);
    // Trapezoid lines.
    const trapezoidLineALeft = createMesh();
    trapezoidLineALeft.moveTo(keypoints[46].x, keypoints[46].y);
    trapezoidLineALeft.lineTo(keypoints[47].x, keypoints[47].y);
    renderMesh('trapezoid-line-a-left', trapezoidLineALeft);
    const trapezoidLineBLeft = createMesh();
    trapezoidLineBLeft.moveTo(keypoints[48].x, keypoints[48].y);
    trapezoidLineBLeft.lineTo(keypoints[49].x, keypoints[49].y);
    renderMesh('trapezoid-line-b-left', trapezoidLineBLeft);
    const trapezoidLineARight = createMesh();
    trapezoidLineARight.moveTo(keypoints[50].x, keypoints[50].y);
    trapezoidLineARight.lineTo(keypoints[51].x, keypoints[51].y);
    renderMesh('trapezoid-line-a-right', trapezoidLineARight);
    const trapezoidLineBRight = createMesh();
    trapezoidLineBRight.moveTo(keypoints[52].x, keypoints[52].y);
    trapezoidLineBRight.lineTo(keypoints[53].x, keypoints[53].y);
    renderMesh('trapezoid-line-b-right', trapezoidLineBRight);
    // Scorekeeper area.
    const scorekeeperArea = createMesh();
    scorekeeperArea.arc(...keypointsMap['scorekeeper'], this.radiusScorekeeper, -Math.PI, 0.0, false);
    renderMesh('scorekeeper-area', scorekeeperArea);
  }
}
