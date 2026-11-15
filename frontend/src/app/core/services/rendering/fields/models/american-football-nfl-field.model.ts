import { AddFieldPath, BaseFieldModel, CreateFieldPath } from '../base-field-model';
import type { FieldDrawing } from '../field-geometry';
import { FieldSizes } from '../field-sizes';

const fieldSize = FieldSizes['american-football-nfl'];

// Fútbol americano (NFL): medidas reglamentarias en metros, normalizadas al largo.
//  0   1   2   3   4   5   6   7   8   9  10  11  12
//   _______________________________________________
//  |   |   |   |   |   |   |   |   |   |   |   |   |
//  |   |   |   |   |   |   |   |   |   |   |   |   |
//  |   |   |   |   |   |   |   |   |   |   |   |   |
//  |   | 14| 15| 16| 17| 18| 19| 20| 21| 22| 23|   |
//  |   | + | + | + | + | + | + | + | + | + | + |   |
//  |   | + | + | + | + | + | + | + | + | + | + |   |
//  |   | 27| 28| 29| 30| 31| 32| 33| 34| 35| 36|   |
//  |   |   |   |   |   |   |   |   |   |   |   |   |
//  |   |   |   |   |   |   |   |   |   |   |   |   |
//  |___|___|___|___|___|___|___|___|___|___|___|___|
//
//  39  40  41  42  43  44  45  46  47  48  49  50  51
export class AmericanFootballNflFieldModel extends BaseFieldModel {
  protected distanceTextToSide = 0;
  protected lengthStep = 0;
  protected widthSmallLines = 0;

  constructor() {
    super('american-football-nfl', fieldSize.default[0], fieldSize.default[1]);
  }

  protected computeField(): void {
    // Fixed dimensions.
    this.widthSmallLines = 2.0 / this.fieldLength;
    this.distanceTextToSide = 11.88 / this.fieldLength; // 12 yards from bottom + 3 feet to middle text.
    this.lengthStep = 1.0 / 12.0;
    // Orden fijo por deporte (para calibrar camaras mas adelante).
    const widthLines = [0.0, 21.61, 27.14, 48.75];
    widthLines.forEach(widthLine => {
      for (let i = 0; i <= 12; i += 1) {
        const x = this.lengthStep * i;
        const y = widthLine / this.fieldLength;
        this.keypointsArray.push({
          x,
          y
        });
      }
    });
  }

  protected drawField(createMesh: CreateFieldPath, renderMesh: AddFieldPath): void {
    const keypoints = this.keypointsArray;
    // Exterior lines.
    const exteriorLines = createMesh();
    exteriorLines.moveTo(keypoints[0].x, keypoints[0].y);
    exteriorLines.lineTo(keypoints[12].x, keypoints[12].y);
    exteriorLines.lineTo(keypoints[51].x, keypoints[51].y);
    exteriorLines.lineTo(keypoints[39].x, keypoints[39].y);
    exteriorLines.lineTo(keypoints[0].x, keypoints[0].y);
    renderMesh('exterior-lines', exteriorLines);
    // Vertical lines.
    for (let i = 1; i <= 11; i += 1) {
      const topPoint = keypoints[i];
      const bottomPoint = keypoints[i + 39];
      const verticalLine = createMesh();
      verticalLine.moveTo(topPoint.x, topPoint.y);
      verticalLine.lineTo(bottomPoint.x, bottomPoint.y);
      renderMesh(`vertical-line-${i}-${i + 39}`, verticalLine);
    }
    // Small vertical lines.
    const xStep = this.lengthStep / 10;
    for (let i = 14; i < 24; i += 1) {
      const keypoint = keypoints[i];
      for (let j = 0; j <= 10; j += 1) {
        if (j === 0 || j === 10) {
          continue;
        } else if (j === 5) {
          const xOffset = xStep * j;
          const verticalLine = createMesh();
          verticalLine.moveTo(keypoint.x + xOffset, 0.0);
          verticalLine.lineTo(keypoint.x + xOffset, this.width);
          renderMesh(`vertical-line-${i}-${j}`, verticalLine);
        } else {
          const xOffset = xStep * j;
          const verticalLine = createMesh();
          verticalLine.moveTo(keypoint.x + xOffset, keypoint.y);
          verticalLine.lineTo(keypoint.x + xOffset, keypoint.y - this.widthSmallLines);
          renderMesh(`vertical-small-line-top-${i}-${j}`, verticalLine);
        }
      }
    }
    for (let i = 27; i < 37; i += 1) {
      const keypoint = keypoints[i];
      for (let j = 0; j <= 10; j += 1) {
        if (j === 0 || j === 5 || j === 10) {
          continue;
        }
        const xOffset = xStep * j;
        const verticalLine = createMesh();
        verticalLine.moveTo(keypoint.x + xOffset, keypoint.y);
        verticalLine.lineTo(keypoint.x + xOffset, keypoint.y + this.widthSmallLines);
        renderMesh(`vertical-small-line-bottom-${i}-${j}`, verticalLine);
      }
    }
  }

  /**
   * Numeros de yardas (10, 20, 30, 40, 50, 40... 10) junto a las lineas: los
   * de arriba se leen desde el otro lado (girados).
   */
  protected override drawExtras(drawing: FieldDrawing): void {
    const keypoints = this.keypointsArray;
    const addRow = (from: number, to: number, turnAt: number, offset: number, upsideDown: boolean) => {
      let digit = 0;
      let step = 1;
      for (let i = from; i <= to; i += 1) {
        if (i === turnAt) {
          step *= -1;
        }
        digit += step;
        const keypoint = keypoints[i];
        drawing.labels.push({ name: `number-${digit}0-point-${i}`, text: `${digit}0`, x: keypoint.x, y: keypoint.y + offset, upsideDown });
      }
    };
    addRow(2, 10, 7, this.distanceTextToSide, true);
    addRow(41, 49, 46, -this.distanceTextToSide, false);
  }
}
