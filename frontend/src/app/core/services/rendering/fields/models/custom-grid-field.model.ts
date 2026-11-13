import { AddFieldPath, BaseFieldModel, CreateFieldPath } from '../base-field-model';
import { FieldSizes } from '../field-sizes';

const fieldSize = FieldSizes['custom-grid'];

// Cuadrícula personalizada: medidas reglamentarias en metros, normalizadas al largo.
// Custom grid. Example using 3 rows and columns, 3x3:
//
//   0  1  2  3
// 0  ________
// 1 |__|__|__|
// 2 |__|__|__|
// 3 |__|__|__|
export class CustomGridFieldModel extends BaseFieldModel {
  constructor(fieldLength: number = fieldSize.default[0], fieldWidth: number = fieldSize.default[1], fieldRows: number = 3, fieldColumns: number = 3) {
    super('custom-grid', fieldLength, fieldWidth, fieldRows, fieldColumns);
  }

  protected computeField(): void {
    const lengthStep = this.fieldLength / this.fieldColumns;
    const widthStep = this.fieldWidth / this.fieldRows;
    for (let i = 0; i <= this.fieldRows; i += 1) {
      const y = widthStep * i / this.fieldWidth * this.fieldAspectRatioInv;
      for (let j = 0; j <= this.fieldColumns; j += 1) {
        const x = lengthStep * j / this.fieldLength;
        this.keypointsArray.push({
          x,
          y
        });
      }
    }
  }

  protected drawField(createMesh: CreateFieldPath, renderMesh: AddFieldPath): void {
    const keypoints = this.keypointsArray;
    const nKeypointsColumn = this.fieldColumns + 1;
    const iRowOffset = this.fieldColumns;
    const iColumnOffset = this.fieldRows * nKeypointsColumn;
    // Vertical lines.
    for (let i = 0; i <= this.fieldColumns; i += 1) {
      const topPoint = keypoints[i];
      const bottomPoint = keypoints[i + iColumnOffset];
      const verticalLine = createMesh();
      verticalLine.moveTo(topPoint.x, topPoint.y);
      verticalLine.lineTo(bottomPoint.x, bottomPoint.y);
      renderMesh(`vertical-line-${i}-${i + iColumnOffset}`, verticalLine);
    }
    // Horizontal lines.
    for (let i = 0; i <= this.fieldRows; i += 1) {
      const iRowStart = i * nKeypointsColumn;
      const leftPoint = keypoints[iRowStart];
      const rightPoint = keypoints[iRowStart + iRowOffset];
      const horizontalLine = createMesh();
      horizontalLine.moveTo(leftPoint.x, leftPoint.y);
      horizontalLine.lineTo(rightPoint.x, rightPoint.y);
      renderMesh(`horizontal-line-${i}-${i + iRowOffset}`, horizontalLine);
    }
  }
}
