import { AddFieldPath, BaseFieldModel, CreateFieldPath } from '../base-field-model';
import { FieldSizes } from '../field-sizes';

const fieldSize = FieldSizes['volleyball'];

// Voleibol: medidas reglamentarias en metros, normalizadas al largo.
export class VolleyballFieldModel extends BaseFieldModel {
  protected distanceAttackLineNet = 0;
  protected distanceBackAttackLine = 0;
  protected distanceNetOut = 0;

  constructor() {
    super('volleyball', fieldSize.default[0], fieldSize.default[1]);
  }

  protected computeField(): void {
    // Fixed dimensions.
    this.distanceBackAttackLine = 6.0 / this.fieldLength;
    this.distanceAttackLineNet = 3.0 / this.fieldLength;
    this.distanceNetOut = 0.91 / this.fieldLength;
    // Orden fijo por deporte (para calibrar camaras mas adelante).
    const keypointsArray = [[0.0, 0.0], [this.lengthHalf - this.distanceAttackLineNet, 0.0], [this.lengthHalf, 0.0], [this.lengthHalf + this.distanceAttackLineNet, 0.0], [this.length, 0.0], [this.length, this.widthHalf], [this.length, this.width], [this.lengthHalf + this.distanceAttackLineNet, this.width], [this.lengthHalf, this.width], [this.lengthHalf - this.distanceAttackLineNet, this.width], [0.0, this.width], [0.0, this.widthHalf], [this.distanceBackAttackLine, this.widthHalf], [this.lengthHalf, this.widthHalf], [this.lengthHalf + this.distanceAttackLineNet, this.widthHalf]];
    this.keypointsArray = keypointsArray.map(v => ({
      x: v[0],
      y: v[1]
    }));
  }

  protected drawField(createMesh: CreateFieldPath, renderMesh: AddFieldPath): void {
    const keypoints = this.keypointsArray;
    keypoints[1].x;
    // Exterior lines.
    const exteriorLines = createMesh();
    exteriorLines.moveTo(keypoints[0].x, keypoints[0].y);
    exteriorLines.lineTo(keypoints[4].x, keypoints[4].y);
    exteriorLines.lineTo(keypoints[6].x, keypoints[6].y);
    exteriorLines.lineTo(keypoints[10].x, keypoints[10].y);
    exteriorLines.lineTo(keypoints[0].x, keypoints[0].y);
    renderMesh('exterior-lines', exteriorLines);
    // Attack lines.
    const attackLineLeft = createMesh();
    attackLineLeft.moveTo(keypoints[1].x, keypoints[1].y);
    attackLineLeft.lineTo(keypoints[9].x, keypoints[9].y);
    renderMesh('attack-line-left', attackLineLeft);
    const attackLineRight = createMesh();
    attackLineRight.moveTo(keypoints[3].x, keypoints[3].y);
    attackLineRight.lineTo(keypoints[7].x, keypoints[7].y);
    renderMesh('attack-line-right', attackLineRight);
    // Net line
    const netLine = createMesh();
    netLine.moveTo(keypoints[2].x, keypoints[2].y - this.distanceNetOut);
    netLine.lineTo(keypoints[8].x, keypoints[8].y + this.distanceNetOut);
    renderMesh('net-line', netLine);
  }
}
